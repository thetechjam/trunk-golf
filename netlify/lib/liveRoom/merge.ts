import type { LiveRoomRecord, ScoreTimestamps } from './types';

type ScoresMap = Record<number, Record<string, number | null>>;
type PickupsMap = Record<number, string[]>;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Strips private live-room credentials before storing or serving a round. */
export function sanitizeRoundForRoom(raw: Record<string, unknown>): Record<string, unknown> {
  const { live: _strip, ...rest } = raw;
  return rest;
}

/**
 * Conflict-free Last-Write-Wins merge for a multi-cart golf round.
 *
 * Score cells merge independently by `(holeNumber, playerId)` timestamp so
 * Cart 1 and Cart 2 can enter different players' scores offline in a cell dead
 * zone and sync cleanly when signal returns without overwriting each other.
 */
export function mergeLiveState(
  current: LiveRoomRecord,
  incomingRaw: Record<string, unknown>,
  incomingTs: ScoreTimestamps,
  now: number,
  ttlMs: number
): LiveRoomRecord {
  const incoming = sanitizeRoundForRoom(incomingRaw);
  const curRound = current.round;

  const curScores: ScoresMap = isObj(curRound.scores) ? (curRound.scores as ScoresMap) : {};
  const incScores: ScoresMap = isObj(incoming.scores) ? (incoming.scores as ScoresMap) : {};
  const curPickups: PickupsMap = isObj(curRound.pickups) ? (curRound.pickups as PickupsMap) : {};
  const incPickups: PickupsMap = isObj(incoming.pickups) ? (incoming.pickups as PickupsMap) : {};

  const mergedScores: ScoresMap = {};
  const mergedTs: ScoreTimestamps = {};
  const mergedPickups: PickupsMap = {};

  const allHoles = new Set<number>([
    ...Object.keys(curScores).map(Number),
    ...Object.keys(incScores).map(Number),
    ...Object.keys(current.scoreTs).map(Number),
    ...Object.keys(incomingTs).map(Number),
  ]);

  for (const hole of allHoles) {
    if (!Number.isInteger(hole)) continue;
    const cHole = isObj(curScores[hole]) ? curScores[hole] : {};
    const iHole = isObj(incScores[hole]) ? incScores[hole] : {};
    const cTsHole = isObj(current.scoreTs[hole]) ? current.scoreTs[hole] : {};
    const iTsHole = isObj(incomingTs[hole]) ? incomingTs[hole] : {};
    const cPickSet = new Set(Array.isArray(curPickups[hole]) ? curPickups[hole] : []);
    const iPickSet = new Set(Array.isArray(incPickups[hole]) ? incPickups[hole] : []);

    const allPlayers = new Set<string>([
      ...Object.keys(cHole),
      ...Object.keys(iHole),
      ...Object.keys(cTsHole),
      ...Object.keys(iTsHole),
    ]);

    const outHole: Record<string, number | null> = {};
    const outTsHole: Record<string, number> = {};
    const outPickHole: string[] = [];

    for (const pid of allPlayers) {
      const ct = typeof cTsHole[pid] === 'number' ? cTsHole[pid] : 0;
      const it = typeof iTsHole[pid] === 'number' ? iTsHole[pid] : 0;
      const hasCur = pid in cHole;
      const hasInc = pid in iHole;

      // Pick whichever side has the newer timestamp; when timestamps tie,
      // prefer a concrete value over null/absent so offline edits aren't lost.
      const takeIncoming =
        hasInc &&
        (!hasCur ||
          it > ct ||
          (it === ct && iHole[pid] != null && cHole[pid] == null));

      if (takeIncoming) {
        outHole[pid] = iHole[pid];
        outTsHole[pid] = Math.max(it, ct);
        if (iPickSet.has(pid)) outPickHole.push(pid);
      } else if (hasCur) {
        outHole[pid] = cHole[pid];
        outTsHole[pid] = ct;
        if (cPickSet.has(pid)) outPickHole.push(pid);
      }
    }

    if (Object.keys(outHole).length) mergedScores[hole] = outHole;
    if (Object.keys(outTsHole).length) mergedTs[hole] = outTsHole;
    if (outPickHole.length) mergedPickups[hole] = outPickHole;
  }

  const curUpdated = typeof curRound.updatedAt === 'number' ? curRound.updatedAt : 0;
  const incUpdated = typeof incoming.updatedAt === 'number' ? incoming.updatedAt : 0;
  const baseRound = incUpdated >= curUpdated ? { ...curRound, ...incoming } : { ...curRound };

  const mergedRound: Record<string, unknown> = {
    ...baseRound,
    scores: mergedScores,
    updatedAt: Math.max(curUpdated, incUpdated, now),
  };
  if (Object.keys(mergedPickups).length) mergedRound.pickups = mergedPickups;
  else delete mergedRound.pickups;

  return {
    ...current,
    version: current.version + 1,
    updatedAt: now,
    expiresAt: now + ttlMs,
    round: mergedRound,
    scoreTs: mergedTs,
  };
}
