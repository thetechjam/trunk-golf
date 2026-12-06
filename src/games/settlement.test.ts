import { describe, it, expect } from 'vitest';
import {
  allPaid,
  barTabCopyText,
  cashAppUrl,
  computeBarTab,
  computeSettlement,
  formatMoney,
  isPaid,
  paymentCopyText,
  paymentKey,
  paymentNote,
  settleBalances,
  settlesUp,
  isCashRound,
  togglePaid,
  unitFor,
  venmoUrl,
  type Transaction,
} from './settlement';
import { makeRound, player, holes, holes18, scoresFrom, scrambleRound } from './testFixtures';
import type { GameType, Round } from '../types';

/** Sum of all net balances must always be zero (money is conserved). */
function assertZeroSum(totals: Record<string, number>) {
  const sum = Object.values(totals).reduce((a, b) => a + b, 0);
  expect(Math.abs(sum)).toBeLessThan(1e-9);
}

/** Verifies that applying the transaction list zeroes out every balance. */
function assertTransactionsSettle(
  totals: Record<string, number>,
  nameById: Record<string, string>,
  tx: Transaction[]
) {
  // Work in name-space since transactions carry names.
  const bal: Record<string, number> = {};
  for (const [id, v] of Object.entries(totals)) bal[nameById[id]] = v;
  for (const t of tx) {
    bal[t.from] += t.amount; // debtor pays, balance rises toward 0
    bal[t.to] -= t.amount; // creditor receives, balance falls toward 0
  }
  // Sub-cent, not sub-dollar. This was a whole cent of slack, which is exactly
  // the size of the error it was there to catch: three players splitting a $5
  // stake were handed $1.67 each against a $5 debt and this still passed.
  for (const v of Object.values(bal)) expect(Math.abs(v)).toBeLessThan(1e-9);
}

function nameMap(round: Round): Record<string, string> {
  const m: Record<string, string> = {};
  round.players.forEach((p) => (m[p.id] = p.name));
  return m;
}

describe('formatMoney', () => {
  it('formats whole dollars without decimals', () => {
    expect(formatMoney(5)).toBe('$5');
    expect(formatMoney(0)).toBe('$0');
  });
  it('formats fractional dollars with two decimals', () => {
    expect(formatMoney(2.5)).toBe('$2.50');
    expect(formatMoney(10.25)).toBe('$10.25');
  });
  it('renders negatives with a unicode minus', () => {
    expect(formatMoney(-5)).toBe('−$5');
    expect(formatMoney(-2.5)).toBe('−$2.50');
  });
  it('groups thousands, which a season total on Stats reaches', () => {
    expect(formatMoney(1648)).toBe('$1,648');
    expect(formatMoney(-1320)).toBe('−$1,320');
    expect(formatMoney(1234567.5)).toBe('$1,234,567.50');
    expect(formatMoney(999)).toBe('$999');
  });
});

describe('computeSettlement — inactive / no stakes', () => {
  it('is inactive when no games are selected', () => {
    const s = computeSettlement(makeRound());
    expect(s.active).toBe(false);
    expect(s.perGame).toEqual([]);
    expect(s.transactions).toEqual([]);
  });

  it('is inactive when a game is selected but stake is 0', () => {
    const s = computeSettlement(
      makeRound({ games: ['strokePlay'], options: { stakes: { strokePlay: 0 } } })
    );
    expect(s.active).toBe(false);
    expect(s.perGame).toEqual([]);
  });

  it('zeroes totals and emits no transactions when nobody has played', () => {
    const s = computeSettlement(
      makeRound({ games: ['strokePlay'], options: { stakes: { strokePlay: 5 } } })
    );
    assertZeroSum(s.totals);
    expect(s.transactions).toEqual([]);
  });
});

describe('computeSettlement — stroke play payouts', () => {
  it('single winner collects one stake from each of the other players', () => {
    // 3 players, gross totals: Al 72, Bo 75, Cy 78. Al wins low round.
    const hs = holes18();
    const scores = scoresFrom(hs, {
      p1: Array(18).fill(4), // 72
      p2: Array(18).fill(4).map((v, i) => (i === 0 ? 7 : v)), // 75
      p3: Array(18).fill(4).map((v, i) => (i === 0 ? 10 : v)), // 78
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores,
    });
    const s = computeSettlement(round);
    // 2 losers × $5 all go to the single winner.
    expect(s.totals.p1).toBe(10);
    expect(s.totals.p2).toBe(-5);
    expect(s.totals.p3).toBe(-5);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });

  it('splits the pot when two players tie for low round', () => {
    // Al 72, Bo 72, Cy 78. Winners share (1 loser × $5) / 2 winners = $2.50 each.
    const hs = holes18();
    const scores = scoresFrom(hs, {
      p1: Array(18).fill(4),
      p2: Array(18).fill(4),
      p3: Array(18).fill(4).map((v, i) => (i === 0 ? 10 : v)),
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores,
    });
    const s = computeSettlement(round);
    expect(s.totals.p1).toBe(2.5);
    expect(s.totals.p2).toBe(2.5);
    expect(s.totals.p3).toBe(-5);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });

  it('a three-way tie for low round produces zero movement', () => {
    const hs = holes(9);
    const scores = scoresFrom(hs, {
      p1: Array(9).fill(4),
      p2: Array(9).fill(4),
      p3: Array(9).fill(4),
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores,
    });
    const s = computeSettlement(round);
    expect(s.totals).toEqual({ p1: 0, p2: 0, p3: 0 });
    expect(s.transactions).toEqual([]);
  });

  it('uses net scoring when useNet is on (handicap flips the winner)', () => {
    // Gross: Al 72, Bo 74. Net: Bo gets 4 strokes → 70, wins.
    const hs = holes(9); // 9 holes, SI 1..9
    const scores = scoresFrom(hs, {
      p1: Array(9).fill(4), // 36
      p2: Array(9).fill(4).map((v, i) => (i < 2 ? 5 : v)), // 38 gross
    });
    const round = makeRound({
      players: [player('p1', 'Al', 0), player('p2', 'Bo', 4)],
      holes: hs,
      games: ['strokePlay'],
      options: { useNet: true, stakes: { strokePlay: 5 } },
      scores,
    });
    // Bo receives 4 strokes (SI 1..4) → net 34 vs Al 36. Bo wins.
    const s = computeSettlement(round);
    expect(s.totals.p2).toBe(5);
    expect(s.totals.p1).toBe(-5);
  });
});

