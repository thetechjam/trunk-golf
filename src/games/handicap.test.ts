import { describe, it, expect } from 'vitest';
import {
  strokeIndexMap,
  strokesReceivedOnHole,
  formatHandicap,
  holeScore,
  totalStrokesReceived,
  usesHandicaps,
  courseHandicapFor,
  playingHandicap,
} from './handicap';
import { makeRound, player, holes } from './testFixtures';
import type { LeagueSetup } from '../types';

describe('strokeIndexMap', () => {
  it('uses provided stroke indexes when every hole has one', () => {
    const round = makeRound({
      // A ranking of these three holes, not hole-number order — so a
      // sequential fallback would give {1:1, 2:2, 3:3} and be caught.
      holes: [
        { number: 1, par: 4, strokeIndex: 3 },
        { number: 2, par: 4, strokeIndex: 1 },
        { number: 3, par: 4, strokeIndex: 2 },
      ],
    });
    expect(strokeIndexMap(round)).toEqual({ 1: 3, 2: 1, 3: 2 });
  });

  it('falls back to sequential order when any stroke index is missing', () => {
    const round = makeRound({
      holes: [
        { number: 1, par: 4, strokeIndex: 5 },
        { number: 2, par: 4 }, // missing
        { number: 3, par: 4, strokeIndex: 9 },
      ],
    });
    expect(strokeIndexMap(round)).toEqual({ 1: 1, 2: 2, 3: 3 });
  });
});

describe('strokesReceivedOnHole', () => {
  it('gives one stroke when stroke index is within the handicap', () => {
    expect(strokesReceivedOnHole(9, 1, 18)).toBe(1);
    expect(strokesReceivedOnHole(9, 9, 18)).toBe(1);
  });

  it('gives no stroke when stroke index exceeds the handicap', () => {
    expect(strokesReceivedOnHole(9, 10, 18)).toBe(0);
  });

  it('gives two strokes on the hardest holes when handicap exceeds hole count', () => {
    // 18 holes, handicap 20 → SI 1 and 2 get a second stroke.
    expect(strokesReceivedOnHole(20, 1, 18)).toBe(2);
    expect(strokesReceivedOnHole(20, 2, 18)).toBe(2);
    expect(strokesReceivedOnHole(20, 3, 18)).toBe(1);
  });

  it('returns 0 for a scratch player or a missing stroke index', () => {
    expect(strokesReceivedOnHole(0, 1, 18)).toBe(0);
    expect(strokesReceivedOnHole(9, 0, 18)).toBe(0);
  });

  // The entry field accepts 54; the old two-stroke ceiling lost everything
  // past 36 on eighteen holes (and past 18 on nine).
  it('keeps going round the card for a handicap over twice the holes', () => {
    expect(strokesReceivedOnHole(40, 1, 18)).toBe(3);
    expect(strokesReceivedOnHole(40, 4, 18)).toBe(3);
    expect(strokesReceivedOnHole(40, 5, 18)).toBe(2);
    expect(strokesReceivedOnHole(40, 18, 18)).toBe(2);
    const total = Array.from({ length: 18 }, (_, i) => strokesReceivedOnHole(40, i + 1, 18)).reduce((a, b) => a + b, 0);
    expect(total).toBe(40);
    expect(Array.from({ length: 9 }, (_, i) => strokesReceivedOnHole(27, i + 1, 9)).reduce((a, b) => a + b, 0)).toBe(27);
  });

  // A plus player gives strokes back, from the easiest holes.
  it('gives strokes back for a plus handicap, easiest holes first', () => {
    expect(strokesReceivedOnHole(-3, 18, 18)).toBe(-1);
    expect(strokesReceivedOnHole(-3, 16, 18)).toBe(-1);
    expect(strokesReceivedOnHole(-3, 15, 18)).toBe(0);
    expect(strokesReceivedOnHole(-3, 1, 18)).toBe(0);
  });
});

describe('holeScore', () => {
  const round = makeRound({
    players: [player('p1', 'Al', 4)],
    holes: holes(9), // SI = hole number
    scores: { 1: { p1: 5 }, 5: { p1: 4 } },
  });

  it('returns the raw score when net scoring is off', () => {
    expect(holeScore(round, 'p1', round.holes[0], false)).toBe(5);
  });

  it('subtracts a stroke on holes within the handicap when net is on', () => {
    // Hole 1 (SI 1) is within handicap 4 → net 5-1 = 4.
    expect(holeScore(round, 'p1', round.holes[0], true)).toBe(4);
  });

  it('does not subtract a stroke on holes outside the handicap', () => {
    // Hole 5 (SI 5) is outside handicap 4 → net stays 4.
    expect(holeScore(round, 'p1', round.holes[4], true)).toBe(4);
  });

  it('returns null when no score is entered', () => {
    expect(holeScore(round, 'p1', round.holes[2], true)).toBeNull();
  });
});

