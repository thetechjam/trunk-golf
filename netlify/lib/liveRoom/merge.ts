import { scoreClocks, sectionClocks } from './validate';
import type { LiveRoomRecord, ScoreTimestamps, SectionTimestamps } from './types';

export const MAX_FUTURE_SKEW_MS = 60_000;

type ScoresMap = Record<number, Record<string, number | null>>;
type PickupsMap = Record<number, string[]>;
type WolfMap = Record<number, { wolfPlayerId?: string; choice?: unknown }>;
type JunkMap = Record<number, Record<string, string[]>>;
type BbbMap = Record<number, Record<string, string>>;
type ShotsMap = Record<number, Record<string, number[]>>;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Strips private live-room credentials before storing or serving a round. */
export function sanitizeRoundForRoom(raw: Record<string, unknown>): Record<string, unknown> {
  const { live: _strip, sample: _sample, adminToken: _token, ...rest } = raw;
  if (isObj(rest.event)) {
    const { adminToken: _admin, ...event } = rest.event;
    rest.event = event;
  }
  return rest;
}

function mergeWolf(
  curWolf: WolfMap,
  incWolf: WolfMap,
  curTsMap: Record<number, number>,
  incTsMap: Record<number, number>,
  preferIncoming: boolean
): { wolf: WolfMap; ts: Record<number, number> } {
  const holes = new Set<number>([
    ...Object.keys(curWolf).map(Number),
    ...Object.keys(incWolf).map(Number),
    ...Object.keys(curTsMap).map(Number),
    ...Object.keys(incTsMap).map(Number),
  ]);
  const wolf: WolfMap = {};
  const ts: Record<number, number> = {};

  for (const h of holes) {
    if (!Number.isInteger(h)) continue;
    const cVal = isObj(curWolf[h]) ? curWolf[h] : undefined;
    const iVal = isObj(incWolf[h]) ? incWolf[h] : undefined;
    const ct = typeof curTsMap[h] === 'number' ? curTsMap[h] : 0;
    const it = typeof incTsMap[h] === 'number' ? incTsMap[h] : 0;

    let takeInc: boolean;
    if (it !== ct) {
      takeInc = it > ct;
    } else if (iVal && !cVal) {
      takeInc = true;
    } else if (cVal && !iVal) {
      takeInc = false;
    } else if (cVal && iVal) {
      const cHasChoice = cVal.choice != null;
      const iHasChoice = iVal.choice != null;
      if (iHasChoice !== cHasChoice) takeInc = iHasChoice;
      else takeInc = preferIncoming;
    } else {
      takeInc = false;
    }

    const chosen = takeInc ? iVal : cVal;
    if (chosen) wolf[h] = chosen;
    const maxTs = Math.max(ct, it);
    if (maxTs > 0) ts[h] = maxTs;
  }
  return { wolf, ts };
}

function mergePerHoleKey<T>(
  curMap: Record<number, Record<string, T>>,
  incMap: Record<number, Record<string, T>>,
  curTsMap: Record<number, Record<string, number>>,
  incTsMap: Record<number, Record<string, number>>,
  isPresent: (v: unknown) => v is T,
  preferIncoming: boolean
): { data: Record<number, Record<string, T>>; ts: Record<number, Record<string, number>> } {
  const holes = new Set<number>([
    ...Object.keys(curMap).map(Number),
    ...Object.keys(incMap).map(Number),
    ...Object.keys(curTsMap).map(Number),
    ...Object.keys(incTsMap).map(Number),
  ]);
  const data: Record<number, Record<string, T>> = {};
  const ts: Record<number, Record<string, number>> = {};

  for (const h of holes) {
    if (!Number.isInteger(h)) continue;
    const cHole = isObj(curMap[h]) ? curMap[h] : {};
    const iHole = isObj(incMap[h]) ? incMap[h] : {};
    const cTsHole = isObj(curTsMap[h]) ? curTsMap[h] : {};
    const iTsHole = isObj(incTsMap[h]) ? incTsMap[h] : {};

    const keys = new Set<string>([
      ...Object.keys(cHole),
      ...Object.keys(iHole),
      ...Object.keys(cTsHole),
      ...Object.keys(iTsHole),
    ]);
    const outHole: Record<string, T> = {};
    const outTsHole: Record<string, number> = {};

    for (const k of keys) {
      const cVal = isPresent(cHole[k]) ? cHole[k] : undefined;
      const iVal = isPresent(iHole[k]) ? iHole[k] : undefined;
      const ct = typeof cTsHole[k] === 'number' ? cTsHole[k] : 0;
      const it = typeof iTsHole[k] === 'number' ? iTsHole[k] : 0;

      let takeInc: boolean;
      if (it !== ct) {
        takeInc = it > ct;
      } else if (iVal !== undefined && cVal === undefined) {
        takeInc = true;
      } else if (cVal !== undefined && iVal === undefined) {
        takeInc = false;
      } else {
        takeInc = preferIncoming;
      }

      const chosen = takeInc ? iVal : cVal;
      if (chosen !== undefined) outHole[k] = chosen;
      const maxTs = Math.max(ct, it);
      if (maxTs > 0) outTsHole[k] = maxTs;
    }

    if (Object.keys(outHole).length) data[h] = outHole;
    if (Object.keys(outTsHole).length) ts[h] = outTsHole;
  }

  return { data, ts };
}

