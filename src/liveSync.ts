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

/** Parses `#live=CODE` or `#live=CODE&edit=TOKEN` from a URL hash. */
export function liveFromHash(hash: string): LiveHashTarget | null {
  const clean = hash.trim().replace(/^#/, '');
  if (!clean) return null;
  const params = new URLSearchParams(clean);
  const rawCode = params.get('live') ?? params.get('LIVE');
  if (!rawCode) return null;
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9]{6,12}$/.test(code)) return null;
  const rawToken = params.get('edit') ?? params.get('EDIT');
  const token = rawToken?.trim() || undefined;
  return token ? { code, token } : { code };
}

/** Builds a shareable Live Link URL (spectator read-only, or Cart 2 co-score when `token` is set). */
export function liveShareUrl(base: string, code: string, token?: string): string {
  const cleanBase = base.split('#')[0];
  const upper = code.trim().toUpperCase();
  return token ? `${cleanBase}#live=${upper}&edit=${token}` : `${cleanBase}#live=${upper}`;
}

/** Stamps every changed score or pickup cell with `now` for LWW multi-cart merging. */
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
        out[h][pid] = now;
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

/** Merges a remote room snapshot into the local round while preserving local live credentials. */
export function applyRemoteRoom(local: Round, remote: PublicLiveRoom): Round {
  return {
    ...remote.round,
    live: {
      code: remote.code,
      ...(local.live?.token ? { token: local.live.token } : {}),
      scoreTs: remote.scoreTs,
    },
  };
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
 * Debounces local pushes, queues automatically if signal drops, retries when
 * connectivity returns, and polls every 5s while visible so Cart 1 & Cart 2
 * stay in lockstep.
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
  const lastRemoteSigRef = useRef<string>('');
  const mountedSig = JSON.stringify(payloadRound(round));

  const push = useCallback(async () => {
    const cur = roundRef.current;
    if (!cur.live?.code || !cur.live?.token) return;
    setStatus('syncing');
    const res = await pushLiveRoom(cur);
    if (res.status === 'ok') {
      versionRef.current = res.room.version;
      dirtyRef.current = false;
      setStatus('synced');
      setLastSyncedAt(Date.now());
      const merged = applyRemoteRoom(cur, res.room);
      const sig = JSON.stringify(payloadRound(merged));
      lastRemoteSigRef.current = sig;
      if (sig !== JSON.stringify(payloadRound(cur))) {
        onMergeRef.current(merged);
      }
    } else if (res.status === 'expired') {
      dirtyRef.current = false;
      setStatus('expired');
    } else {
      dirtyRef.current = true;
      setStatus('offline');
    }
  }, []);

  const poll = useCallback(async () => {
    const cur = roundRef.current;
    if (!cur.live?.code) return;
    if (dirtyRef.current) {
      await push();
      return;
    }
    const res = await fetchLiveRoom(cur.live.code, versionRef.current);
    if (res.status === 'ok') {
      versionRef.current = res.room.version;
      setStatus('synced');
      setLastSyncedAt(Date.now());
      const merged = applyRemoteRoom(cur, res.room);
      const sig = JSON.stringify(payloadRound(merged));
      lastRemoteSigRef.current = sig;
      if (sig !== JSON.stringify(payloadRound(cur))) {
        onMergeRef.current(merged);
      }
    } else if (res.status === 'unchanged') {
      setStatus('synced');
    } else if (res.status === 'expired') {
      setStatus('expired');
    } else {
      setStatus('offline');
    }
  }, [push]);

  // Debounced push on local edits
  useEffect(() => {
    if (!active) return;
    if (mountedSig === lastRemoteSigRef.current) return;
    dirtyRef.current = true;
    const t = setTimeout(() => {
      void push();
    }, PUSH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [active, mountedSig, push]);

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
