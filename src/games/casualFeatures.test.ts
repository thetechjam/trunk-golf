import { describe, it, expect } from 'vitest';
import { makeRound, holes, player, scoresFrom } from './testFixtures';
import { formatMoney, formatSignedMoney, paymentCopyText } from './settlement';
import { netDoubleBogey } from './handicap';
import { computeSkins } from './skins';
import { computeMatchPlay } from './matchPlay';
import { computeNassau, nassauMoney } from './nassau';
import { holeStrokesByGame } from './strokeDisplay';
import { computeStats } from '../stats';
import { packRound, unpackRound } from '../shareLink';

describe('StakeMode formatting and stats isolation', () => {
  it('formats cash, points, and drinks cleanly', () => {
    expect(formatMoney(5, 'cash')).toBe('$5');
    expect(formatMoney(1, 'points')).toBe('1 pt');
    expect(formatMoney(5, 'points')).toBe('5 pts');
    expect(formatMoney(-3, 'points')).toBe('−3 pts');
    expect(formatSignedMoney(4, 'points')).toBe('+4 pts');
    expect(formatMoney(1, 'drinks')).toBe('1 drink');
    expect(formatMoney(2, 'drinks')).toBe('2 drinks');
    expect(formatSignedMoney(-2, 'drinks')).toBe('−2 drinks');
    expect(paymentCopyText({ from: 'Al', to: 'Bo', amount: 2 }, 'Pebble', 'drinks')).toBe(
      'Al owes Bo 2 drinks (Pebble)'
    );
  });

  it('excludes points and drinks rounds from lifetime cash money stats', () => {
    const hs = holes(9);
    const drinksRound = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['skins'],
      options: { stakeMode: 'drinks', stakes: { skins: 2 } },
      scores: scoresFrom(hs, {
        a: [3, 4, 4, 4, 4, 4, 4, 4, 4],
        b: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      }),
      status: 'finished',
    });
    const stats = computeStats([drinksRound]);
    expect(stats.moneyMoved).toBe(0);
    expect(stats.players.every((p) => p.money === 0)).toBe(true);
  });
});

describe('Regular-round X pickup (Net Double Bogey)', () => {
  it('computes USGA net double bogey from par + 2 + handicap strokes', () => {
    const hs = holes(18, 4);
    const r = makeRound({
      holes: hs,
      players: [player('a', 'Al', 0), player('b', 'Bo', 18), player('c', 'Cy', 20)],
      games: ['strokePlay'],
      options: { useNet: true },
    });
    // Hole 1 is SI 1 -> Al gets 0, Bo gets 1, Cy gets 2
    expect(netDoubleBogey(r, 'a', hs[0])).toBe(6);
    expect(netDoubleBogey(r, 'b', hs[0])).toBe(7);
    expect(netDoubleBogey(r, 'c', hs[0])).toBe(8);
  });

  it('prevents a picked-up player from winning a skin or tying a match hole against a holed-out score', () => {
    const hs = holes(9, 4);
    const r = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['skins', 'matchPlay'],
      scores: scoresFrom(hs, {
        a: [6], // picked up with NDB 6
        b: [7], // holed out for 7
      }),
      pickups: { 1: ['a'] },
    });
    // Bo wins skin #1 and match hole #1 despite 7 > 6 because Al picked up
    const skins = computeSkins(r);
    expect(skins.standings.find((s) => s.playerId === 'b')?.value).toBe(1);
    const mp = computeMatchPlay(r);
    expect(mp.status).toBe('Bo 1 UP · 8 to play');
  });
});

describe('Incomplete match push mode', () => {
  it('pushes unfinished segments when incompleteMatch is push, while keeping closed-out segments', () => {
    const hs = holes(18, 4);
    const r = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['nassau'],
      options: { incompleteMatch: 'push', stakes: { nassau: 10 } },
      scores: scoresFrom(hs, {
        // Front 9: Al wins holes 1–5 -> closed out 5&4!
        // Back 9: only hole 10 played (Al wins) -> unfinished (8 holes blank)
        a: [3, 3, 3, 3, 3, 4, 4, 4, 4, 3],
        b: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
      }),
      status: 'finished',
    });
    const res = computeNassau(r);
    // Front 9 stood (Al won), Back 9 pushed, Total pushed (Al 6 UP with 8 holes left)
    expect(res.standings[0].detail).toContain('Al won');
    expect(res.standings[1].detail).toContain('pushed');
    expect(res.standings[2].detail).toContain('pushed');
    // Only the Front 9 ($10) pays out
    expect(nassauMoney(r, 10)).toEqual({ a: 10, b: -10 });

    // Roundtrips over share link
    const decoded = unpackRound(packRound(r)!);
    if (!decoded.ok) throw new Error(decoded.error);
    expect(decoded.round.options.incompleteMatch).toBe('push');
  });
});

describe('Hole strokes breakdown popover helper', () => {
  it('reports per-game strokes when mixing full-allowance Skins and 90% four-ball Nassau', () => {
    const hs = holes(18, 4);
    const r = makeRound({
      holes: hs,
      players: [
        player('a', 'Al', 6),
        player('b', 'Bo', 16),
        player('c', 'Cy', 10),
        player('d', 'Di', 20),
      ],
      games: ['skins', 'nassau'],
      options: {
        useNet: true,
        nassau: { mode: '2v2', teamA: ['a', 'b'], teamB: ['c', 'd'] },
      },
    });
    const breakdown = holeStrokesByGame(r, hs[0]); // SI 1
    expect(breakdown.map((b) => b.game)).toEqual(['skins', 'nassau']);
    // In Skins (100% full), all four receive a stroke on SI 1
    expect(breakdown[0].strokes.map((s) => s.playerId)).toEqual(['a', 'b', 'c', 'd']);
    // In Nassau (off low man Al = 6), Al gets 0 while Bo, Cy, Di get strokes
    expect(breakdown[1].strokes.map((s) => s.playerId)).toEqual(['b', 'c', 'd']);
  });
});
