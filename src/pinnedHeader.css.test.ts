import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** index.css is a list of @imports; this is the stylesheet they make, in order, comments out. */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const css = [...read('./index.css').matchAll(/@import '([^']+)'/g)]
  .map((m) => read(m[1]))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');
/** Bodies of every rule whose selector list contains `selector`. */
const rules = (selector: string) =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').some((s) => s.trim() === selector))
    .map((m) => m[2]);
/** The last value a selector's own rules give a property, as the cascade would. */
const last = (selector: string, prop: string) =>
  rules(selector)
    .flatMap((body) => [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))])
    .map((m) => m[1].trim())
    .at(-1);
const px = (v: string | undefined) => Number(/(-?\d+(?:\.\d+)?)px/.exec(v ?? '')?.[1]);
/** A shorthand's top and bottom values, splitting only between top-level calc()s. */
const block = (v: string | undefined) => {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of v ?? '') {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) parts.push(cur);
  return { top: parts[0], bottom: parts[2] ?? parts[0] };
};

/**
 * The page is viewport-fit=cover with a black-translucent status bar, so on an
 * iPhone whatever scrolls up past the clock is blurred and faded rather than
 * hidden. The screen header used to scroll with the page, and on any screen
 * long enough to scroll — Play with four players, the sample round — Back and
 * Finish ended up half under the clock. Layout is not measurable in happy-dom;
 * these pin the declarations that keep the header readable.
 */
describe('pinned screen header', () => {
  it('stays on screen below the status bar', () => {
    expect(last('.bar', 'position')).toBe('sticky');
    expect(last('.bar', 'top')).toMatch(/env\(safe-area-inset-top\)/);
  });

  it('is opaque, so content passes behind it rather than through it', () => {
    expect(last('.bar', 'background')).toBe('var(--bg)');
  });

  it('paints above the scorecard’s frozen columns that scroll under it', () => {
    const frozen = Number(last('.sc-name', 'z-index'));
    expect(Number(last('.bar', 'z-index'))).toBeGreaterThan(frozen);
  });

  it('takes back its own padding, so the header does not move at rest', () => {
    const margin = block(last('.bar', 'margin'));
    const padding = block(last('.bar', 'padding'));
    expect(px(padding.top)).toBeGreaterThan(0);
    expect(px(margin.top)).toBe(-px(padding.top));
    expect(px(margin.bottom)).toBe(-px(padding.bottom));
  });

  it('declares its pinned height as the 44px header buttons plus that padding', () => {
    const padding = block(last('.bar', 'padding'));
    expect(px(last(':root', '--bar-pinned-h'))).toBe(44 + px(padding.top) + px(padding.bottom));
  });

  it('keeps browser-driven scrolls from parking content under it', () => {
    expect(last('html:has(.screen > .bar)', 'scroll-padding-top')).toMatch(/var\(--bar-pinned-h\)/);
  });
});

describe('status bar backing', () => {
  it('is a fixed strip the height of the status bar inset', () => {
    expect(last('body::before', 'position')).toBe('fixed');
    expect(last('body::before', 'top')).toBe('0');
    expect(last('body::before', 'height')).toBe('env(safe-area-inset-top)');
    expect(last('body::before', 'background')).toBe('var(--bg)');
  });

  it('never takes a tap, and nothing on the page paints over it', () => {
    expect(last('body::before', 'pointer-events')).toBe('none');
    expect(Number(last('body::before', 'z-index'))).toBeGreaterThanOrEqual(
      Number(last('.bar', 'z-index'))
    );
  });
});

describe('Board tab jump chips', () => {
  it('stick directly beneath the pinned header, not under it', () => {
    const top = last('.board-jump', 'top') ?? '';
    expect(top).toMatch(/var\(--bar-pinned-h\)/);
    expect(top).toMatch(/env\(safe-area-inset-top\)/);
  });
});
