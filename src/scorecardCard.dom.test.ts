// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderScorecardCard } from './scorecardCard';
import { makeRound, player, holes, scoresFrom } from './games/testFixtures';

let drawn: string[] = [];

beforeEach(() => {
  drawn = [];
  const ctx = new Proxy(
    {
      fillText: (t: string) => void drawn.push(t),
      measureText: (t: string) => ({ width: t.length * 16 }),
    } as Record<string, unknown>,
    {
      get: (target, key) => (key in target ? target[key as string] : () => {}),
      set: () => true,
    }
  );
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return real(tag);
    return {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: (b: Blob) => void) => cb(new Blob(['png'])),
    };
  }) as typeof document.createElement);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
});
afterEach(() => vi.restoreAllMocks());

describe('the scorecard image markers', () => {
  it('draws skin stars, Nassau press badges, and the matching legend', async () => {
    const hs = holes(9);
    const r = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['skins', 'nassau'],
      presses: [5],
      scores: scoresFrom(hs, { p1: [4, 3, 4], p2: [4, 4, 4] }),
    });
    await renderScorecardCard(r);

    expect(drawn).toContain('P');
    expect(drawn).toContain('★2');
    expect(drawn.some((t) => t.includes('★ SKIN WON') && t.includes('P NASSAU PRESS STARTED'))).toBe(
      true
    );
  });
});