describe('totalStrokesReceived', () => {
  it('is zero for a scratch player', () => {
    const round = makeRound({ players: [player('p1', 'Al', 0)], holes: holes(18) });
    expect(totalStrokesReceived(round, 'p1')).toBe(0);
  });

  it('equals the handicap when handicap <= hole count', () => {
    const round = makeRound({ players: [player('p1', 'Al', 7)], holes: holes(18) });
    expect(totalStrokesReceived(round, 'p1')).toBe(7);
  });

  it('exceeds the hole count for a high handicap (second strokes)', () => {
    // 18 holes, handicap 22 → 18 first strokes + 4 second strokes = 22.
    const round = makeRound({ players: [player('p1', 'Al', 22)], holes: holes(18) });
    expect(totalStrokesReceived(round, 'p1')).toBe(22);
  });

  it('is zero when the player is unknown', () => {
    const round = makeRound({ players: [player('p1', 'Al', 7)], holes: holes(18) });
    expect(totalStrokesReceived(round, 'ghost')).toBe(0);
  });
});

describe('usesHandicaps', () => {
  it('is false for a gross round', () => {
    expect(
      usesHandicaps(makeRound({ games: ['strokePlay'], options: { useNet: false } }))
    ).toBe(false);
  });

  it('is true for a net round', () => {
    expect(
      usesHandicaps(makeRound({ games: ['strokePlay'], options: { useNet: true } }))
    ).toBe(true);
  });

  // Since scoring went per-game, the answer is about the games in the round
  // rather than the round default alone: one net game is enough, and a round
  // whose only net-capable game was set to gross shows no handicaps.
  it('is true when only one of several games is scored net', () => {
    const round = makeRound({
      games: ['strokePlay', 'skins'],
      options: { useNet: true, netByGame: { skins: false } },
    });
    expect(usesHandicaps(round)).toBe(true);
  });

  it('is false when every net-capable game has been set to gross', () => {
    const round = makeRound({
      games: ['strokePlay', 'skins'],
      options: { useNet: true, netByGame: { strokePlay: false, skins: false } },
    });
    expect(usesHandicaps(round)).toBe(false);
  });

  // Quota never scores a card net, but the handicap sets the target, so the
  // badges belong on screen. This is the case that stops usesHandicaps from
  // being a synonym for anyNetScoring.
  it('is true for a Quota round, which uses handicaps without scoring net', () => {
    const round = makeRound({ games: ['quota'], options: { useNet: false } });
    expect(usesHandicaps(round)).toBe(true);
  });

  // The trap this predicate exists for: LeagueSetup spreads DEFAULT_OPTIONS and
  // never sets useNet, because computeLeague reads player.handicap directly.
  // Gating on useNet alone would hide handicaps in the only rounds that require them.
  it('is true for a league round despite useNet being false', () => {
    const cfg: LeagueSetup = {
      teams: [
        { aId: 'p1', bId: 'p2' },
        { aId: 'p3', bId: 'p4' },
      ],
      pointsPerMatch: 1,
    };
    const r = makeRound({ options: { league: cfg } });
    expect(r.options.useNet).toBe(false);
    expect(usesHandicaps(r)).toBe(true);
  });
});

describe('formatHandicap', () => {
  it('writes a plus handicap the way golfers do', () => {
    expect(formatHandicap(12)).toBe('12');
    expect(formatHandicap(0)).toBe('0');
    expect(formatHandicap(-3)).toBe('+3');
  });
});

describe('handicap memoization', () => {
  it('memoizes strokeIndexMap by round.holes and recomputes on a new holes array', () => {
    const hs = holes(9);
    const r1 = makeRound({ holes: hs });
    const r2 = makeRound({ holes: hs });
    expect(strokeIndexMap(r1)).toBe(strokeIndexMap(r1));
    expect(strokeIndexMap(r2)).toBe(strokeIndexMap(r1));

    const r3 = makeRound({
      holes: [
        { number: 1, par: 4, strokeIndex: 2 },
        { number: 2, par: 4, strokeIndex: 1 },
      ],
    });
    expect(strokeIndexMap(r3)).not.toBe(strokeIndexMap(r1));
    expect(strokeIndexMap(r3)).toEqual({ 1: 2, 2: 1 });
  });

  it('memoizes courseHandicapFor and playingHandicap per Round without stale values on new rounds', () => {
    const hs = holes(18);
    const p1 = { id: 'p1', name: 'Al', index: 14 };
    const r1 = {
      ...makeRound({
        holes: hs,
        players: [p1],
        options: { allowanceByGame: { skins: 50 } },
      }),
      slope: 131,
      rating: 74.2,
    };
    expect(courseHandicapFor(r1, p1)).toBe(18);
    expect(courseHandicapFor(r1, p1)).toBe(18);
    expect(playingHandicap(r1, 'p1')).toBe(18);
    expect(playingHandicap(r1, 'p1', 'skins')).toBe(9);
    expect(playingHandicap(r1, 'p1', 'skins')).toBe(9);

    const r2 = {
      ...r1,
      options: { ...r1.options, allowanceByGame: { skins: 80 } },
    };
    expect(playingHandicap(r2, 'p1', 'skins')).toBe(14);
  });
});