describe('computeSettlement — field games (skins)', () => {
  it('distributes skins on the field-difference model, zero-sum', () => {
    // 3 players over 3 holes. Al wins holes 1 & 2 outright (2 skins), hole 3 tied.
    const hs = holes(3);
    const scores = scoresFrom(hs, {
      p1: [3, 3, 4],
      p2: [4, 4, 4],
      p3: [4, 4, 4],
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 2 } },
      scores,
    });
    const s = computeSettlement(round);
    // Skins: Al 2, Bo 0, Cy 0 (hole 3 tie carries, never resolved).
    // fieldNet: stake * (n*value - total). total=2, n=3.
    // Al: 2*(3*2 - 2) = 8 ; Bo: 2*(0 - 2) = -4 ; Cy: -4.
    expect(s.totals.p1).toBe(8);
    expect(s.totals.p2).toBe(-4);
    expect(s.totals.p3).toBe(-4);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });
});

describe('computeSettlement — match play', () => {
  it('winner of the match collects the stake from the loser (1v1)', () => {
    // Al wins holes 1-2, halves the rest → Al 2 UP.
    const hs = holes(9);
    const scores = scoresFrom(hs, {
      p1: [3, 3, 4, 4, 4, 4, 4, 4, 4],
      p2: [4, 4, 4, 4, 4, 4, 4, 4, 4],
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['matchPlay'],
      options: { stakes: { matchPlay: 10 } },
      scores,
    });
    const s = computeSettlement(round);
    expect(s.totals.p1).toBe(10);
    expect(s.totals.p2).toBe(-10);
    assertZeroSum(s.totals);
  });

  it('a halved match moves no money', () => {
    const hs = holes(9);
    const scores = scoresFrom(hs, {
      p1: Array(9).fill(4),
      p2: Array(9).fill(4),
    });
    const round = makeRound({
      games: ['matchPlay'],
      holes: hs,
      options: { stakes: { matchPlay: 10 } },
      scores,
    });
    const s = computeSettlement(round);
    expect(s.totals.p1).toBe(0);
    expect(s.totals.p2).toBe(0);
    expect(s.transactions).toEqual([]);
  });

  it('2v2 match play splits winnings across the winning team, drains the losers', () => {
    const hs = holes(9);
    // Team A (p1,p2) posts a 3 on hole 1, everyone else 4s → A wins 1 UP.
    const scores = scoresFrom(hs, {
      p1: [3, 4, 4, 4, 4, 4, 4, 4, 4],
      p2: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      p3: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      p4: [4, 4, 4, 4, 4, 4, 4, 4, 4],
    });
    const round = makeRound({
      players: [
        player('p1', 'Al'),
        player('p2', 'Bo'),
        player('p3', 'Cy'),
        player('p4', 'Di'),
      ],
      holes: hs,
      games: ['matchPlay'],
      options: {
        stakes: { matchPlay: 5 },
        matchPlay: { mode: '2v2', teamA: ['p1', 'p2'], teamB: ['p3', 'p4'] },
      },
      scores,
    });
    const s = computeSettlement(round);
    // Each winner +5, each loser -5.
    expect(s.totals.p1).toBe(5);
    expect(s.totals.p2).toBe(5);
    expect(s.totals.p3).toBe(-5);
    expect(s.totals.p4).toBe(-5);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });
});

