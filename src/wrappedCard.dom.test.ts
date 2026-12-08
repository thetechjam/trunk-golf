// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Wrapped } from './wrapped';
import { renderWrappedCard } from './wrappedCard';

let drawn: string[] = [];
let canvases: { width: number; height: number }[] = [];
let framedHeights: number[] = [];

beforeEach(() => {
  drawn = [];
  canvases = [];
  framedHeights = [];
  const ctx = new Proxy(
    {
      fillText: (t: string) => void drawn.push(t),
      measureText: (t: string) => ({ width: t.length * 20 }),
      strokeRect: (_x: number, _y: number, _w: number, h: number) => {
        framedHeights.push(h);
      },
    } as Record<string, unknown>,
    {
      get: (target, key) => (key in target ? target[key as string] : () => {}),
      set: () => true,
    }
  );
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return real(tag);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: (b: Blob) => void) => cb(new Blob(['png'])),
    };
    canvases.push(canvas);
    return canvas;
  }) as typeof document.createElement);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
});
afterEach(() => vi.restoreAllMocks());

const sampleWrapped = (over: Partial<Wrapped> = {}): Wrapped => ({
  year: 2026,
  rounds: 5,
  holes: 90,
  courses: 2,
  homeCourse: { name: 'Pine Hollow', rounds: 3 },
  moneyMoved: 240,
  birdies: 12,
  bank: { name: 'Al', value: 120 },
  atm: { name: 'Bo', value: -80 },
  best: { name: 'Al', value: -3, course: 'Pine Hollow' },
  skins: { name: 'Al', value: 14 },
  rivalry: { a: 'Al', b: 'Bo', shared: 4, aWins: 3, bWins: 1 },
  ...over,
});

describe('renderWrappedCard', () => {
  it('draws totals, superlatives, and sign-off on a tightly sized single canvas', async () => {
    await renderWrappedCard(sampleWrapped());
    expect(canvases).toHaveLength(1);
    expect(canvases[0].width).toBe(1080);
    expect(canvases[0].height).toBe(1386);
    expect(framedHeights[0]).toBe(canvases[0].height - 52);
    expect(drawn[0]).toBe('TRUNK');
    expect(drawn[1]).toBe('2026 WRAPPED');
    expect(drawn.at(-1)).toBe('SCORED WITH TRUNK · TRUNK.GOLF');
  });

  it('sizes tightly when there are no superlative rows', async () => {
    await renderWrappedCard(
      sampleWrapped({
        moneyMoved: 0,
        bank: null,
        atm: null,
        best: null,
        skins: null,
        rivalry: null,
      })
    );
    expect(canvases).toHaveLength(1);
    expect(canvases[0].height).toBe(726);
    expect(framedHeights[0]).toBe(canvases[0].height - 52);
    expect(drawn.some((t) => t.includes('NOBODY PLAYED FOR ANYTHING'))).toBe(true);
  });
});
