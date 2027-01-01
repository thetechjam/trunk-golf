import { isObj, scoreClocks, sectionClocks, validateRemoteRound } from './roundValidate';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BbbClaims,
  BbbKind,
  JunkClaims,
  JunkKind,
  Round,
  ScrambleShots,
  SectionTimestamps,
  WolfHole,
} from './types';
import { isNative } from './native';
import { NEW_ORIGIN } from './oldHost';

export type { SectionTimestamps };

export type ScoreTimestamps = Record<number, Record<string, number>>;

export interface LiveHashTarget {
  code: string;
  token?: string;
}

export interface PublicLiveRoom {
  code: string;
  version: number;
  updatedAt: number;
  expiresAt: number;
  round: Round;
  scoreTs: ScoreTimestamps;
  metaTs?: SectionTimestamps;
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'expired';

const LIVE_TIMEOUT_MS = 9000;
const MAX_BACKOFF_MS = 60_000;
const RATE_LIMIT_MIN_MS = 15_000;

const apiUrl = (path: string) => (isNative() ? `${NEW_ORIGIN}${path}` : path);
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function parseRetryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0) return Math.min(MAX_BACKOFF_MS, secs * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    if (delta > 0) return Math.min(MAX_BACKOFF_MS, delta);
  }
  return undefined;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = LIVE_TIMEOUT_MS,
  outerSignal?: AbortSignal
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuter = () => ctrl.abort();
  if (outerSignal?.aborted) ctrl.abort();
  else outerSignal?.addEventListener('abort', onOuter, { once: true });
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuter);
  }
}

/**
 * Parses `#live=CODE` or `#live=CODE&edit=TOKEN` from a URL hash. The keys in
 * any case, as `eventFromHash` reads its own: a retyped link can arrive as
 * `#Live=` or `&Edit=`. The token itself is kept exactly as written.
 */
