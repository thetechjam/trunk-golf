import { useCallback, useEffect, useRef, useState } from 'react';
import type { Round } from './types';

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
}

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'expired';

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
 * Conflict-free client-side LWW merge of a remote room snapshot into the latest
 * local round. Local score/pickup cells whose timestamps are equal to or newer
 * than the remote snapshot are never overwritten — even if tapped while a push
 * or poll was in flight.
 */
export function applyRemoteRoom(
  local: Round,
  remote: PublicLiveRoom,
  preferLocalMeta = false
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
      const hasLocal = pid in lHole;
      const hasRemote = pid in rHole;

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

  const useRemoteBase = !preferLocalMeta && (remote.round.updatedAt ?? 0) > (local.updatedAt ?? 0);
  const base: Round = useRemoteBase ? { ...local, ...remote.round } : { ...local };

  const out: Round = {
    ...base,
    scores: mergedScores,
    live: {
      code: remote.code,
      ...(local.live?.token ? { token: local.live.token } : {}),
      scoreTs: mergedTs,
    },
  };
  if (Object.keys(mergedPickups).length) out.pickups = mergedPickups;
  else delete out.pickups;

  return out;
}

export async function createLiveRoom(
  round: Round
): Promise<
  | { ok: true; code: string; writeToken: string; version: number; expiresAt: number }
  | { ok: false; error: string }
