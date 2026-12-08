import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** index.css is a list of @imports; this is the stylesheet they make, in order, comments out. */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const css = [...read('./index.css').matchAll(/@import '([^']+)'/g)]
  .map((m) => read(m[1]))
  .join('\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');
/**
 * Every style rule with the at-rules it sits in (outermost first), so a rule
 * inside a media query is not mistaken for one that always applies.
 */
const parsed = (() => {
  const out: { at: string; selectors: string[]; body: string }[] = [];
  const open: string[] = [];
  let buf = '';
  for (const ch of css) {
    if (ch === '{') {
      open.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      const prelude = open.pop() ?? '';
      if (!prelude.startsWith('@')) {
        out.push({
          at: open.filter((p) => p.startsWith('@')).join(' '),
          selectors: prelude.split(',').map((s) => s.trim()),
          body: buf,
        });
      }
      buf = '';
    } else buf += ch;
  }
  return out;
})();
/** Bodies of the rules whose selector list contains `selector`, unconditional unless `at` names an at-rule. */
const rules = (selector: string, at = '') =>
  parsed.filter((r) => r.at === at && r.selectors.includes(selector)).map((r) => r.body);
/** The last value a selector's own rules give a property, as the cascade would. */
const last = (selector: string, prop: string, at = '') =>
  rules(selector, at)
    .flatMap((body) => [...body.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'g'))])
    .map((m) => m[1].trim())
    .at(-1);
/** The query under which the header goes back to scrolling with the page. */
const SHORT_LANDSCAPE = '@media (orientation: landscape) and (max-height: 500px)';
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

  it('stops its opaque box short of the focus rings beneath, but not of its own hit area', () => {
    const padding = block(last('.bar', 'padding'));
    // .bar .btn-ghost::after grows the 44px pill to var(--tap), half above and half below.
    expect(last('.bar .btn-ghost::after', 'inset')).toBe('calc((44px - var(--tap)) / 2) 0');
    const reach = (px(last(':root', '--tap')) - 44) / 2;
    expect(px(padding.bottom)).toBe(reach);
    expect(px(padding.top)).toBeGreaterThanOrEqual(reach);
  });

  it('keeps browser-driven scrolls from parking content under it or the status bar', () => {
    const pad = last('html:has(.screen > .bar)', 'scroll-padding-top');
    expect(pad).toMatch(/var\(--bar-pinned-h\)/);
    expect(pad).toMatch(/env\(safe-area-inset-top\)/);
  });
});

describe('pinned screen header in a short landscape', () => {
  it('scrolls with the page again, as it did before it was pinned', () => {
    expect(last('.bar', 'position', SHORT_LANDSCAPE)).toBe('static');
    expect(last('.bar', 'margin', SHORT_LANDSCAPE)).toBe('0');
    expect(last('.bar', 'padding', SHORT_LANDSCAPE)).toBe('0');
    expect(last('.bar', 'background', SHORT_LANDSCAPE)).toBe('none');
  });

  it('reserves no room for itself, so the chips and scroll padding drop to the inset', () => {
    expect(px(last(':root', '--bar-pinned-h', SHORT_LANDSCAPE))).toBe(0);
  });

  it('is the only media query that touches the header’s pinning', () => {
    const elsewhere = parsed.filter(
      (r) =>
        r.at &&
        r.at !== SHORT_LANDSCAPE &&
        (r.selectors.includes('.bar') || r.selectors.includes(':root')) &&
        /(?:^|;)\s*(?:position|top|margin|padding|--bar-pinned-h)\s*:/.test(r.body)
    );
    expect(elsewhere).toEqual([]);
  });
});

describe('status bar backing', () => {
  it('is a fixed strip the height of the status bar inset', () => {
    expect(last('body::before', 'position')).toBe('fixed');
    expect(last('body::before', 'top')).toBe('0');
    // Plus 1px over the header's padding where there is an inset, and not a
    // pixel more where there is none.
    expect(last('body::before', 'height')).toBe(
      'calc(env(safe-area-inset-top) + min(1px, env(safe-area-inset-top)))'
    );
    expect(last('body::before', 'background')).toBe('var(--bg)');
  });

  it('never takes a tap, and nothing on the page paints over it', () => {
    expect(last('body::before', 'pointer-events')).toBe('none');
    expect(Number(last('body::before', 'z-index'))).toBeGreaterThanOrEqual(
      Number(last('.bar', 'z-index'))
    );
  });
});

describe('banners above the screen', () => {
  it('step the first of them down below the strip, by the inset', () => {
    for (const [banner, gap] of [
      ['.sample-banner', 8],
      ['.unsaved', 12],
    ] as const) {
      expect(px(block(last(banner, 'margin')).top)).toBe(gap);
      for (const first of [`.app > ${banner}:first-child`, `.app > .update-live:empty + ${banner}`]) {
        expect(last(first, 'margin-top')).toBe(`calc(${gap}px + env(safe-area-inset-top))`);
      }
    }
  });

  it('leave the arriving course screen below the status bar too', () => {
    expect(last('.screen.arriving.arriving-wide', 'padding-top')).toBe(
      'calc(24px + env(safe-area-inset-top))'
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