export function liveFromHash(hash: string): LiveHashTarget | null {
  const clean = hash.trim().replace(/^#/, '');
  if (!clean) return null;
  const params = [...new URLSearchParams(clean)];
  const get = (key: string) => params.find(([k]) => k.toLowerCase() === key)?.[1] ?? null;
  const rawCode = get('live');
  if (!rawCode) return null;
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return null;
  const rawToken = get('edit');
  const token = rawToken?.trim() || undefined;
  return token ? { code, token } : { code };
}

/** Builds a shareable Live Link URL (spectator read-only, or Cart 2 co-score when `token` is set). */
export function liveShareUrl(base: string, code: string, token?: string): string {
  const cleanBase = base.split('#')[0];
  const upper = code.trim().toUpperCase();
  return token ? `${cleanBase}#live=${upper}&edit=${token}` : `${cleanBase}#live=${upper}`;
}

/** Stamps every changed score or pickup cell with a strictly increasing timestamp for LWW merging. */
export function stampScoreDiff(
  prev: Round,
  next: Round,
  now: number = Date.now()
): ScoreTimestamps {
  const out: ScoreTimestamps = {};
  const existing = prev.live?.scoreTs ?? {};
  for (const [hKey, row] of Object.entries(existing)) {
    out[Number(hKey)] = { ...row };
  }

  const allHoles = new Set<number>([
    ...Object.keys(prev.scores ?? {}).map(Number),
    ...Object.keys(next.scores ?? {}).map(Number),
    ...Object.keys(prev.pickups ?? {}).map(Number),
    ...Object.keys(next.pickups ?? {}).map(Number),
  ]);

  for (const h of allHoles) {
    const pScores = prev.scores?.[h] ?? {};
    const nScores = next.scores?.[h] ?? {};
    const pPicks = new Set(prev.pickups?.[h] ?? []);
    const nPicks = new Set(next.pickups?.[h] ?? []);
    const pids = new Set<string>([
      ...Object.keys(pScores),
      ...Object.keys(nScores),
      ...pPicks,
      ...nPicks,
    ]);
    for (const pid of pids) {
      const scoreChanged = (pScores[pid] ?? null) !== (nScores[pid] ?? null);
      const pickChanged = pPicks.has(pid) !== nPicks.has(pid);
      if (scoreChanged || pickChanged) {
        if (!out[h]) out[h] = {};
        const prevTs = out[h][pid] ?? 0;
        out[h][pid] = Math.max(now, prevTs + 1);
      }
    }
  }
  return out;
}

/** Seeds timestamps for every already-entered score when starting a live room mid-round. */
export function initialScoreTimestamps(round: Round, now: number = Date.now()): ScoreTimestamps {
  const out: ScoreTimestamps = {};
  for (const [hKey, byPlayer] of Object.entries(round.scores ?? {})) {
    const h = Number(hKey);
    const row: Record<string, number> = {};
    for (const [pid, val] of Object.entries(byPlayer ?? {})) {
      if (val != null) row[pid] = now;
    }
    if (Object.keys(row).length) out[h] = row;
  }
  return out;
}

/** Strips private live credentials before sending a round over the wire. */
function payloadRound(round: Round): Omit<Round, 'live'> {
  const { live: _live, ...rest } = round;
  return rest;
}

/**
 * Stable signature of meaningful round content (excluding `live` metadata and
 * `updatedAt` clock bumps) so server-side `updatedAt` updates never look like a
 * remote diff or trigger spurious React re-renders during rapid score entry.
 */
export function contentSignature(round: Round): string {
  const { live: _live, updatedAt: _updatedAt, ...rest } = round;
  return JSON.stringify(rest);
}

/**
 * Stamps per-section / per-cell timestamps for non-score edits between `prev` and `next`.
 */
export function stampSectionDiff(
  prev: Round,
  next: Round,
  existing: SectionTimestamps = {},
  now: number = Date.now()
): SectionTimestamps {
  const out: SectionTimestamps = {
    ...(existing.wolf ? { wolf: { ...existing.wolf } } : {}),
    ...(existing.junk ? { junk: { ...existing.junk } } : {}),
    ...(existing.bbb ? { bbb: { ...existing.bbb } } : {}),
    ...(existing.shots ? { shots: { ...existing.shots } } : {}),
    ...(existing.presses !== undefined ? { presses: existing.presses } : {}),
    ...(existing.status !== undefined ? { status: existing.status } : {}),
    ...(existing.meta !== undefined ? { meta: existing.meta } : {}),
  };

  // Wolf per-hole
  const wolfHoles = new Set<number>([
    ...Object.keys(prev.wolf ?? {}).map(Number),
    ...Object.keys(next.wolf ?? {}).map(Number),
  ]);
  for (const h of wolfHoles) {
    if (!Number.isInteger(h)) continue;
    if (JSON.stringify(prev.wolf?.[h] ?? null) !== JSON.stringify(next.wolf?.[h] ?? null)) {
      if (!out.wolf) out.wolf = {};
      out.wolf[h] = Math.max(now, (out.wolf[h] ?? 0) + 1);
    }
  }

  // Junk per-(hole, player)
  const junkHoles = new Set<number>([
    ...Object.keys(prev.junk ?? {}).map(Number),
    ...Object.keys(next.junk ?? {}).map(Number),
  ]);
  for (const h of junkHoles) {
    if (!Number.isInteger(h)) continue;
    const pRow = prev.junk?.[h] ?? {};
    const nRow = next.junk?.[h] ?? {};
    const pids = new Set([...Object.keys(pRow), ...Object.keys(nRow)]);
    for (const pid of pids) {
      if (JSON.stringify(pRow[pid] ?? []) !== JSON.stringify(nRow[pid] ?? [])) {
        if (!out.junk) out.junk = {};
        out.junk[h] = { ...(out.junk[h] ?? {}) };
        out.junk[h][pid] = Math.max(now, (out.junk[h][pid] ?? 0) + 1);
      }
    }
  }

  // BBB per-(hole, kind)
  const bbbHoles = new Set<number>([
    ...Object.keys(prev.bbb ?? {}).map(Number),
    ...Object.keys(next.bbb ?? {}).map(Number),
  ]);
  for (const h of bbbHoles) {
    if (!Number.isInteger(h)) continue;
    const pRow = prev.bbb?.[h] ?? {};
    const nRow = next.bbb?.[h] ?? {};
    for (const kind of ['bingo', 'bango', 'bongo'] as BbbKind[]) {
      if ((pRow[kind] ?? null) !== (nRow[kind] ?? null)) {
        if (!out.bbb) out.bbb = {};
        out.bbb[h] = { ...(out.bbb[h] ?? {}) };
        out.bbb[h][kind] = Math.max(now, (out.bbb[h][kind] ?? 0) + 1);
      }
    }
  }

  // Shots per-(hole, teamId)
  const shotHoles = new Set<number>([
    ...Object.keys(prev.shots ?? {}).map(Number),
    ...Object.keys(next.shots ?? {}).map(Number),
  ]);
  for (const h of shotHoles) {
    if (!Number.isInteger(h)) continue;
    const pRow = prev.shots?.[h] ?? {};
    const nRow = next.shots?.[h] ?? {};
    const tids = new Set([...Object.keys(pRow), ...Object.keys(nRow)]);
    for (const tid of tids) {
      if (JSON.stringify(pRow[tid] ?? []) !== JSON.stringify(nRow[tid] ?? [])) {
        if (!out.shots) out.shots = {};
        out.shots[h] = { ...(out.shots[h] ?? {}) };
        out.shots[h][tid] = Math.max(now, (out.shots[h][tid] ?? 0) + 1);
      }
    }
  }

  if (JSON.stringify(prev.presses ?? []) !== JSON.stringify(next.presses ?? [])) {
    out.presses = Math.max(now, (out.presses ?? 0) + 1);
  }
  if (prev.status !== next.status) {
    out.status = Math.max(now, (out.status ?? 0) + 1);
  }
  if (
    prev.course !== next.course ||
    JSON.stringify(prev.players) !== JSON.stringify(next.players) ||
    JSON.stringify(prev.options) !== JSON.stringify(next.options) ||
    JSON.stringify(prev.games) !== JSON.stringify(next.games) ||
    JSON.stringify(prev.paid ?? []) !== JSON.stringify(next.paid ?? [])
  ) {
    out.meta = Math.max(now, (out.meta ?? 0) + 1);
  }

  return out;
}

/**
 * Merges two SectionTimestamps objects by taking Math.max per hole/key/section
 * so local in-flight edits are never clobbered by an older remote snapshot.
 */
export function mergeSectionTimestamps(
  local: SectionTimestamps | undefined,
  remote: SectionTimestamps | undefined
): SectionTimestamps {
  const out: SectionTimestamps = {};

  const mergeHoleMap = (
    a?: Record<number, number>,
    b?: Record<number, number>
  ): Record<number, number> | undefined => {
    if (!a && !b) return undefined;
    const res: Record<number, number> = {};
    const holes = new Set<number>([
      ...Object.keys(a ?? {}).map(Number),
      ...Object.keys(b ?? {}).map(Number),
    ]);
    for (const h of holes) {
      if (!Number.isInteger(h)) continue;
      const m = Math.max(a?.[h] ?? 0, b?.[h] ?? 0);
      if (m > 0) res[h] = m;
    }
    return Object.keys(res).length ? res : undefined;
  };

  const mergeNestedMap = (
    a?: Record<number, Record<string, number>>,
    b?: Record<number, Record<string, number>>
  ): Record<number, Record<string, number>> | undefined => {
    if (!a && !b) return undefined;
    const res: Record<number, Record<string, number>> = {};
    const holes = new Set<number>([
      ...Object.keys(a ?? {}).map(Number),
      ...Object.keys(b ?? {}).map(Number),
    ]);
    for (const h of holes) {
      if (!Number.isInteger(h)) continue;
      const aRow = a?.[h] ?? {};
      const bRow = b?.[h] ?? {};
      const keys = new Set<string>([...Object.keys(aRow), ...Object.keys(bRow)]);
      const outRow: Record<string, number> = {};
      for (const k of keys) {
        const m = Math.max(aRow[k] ?? 0, bRow[k] ?? 0);
        if (m > 0) outRow[k] = m;
      }
      if (Object.keys(outRow).length) res[h] = outRow;
    }
    return Object.keys(res).length ? res : undefined;
  };

  const wolf = mergeHoleMap(local?.wolf, remote?.wolf);
  if (wolf) out.wolf = wolf;
  const junk = mergeNestedMap(local?.junk, remote?.junk);
  if (junk) out.junk = junk;
  const bbb = mergeNestedMap(local?.bbb, remote?.bbb);
  if (bbb) out.bbb = bbb;
  const shots = mergeNestedMap(local?.shots, remote?.shots);
  if (shots) out.shots = shots;

  const presses = Math.max(local?.presses ?? 0, remote?.presses ?? 0);
  if (presses > 0) out.presses = presses;
  const status = Math.max(local?.status ?? 0, remote?.status ?? 0);
  if (status > 0) out.status = status;
  const meta = Math.max(local?.meta ?? 0, remote?.meta ?? 0);
  if (meta > 0) out.meta = meta;

  return out;
}

/**
 * Conflict-free client-side LWW merge of a remote room snapshot into the latest
 * local round. Score/pickup cells merge per-(hole, player); side games (`wolf`,
 * `junk`, `bbb`, `shots`, `presses`) merge granularly so score edits never
 * clobber concurrent side-game edits from another cart.
 */
export function applyRemoteRoom(
  local: Round,
  remote: PublicLiveRoom,
  preferLocalMeta = false,
  localMetaTs: SectionTimestamps = {}
): Round {
  const localTsMap = local.live?.scoreTs ?? {};
  const remoteTsMap = remote.scoreTs ?? {};
  const localScores = local.scores ?? {};
  const remoteScores = remote.round.scores ?? {};
  const localPickups = local.pickups ?? {};
  const remotePickups = remote.round.pickups ?? {};

  const mergedScores: Round['scores'] = {};
  const mergedTs: ScoreTimestamps = {};
  const mergedPickups: Record<number, string[]> = {};

  const allHoles = new Set<number>([
    ...Object.keys(localScores).map(Number),
    ...Object.keys(remoteScores).map(Number),
    ...Object.keys(localTsMap).map(Number),
    ...Object.keys(remoteTsMap).map(Number),
  ]);

  for (const h of allHoles) {
    if (!Number.isInteger(h)) continue;
    const lHole = localScores[h] ?? {};
    const rHole = remoteScores[h] ?? {};
    const lTsHole = localTsMap[h] ?? {};
    const rTsHole = remoteTsMap[h] ?? {};
    const lPicks = new Set(localPickups[h] ?? []);
    const rPicks = new Set(remotePickups[h] ?? []);

    const pids = new Set<string>([
      ...Object.keys(lHole),
      ...Object.keys(rHole),
      ...Object.keys(lTsHole),
      ...Object.keys(rTsHole),
    ]);

    const outHole: Record<string, number | null> = {};
    const outTs: Record<string, number> = {};
    const outPicks: string[] = [];

    for (const pid of pids) {
      const lt = lTsHole[pid] ?? 0;
      const rt = rTsHole[pid] ?? 0;
      const hasLocal = Object.hasOwn(lHole, pid);
      const hasRemote = Object.hasOwn(rHole, pid);

      // Remote wins only when strictly newer, or when local has no value yet.
      const takeRemote =
        hasRemote &&
        (rt > lt || (!hasLocal && rt >= lt) || (rt === lt && lHole[pid] == null && rHole[pid] != null));

      if (takeRemote) {
        outHole[pid] = rHole[pid];
        outTs[pid] = Math.max(lt, rt);
        if (rPicks.has(pid)) outPicks.push(pid);
      } else if (hasLocal) {
        outHole[pid] = lHole[pid];
        outTs[pid] = lt;
        if (lPicks.has(pid)) outPicks.push(pid);
      }
    }

    if (Object.keys(outHole).length) mergedScores[h] = outHole;
    if (Object.keys(outTs).length) mergedTs[h] = outTs;
    if (outPicks.length) mergedPickups[h] = outPicks;
  }

  const remoteMetaTs = remote.metaTs ?? {};
  const lMetaClock = localMetaTs.meta ?? 0;
  const rMetaClock = remoteMetaTs.meta ?? 0;
  const useRemoteBase =
    lMetaClock || rMetaClock
      ? !preferLocalMeta && rMetaClock > lMetaClock
      : !preferLocalMeta && (remote.round.updatedAt ?? 0) > (local.updatedAt ?? 0);
  const base: Round = useRemoteBase ? { ...local, ...remote.round } : { ...local };

  // Wolf per-hole
  const lWolf = local.wolf ?? {};
  const rWolf = remote.round.wolf ?? {};
  const mergedWolf: Record<number, WolfHole> = {};
  const wolfHoles = new Set<number>([
    ...Object.keys(lWolf).map(Number),
    ...Object.keys(rWolf).map(Number),
    ...Object.keys(localMetaTs.wolf ?? {}).map(Number),
    ...Object.keys(remoteMetaTs.wolf ?? {}).map(Number),
  ]);
  for (const h of wolfHoles) {
    if (!Number.isInteger(h)) continue;
    const lv = lWolf[h];
    const rv = rWolf[h];
    const lt = localMetaTs.wolf?.[h] ?? 0;
    const rt = remoteMetaTs.wolf?.[h] ?? 0;
    let takeRemote: boolean;
    if (rt !== lt) {
      takeRemote = rt > lt;
    } else if (rv && !lv) {
      takeRemote = true;
    } else if (lv && !rv) {
      takeRemote = false;
    } else if (lv && rv) {
      const lHas = lv.choice != null;
      const rHas = rv.choice != null;
      if (rHas !== lHas) takeRemote = rHas;
      else takeRemote = useRemoteBase;
    } else {
      takeRemote = false;
    }
    const chosen = takeRemote ? rv : lv;
    if (chosen) mergedWolf[h] = chosen;
  }

  // Junk per-(hole, player)
  const lJunk = local.junk ?? {};
  const rJunk = remote.round.junk ?? {};
  const mergedJunk: JunkClaims = {};
  const junkHoles = new Set<number>([
    ...Object.keys(lJunk).map(Number),
    ...Object.keys(rJunk).map(Number),
    ...Object.keys(localMetaTs.junk ?? {}).map(Number),
    ...Object.keys(remoteMetaTs.junk ?? {}).map(Number),
  ]);
  for (const h of junkHoles) {
    if (!Number.isInteger(h)) continue;
    const lRow = lJunk[h] ?? {};
    const rRow = rJunk[h] ?? {};
    const pids = new Set<string>([
      ...Object.keys(lRow),
      ...Object.keys(rRow),
      ...Object.keys(localMetaTs.junk?.[h] ?? {}),
      ...Object.keys(remoteMetaTs.junk?.[h] ?? {}),
    ]);
    const outRow: Record<string, JunkKind[]> = {};
    for (const pid of pids) {
      const lv = lRow[pid]?.length ? lRow[pid] : undefined;
      const rv = rRow[pid]?.length ? rRow[pid] : undefined;
      const lt = localMetaTs.junk?.[h]?.[pid] ?? 0;
      const rt = remoteMetaTs.junk?.[h]?.[pid] ?? 0;
      const takeRemote =
        rt !== lt
          ? rt > lt
          : rv !== undefined && lv === undefined
            ? true
            : lv !== undefined && rv === undefined
              ? false
              : useRemoteBase;
      const chosen = takeRemote ? rv : lv;
      if (chosen?.length) outRow[pid] = chosen;
    }
    if (Object.keys(outRow).length) mergedJunk[h] = outRow;
  }

  // BBB per-(hole, kind)
  const lBbb = local.bbb ?? {};
  const rBbb = remote.round.bbb ?? {};
  const mergedBbb: BbbClaims = {};
  const bbbHoles = new Set<number>([
    ...Object.keys(lBbb).map(Number),
    ...Object.keys(rBbb).map(Number),
    ...Object.keys(localMetaTs.bbb ?? {}).map(Number),
    ...Object.keys(remoteMetaTs.bbb ?? {}).map(Number),
  ]);
  for (const h of bbbHoles) {
    if (!Number.isInteger(h)) continue;
    const lRow = lBbb[h] ?? {};
    const rRow = rBbb[h] ?? {};
    const outRow: Partial<Record<BbbKind, string>> = {};
    for (const kind of ['bingo', 'bango', 'bongo'] as BbbKind[]) {
      const lv = lRow[kind];
      const rv = rRow[kind];
      const lt = localMetaTs.bbb?.[h]?.[kind] ?? 0;
      const rt = remoteMetaTs.bbb?.[h]?.[kind] ?? 0;
      const takeRemote =
        rt !== lt
          ? rt > lt
          : rv !== undefined && lv === undefined
            ? true
            : lv !== undefined && rv === undefined
              ? false
              : useRemoteBase;
      const chosen = takeRemote ? rv : lv;
      if (chosen) outRow[kind] = chosen;
    }
    if (Object.keys(outRow).length) mergedBbb[h] = outRow;
  }

  // Shots per-(hole, teamId)
  const lShots = local.shots ?? {};
  const rShots = remote.round.shots ?? {};
  const mergedShots: ScrambleShots = {};
  const shotHoles = new Set<number>([
    ...Object.keys(lShots).map(Number),
    ...Object.keys(rShots).map(Number),
    ...Object.keys(localMetaTs.shots ?? {}).map(Number),
    ...Object.keys(remoteMetaTs.shots ?? {}).map(Number),
  ]);
  for (const h of shotHoles) {
    if (!Number.isInteger(h)) continue;
    const lRow = lShots[h] ?? {};
    const rRow = rShots[h] ?? {};
    const tids = new Set<string>([
      ...Object.keys(lRow),
      ...Object.keys(rRow),
      ...Object.keys(localMetaTs.shots?.[h] ?? {}),
      ...Object.keys(remoteMetaTs.shots?.[h] ?? {}),
    ]);
    const outRow: Record<string, number[]> = {};
    for (const tid of tids) {
      const lv = lRow[tid]?.length ? lRow[tid] : undefined;
      const rv = rRow[tid]?.length ? rRow[tid] : undefined;
      const lt = localMetaTs.shots?.[h]?.[tid] ?? 0;
      const rt = remoteMetaTs.shots?.[h]?.[tid] ?? 0;
      const takeRemote =
        rt !== lt
          ? rt > lt
          : rv !== undefined && lv === undefined
            ? true
            : lv !== undefined && rv === undefined
              ? false
              : useRemoteBase;
      const chosen = takeRemote ? rv : lv;
      if (chosen?.length) outRow[tid] = chosen;
    }
    if (Object.keys(outRow).length) mergedShots[h] = outRow;
  }

  // Presses: LWW when metaTs.presses differs (so removals propagate), set-union on tie/0.
  const lPressTs = localMetaTs.presses ?? 0;
  const rPressTs = remoteMetaTs.presses ?? 0;
  const hasPresses = local.presses !== undefined || remote.round.presses !== undefined;
  const sanitizePresses = (raw: number[] | undefined): number[] =>
    [...new Set((raw ?? []).filter((n) => typeof n === 'number' && Number.isInteger(n)))].sort(
      (a, b) => a - b
    );
  let mergedPresses: number[] | undefined;
  if (rPressTs !== lPressTs) {
    mergedPresses = sanitizePresses(rPressTs > lPressTs ? remote.round.presses : local.presses);
  } else if (hasPresses) {
    mergedPresses = sanitizePresses([...(local.presses ?? []), ...(remote.round.presses ?? [])]);
  }

  // Status
  const lStatusTs = localMetaTs.status ?? 0;
  const rStatusTs = remoteMetaTs.status ?? 0;
  let mergedStatus = base.status;
  if (lStatusTs || rStatusTs) {
    mergedStatus = rStatusTs > lStatusTs ? remote.round.status : local.status;
  } else if (local.status === 'finished' || remote.round.status === 'finished') {
    mergedStatus = 'finished';
  }

  const out: Round = {
    ...base,
    id: local.id,
    scores: mergedScores,
    wolf: mergedWolf,
    status: mergedStatus,
    live: {
      code: remote.code,
      ...(local.live?.token ? { token: local.live.token } : {}),
      scoreTs: mergedTs,
    },
  };
  if (Object.keys(mergedPickups).length) out.pickups = mergedPickups;
  else delete out.pickups;
  if (Object.keys(mergedJunk).length) out.junk = mergedJunk;
  else delete out.junk;
  if (Object.keys(mergedBbb).length) out.bbb = mergedBbb;
  else delete out.bbb;
  if (Object.keys(mergedShots).length) out.shots = mergedShots;
  else delete out.shots;
  if (mergedPresses !== undefined) out.presses = mergedPresses;
  else delete out.presses;

  return out;
}

export async function createLiveRoom(
  round: Round
): Promise<
  | { ok: true; code: string; writeToken: string; version: number; expiresAt: number }
  | { ok: false; error: string }
> {
  if (isOffline()) {
    return { ok: false, error: 'Offline — check signal to start a live link.' };
  }
  try {
    const scoreTs = round.live?.scoreTs ?? initialScoreTimestamps(round);
    const res = await fetchWithTimeout(apiUrl('/api/live-room'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ round: payloadRound(round), scoreTs }),
    });
    if (!res.ok) {
      const msg = (await res.json().catch(() => null))?.error;
      return { ok: false, error: typeof msg === 'string' ? msg : 'Could not start live room.' };
    }
    const data = (await res.json()) as {
      code: string;
      writeToken: string;
      version: number;
      expiresAt: number;
    };
    return { ok: true, ...data };
  } catch {
    return { ok: false, error: 'Offline — check signal to start a live link.' };
  }
}