describe('computeSettlement — nassau (three bets)', () => {
  it('sweeping all three bets pays 3× the stake (front, back, total)', () => {
    // Al beats Bo on every hole → wins front, back, and total.
    const hs = holes18();
    const scores = scoresFrom(hs, {
      p1: Array(18).fill(3),
      p2: Array(18).fill(5),
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['nassau'],
      options: { stakes: { nassau: 4 } },
      scores,
    });
    const s = computeSettlement(round);
    // 3 bets × $4 = $12.
    expect(s.totals.p1).toBe(12);
    expect(s.totals.p2).toBe(-12);
    assertZeroSum(s.totals);
  });

  it('splitting the nines nets only the total bet', () => {
    // Al wins the front, Bo wins the back; total is decided by aggregate margin.
    const hs = holes18();
    const front = (n: number) => (n <= 9 ? 3 : 5); // Al: 3 front, 5 back
    const back = (n: number) => (n <= 9 ? 5 : 3); // Bo: 5 front, 3 back
    const scores = scoresFrom(hs, {
      p1: hs.map((h) => front(h.number)),
      p2: hs.map((h) => back(h.number)),
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['nassau'],
      options: { stakes: { nassau: 4 } },
      scores,
    });
    const s = computeSettlement(round);
    // Front: Al +1 bet. Back: Bo +1 bet. Total: dead even (9 holes each way) → halved.
    // Net front/back cancel → 0.
    expect(s.totals.p1).toBe(0);
    expect(s.totals.p2).toBe(0);
  });

  it('presses add extra bets on top of the base three', () => {
    const hs = holes18();
    const scores = scoresFrom(hs, {
      p1: Array(18).fill(3),
      p2: Array(18).fill(5),
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['nassau'],
      options: { stakes: { nassau: 4 } },
      scores,
      presses: [13], // press on the back nine
    });
    const s = computeSettlement(round);
    // Base 3 bets + 1 press = 4 bets × $4 = $16 to Al.
    expect(s.totals.p1).toBe(16);
    expect(s.totals.p2).toBe(-16);
  });
});

describe('computeSettlement — multiple games combine', () => {
  it('sums nets across games and still settles to zero', () => {
    const hs = holes(9);
    // Stroke play: Al low. Match play: Al up.
    const scores = scoresFrom(hs, {
      p1: [3, 3, 4, 4, 4, 4, 4, 4, 4],
      p2: [4, 4, 4, 4, 4, 4, 4, 4, 4],
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['strokePlay', 'matchPlay'],
      options: { stakes: { strokePlay: 5, matchPlay: 10 } },
      scores,
    });
    const s = computeSettlement(round);
    expect(s.perGame).toHaveLength(2);
    // Stroke: Al +5 / Bo -5. Match: Al +10 / Bo -10. Total Al +15.
    expect(s.totals.p1).toBe(15);
    expect(s.totals.p2).toBe(-15);
    // Minimum-transaction settlement: exactly one payment.
    expect(s.transactions).toHaveLength(1);
    expect(s.transactions[0]).toEqual({ from: 'Bo', to: 'Al', amount: 15 });
  });

  it('games that cancel out leave the players square with no transactions', () => {
    const hs = holes(9);
    // Al wins stroke play; Bo wins match play by the same stake.
    // Design: Al scores lower total, but Bo wins more holes.
    const scores = scoresFrom(hs, {
      // Al: one very low hole, rest higher -> low total but loses most holes.
      p1: [1, 5, 5, 5, 5, 5, 4, 4, 4], // total 38
      p2: [4, 4, 4, 4, 4, 4, 5, 5, 5], // total 39
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['strokePlay', 'matchPlay'],
      options: { stakes: { strokePlay: 5, matchPlay: 5 } },
      scores,
    });
    const s = computeSettlement(round);
    // Al total 38 < Bo 39 → Al wins stroke play (+5).
    // Holes: Al wins h1; Bo wins h2-h6 (5 holes); Al wins h7-h9 (3). Margin Al = 1+3-5 = -1 → Bo wins match (+5).
    // Net: Al +5 -5 = 0.
    expect(s.totals.p1).toBe(0);
    expect(s.totals.p2).toBe(0);
    expect(s.transactions).toEqual([]);
  });
});

describe('settleTransactions — greedy minimum transactions', () => {
  it('routes a big debtor to multiple creditors correctly', () => {
    // One player loses to two winners across skins → asymmetric balances.
    const hs = holes(4);
    // Cy is worst; Al and Bo split the skins.
    const scores = scoresFrom(hs, {
      p1: [3, 4, 3, 4], // wins h1, h3
      p2: [4, 3, 4, 3], // wins h2, h4
      p3: [5, 5, 5, 5], // wins nothing
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 3 } },
      scores,
    });
    const s = computeSettlement(round);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
    // No transaction should ever exceed a debtor's total debt.
    for (const t of s.transactions) expect(t.amount).toBeGreaterThan(0);
  });

  it('never creates a transaction from a player to themselves', () => {
    const hs = holes(9);
    const scores = scoresFrom(hs, {
      p1: [3, 3, 4, 4, 4, 4, 4, 4, 4],
      p2: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      p3: [4, 4, 4, 4, 4, 4, 4, 4, 4],
    });
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores,
    });
    const s = computeSettlement(round);
    for (const t of s.transactions) expect(t.from).not.toBe(t.to);
  });
});

