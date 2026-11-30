import { describe, it, expect } from 'vitest';
import { makeRound, holes } from './testFixtures';
import { bbbCounts, bbbOnHole, computeBbb, bbbMoney, setBbb } from './bbb';

const mk = (bbb?: Record<number, Partial<Record<'bingo' | 'bango' | 'bongo', string>>>) =>
  makeRound({
    players: [
      { id: 'a', name: 'Al' },
      { id: 'b', name: 'Bo' },
      { id: 'c', name: 'Cy' },
    ],
    games: ['bbb'],
    holes: holes(9),
    bbb,
  });

describe('Bingo Bango Bongo', () => {
  it('toggles, reassigns, and prunes empty holes', () => {
    let r = mk();
    r = { ...r, bbb: setBbb(r, 1, 'bingo', 'a') };
    expect(bbbOnHole(r, 1)).toEqual({ bingo: 'a' });

    // Reassigning moves the point cleanly to Bo
    r = { ...r, bbb: setBbb(r, 1, 'bingo', 'b') };
    expect(bbbOnHole(r, 1)).toEqual({ bingo: 'b' });

    // Tapping Bo again clears it and prunes hole 1
    r = { ...r, bbb: setBbb(r, 1, 'bingo', 'b') };
    expect(bbbOnHole(r, 1)).toEqual({});
    expect(r.bbb).toEqual({});
  });

  it('tallies points and ranks leaders', () => {
    const r = mk({
      1: { bingo: 'a', bango: 'b', bongo: 'a' },
      2: { bingo: 'c', bango: 'a', bongo: 'b' },
    });
    expect(bbbCounts(r)).toEqual({ a: 3, b: 2, c: 1 });

    const res = computeBbb(r);
    expect(res.status).toBe('Al leads on 3');
    expect(res.standings.map((s) => [s.label, s.value, s.rank])).toEqual([
      ['Al', 3, 1],
      ['Bo', 2, 2],
      ['Cy', 1, 3],
    ]);
  });

  it('ignores claims on removed players or unplayed holes', () => {
    const r = mk({
      1: { bingo: 'ghost', bango: 'a' },
      18: { bongo: 'b' },
    });
    expect(bbbCounts(r)).toEqual({ a: 1, b: 0, c: 0 });
  });

  it('settles zero-sum per point against every other player', () => {
    const r = mk({
      1: { bingo: 'a', bango: 'a', bongo: 'b' },
    });
    // Al: 2, Bo: 1, Cy: 0 -> stake $2
    // Al vs Bo (+1*2) + Al vs Cy (+2*2) = +6
    // Bo vs Al (-1*2) + Bo vs Cy (+1*2) = 0
    // Cy vs Al (-2*2) + Cy vs Bo (-1*2) = -6
    const net = bbbMoney(r, 2);
    expect(net).toEqual({ a: 6, b: 0, c: -6 });
    expect(Object.values(net).reduce((sum, v) => sum + v, 0)).toBe(0);
  });
});
