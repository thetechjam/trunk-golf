import { describe, it, expect } from 'vitest';
import { sampleRound, SAMPLE_ID } from './sampleRound';
import { computeSkins } from './games/skins';
import { computeSettlement } from './games/settlement';
import { completedHoleCount } from './games/util';

describe('the sample round', () => {
  const round = sampleRound(new Date(2026, 10, 30));

  it('is marked so it is never taken for a round somebody played', () => {
    expect(round.sample).toBe(true);
    expect(round.id).toBe(SAMPLE_ID);
    expect(round.date).toBe('2026-11-30');
  });

  it('is nine holes with six played and three left to tap', () => {
    expect(round.holes).toHaveLength(9);
    expect(completedHoleCount(round)).toBe(6);
    expect(round.status).toBe('in_progress');
  });

  it('opens with skins already won and a carry riding on the next hole', () => {
    const skins = computeSkins(round);
    const won = Object.fromEntries(skins.standings.map((s) => [s.label, s.value]));
    expect(won).toEqual({ Al: 1, Bo: 2, Cy: 1, Di: 0 });
    expect(skins.status).toBe('2 skins carried over');
  });

  it('has money on it, so the ticker and the settle-up have something to show', () => {
    const settlement = computeSettlement(round);
    expect(settlement.active).toBe(true);
    expect(Object.values(settlement.totals).some((n) => n !== 0)).toBe(true);
  });
});