describe('unitFor', () => {
  const nassauRound = (holeCount: number, options: Partial<Round['options']> = {}): Round => {
    const hs = holes(holeCount);
    return makeRound({
      holes: hs,
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      games: ['nassau'],
      options: { nassau: { mode: '1v1', teamA: ['p1'], teamB: ['p2'] }, ...options },
      scores: scoresFrom(hs, {
        p1: Array(holeCount).fill(4),
        p2: Array(holeCount).fill(5),
      }),
    });
  };

  it('counts the three Nassau bets over eighteen holes', () => {
    expect(unitFor(nassauRound(18), 'nassau')).toBe('bet (×3)');
  });

  it('counts one bet over a nine, not three', () => {
    // The old static "(×3)" claimed three bets on a card that only ever has
    // the one — the label overstated a league night's exposure threefold.
    expect(unitFor(nassauRound(9), 'nassau')).toBe('bet (×1)');
  });

  it('counts the presses a round has actually run up', () => {
    // Al wins every hole, so the two-down rule keeps firing: the nine presses
    // at 3, that press presses at 5, and so on to 7 and 9 — five bets running
    // off one $5 stake. Exactly the exposure the old fixed "(×3)" hid, and the
    // reason this label is worth computing.
    expect(unitFor(nassauRound(9, { autoPress: true }), 'nassau')).toBe('bet (×5)');
  });

  it('leaves the other games alone', () => {
    expect(unitFor(nassauRound(18), 'skins')).toBe('skin');
    expect(unitFor(nassauRound(18), 'matchPlay')).toBe('the match');
  });
});

/**
 * Money that will not divide evenly.
 *
 * Nothing exotic is needed to get there: four players, a plain $5 stake, and
 * three of them tied for the win is a third of a cent each. The totals were
 * exact and every figure *shown* was rounded on its own, so the screen said
 * one player owed $5 and then told him to hand over $1.67 three times.
 */
describe('computeSettlement — cents', () => {
  const threeWayTie = (stake: number) => {
    const hs = holes(2);
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy'), player('p4', 'Di')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: stake } },
      scores: scoresFrom(hs, { p1: [4, 4], p2: [4, 4], p3: [4, 4], p4: [5, 5] }),
    });
    return { round, s: computeSettlement(round) };
  };

  it('pays out exactly what the loser owes, to the cent', () => {
    const { round, s } = threeWayTie(5);
    expect(s.totals.p4).toBe(-5);
    // The indivisible cent lands on one of the three sharing the pot, not on
    // the player whose figure is exact — he owes the stake and nothing else.
    expect([s.totals.p1, s.totals.p2, s.totals.p3].sort()).toEqual([1.66, 1.67, 1.67]);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });

  it('leaves an exact figure exact, wherever the player sits in the round', () => {
    // The loser first this time. His figure is the stake and divides cleanly,
    // so he must not be the one who absorbs the cent just by being listed
    // first — only the players actually sharing the pot are candidates.
    const hs = holes(2);
    const round = makeRound({
      players: [player('p1', 'Di'), player('p2', 'Al'), player('p3', 'Bo'), player('p4', 'Cy')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores: scoresFrom(hs, { p1: [5, 5], p2: [4, 4], p3: [4, 4], p4: [4, 4] }),
    });
    const s = computeSettlement(round);
    expect(s.totals.p1).toBe(-5);
    expect([s.totals.p2, s.totals.p3, s.totals.p4].sort()).toEqual([1.66, 1.67, 1.67]);
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });

  it('does not lose a cent to float noise on a 30-cent stake', () => {
    // 0.3 × 3 × 100 is 89.999999… in floating point; truncated, both
    // players read $0.89 and nothing was left over to put the cent back.
    const hs = holes(3, 4);
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['stableford'],
      options: { stakes: { stableford: 0.3 } },
      // Al 3 pars (6 pts), Bo 3 bogeys (3 pts): a margin of 3 points.
      scores: scoresFrom(hs, { p1: [4, 4, 4], p2: [5, 5, 5] }),
    });
    const s = computeSettlement(round);
    expect(s.totals).toEqual({ p1: 0.9, p2: -0.9 });
  });

  it('leaves a player with no scores out of a points game', () => {
    const hs = holes(9);
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['quota'],
      options: { stakes: { quota: 1 } },
      // Al and Bo both under pace; Cy never teed off and used to collect
      // from both on a "0" that was not zero points.
      scores: scoresFrom(hs, { p1: Array(9).fill(5), p2: Array(9).fill(6) }),
    });
    const s = computeSettlement(round);
    expect(s.totals.p3).toBe(0);
    expect(s.totals.p1).toBeGreaterThan(0);
    expect(s.totals.p1 + s.totals.p2).toBe(0);
  });

  it('splits ten dollars three ways the way a person would', () => {
    const { s } = threeWayTie(10);
    expect([s.totals.p1, s.totals.p2, s.totals.p3].sort()).toEqual([3.33, 3.33, 3.34]);
    expect(s.totals.p4).toBe(-10);
  });

  it('gives every total a whole number of cents', () => {
    const { s } = threeWayTie(5);
    for (const v of Object.values(s.totals)) {
      expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-9);
    }
  });

  it('keeps the totals row equal to the per-game rows above it', () => {
    // Two games at once: the totals used to be a sum of unrounded dollars, and
    // 0.01 + 0.02 is not 0.03 in binary.
    const hs = holes(2);
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy'), player('p4', 'Di')],
      holes: hs,
      games: ['strokePlay', 'skins'],
      options: { stakes: { strokePlay: 5, skins: 1.33 } },
      scores: scoresFrom(hs, { p1: [4, 4], p2: [4, 4], p3: [4, 4], p4: [5, 5] }),
    });
    const s = computeSettlement(round);
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      const fromGames = s.perGame.reduce((a, g) => a + Math.round((g.net[id] ?? 0) * 100), 0);
      expect(fromGames).toBe(Math.round(s.totals[id] * 100));
    }
    assertZeroSum(s.totals);
    assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
  });

  it('settles the same way twice', () => {
    // Largest remainder is order-dependent by nature, so the tie-break has to
    // be stable or the same card settles two different ways on two phones.
    expect(computeSettlement(threeWayTie(5).round).totals).toEqual(
      computeSettlement(threeWayTie(5).round).totals
    );
  });
});