export type FetchRoomResult =
  | { status: 'ok'; room: PublicLiveRoom }
  | { status: 'unchanged' }
  | { status: 'expired' }
  | { status: 'invalid' }
  | { status: 'unauthorized' }
  | { status: 'offline'; rateLimited?: boolean; retryAfterMs?: number };

export async function fetchLiveRoom(
  code: string,
  since?: number,
  signal?: AbortSignal
): Promise<FetchRoomResult> {
  if (isOffline()) return { status: 'offline' };
  try {
    const qs = since != null ? `?since=${since}` : '';
    const res = await fetchWithTimeout(
      apiUrl(`/api/live-room/${encodeURIComponent(code)}${qs}`),
      {
        method: 'GET',
        cache: 'no-store',
      },
      LIVE_TIMEOUT_MS,
      signal
    );
    return await roomResponse(res, code);
  } catch {
    return { status: 'offline' };
  }
}

export type PushRoomResult = FetchRoomResult;

async function roomResponse(res: Response, code: string): Promise<FetchRoomResult> {
  if (res.status === 204) return { status: 'unchanged' };
  if (res.status === 404) return { status: 'expired' };
  if (res.status === 403) return { status: 'unauthorized' };
  if ([400, 413, 415].includes(res.status)) return { status: 'invalid' };
  if (res.status === 429) return { status: 'offline', rateLimited: true, retryAfterMs: parseRetryAfterMs(res) };
  if (!res.ok) return { status: 'offline' };
  const raw: unknown = await res.json().catch(() => null);
  if (!isObj(raw) || raw.code !== code || typeof raw.version !== 'number' || !Number.isSafeInteger(raw.version)
    || raw.version < 1 || typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0
    || typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt) || raw.expiresAt < 0
    || !isObj(raw.scoreTs) || (raw.metaTs !== undefined && !isObj(raw.metaTs))) return { status: 'invalid' };
  const round = validateRemoteRound(raw.round);
  if (!round) return { status: 'invalid' };
  return { status: 'ok', room: {
    code, version: raw.version, updatedAt: raw.updatedAt, expiresAt: raw.expiresAt, round,
    scoreTs: scoreClocks(raw.scoreTs),
    ...(raw.metaTs ? { metaTs: sectionClocks(raw.metaTs) } : {}),
  } };
}