> {
  try {
    const scoreTs = round.live?.scoreTs ?? initialScoreTimestamps(round);
    const res = await fetch('/api/live-room', {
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
  | { status: 'offline' };

export async function fetchLiveRoom(code: string, since?: number): Promise<FetchRoomResult> {
  try {
    const qs = since != null ? `?since=${since}` : '';
    const res = await fetch(`/api/live-room/${encodeURIComponent(code)}${qs}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (res.status === 204) return { status: 'unchanged' };
    if (res.status === 404 || res.status === 400) return { status: 'expired' };
    if (!res.ok) return { status: 'offline' };
    const room = (await res.json()) as PublicLiveRoom;
    return { status: 'ok', room };
  } catch {
    return { status: 'offline' };
  }
}

export type PushRoomResult =
  | { status: 'ok'; room: PublicLiveRoom }
  | { status: 'expired' }
  | { status: 'offline' };

export async function pushLiveRoom(round: Round): Promise<PushRoomResult> {
  const code = round.live?.code;
  const token = round.live?.token;
  if (!code || !token) return { status: 'expired' };
  try {
    const res = await fetch(`/api/live-room/${encodeURIComponent(code)}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-live-token': token,
      },
      body: JSON.stringify({
        round: payloadRound(round),
        scoreTs: round.live?.scoreTs ?? {},
      }),
    });
    if (res.status === 404 || res.status === 403) return { status: 'expired' };
    if (!res.ok) return { status: 'offline' };
    const room = (await res.json()) as PublicLiveRoom;
    return { status: 'ok', room };
  } catch {
    return { status: 'offline' };
  }
}

export async function endLiveRoom(code: string, token: string): Promise<void> {
  try {
    await fetch(`/api/live-room/${encodeURIComponent(code)}`, {
      method: 'DELETE',
      headers: { 'x-live-token': token },
    });
  } catch {
    // Best-effort cleanup; rooms expire after 24h anyway.
  }
}

const PUSH_DEBOUNCE_MS = 650;
const POLL_INTERVAL_MS = 5000;

/**
 * Offline-first live sync hook for Play screen.
 * Serializes pushes, merges incoming room updates against the latest local state
 * via per-cell LWW timestamps (so rapid taps are never dropped or overwritten),
 * queues automatically if signal drops, and polls every 5s while visible.
 */
export function useLiveSync(
  round: Round,
  onRemoteMerge: (merged: Round) => void
): {
  status: SyncStatus;
  lastSyncedAt: number | null;
  syncNow: () => void;
} {
  const code = round.live?.code;
  const token = round.live?.token;
  const active = Boolean(code && token);

  const [status, setStatus] = useState<SyncStatus>(active ? 'synced' : 'idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const roundRef = useRef(round);
  const onMergeRef = useRef(onRemoteMerge);
  useEffect(() => {
    roundRef.current = round;
    onMergeRef.current = onRemoteMerge;
  });

  const versionRef = useRef<number | undefined>(undefined);
  const dirtyRef = useRef(false);
  const pushingRef = useRef(false);
  const queuedPushRef = useRef(false);
  const editSeqRef = useRef(0);
  const contentSig = contentSignature(round);
  const lastRemoteSigRef = useRef<string>(contentSig);

  const push = useCallback(async () => {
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

        const res = await pushLiveRoom(cur);

        if (res.status === 'ok') {
          versionRef.current = res.room.version;
          setStatus((prev) => (prev === 'synced' ? prev : 'synced'));
          setLastSyncedAt((prev) => prev ?? Date.now());

          // Always merge against the LATEST local round so taps entered while
          // this PUT was in flight are never overwritten.
          const latest = roundRef.current;
          const hadNewerLocal = editSeqRef.current !== pushedSeq;
          const merged = applyRemoteRoom(latest, res.room, hadNewerLocal);
          const mergedSig = contentSignature(merged);
          const latestSig = contentSignature(latest);

          if (mergedSig !== latestSig) {
            lastRemoteSigRef.current = mergedSig;
            onMergeRef.current(merged);
          } else if (!hadNewerLocal) {
            lastRemoteSigRef.current = latestSig;
          }

          if (hadNewerLocal || queuedPushRef.current) {
            dirtyRef.current = true;
            continue;
          }
          dirtyRef.current = false;
          return;
        }

        if (res.status === 'expired') {
          dirtyRef.current = false;
          queuedPushRef.current = false;
          setStatus('expired');
          return;
        }

        dirtyRef.current = true;
        setStatus('offline');
        return;
      }
    } finally {
      pushingRef.current = false;
    }
  }, []);

  const poll = useCallback(async () => {
    const cur = roundRef.current;
    if (!cur.live?.code || pushingRef.current) return;
    if (dirtyRef.current) {
      await push();
      return;
    }
    const pollSeq = editSeqRef.current;
    const res = await fetchLiveRoom(cur.live.code, versionRef.current);
    if (res.status === 'ok') {
      versionRef.current = res.room.version;
      setStatus((prev) => (prev === 'synced' ? prev : 'synced'));
      setLastSyncedAt((prev) => prev ?? Date.now());

      const latest = roundRef.current;
      const hadNewerLocal = editSeqRef.current !== pollSeq || dirtyRef.current;
      const merged = applyRemoteRoom(latest, res.room, hadNewerLocal);
      const mergedSig = contentSignature(merged);
      const latestSig = contentSignature(latest);

      if (mergedSig !== latestSig) {
        lastRemoteSigRef.current = mergedSig;
        onMergeRef.current(merged);
      }
    } else if (res.status === 'unchanged') {
      setStatus((prev) => (prev === 'synced' ? prev : 'synced'));
    } else if (res.status === 'expired') {
      setStatus('expired');
    } else {
      setStatus('offline');
    }
  }, [push]);

  // Debounced push on local content edits only (never on remote merges or clock-only bumps)
  useEffect(() => {
    if (!active) return;
    if (contentSig === lastRemoteSigRef.current) return;
    editSeqRef.current += 1;
    dirtyRef.current = true;
    const t = setTimeout(() => {
      void push();
    }, PUSH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [active, contentSig, push]);

  // Periodic poll + immediate sync on reconnect / tab visibility restore
  useEffect(() => {
    if (!active) return;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void poll();
    }, POLL_INTERVAL_MS);
    const onOnline = () => void push();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, poll, push]);

  return {
    status: active ? status : 'idle',
    lastSyncedAt,
    syncNow: () => void push(),
  };
}