/**
 * The cent invariants, over a spread of rounds rather than a chosen one.
 *
 * The bug this covers was reachable from an ordinary four-ball at a $5 stake
 * and survived a suite with twenty-five settlement tests in it, because every
 * one of them picked a card where the money happened to divide. So this picks
 * cards it did not choose: narrow score ranges and duplicated cards, because
 * ties are what make money indivisible, and every game and stake mixed in.
 *
 * Deterministic — a fixed seed and a written-out generator, so a failure names
 * a round that can be pasted into a test of its own rather than a round that
 * only existed once.
 */
describe('computeSettlement — cent invariants across many rounds', () => {
  const GAMES: GameType[] = ['strokePlay', 'matchPlay', 'skins', 'stableford', 'quota'];
  const NAMES = ['Al', 'Bo', 'Cy', 'Di', 'Ed'];
  const STAKES = [1, 2, 5, 10, 20, 0.5, 0.25, 1.33, 3.33, 0.05];

  /** mulberry32. The obvious hand-rolled LCG loses its low bits to float
   *  precision and returns zero forever, which passes everything. */
  function rng(seed: number) {
    let s = seed;
    return (n: number) => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
  }

  const cents = (v: number) => Math.round(v * 100);

  it('holds over 400 generated rounds', () => {
    const rnd = rng(7);
    let withSplit = 0;

    for (let trial = 0; trial < 400; trial += 1) {
      const np = 2 + rnd(4);
      const ids = Array.from({ length: np }, (_, i) => `p${i}`);
      const hs = holes([1, 2, 3, 9][rnd(4)]);
      const games = GAMES.filter(() => rnd(3) === 0);
      if (games.length === 0) continue;

      const stakes: Partial<Record<GameType, number>> = {};
      for (const g of games) stakes[g] = STAKES[rnd(STAKES.length)];

      // A two-stroke range makes ties ordinary; copying a card makes them certain.
      const cards: Record<string, (number | undefined)[]> = {};
      for (const id of ids) cards[id] = hs.map(() => (rnd(8) === 0 ? undefined : 4 + rnd(2)));
      for (let c = rnd(np); c > 0; c -= 1) cards[ids[rnd(np)]] = [...cards[ids[rnd(np)]]];

      const round = makeRound({
        players: ids.map((id, i) => player(id, NAMES[i])),
        holes: hs,
        games,
        options: { stakes, useNet: false },
        scores: scoresFrom(hs, cards),
      });
      const s = computeSettlement(round);
      if (Object.values(s.totals).some((v) => cents(v) % 100 !== 0)) withSplit += 1;

      // Every figure is exactly a whole number of cents — not merely within a
      // rounding error of one. `formatMoney` prints an integer dollar amount
      // without decimals, so −16 shows as "−$16" and the −15.999999999999998
      // that dollar arithmetic produces shows as "−$16.00" in the same column.
      for (const v of Object.values(s.totals)) {
        expect(v).toBe(cents(v) / 100);
      }
      // What one player is up, the others are down.
      expect(Object.values(s.totals).reduce((a, v) => a + cents(v), 0)).toBe(0);
      // Each game's row balances on its own, and the rows add up to the total.
      for (const g of s.perGame) {
        expect(ids.reduce((a, id) => a + cents(g.net[id] ?? 0), 0)).toBe(0);
      }
      for (const id of ids) {
        const fromGames = s.perGame.reduce((a, g) => a + cents(g.net[id] ?? 0), 0);
        expect(fromGames).toBe(cents(s.totals[id]));
      }
      // The payment instructions discharge every balance exactly.
      assertTransactionsSettle(s.totals, nameMap(round), s.transactions);
    }

    // Guards the generator itself: a sweep that never produces an uneven split
    // proves nothing, and the first version of this silently produced one
    // round four thousand times.
    expect(withSplit).toBeGreaterThan(20);
  });
});

/**
 * The fewest payments.
 *
 * The README and the help sheet both say "the fewest payments", and the
 * greedy pass that used to be the whole of it did not always deliver that: it
 * pairs the biggest debtor with the biggest creditor and can break up a group
 * that would have settled among itself. The exact answer is n minus the most
 * zero-sum groups the balances split into, and these tests hold the engine to
 * it against a brute-force count.
 */
