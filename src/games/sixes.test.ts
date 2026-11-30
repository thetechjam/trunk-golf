import { describe, it, expect } from 'vitest';
import { computeSixes, sixesMoney, sixesSegments, sixesSegmentForHole } from './sixes';
import { makeRound, player, holes, scoresFrom } from './testFixtures';

describe('Sixes (6-6-6)', () => {
  const players4 = () => [
    player('p1', 'Al', 4),
    player('p2', 'Bo', 8),
    player('p3', 'Cy', 12),
    player('p4', 'Di', 16),
  ];

  it('requires exactly 4 players', () => {
    const r = makeRound({
      players: players4().slice(0, 3),
      holes: holes(18),
      games: ['sixes'],
    });
    expect(computeSixes(r).status).toBe('Needs 4 players');
    expect(Object.values(sixesMoney(r, 10)).every((v) => v === 0)).toBe(true);
  });

  it('rotates partners across three 6-hole segments on 18 holes', () => {
    const r = makeRound({ players: players4(), holes: holes(18), games: ['sixes'] });
    const segs = sixesSegments(r);
    expect(segs).toHaveLength(3);
    expect(segs.map((s) => s.label)).toEqual(['Holes 1–6', 'Holes 7–12', 'Holes 13–18']);
    expect(segs[0].a.ids).toEqual(['p1', 'p2']);
    expect(segs[1].a.ids).toEqual(['p1', 'p3']);
    expect(segs[2].a.ids).toEqual(['p1', 'p4']);
    expect(sixesSegmentForHole(r, 8)?.index).toBe(2);
  });

  it('splits 9-hole rounds cleanly into 3-3-3 segments', () => {
    const r = makeRound({ players: players4(), holes: holes(9), games: ['sixes'] });
    const segs = sixesSegments(r);
    expect(segs.map((s) => s.label)).toEqual(['Holes 1–3', 'Holes 4–6', 'Holes 7–9']);
  });

  it('settles zero-sum across all three segments', () => {
    const hs = holes(18);
    // p1 shoots 3 on every hole -> wins all 3 segments with each partner!
    const r = makeRound({
      players: players4(),
      holes: hs,
      games: ['sixes'],
      options: { useNet: false },
      scores: scoresFrom(hs, {
        p1: Array(18).fill(3),
        p2: Array(18).fill(4),
        p3: Array(18).fill(4),
        p4: Array(18).fill(4),
      }),
      status: 'finished',
    });

    const net = sixesMoney(r, 10);
    // p1 wins all 3 (+30); p2, p3, p4 each win 1 with p1 and lose 2 against p1 (-10 each)
    expect(net).toEqual({ p1: 30, p2: -10, p3: -10, p4: -10 });
    expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);
    expect(computeSixes(r).status).toBe('Al · 3 wins');
  });
});
