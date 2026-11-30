import type { Player } from '../types';
import type { Assign } from '../components/TeamPicker';

const effectiveHandicap = (p: Player): number => p.handicap ?? p.index ?? 0;

const assignOf = (assign: Assign, id: string, i: number): 'A' | 'B' | '-' =>
  assign[id] ?? (i < 2 ? 'A' : i < 4 ? 'B' : '-');

/**
 * True when there are at least 4 players and at least two carry differing
 * handicaps/indexes so auto-balancing teams by handicap is meaningful.
 */
export function canAutoBalance(players: readonly Player[]): boolean {
  if (players.length < 4) return false;
  const hcps = players.map(effectiveHandicap);
  return Math.max(...hcps) !== Math.min(...hcps);
}

/**
 * Builds a balanced 2v2 assignment by pairing the lowest and highest handicaps
 * on Team A against the middle two on Team B (minimizing the combined team
 * handicap gap). When more than 4 players are in the group, balances the four
 * currently assigned to Team A/B (or the first four) and leaves the rest Out.
 */
export function balancedAssign(players: readonly Player[], current: Assign = {}): Assign {
  const active = players.filter((p, i) => assignOf(current, p.id, i) !== '-');
  const pool = active.length === 4 ? active : players.slice(0, 4);
  const sorted = [...pool].sort((a, b) => effectiveHandicap(a) - effectiveHandicap(b));

  const next: Assign = {};
  for (const p of players) next[p.id] = '-';
  if (sorted.length === 4) {
    next[sorted[0].id] = 'A';
    next[sorted[3].id] = 'A';
    next[sorted[1].id] = 'B';
    next[sorted[2].id] = 'B';
  }
  return next;
}