describe('settleBalances — the fewest payments', () => {
  /** Whole cents, so "sums to zero" has one answer. */
  const cents = (byName: Record<string, number>) =>
    Object.values(byName).map((v) => Math.round(v * 100));

  /** Applies the payments and checks every balance lands on zero, to the cent. */
  function settles(byName: Record<string, number>, tx: Transaction[]) {
    const bal: Record<string, number> = {};
    for (const [name, v] of Object.entries(byName)) bal[name] = Math.round(v * 100);
    for (const t of tx) {
      expect(t.from).not.toBe(t.to);
      expect(Number.isInteger(Math.round(t.amount * 100))).toBe(true);
      expect(t.amount).toBeGreaterThan(0);
      // A debtor never pays more than they owe; a creditor never takes more
      // than they are owed.
      expect(bal[t.from]).toBeLessThanOrEqual(-Math.round(t.amount * 100));
      expect(bal[t.to]).toBeGreaterThanOrEqual(Math.round(t.amount * 100));
      bal[t.from] += Math.round(t.amount * 100);
      bal[t.to] -= Math.round(t.amount * 100);
    }
    // `Math.abs`: a balance that was -0 from the start is still settled.
    for (const v of Object.values(bal)) expect(Math.abs(v)).toBe(0);
  }

  /** The greedy pass on its own, as the engine's upper bound. */
  function greedyCount(byName: Record<string, number>): number {
    const c = cents(byName);
    const creditors = c.filter((v) => v > 0).sort((a, b) => b - a);
    const debtors = c.filter((v) => v < 0).map((v) => -v).sort((a, b) => b - a);
    let n = 0;
    let i = 0;
    let j = 0;
    while (i < debtors.length && j < creditors.length) {
      const amount = Math.min(debtors[i], creditors[j]);
      debtors[i] -= amount;
      creditors[j] -= amount;
      if (debtors[i] === 0) i += 1;
      if (creditors[j] === 0) j += 1;
      n += 1;
    }
    return n;
  }

  /**
   * The most zero-sum groups a set of balances splits into, by trying every
   * subset that contains the first balance as its group. Exponential, which
   * is fine for the seven or eight balances it is asked about here, and
   * written nothing like the engine's search so the two can check each other.
   */
  function maxGroups(c: number[]): number {
    if (c.length === 0) return 0;
    const rest = c.slice(1);
    let best = 0;
    for (let mask = 0; mask < 1 << rest.length; mask += 1) {
      let sum = c[0];
      const remaining: number[] = [];
      rest.forEach((v, i) => (mask & (1 << i) ? (sum += v) : remaining.push(v)));
      if (sum === 0) best = Math.max(best, 1 + maxGroups(remaining));
    }
    return best;
  }

  const fewest = (byName: Record<string, number>) => {
    const c = cents(byName).filter((v) => v !== 0);
    return c.length - maxGroups(c);
  };

  /** A small deterministic generator, so a failure reproduces. */
  function lcg(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 2 ** 32;
    };
  }

  /** Balances in the shape games produce: a few stakes, shared and repeated. */
  function ledger(rand: () => number, players: number): Record<string, number> {
    const stakes = [1, 2, 2.5, 5, 10, 20];
    const byName: Record<string, number> = {};
    let sum = 0;
    for (let i = 0; i < players - 1; i += 1) {
      const sign = rand() < 0.5 ? -1 : 1;
      const v = sign * stakes[Math.floor(rand() * stakes.length)] * (1 + Math.floor(rand() * 3));
      byName[`P${i}`] = v;
      sum += Math.round(v * 100);
    }
    byName[`P${players - 1}`] = -sum / 100;
    return byName;
  }

  it('finds the split greedy misses', () => {
    // Al +5, Bo +4, Cy +1, Di −6, Ed −4. Greedy sends Di to Al first, then has
    // to spread Di's last dollar and Ed's four across Bo and Cy: four
    // payments. Three do it: Ed pays Bo, Di pays Al and Cy.
    const byName = { Al: 5, Bo: 4, Cy: 1, Di: -6, Ed: -4 };
    expect(greedyCount(byName)).toBe(4);
    const tx = settleBalances(byName);
    expect(tx).toHaveLength(3);
    settles(byName, tx);
    expect(tx).toContainEqual({ from: 'Ed', to: 'Bo', amount: 4 });
  });

  it('settles two matches that never met as two payments', () => {
    // A $20 Nassau between Al and Bo and a $7 skin between Cy and Di: nothing
    // crosses between the pairs.
    const byName = { Al: 20, Cy: 7, Bo: -20, Di: -7 };
    expect(settleBalances(byName)).toEqual([
      { from: 'Bo', to: 'Al', amount: 20 },
      { from: 'Di', to: 'Cy', amount: 7 },
    ]);
  });

  it('keeps the cents exact when a pot was split three ways', () => {
    const byName = { Al: 1.67, Bo: 1.67, Cy: 1.66, Di: -5 };
    const tx = settleBalances(byName);
    expect(tx.map((t) => t.amount).sort()).toEqual([1.66, 1.67, 1.67]);
    settles(byName, tx);
  });

  it('leaves a player who is level out of it', () => {
    const tx = settleBalances({ Al: 5, Bo: 0, Cy: -5 });
    expect(tx).toEqual([{ from: 'Cy', to: 'Al', amount: 5 }]);
  });

  it('pays nothing when nobody is up', () => {
    expect(settleBalances({ Al: 0, Bo: 0 })).toEqual([]);
    expect(settleBalances({})).toEqual([]);
  });

  it('prints the same payments every time, whatever order the balances came in', () => {
    const byName = { Al: 5, Bo: 4, Cy: 1, Di: -6, Ed: -4 };
    const reversed = Object.fromEntries(Object.entries(byName).reverse());
    expect(settleBalances(reversed)).toEqual(settleBalances(byName));
    expect(settleBalances(byName)).toEqual(settleBalances(byName));
  });

  it('is exactly the fewest, checked against a brute-force count, on random ledgers', () => {
    const rand = lcg(20261012);
    for (let i = 0; i < 400; i += 1) {
      const byName = ledger(rand, 2 + Math.floor(rand() * 7));
      const tx = settleBalances(byName);
      settles(byName, tx);
      expect(tx.length, JSON.stringify(byName)).toBe(fewest(byName));
      expect(tx.length).toBeLessThanOrEqual(greedyCount(byName));
    }
  });

  it('never needs more than one payment per player, however many there are', () => {
    // Past the search's cap the greedy pass takes over: still settles, still
    // at most n − 1, just not promised to be the fewest.
    const rand = lcg(7);
    for (let i = 0; i < 40; i += 1) {
      const byName = ledger(rand, 13 + Math.floor(rand() * 8));
      const tx = settleBalances(byName);
      settles(byName, tx);
      const parties = cents(byName).filter((v) => v !== 0).length;
      expect(tx.length).toBeLessThanOrEqual(Math.max(0, parties - 1));
      expect(tx.length).toBeLessThanOrEqual(greedyCount(byName));
    }
  });

  it('settles twelve balances exactly and thirteen within one payment each', () => {
    // Twelve pairs would be six payments. Twelve is inside the search; the
    // thirteenth balance tips it to greedy, which is held to n − 1.
    const twelve: Record<string, number> = {};
    for (let i = 0; i < 6; i += 1) {
      twelve[`W${i}`] = 3 + i;
      twelve[`L${i}`] = -(3 + i);
    }
    const tx = settleBalances(twelve);
    expect(tx).toHaveLength(6);
    settles(twelve, tx);

    const thirteen = { ...twelve, W5: 8, L5: -4, L6: -4 };
    const more = settleBalances(thirteen);
    settles(thirteen, more);
    expect(more.length).toBeLessThanOrEqual(12);
  });
});

