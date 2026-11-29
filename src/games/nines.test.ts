import { describe, it, expect } from 'vitest';
import { computeNines, ninesHolePoints, ninesMoney } from './nines';
import { computeSettlement } from './settlement';
import { gameLockReason, validateGames } from './roundEdits';
import { makeRound, player, holes, scoresFrom } from './testFixtures';

const THREE = [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')];

describe('ninesHolePoints', () => {
  it('awards 5-3-1 when all three scores are distinct', () => {
    expect(ninesHolePoints([3, 4, 5])).toEqual([5, 3, 1]);
    expect(ninesHolePoints([5, 3, 4])).toEqual([1, 5, 3]);
    expect(ninesHolePoints([4, 5, 3])).toEqual([3, 1, 5]);
  });

  it('awards 4-4-1 when two players tie for low', () => {
    expect(ninesHolePoints([3, 3, 5])).toEqual([4, 4, 1]);
    expect(ninesHolePoints([5, 4, 4])).toEqual([1, 4, 4]);
    expect(ninesHolePoints([4, 6, 4])).toEqual([4, 1, 4]);
  });

  it('awards 5-2-2 when two players tie for second', () => {
    expect(ninesHolePoints([3, 5, 5])).toEqual([5, 2, 2]);
    expect(ninesHolePoints([5, 3, 5])).toEqual([2, 5, 2]);
    expect(ninesHolePoints([5, 5, 3])).toEqual([2, 2, 5]);
  });

  it('awards 3-3-3 when all three tie', () => {
    expect(ninesHolePoints([4, 4, 4])).toEqual([3, 3, 3]);
  });
});

describe('computeNines', () => {
  it('totals points across completed holes, skipping incomplete holes', () => {
    const hs = holes(4);
    const r = makeRound({
      players: THREE,
      holes: hs,
      games: ['nines'],
      scores: scoresFrom(hs, {
        p1: [3, 4, 4, 3], // h1: 5, h2: 4, h3: 3, h4: skipped -> 12
        p2: [4, 4, 4, 4], // h1: 3, h2: 4, h3: 3, h4: skipped -> 10
        p3: [5, 5, 4, null], // h1: 1, h2: 1, h3: 3, h4: skipped -> 5
      }),
    });
    const res = computeNines(r);
    expect(res.title).toBe('Nine Point');
    expect(res.status).toBe('Al leads · 12 pts');
    expect(res.standings.map((s) => [s.playerId, s.value])).toEqual([
      ['p1', 12],
      ['p2', 10],
      ['p3', 5],
    ]);
  });

  it('supports net scoring with handicaps', () => {
    const hs = holes(1, [4]);
    const r = makeRound({
      players: [player('p1', 'Al', 0), player('p2', 'Bo', 9), player('p3', 'Cy', 0)],
      holes: hs,
      games: ['nines'],
      options: { useNet: true },
      scores: scoresFrom(hs, { p1: [4], p2: [4], p3: [5] }),
    });
    // Bo gets 1 stroke (net 3), Al net 4, Cy net 5 -> Bo 5, Al 3, Cy 1.
    const res = computeNines(r);
    expect(res.title).toBe('Nine Point (Net)');
    expect(res.standings.map((s) => [s.playerId, s.value])).toEqual([
      ['p2', 5],
      ['p1', 3],
      ['p3', 1],
    ]);
  });

  it('settles zero-sum money via field-difference per point', () => {
    const hs = holes(1);
    const r = makeRound({
      players: THREE,
      holes: hs,
      games: ['nines'],
      options: { stakes: { nines: 2 } },
      scores: scoresFrom(hs, { p1: [3], p2: [4], p3: [5] }),
    });
    // Points: 5, 3, 1 -> diffs vs rivals: Al +6, Bo 0, Cy -6 -> at $2/pt: +12, 0, -12.
    const s = computeSettlement(r);
    expect(s.totals).toEqual({ p1: 12, p2: 0, p3: -12 });
    expect(s.transactions).toEqual([{ from: 'Cy', to: 'Al', amount: 12 }]);
  });

  it('returns zero points and zero money when group size is not 3', () => {
    const hs = holes(2);
    const four = [...THREE, player('p4', 'Di')];
    const r = makeRound({
      players: four,
      holes: hs,
      games: ['nines'],
      scores: scoresFrom(hs, { p1: [3, 4], p2: [4, 4], p3: [5, 4], p4: [4, 5] }),
    });
    const res = computeNines(r);
    expect(res.status).toBe('Nine Point is a 3-player game');
    expect(res.standings.every((s) => s.value === 0)).toBe(true);
    expect(ninesMoney(r, 5)).toEqual({ p1: 0, p2: 0, p3: 0, p4: 0 });
  });

  it('locks Nine Point in roundEdits whenever the roster is not 3 players', () => {
    const two = makeRound({ players: THREE.slice(0, 2), games: ['skins'] });
    const four = makeRound({ players: [...THREE, player('p4', 'Di')], games: ['skins'] });
    const three = makeRound({ players: THREE, games: ['skins'] });

    expect(gameLockReason(two, 'nines')).toBe('Nine Point is a 3-player game.');
    expect(gameLockReason(four, 'nines')).toBe('Nine Point is a 3-player game.');
    expect(gameLockReason(three, 'nines')).toBeNull();
    expect(validateGames(four, ['skins', 'nines'])).toBe('Nine Point is a 3-player game.');
  });
});
