import { describe, it, expect } from 'vitest';
import { matchingTeePreset, teePresetsFor } from './teePresets';
import { holes } from '../games/testFixtures';

describe('tee box presets', () => {
  it('scales standard USGA slope & rating cleanly for 18 and 9 holes', () => {
    const h18 = holes(18, 4); // par 72
    const p18 = teePresetsFor(h18);
    expect(p18.map((t) => t.id)).toEqual(['black', 'blue', 'white', 'gold', 'red']);
    const blue18 = p18.find((t) => t.id === 'blue')!;
    expect(blue18.slope).toBe(128);
    expect(blue18.rating).toBe(72.6);

    const h9 = holes(9, 4); // par 36
    const p9 = teePresetsFor(h9);
    const blue9 = p9.find((t) => t.id === 'blue')!;
    expect(blue9.slope).toBe(128);
    expect(blue9.rating).toBe(36.3);
  });

  it('matches active tee preset from slope & rating', () => {
    const h18 = holes(18, 4);
    expect(matchingTeePreset(h18, 120, 70.6)).toBe('white');
    expect(matchingTeePreset(h18, 125, 70.6)).toBeNull();
  });
});