describe('computeSettlement — scramble', () => {
  it('names the game Scramble and prices it per team', () => {
    const hs = holes(2);
    const round = scrambleRound({
      teams: [
        { members: ['Jesse', 'Sam'] },
        { members: ['Al', 'Bo'] },
      ],
      holes: hs,
      stake: 5,
      scores: scoresFrom(hs, { t1: [3, 4], t2: [4, 4] }),
    });
    const [g] = computeSettlement(round).perGame;
    expect(g.label).toBe('Scramble');
    expect(g.unit).toBe('team');
    expect(unitFor(round, 'strokePlay')).toBe('team');
  });

  it('leaves stroke play as it was everywhere else', () => {
    const hs = holes(2);
    const round = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['strokePlay'],
      options: { stakes: { strokePlay: 5 } },
      scores: scoresFrom(hs, { p1: [3, 4], p2: [4, 4] }),
    });
    const [g] = computeSettlement(round).perGame;
    expect(g.label).toBe('Stroke Play');
    expect(g.unit).toBe('low round');
  });
});

describe('payment tracking, Venmo links, and copy text', () => {
  const tx: Transaction = { from: 'Bo', to: 'Al', amount: 25 };
  const txCents: Transaction = { from: 'Cy', to: 'Al', amount: 12.5 };

  it('keys transfers by normalized names and exact cents so changed amounts stop matching', () => {
    expect(paymentKey(tx)).toBe('bo>al:2500');
    expect(paymentKey({ from: '  BO ', to: 'al', amount: 25 })).toBe('bo>al:2500');
    expect(paymentKey({ ...tx, amount: 30 })).toBe('bo>al:3000');

    const paid = togglePaid(undefined, tx);
    expect(isPaid(paid, tx)).toBe(true);
    expect(isPaid(paid, { ...tx, amount: 30 })).toBe(false);
  });

  it('toggles paid marks on and off and prunes to undefined when empty', () => {
    const one = togglePaid(undefined, tx);
    expect(one).toEqual(['bo>al:2500']);
    const two = togglePaid(one, txCents);
    expect(two).toEqual(['bo>al:2500', 'cy>al:1250']);
    expect(allPaid(one, [tx, txCents])).toBe(false);
    expect(allPaid(two, [tx, txCents])).toBe(true);
    expect(allPaid(two, [])).toBe(false);

    const backToOne = togglePaid(two, tx);
    expect(backToOne).toEqual(['cy>al:1250']);
    expect(togglePaid(backToOne, txCents)).toBeUndefined();
  });

  it('keys a trip’s drinks marks apart from cash, leaving the cash key as it always was', () => {
    const two = { from: 'Bo', to: 'Al', amount: 2 };
    expect(paymentKey(two)).toBe('bo>al:200');
    expect(paymentKey(two, 'cash')).toBe('bo>al:200');
    expect(paymentKey(two, 'drinks')).toBe('drinks|bo>al:200');

    const drinksOnly = togglePaid(undefined, two, 'drinks');
    expect(isPaid(drinksOnly, two, 'drinks')).toBe(true);
    expect(isPaid(drinksOnly, two)).toBe(false);
    expect(allPaid(drinksOnly, [two], 'drinks')).toBe(true);
    expect(allPaid(drinksOnly, [two])).toBe(false);

    // Each toggle keeps the other ledger's mark, and one it does not know.
    const both = togglePaid(['zz>yy:100', ...drinksOnly!], two);
    expect(both).toEqual(['zz>yy:100', 'drinks|bo>al:200', 'bo>al:200']);
    expect(togglePaid(both, two, 'drinks')).toEqual(['zz>yy:100', 'bo>al:200']);
    expect(togglePaid(both, two)).toEqual(['zz>yy:100', 'drinks|bo>al:200']);
  });

  it('builds pre-filled Venmo universal links on account.venmo.com/pay with %20 spaces (no literal +) and copy text', () => {
    const raw = venmoUrl(tx, 'Pebble Beach');
    expect(raw).not.toContain('+');
    expect(raw).toContain('note=Trunk%20-%20Pebble%20Beach');
    const url = new URL(raw);
    expect(url.origin).toBe('https://account.venmo.com');
    expect(url.pathname).toBe('/pay');
    expect(url.searchParams.get('txn')).toBe('pay');
    expect(url.searchParams.get('amount')).toBe('25');
    expect(url.searchParams.get('note')).toBe('Trunk - Pebble Beach');

    const centsUrl = new URL(venmoUrl(txCents));
    expect(centsUrl.searchParams.get('amount')).toBe('12.50');
    expect(centsUrl.searchParams.get('note')).toBe('Trunk golf');

    expect(paymentNote('  Bandon Trip  ')).toBe('Trunk - Bandon Trip');
    expect(paymentCopyText(tx, 'Pebble Beach')).toBe('Bo pays Al $25 (Pebble Beach)');
    expect(paymentCopyText(txCents)).toBe('Cy pays Al $12.50');
  });

  it('builds Cash App universal links with or without a saved $cashtag', () => {
    expect(cashAppUrl(tx, '$al-golf')).toBe('https://cash.app/$al-golf/25');
    expect(cashAppUrl(txCents, '  al_golf  ')).toBe('https://cash.app/$al_golf/12.50');
    expect(cashAppUrl(tx)).toBe('https://cash.app/');
    expect(cashAppUrl(tx, '$$$')).toBe('https://cash.app/');
  });

  it('splits a clubhouse bar tab cleanly when the tab covers all winnings', () => {
    const split = computeBarTab({ Al: 20, Bo: -10, Cy: -10, Di: 0 }, 80);
    expect(split).not.toBeNull();
    expect(split!.tabAmount).toBe(80);
    expect(split!.covered).toEqual(['Al']);
    expect(split!.sidePayments).toEqual([]);
    const totalToBar = split!.barPayments.reduce((s, p) => s + p.amount, 0);
    expect(totalToBar).toBe(80);
    expect(split!.barPayments).toEqual([
      { name: 'Bo', amount: 30 },
      { name: 'Cy', amount: 30 },
      { name: 'Di', amount: 20 },
    ]);
    expect(barTabCopyText(split!, 'Torrey Pines')).toContain('Bar tab $80 (Torrey Pines)');
    expect(barTabCopyText(split!, 'Torrey Pines')).toContain('Al: $0 (covered)');
  });

  it('computes exact bar payments plus remaining side transfers when winnings exceed bar share', () => {
    const split = computeBarTab({ Al: 25, Bo: -15, Cy: -10, Di: 0 }, 40);
    expect(split).not.toBeNull();
    expect(split!.covered).toEqual(['Al']);
    const totalToBar = split!.barPayments.reduce((s, p) => s + p.amount, 0);
    const totalToAl = split!.sidePayments
      .filter((t) => t.to === 'Al')
      .reduce((s, t) => s + t.amount, 0);
    expect(totalToBar).toBe(40);
    expect(totalToAl).toBe(15);
    expect(barTabCopyText(split!)).toContain('Side settle:');
  });

  it('returns null for empty or non-positive bar tab amounts', () => {
    expect(computeBarTab({}, 80)).toBeNull();
    expect(computeBarTab({ Al: 10, Bo: -10 }, 0)).toBeNull();
    expect(computeBarTab({ Al: 10, Bo: -10 }, -20)).toBeNull();
  });
});

describe('settlesUp', () => {
  const as = (stakeMode?: 'cash' | 'points' | 'drinks') =>
    makeRound({ games: ['skins'], options: { stakes: { skins: 5 }, stakeMode } });

  it('is true for cash, and for a round saved before stake modes', () => {
    expect(settlesUp(as('cash'))).toBe(true);
    expect(settlesUp(as())).toBe(true);
  });

  it('is true for drinks, which are owed', () => {
    expect(settlesUp(as('drinks'))).toBe(true);
  });

  it('is false for points, a tally nobody pays', () => {
    expect(settlesUp(as('points'))).toBe(false);
  });
});

describe('isCashRound', () => {
  const as = (stakeMode?: 'cash' | 'points' | 'drinks') =>
    makeRound({ games: ['skins'], options: { stakes: { skins: 5 }, stakeMode } });

  it('is true for cash, and for a round saved before stake modes', () => {
    expect(isCashRound(as('cash'))).toBe(true);
    expect(isCashRound(as())).toBe(true);
  });

  it('is false for drinks and for points, which are not dollars', () => {
    expect(isCashRound(as('drinks'))).toBe(false);
    expect(isCashRound(as('points'))).toBe(false);
  });
});