function sanitizePresses(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<number>();
  for (const n of raw) if (typeof n === 'number' && Number.isInteger(n)) set.add(n);
  return [...set].sort((a, b) => a - b);
}

function mergePresses(
  curRaw: unknown,
  incRaw: unknown,
  curTs: number,
  incTs: number
): number[] | undefined {
  const hasCur = Array.isArray(curRaw);
  const hasInc = Array.isArray(incRaw);
  if (!hasCur && !hasInc && curTs === 0 && incTs === 0) return undefined;
  if (incTs !== curTs) {
    const winner = incTs > curTs ? incRaw : curRaw;
    return sanitizePresses(winner);
  }
  if (!hasCur && !hasInc) return undefined;
  return sanitizePresses([...(hasCur ? curRaw : []), ...(hasInc ? incRaw : [])]);
}

/**
 * Conflict-free Last-Write-Wins merge for a multi-cart golf round.
 *
 * Score cells merge independently by `(holeNumber, playerId)` timestamp;
 * side-game state (`wolf` per-hole, `junk` per-(hole, player), `bbb`
 * per-(hole, award), `shots` per-(hole, team), and `presses` via LWW with
 * set-union tiebreak) merges granularly so score edits on one cart never
 * overwrite concurrent side-game edits on another cart.
 */
