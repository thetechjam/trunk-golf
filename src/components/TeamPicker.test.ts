import { describe, it, expect } from 'vitest';
import { balancedAssign, canAutoBalance } from '../games/teamBalance';

describe('TeamPicker auto-balance', () => {
  it('detects when handicaps differ enough to balance', () => {
    expect(
      canAutoBalance([
        { id: 'a', name: 'Al', handicap: 10 },
        { id: 'b', name: 'Bo', handicap: 10 },
        { id: 'c', name: 'Cy', handicap: 10 },
        { id: 'd', name: 'Di', handicap: 10 },
      ])
    ).toBe(false);

    expect(
      canAutoBalance([
        { id: 'a', name: 'Al', handicap: 4 },
        { id: 'b', name: 'Bo', handicap: 10 },
        { id: 'c', name: 'Cy', handicap: 14 },
        { id: 'd', name: 'Di', handicap: 22 },
      ])
    ).toBe(true);
  });

  it('pairs lowest + highest vs middle two for tightest handicap balance', () => {
    const players = [
      { id: 'a', name: 'Al', handicap: 14 },
      { id: 'b', name: 'Bo', handicap: 4 },
      { id: 'c', name: 'Cy', handicap: 22 },
      { id: 'd', name: 'Di', handicap: 10 },
    ];
    expect(balancedAssign(players)).toEqual({
      b: 'A', // 4
      c: 'A', // 22 -> combined 26
      d: 'B', // 10
      a: 'B', // 14 -> combined 24
    });
  });

  it('respects active four when a fifth player is sitting out', () => {
    const players = [
      { id: 'a', name: 'Al', handicap: 2 },
      { id: 'b', name: 'Bo', handicap: 8 },
      { id: 'c', name: 'Cy', handicap: 12 },
      { id: 'd', name: 'Di', handicap: 18 },
      { id: 'e', name: 'Ed', handicap: 24 },
    ];
    // Al is out; Bo, Cy, Di, Ed are active
    const assign = balancedAssign(players, { a: '-', b: 'A', c: 'A', d: 'B', e: 'B' });
    expect(assign).toEqual({
      a: '-',
      b: 'A', // 8
      e: 'A', // 24 -> 32
      c: 'B', // 12
      d: 'B', // 18 -> 30
    });
  });
});