export async function pushLiveRoom(
  round: Round,
  metaTs?: SectionTimestamps
): Promise<PushRoomResult> {
  const code = round.live?.code;
  const token = round.live?.token;
  if (!code || !token) return { status: 'expired' };
  if (isOffline()) return { status: 'offline' };
  try {
    const res = await fetchWithTimeout(apiUrl(`/api/live-room/${encodeURIComponent(code)}`), {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-live-token': token,
      },
      body: JSON.stringify({
        round: payloadRound(round),
        scoreTs: round.live?.scoreTs ?? {},
        ...(metaTs && Object.keys(metaTs).length ? { metaTs } : {}),
      }),
    });
    return await roomResponse(res, code);
  } catch {
    return { status: 'offline' };
  }
}

export async function endLiveRoom(code: string, token: string): Promise<void> {
  if (isOffline()) return;
  try {
    await fetchWithTimeout(apiUrl(`/api/live-room/${encodeURIComponent(code)}`), {
      method: 'DELETE',
      headers: { 'x-live-token': token },
    });
  } catch {
    // Best-effort cleanup; rooms expire after 24h anyway.
  }
}

const PUSH_DEBOUNCE_MS = 650;
const POLL_INTERVAL_MS = 5000;

function nextDelayMs(failCount: number, rateLimited?: boolean, retryAfterMs?: number): number {
  if (rateLimited) return Math.max(RATE_LIMIT_MIN_MS, retryAfterMs ?? 0);
  if (failCount <= 0) return POLL_INTERVAL_MS;
  return Math.min(MAX_BACKOFF_MS, POLL_INTERVAL_MS * 2 ** Math.min(failCount, 4));
}