export function mergeLiveState(
  current: LiveRoomRecord,
  incomingRaw: Record<string, unknown>,
  rawScoreTs: unknown,
  now: number,
  ttlMs: number,
  rawMetaTs: unknown = {}
): LiveRoomRecord {
  const incoming = sanitizeRoundForRoom(incomingRaw);
  const ceiling = now + MAX_FUTURE_SKEW_MS;
  const curRound = sanitizeRoundForRoom(current.round);
  const curMetaTs = sectionClocks(current.metaTs, ceiling);
  const curTs = scoreClocks(current.scoreTs, ceiling);
  const incomingTs = scoreClocks(rawScoreTs, ceiling);
  const incomingMetaTs = sectionClocks(rawMetaTs, ceiling);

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
    ...Object.keys(curTs).map(Number),
    ...Object.keys(incomingTs).map(Number),
  ]);

  for (const hole of allHoles) {
    if (!Number.isInteger(hole)) continue;
    const cHole = isObj(curScores[hole]) ? curScores[hole] : {};
    const iHole = isObj(incScores[hole]) ? incScores[hole] : {};
    const cTsHole = isObj(curTs[hole]) ? curTs[hole] : {};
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
      const hasCur = Object.hasOwn(cHole, pid);
      const hasInc = Object.hasOwn(iHole, pid);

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

  const curUpdated = typeof curRound.updatedAt === 'number' ? Math.min(curRound.updatedAt, ceiling) : 0;
  const incUpdated = typeof incoming.updatedAt === 'number' ? Math.min(incoming.updatedAt, ceiling) : 0;
  const preferIncoming = incUpdated >= curUpdated;

  const curMetaClock = curMetaTs.meta ?? 0;
  const incMetaClock = incomingMetaTs.meta ?? 0;
  const useIncBase =
    curMetaClock || incMetaClock ? incMetaClock >= curMetaClock : preferIncoming;
  const baseRound = useIncBase ? { ...curRound, ...incoming } : { ...curRound };

  // Granular side-game merges
  const wolfMerged = mergeWolf(
    isObj(curRound.wolf) ? (curRound.wolf as WolfMap) : {},
    isObj(incoming.wolf) ? (incoming.wolf as WolfMap) : {},
    curMetaTs.wolf ?? {},
    incomingMetaTs.wolf ?? {},
    preferIncoming
  );

  const junkMerged = mergePerHoleKey<string[]>(
    isObj(curRound.junk) ? (curRound.junk as JunkMap) : {},
    isObj(incoming.junk) ? (incoming.junk as JunkMap) : {},
    curMetaTs.junk ?? {},
    incomingMetaTs.junk ?? {},
    (v): v is string[] => Array.isArray(v) && v.length > 0,
    preferIncoming
  );

  const bbbMerged = mergePerHoleKey<string>(
    isObj(curRound.bbb) ? (curRound.bbb as BbbMap) : {},
    isObj(incoming.bbb) ? (incoming.bbb as BbbMap) : {},
    curMetaTs.bbb ?? {},
    incomingMetaTs.bbb ?? {},
    (v): v is string => typeof v === 'string' && v.length > 0,
    preferIncoming
  );

  const shotsMerged = mergePerHoleKey<number[]>(
    isObj(curRound.shots) ? (curRound.shots as ShotsMap) : {},
    isObj(incoming.shots) ? (incoming.shots as ShotsMap) : {},
    curMetaTs.shots ?? {},
    incomingMetaTs.shots ?? {},
    (v): v is number[] => Array.isArray(v) && v.length > 0,
    preferIncoming
  );

  const curPressTs = curMetaTs.presses ?? 0;
  const incPressTs = incomingMetaTs.presses ?? 0;
  const mergedPresses = mergePresses(curRound.presses, incoming.presses, curPressTs, incPressTs);

  // Status: respect explicit status timestamps when present, otherwise 'finished' sticks.
  const curStatusTs = curMetaTs.status ?? 0;
  const incStatusTs = incomingMetaTs.status ?? 0;
  let mergedStatus = baseRound.status;
  if (curStatusTs || incStatusTs) {
    mergedStatus = incStatusTs >= curStatusTs ? incoming.status ?? curRound.status : curRound.status;
  } else if (curRound.status === 'finished' || incoming.status === 'finished') {
    mergedStatus = 'finished';
  }

  const mergedRound: Record<string, unknown> = {
    ...baseRound,
    id: curRound.id,
    scores: mergedScores,
    wolf: wolfMerged.wolf,
    status: mergedStatus,
    updatedAt: Math.max(curUpdated, incUpdated, now),
  };
  if (Object.keys(mergedPickups).length) mergedRound.pickups = mergedPickups;
  else delete mergedRound.pickups;
  if (Object.keys(junkMerged.data).length) mergedRound.junk = junkMerged.data;
  else delete mergedRound.junk;
  if (Object.keys(bbbMerged.data).length) mergedRound.bbb = bbbMerged.data;
  else delete mergedRound.bbb;
  if (Object.keys(shotsMerged.data).length) mergedRound.shots = shotsMerged.data;
  else delete mergedRound.shots;
  if (mergedPresses !== undefined) mergedRound.presses = mergedPresses;
  else delete mergedRound.presses;

  const mergedMetaTs: SectionTimestamps = {};
  if (Object.keys(wolfMerged.ts).length) mergedMetaTs.wolf = wolfMerged.ts;
  if (Object.keys(junkMerged.ts).length) mergedMetaTs.junk = junkMerged.ts;
  if (Object.keys(bbbMerged.ts).length) mergedMetaTs.bbb = bbbMerged.ts;
  if (Object.keys(shotsMerged.ts).length) mergedMetaTs.shots = shotsMerged.ts;
  const maxPressTs = Math.max(curPressTs, incPressTs);
  if (maxPressTs > 0) mergedMetaTs.presses = maxPressTs;
  const maxStatusTs = Math.max(curStatusTs, incStatusTs);
  if (maxStatusTs > 0) mergedMetaTs.status = maxStatusTs;
  const maxMetaClock = Math.max(curMetaClock, incMetaClock);
  if (maxMetaClock > 0) mergedMetaTs.meta = maxMetaClock;

  return {
    ...current,
    version: current.version + 1,
    updatedAt: now,
    expiresAt: now + ttlMs,
    round: mergedRound,
    scoreTs: mergedTs,
    metaTs: sectionClocks(mergedMetaTs, ceiling),
  };
}
