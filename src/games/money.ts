import type { Round, Hole } from '../types';
import { computeSettlement, type Settlement } from './settlement';

/**
 * Highest hole number where every player has a score, or null when no hole is
 * complete. Gates which hole may display a money swing.
 */
export function lastCompletedHole(round: Round): number | null {
  let last: number | null = null;
  for (const h of round.holes) {
    const complete = round.players.every((p) => round.scores[h.number]?.[p.id] != null);
    if (complete) last = h.number;
  }
  return last;
}

/**
 * Per-player money delta attributable to one hole: the settlement as-is minus
 * the settlement with that hole's scores removed.
 *
 * Only exact for the most recently completed hole. Removing an earlier hole
 * changes skins carry-over on every hole after it, which makes the delta a
 * counterfactual ("what if this hole had never been played") rather than that
 * hole's value. Callers MUST gate on `lastCompletedHole`.
 */
export function holeSwing(
  round: Round,
  holeNumber: number,
  precomputed?: Settlement
): Record<string, number> {
  const withHole = (precomputed ?? computeSettlement(round)).totals;
  const scores = { ...round.scores };
  delete scores[holeNumber];
  // The hole's junk and pick-ups go with its scores: a sandie claimed on the
  // hole just finished is part of its swing, and was the whole swing when
  // junk was the only money that moved.
  const junk = round.junk && { ...round.junk };
  if (junk) delete junk[holeNumber];
  const bbb = round.bbb && { ...round.bbb };
  if (bbb) delete bbb[holeNumber];
  const pickups = round.pickups && { ...round.pickups };
  if (pickups) delete pickups[holeNumber];
  const withoutHole = computeSettlement({ ...round, scores, junk, bbb, pickups }).totals;

  const swing: Record<string, number> = {};
  for (const p of round.players) {
    const delta = (withHole[p.id] ?? 0) - (withoutHole[p.id] ?? 0);
    swing[p.id] = Math.round(delta * 100) / 100;
  }
  return swing;
}

/**
 * Hole-by-hole cumulative money trajectory across the round, plus the biggest
 * single-hole turning point. Computes exact settlement on holes 1..n so
 * carried skins and presses land on the hole they actually moved money.
 */
export interface MoneyTrajectoryPoint {
  hole: number;
  totals: Record<string, number>;
  deltas: Record<string, number>;
}

export interface MoneyTrajectory {
  points: MoneyTrajectoryPoint[];
  turningPoint: { hole: number; playerId: string; delta: number } | null;
  maxAbs: number;
}

export function moneyTrajectory(round: Round): MoneyTrajectory {
  if (round.options.league || !computeSettlement(round).active) {
    return { points: [], turningPoint: null, maxAbs: 0 };
  }

  const last = lastCompletedHole(round);
  if (last == null) return { points: [], turningPoint: null, maxAbs: 0 };

  const points: MoneyTrajectoryPoint[] = [];
  let prev: Record<string, number> = {};
  let turningPoint: { hole: number; playerId: string; delta: number } | null = null;
  let maxAbs = 0;

  for (const h of round.holes) {
    if (h.number > last) break;
    const upTo = round.holes.filter((x) => x.number <= h.number).map((x) => x.number);
    const onHoles = <T,>(byHole: Record<number, T> | undefined) =>
      byHole && Object.fromEntries(Object.entries(byHole).filter(([n]) => upTo.includes(Number(n))));

    const totals = computeSettlement({
      ...round,
      scores: onHoles(round.scores) as Round['scores'],
      junk: onHoles(round.junk),
      bbb: onHoles(round.bbb),
      pickups: onHoles(round.pickups),
    }).totals;

    const deltas: Record<string, number> = {};
    for (const p of round.players) {
      const cur = Math.round((totals[p.id] ?? 0) * 100) / 100;
      const d = Math.round((cur - (prev[p.id] ?? 0)) * 100) / 100;
      deltas[p.id] = d;
      if (Math.abs(cur) > maxAbs) maxAbs = Math.abs(cur);
      if (d > 0 && (!turningPoint || d > turningPoint.delta)) {
        turningPoint = { hole: h.number, playerId: p.id, delta: d };
      }
    }

    points.push({ hole: h.number, totals, deltas });
    prev = totals;
  }

  return { points, turningPoint, maxAbs };
}

/**
 * The swing to show in the Hole tab's ticker slot for `hole`, or null when it
 * shouldn't be shown there and the running-total ticker should render instead.
 *
 * This is the single copy of the swing's correctness gate — never league
 * play, only while stakes are active, only for the most recently completed
 * hole (see `holeSwing`'s doc comment for why), and only when it actually
 * moved money. Callers must not re-implement this gate themselves.
 */
export function visibleSwing(
  round: Round,
  hole: Hole,
  precomputed?: Settlement
): Record<string, number> | null {
  if (round.options.league) return null;
  if (lastCompletedHole(round) !== hole.number) return null;
  const settlement = precomputed ?? computeSettlement(round);
  if (!settlement.active) return null;
  const s = holeSwing(round, hole.number, settlement);
  return Object.values(s).some((v) => v !== 0) ? s : null;
}
