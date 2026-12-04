import { describe, it, expect } from 'vitest';
import type { SavedLeaguePreset } from './types';
import {
  packLeaguePreset,
  unpackLeaguePreset,
  encodeLeaguePreset,
  decodeLeaguePreset,
  leaguePresetClash,
  asSeparateLeaguePreset,
  LEAGUE_PRESET_FORMAT,
} from './shareLeague';
import { LEAGUE_KEY, sharedFromHash, shareUrl, shareUrlQR } from './shareLink';

const sampleHoles = [4, 4, 3, 5, 4, 4, 3, 4, 5].map((par, i) => ({
  number: i + 1,
  par,
  strokeIndex: i + 1,
}));

const deerfield: SavedLeaguePreset = {
  id: 'lp1',
  name: 'Deerfield Thursday League',
  course: {
    name: 'Deerfield Golf Club',
    holes: sampleHoles,
    slope: 124,
    rating: 35.6,
  },
  rules: {
    strokeBaseline: 'foursome',
    teamFormat: 'bestBall',
    maxStrokes: 9,
    maxScore: 9,
    autoOrderAB: true,
  },
  updatedAt: 100,
};

const customLeague: SavedLeaguePreset = {
  id: 'lp2',
  name: 'Tuesday Twilight',
  course: {
    name: 'Pine Valley',
    holes: sampleHoles,
  },
  rules: {
    strokeBaseline: 'match',
    teamFormat: 'combined',
    maxStrokes: null,
    maxScore: null,
    autoOrderAB: false,
  },
  updatedAt: 200,
};

describe('packLeaguePreset / unpackLeaguePreset', () => {
  it('omits default rules to keep QR payloads compact and restores course details', () => {
    const packed = packLeaguePreset(deerfield);
    expect(packed.v).toBe(LEAGUE_PRESET_FORMAT);
    expect(packed.r).toBeUndefined();
    expect(packed.c?.n).toBe('Deerfield Golf Club');

    const res = unpackLeaguePreset(packed);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.preset.name).toBe('Deerfield Thursday League');
    expect(res.preset.rules).toBeUndefined();
    expect(res.preset.course?.name).toBe('Deerfield Golf Club');
    expect(res.preset.course?.holes).toEqual(sampleHoles);
    expect(res.preset.course?.slope).toBe(124);
    expect(res.preset.course?.rating).toBe(35.6);
  });

  it('preserves non-default rule overrides across pack/unpack', () => {
    const packed = packLeaguePreset(customLeague);
    expect(packed.r).toEqual({
      strokeBaseline: 'match',
      teamFormat: 'combined',
      maxStrokes: null,
      maxScore: null,
      autoOrderAB: false,
    });
    const res = unpackLeaguePreset(packed);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.preset.rules).toEqual(packed.r);
  });

  it('rejects damaged payloads and future format versions', () => {
    expect(unpackLeaguePreset(null).ok).toBe(false);
    expect(unpackLeaguePreset({ v: LEAGUE_PRESET_FORMAT + 1, n: 'Future' })).toEqual({
      ok: false,
      error: expect.stringMatching(/newer version/),
      newer: true,
    });
    expect(unpackLeaguePreset({ v: 1, n: '' })).toEqual({ ok: false, error: 'That link is damaged.' });
    expect(unpackLeaguePreset({ v: 1, n: 'Bad Par', c: { n: 'X', h: [[99, 1]] } }).ok).toBe(false);
  });
});

describe('encodeLeaguePreset / decodeLeaguePreset + hash routing', () => {
  it('round-trips through deflate + base32 and parses #l= case-insensitively', async () => {
    const payload = await encodeLeaguePreset(customLeague);
    const url = shareUrl('https://trunk.golf/', payload, LEAGUE_KEY);
    const qrUrl = shareUrlQR('https://trunk.golf/', payload, LEAGUE_KEY);

    const parsed = sharedFromHash(new URL(url).hash);
    expect(parsed).toEqual({ kind: 'league', payload });

    const parsedQr = sharedFromHash(new URL(qrUrl).hash);
    expect(parsedQr?.kind).toBe('league');

    const decoded = await decodeLeaguePreset(parsedQr!.payload);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.preset.name).toBe('Tuesday Twilight');
    expect(decoded.preset.rules).toEqual(customLeague.rules);
    expect(decoded.preset.course?.name).toBe('Pine Valley');
  });
});

describe('leaguePresetClash', () => {
  it('detects new, same, and differing presets by name', () => {
    expect(leaguePresetClash(deerfield, [])).toEqual({ kind: 'new' });
    expect(leaguePresetClash({ ...deerfield, id: 'other' }, [deerfield]).kind).toBe('same');

    const changed: SavedLeaguePreset = {
      ...deerfield,
      id: 'other',
      rules: { teamFormat: 'combined' },
    };
    const clash = leaguePresetClash(changed, [deerfield]);
    expect(clash.kind).toBe('differs');
    if (clash.kind !== 'differs') return;
    expect(clash.changes[0]).toMatch(/Combined net/);
  });

  it('names a separate copy without colliding with existing presets', () => {
    const copy1 = asSeparateLeaguePreset(deerfield, [deerfield]);
    expect(copy1.name).toBe('Deerfield Thursday League (sent)');
    const copy2 = asSeparateLeaguePreset(deerfield, [deerfield, copy1]);
    expect(copy2.name).toBe('Deerfield Thursday League (sent 2)');
  });
});
