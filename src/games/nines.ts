import type { Round, GameResult, GameStanding } from '../types';
import { holeScore } from './handicap';
import { netFor } from './scoring';
import { rankStandings } from './util';
import { countedMoney, zeroNet, type MoneyFn } from './moneyModels';

/**
 * Nine Point ("Nines" / 5-3-1): the classic three-player money game.
 *
 * Nine points are divided on every completed hole — 5 for low score, 3 for
 * second, 1 for third. Ties split the tied spots evenly, always summing to 9:
 *   - all distinct:     5 / 3 / 1
 *   - tie for first:    4 / 4 / 1
 *   - tie for second:   5 / 2 / 2
 *   - three-way tie:    3 / 3 / 3
 */
export function ninesHolePoints(
  scores: readonly [number, number, number]
): [number, number, number] {
  const order = [0, 1, 2].sort((a, b) => scores[a] - scores[b]);
  const [i0, i1, i2] = order;
  const s0 = scores[i0];
  const s1 = scores[i1];
  const s2 = scores[i2];

  const out: [number, number, number] = [0, 0, 0];
  if (s0 === s2) {
    out[i0] = 3;
    out[i1] = 3;
    out[i2] = 3;
  } else if (s0 === s1) {
    out[i0] = 4;
    out[i1] = 4;
    out[i2] = 1;
  } else if (s1 === s2) {
    out[i0] = 5;
    out[i1] = 2;
    out[i2] = 2;
  } else {
    out[i0] = 5;
    out[i1] = 3;
    out[i2] = 1;
  }
  return out;
}

export function computeNines(round: Round): GameResult {
  const useNet = netFor(round, 'nines');
  const title = useNet ? 'Nine Point (Net)' : 'Nine Point';

  if (round.players.length !== 3) {
    const standings: GameStanding[] = round.players.map((p) => ({
      playerId: p.id,
      label: p.name,
      detail: '0 pts',
      value: 0,
      rank: 1,
      isLeader: false,
    }));
    return {
      gameType: 'nines',
      title,
      status: 'Nine Point is a 3-player game',
      standings,
      note: 'Nine Point splits 9 points among 3 players on each hole.',
    };
  }

  const pts: Record<string, number> = {};
  round.players.forEach((p) => (pts[p.id] = 0));

  let completed = 0;
  for (const h of round.holes) {
    const s0 = holeScore(round, round.players[0].id, h, useNet, 'nines');
    const s1 = holeScore(round, round.players[1].id, h, useNet, 'nines');
    const s2 = holeScore(round, round.players[2].id, h, useNet, 'nines');
    if (s0 == null || s1 == null || s2 == null) continue;
    const [p0, p1, p2] = ninesHolePoints([s0, s1, s2]);
    pts[round.players[0].id] += p0;
    pts[round.players[1].id] += p1;
    pts[round.players[2].id] += p2;
    completed += 1;
  }

  const standings: GameStanding[] = round.players.map((p) => ({
    playerId: p.id,
    label: p.name,
    detail: `${pts[p.id]} ${pts[p.id] === 1 ? 'pt' : 'pts'}`,
    value: pts[p.id],
    rank: 0,
    isLeader: false,
  }));

  const sorted = rankStandings(standings, false);
  const leaders = sorted.filter((s) => s.isLeader);
  let status: string;
  if (completed === 0) {
    status = 'No holes completed';
  } else if (leaders.length === 1) {
    status = `${leaders[0].label} leads · ${leaders[0].detail}`;
  } else {
    status = `Tied at ${leaders[0].detail}`;
  }

  return {
    gameType: 'nines',
    title,
    status,
    standings: sorted,
  };
}

/**
 * Each point difference is worth the stake against each rival (field-difference
 * model, same as Stableford and Wolf). Moves nothing unless exactly 3 players.
 */
export const ninesMoney: MoneyFn = (round, stake) => {
  if (round.players.length !== 3) return zeroNet(round);
  return countedMoney(computeNines)(round, stake);
};
