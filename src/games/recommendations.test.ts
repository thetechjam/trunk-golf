import { describe, it, expect } from 'vitest';
import { recommendGamesForSpread } from './recommendations';
import type { Player } from '../types';

const p = (id: string, name: string, handicap?: number, index?: number): Player => ({
  id,
  name,
  ...(handicap !== undefined ? { handicap } : {}),
  ...(index !== undefined ? { index } : {}),
});

describe('recommendGamesForSpread', () => {
  it('returns null when fewer than two players have handicaps', () => {
    expect(recommendGamesForSpread([p('1', 'Al'), p('2', 'Bo')])).toBeNull();
    expect(recommendGamesForSpread([p('1', 'Al', 10), p('2', 'Bo')])).toBeNull();
  });

  it('returns null when spread is tight (< 6 strokes)', () => {
    expect(
      recommendGamesForSpread([p('1', 'Al', 8), p('2', 'Bo', 12), p('3', 'Cy', 10), p('4', 'Di', 13)])
    ).toBeNull();
  });

  it('recommends Bingo Bango Bongo + Stableford for a wide spread (>= 10)', () => {
    const rec = recommendGamesForSpread([
      p('1', 'Al', 4),
      p('2', 'Bo', 18),
      p('3', 'Cy', 12),
      p('4', 'Di', 24),
    ]);
    expect(rec).not.toBeNull();
    expect(rec!.headline).toBe('20-stroke spread');
    expect(rec!.games).toEqual(['bbb', 'stableford']);
  });

  it('recommends Sixes + Skins for a moderate spread (6-9) with 4 players', () => {
    const rec = recommendGamesForSpread([
      p('1', 'Al', 6),
      p('2', 'Bo', 10),
      p('3', 'Cy', 12),
      p('4', 'Di', 14),
    ]);
    expect(rec).not.toBeNull();
    expect(rec!.headline).toBe('8-stroke spread · 4 players');
    expect(rec!.games).toEqual(['sixes', 'skins']);
  });

  it('recommends Nine Point + Skins for a moderate spread with 3 players', () => {
    const rec = recommendGamesForSpread([
      p('1', 'Al', 6),
      p('2', 'Bo', 11),
      p('3', 'Cy', 13),
    ]);
    expect(rec).not.toBeNull();
    expect(rec!.games).toEqual(['nines', 'skins']);
  });

  it('recommends Quota + Skins for a moderate spread with 2 players (and reads USGA index)', () => {
    const rec = recommendGamesForSpread([
      p('1', 'Al', undefined, 5.2),
      p('2', 'Bo', undefined, 12.7),
    ]);
    expect(rec).not.toBeNull();
    expect(rec!.headline).toBe('7.5-stroke spread');
    expect(rec!.games).toEqual(['quota', 'skins']);
  });

  it('hides the recommendation when the suggested games are already selected', () => {
    const players = [p('1', 'Al', 4), p('2', 'Bo', 22)];
    expect(recommendGamesForSpread(players, ['bbb', 'stableford'])).toBeNull();
    expect(recommendGamesForSpread(players, ['stableford', 'bbb'])).toBeNull();
  });
});