/**
 * Offline-first live sync hook for Play screen.
 * Serializes pushes, merges incoming room updates against the latest local state
 * via per-cell LWW timestamps (so rapid taps are never dropped or overwritten),
 * queues automatically if signal drops, backs off on offline/429, and stops
 * polling once expired or finished.
 */
export function useLiveSync(
  round: Round,
  onRemoteMerge: (merged: Round) => void,
  initialVersion?: number,
  initialMetaTs?: SectionTimestamps
): {
  status: SyncStatus;
  lastSyncedAt: number | null;
  syncNow: () => void;
} {
  const code = round.live?.code;
  const token = round.live?.token;
  const active = Boolean(code && token);

  const [status, setStatus] = useState<SyncStatus>(active ? 'syncing' : 'idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const roundRef = useRef(round);
  const prevRoundRef = useRef(round);
  const statusRef = useRef(status);
  const onMergeRef = useRef(onRemoteMerge);
  useEffect(() => {
    roundRef.current = round;
    statusRef.current = status;
    onMergeRef.current = onRemoteMerge;
  });

  const seededVersion = initialVersion ?? round.live?.version;
  const versionRef = useRef<number | undefined>(seededVersion);
  const seededMetaTs = initialMetaTs ?? round.live?.metaTs;
  const metaTsRef = useRef<SectionTimestamps>(mergeSectionTimestamps(seededMetaTs, undefined));
  const dirtyRef = useRef(false);
  const pushingRef = useRef(false);
  const queuedPushRef = useRef(false);
  const editSeqRef = useRef(0);
  const failCountRef = useRef(0);
  const stoppedRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentSig = contentSignature(round);
  const lastRemoteSigRef = useRef<string>(contentSig);

  // Reset per-room state whenever the live room code changes
  const prevCodeRef = useRef<string | undefined>(code);
  useEffect(() => {
    if (prevCodeRef.current === code) return;
    prevCodeRef.current = code;
    versionRef.current = initialVersion ?? roundRef.current.live?.version;
    const nextMetaTs = initialMetaTs ?? roundRef.current.live?.metaTs;
    metaTsRef.current = mergeSectionTimestamps(nextMetaTs, undefined);
    failCountRef.current = 0;
    stoppedRef.current = false;
    dirtyRef.current = false;
    lastRemoteSigRef.current = contentSignature(roundRef.current);
    prevRoundRef.current = roundRef.current;
    setStatus(code && roundRef.current.live?.token ? 'syncing' : 'idle');
  }, [code, initialVersion, initialMetaTs]);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const schedulePollRef = useRef<(delayMs: number) => void>(() => {});

  const push = useCallback(async () => {
    if (stoppedRef.current) return;
    if (pushingRef.current) {
      queuedPushRef.current = true;
      return;
    }

    pushingRef.current = true;
    try {
      while (true) {
        const cur = roundRef.current;
        if (!cur.live?.code || !cur.live?.token) return;
        queuedPushRef.current = false;
        const pushedSeq = editSeqRef.current;
        setStatus('syncing');

        const res = await pushLiveRoom(cur, metaTsRef.current);
        if (roundRef.current.live?.code !== cur.live.code) return;
        if (res.status === 'unchanged') {
          dirtyRef.current = editSeqRef.current !== pushedSeq;
          if (dirtyRef.current) continue;
          setStatus('synced');
          schedulePollRef.current(POLL_INTERVAL_MS);
          return;
        }

        if (res.status === 'ok') {
          failCountRef.current = 0;
          versionRef.current = res.room.version;
          setStatus('synced');
          setLastSyncedAt(Date.now());

          // Always merge against the LATEST local round so taps entered while
          // this PUT was in flight are never overwritten.
          const latest = roundRef.current;
          const hadNewerLocal = editSeqRef.current !== pushedSeq;
          const merged = applyRemoteRoom(latest, res.room, hadNewerLocal, metaTsRef.current);
          metaTsRef.current = mergeSectionTimestamps(metaTsRef.current, res.room.metaTs);
          const mergedSig = contentSignature(merged);
          const latestSig = contentSignature(latest);

          if (mergedSig !== latestSig) {
            lastRemoteSigRef.current = mergedSig;
            prevRoundRef.current = merged;
            onMergeRef.current(merged);
          } else if (!hadNewerLocal) {
            lastRemoteSigRef.current = latestSig;
          }

          if (hadNewerLocal || queuedPushRef.current) {
            dirtyRef.current = true;
            continue;
          }
          dirtyRef.current = false;
          if (merged.status === 'finished') {
            stoppedRef.current = true;
            clearPollTimer();
          } else {
            schedulePollRef.current(POLL_INTERVAL_MS);
          }
          return;
        }

        if (res.status !== 'offline') {
          dirtyRef.current = false;
          queuedPushRef.current = false;
          stoppedRef.current = true;
          clearPollTimer();
          setStatus('expired');
          return;
        }

        dirtyRef.current = true;
        failCountRef.current += 1;
        setStatus('offline');
        schedulePollRef.current(nextDelayMs(failCountRef.current, res.rateLimited, res.retryAfterMs));
        return;
      }
    } finally {
      pushingRef.current = false;
    }
  }, [clearPollTimer]);

  const poll = useCallback(async () => {
    const cur = roundRef.current;
    if (!cur.live?.code || pushingRef.current || stoppedRef.current) return;
    if (dirtyRef.current) {
      await push();
      return;
    }
    if (cur.status === 'finished') {
      stoppedRef.current = true;
      clearPollTimer();
      return;
    }
    if (statusRef.current !== 'synced') setStatus('syncing');

    const pollSeq = editSeqRef.current;
    const res = await fetchLiveRoom(cur.live.code, versionRef.current);
    if (stoppedRef.current || roundRef.current.live?.code !== cur.live.code) return;
    if (res.status === 'ok') {
      failCountRef.current = 0;
      versionRef.current = res.room.version;
      setStatus('synced');
      setLastSyncedAt(Date.now());

      const latest = roundRef.current;
      const hadNewerLocal = editSeqRef.current !== pollSeq || dirtyRef.current;
      const merged = applyRemoteRoom(latest, res.room, hadNewerLocal, metaTsRef.current);
      metaTsRef.current = mergeSectionTimestamps(metaTsRef.current, res.room.metaTs);
      const mergedSig = contentSignature(merged);
      const latestSig = contentSignature(latest);

      if (mergedSig !== latestSig) {
        lastRemoteSigRef.current = mergedSig;
        prevRoundRef.current = merged;
        onMergeRef.current(merged);
      }
      if (merged.status === 'finished' && !dirtyRef.current) {
        stoppedRef.current = true;
        clearPollTimer();
      } else {
        schedulePollRef.current(POLL_INTERVAL_MS);
      }
    } else if (res.status === 'unchanged') {
      failCountRef.current = 0;
      setStatus('synced');
      setLastSyncedAt(Date.now());
      schedulePollRef.current(POLL_INTERVAL_MS);
    } else if (res.status !== 'offline') {
      stoppedRef.current = true;
      clearPollTimer();
      setStatus('expired');
    } else {
      failCountRef.current += 1;
      setStatus('offline');
      schedulePollRef.current(nextDelayMs(failCountRef.current, res.rateLimited, res.retryAfterMs));
    }
  }, [clearPollTimer, push]);

  // Debounced push on local content edits only (never on remote merges or clock-only bumps)
  useEffect(() => {
    if (!active) return;
    if (contentSig === lastRemoteSigRef.current) {
      prevRoundRef.current = round;
      return;
    }
    metaTsRef.current = stampSectionDiff(prevRoundRef.current, round, metaTsRef.current);
    prevRoundRef.current = round;
    editSeqRef.current += 1;
    dirtyRef.current = true;
    const t = setTimeout(() => {
      void push();
    }, PUSH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [active, contentSig, push, round]);

  // Periodic poll with backoff + immediate sync on mount, reconnect, or tab visibility restore
  useEffect(() => {
    if (!active) return;
    stoppedRef.current = false;
    let disposed = false;

    const schedule = (delayMs: number) => {
      if (disposed || stoppedRef.current) return;
      clearPollTimer();
      pollTimerRef.current = setTimeout(() => {
        if (disposed || stoppedRef.current) return;
        if (document.visibilityState === 'visible') {
          void poll();
        } else {
          schedule(POLL_INTERVAL_MS);
        }
      }, delayMs);
    };
    schedulePollRef.current = schedule;

    schedule(POLL_INTERVAL_MS);

    const onOnline = () => {
      if (stoppedRef.current) return;
      failCountRef.current = 0;
      if (dirtyRef.current) void push();
      else if (document.visibilityState === 'visible') void poll();
    };
    const onVisible = () => {
      if (stoppedRef.current) return;
      if (document.visibilityState === 'visible') {
        failCountRef.current = 0;
        void poll();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      clearPollTimer();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, code, clearPollTimer, poll, push]);

  return {
    status: active ? status : 'idle',
    lastSyncedAt,
    syncNow: () => {
      failCountRef.current = 0;
      void push();
    },
  };
}
