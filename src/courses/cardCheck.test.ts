import { describe, it, expect } from 'vitest';
import { checkCard, parseCardNotes, MIN_NINE_SPLIT, type CardHole } from './cardCheck';
import { strokeIndexProblem, nineSplit } from '../games/strokeIndex';
import { realCard18 } from '../games/testFixtures';
import type { Hole } from '../types';

/**
 * The one check both the offline-list build and a live lookup put a card
 * through before trusting its stroke index. What it is protecting: a stroke
 * index that does not belong to the course moves handicap strokes, and the
 * money with them, with nothing on screen to show it.
 */

const NINE_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5]; // 36
const NINE_SI = [5, 1, 9, 3, 7, 2, 8, 4, 6];
const nine = (pars = NINE_PARS, si: (number | null)[] = NINE_SI): CardHole[] =>
  pars.map((par, i) => ({ number: i + 1, par, strokeIndex: si[i] }));

describe('the pars adding up', () => {
  it('passes a card that adds up to the course’s par', () => {
    const c = checkCard(realCard18(), [72]);
    expect(c.parsAddUp).toBe(true);
    expect(c.matchedPar).toBe(72);
    expect(c.shipStrokeIndex).toBe(true);
    expect(c.notes).toEqual([]);
  });

  it('passes a card that adds up to one tee’s par instead', () => {
    const c = checkCard(realCard18(), [71, 72, 70]);
    expect(c.parsAddUp).toBe(true);
    expect(c.matchedPar).toBe(72);
  });

  it('fails a card that adds up to none of them, and leaves its stroke index out', () => {
    // Delcastle, live on 2026-12-11: holes adding up to 87 against a listed 72.
    const card = realCard18().map((h, i) => ({ ...h, par: i < 15 ? h.par + 1 : h.par }));
    const c = checkCard(card, [72]);
    expect(c.parsAddUp).toBe(false);
    expect(c.matchedPar).toBeNull();
    expect(c.strokeIndex).toBe('ok');
    expect(c.shipStrokeIndex).toBe(false);
    expect(c.notes).toEqual(['P']);
  });

  it('takes a nine listed with its nine- and eighteen-hole pars', () => {
    // Golf Academy of Delaware is listed as 29 and 58.
    const pars29 = [3, 3, 3, 3, 4, 3, 3, 3, 4];
    expect(checkCard(nine(pars29), [29, 58]).parsAddUp).toBe(true);
    const pars28 = [3, 3, 3, 3, 4, 3, 3, 3, 3];
    const c = checkCard(nine(pars28), [29, 58]);
    expect(c.parsAddUp).toBe(false);
    expect(c.notes).toEqual(['P']);
  });

  it('ignores listed pars that are not positive whole numbers', () => {
    expect(checkCard(realCard18(), [0, -72, 72.5, null, '72']).parsAddUp).toBeNull();
    expect(checkCard(realCard18(), [0, 72]).parsAddUp).toBe(true);
  });

  it('cannot judge with nothing listed or a hole with no par, and does not ship then', () => {
    const none = checkCard(realCard18(), []);
    expect(none.parsAddUp).toBeNull();
    expect(none.shipStrokeIndex).toBe(false);
    // Not a "doesn't add up" note: nothing said it should.
    expect(none.notes).toEqual([]);

    const gap = checkCard(
      realCard18().map((h, i) => ({ ...h, par: i === 4 ? null : h.par })),
      [72]
    );
    expect(gap.parsAddUp).toBeNull();
    expect(gap.parsInRange).toBe(true);
    expect(gap.shipStrokeIndex).toBe(false);
  });

  it('holds a par outside 3–6 against the stroke index even when the total works', () => {
    const card = realCard18().map((h, i) => ({ ...h, par: i === 0 ? 7 : i === 1 ? 1 : h.par }));
    const c = checkCard(card, [72]);
    expect(c.parsAddUp).toBe(true);
    expect(c.parsInRange).toBe(false);
    expect(c.shipStrokeIndex).toBe(false);
    expect(c.notes).toEqual(['P']);
  });
});

describe('the shape of the card', () => {
  it('sorts the holes and takes 1–9 or 1–18', () => {
    const c = checkCard([...realCard18()].reverse(), [72]);
    expect(c.shape).toBe('ok');
    expect(c.holes.map((h) => h.number)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(checkCard(nine(), [36]).shape).toBe('ok');
  });

  it('turns away gaps, repeats, other lengths and a nine numbered from 10', () => {
    expect(checkCard([], [72]).shape).toBe('none');
    expect(checkCard(realCard18().filter((h) => h.number !== 7), [72]).shape).toBe('bad');
    expect(checkCard([...nine(), { number: 9, par: 4, strokeIndex: null }], [40]).shape).toBe('bad');
    expect(checkCard(realCard18().slice(0, 12), [72]).shape).toBe('bad');
    expect(checkCard(realCard18().slice(9), [36]).shape).toBe('bad');
    const bad = checkCard(realCard18().slice(0, 12), [48]);
    // Nothing judged on a card that is not going to be used.
    expect(bad.parsAddUp).toBeNull();
    expect(bad.shipStrokeIndex).toBe(false);
    expect(bad.notes).toEqual([]);
  });

  it('trims padding past the listed hole count', () => {
    // Dover Par 3, live: listed as 18 holes, carrying 19 and 20 at par 4 with
    // no stroke index; holes 1–18 add up to the listed par.
    const par3: CardHole[] = Array.from({ length: 18 }, (_, i) => ({
      number: i + 1,
      par: 3,
      strokeIndex: realCard18()[i].strokeIndex,
    }));
    const padded = [...par3, { number: 19, par: 4, strokeIndex: null }, { number: 20, par: 4 }];
    const c = checkCard(padded, [54], 18);
    expect(c.trimmed).toBe(true);
    expect(c.holes).toHaveLength(18);
    expect(c.shape).toBe('ok');
    expect(c.parsAddUp).toBe(true);
    expect(c.shipStrokeIndex).toBe(true);
  });

  it('trims a nine’s padding too, but only with the listed count to go on', () => {
    const padded = [...nine(), { number: 10, par: 4, strokeIndex: null }];
    expect(checkCard(padded, [36], 9).trimmed).toBe(true);
    const unlisted = checkCard(padded, [36]);
    expect(unlisted.trimmed).toBe(false);
    expect(unlisted.shape).toBe('bad');
  });

  it('does not trim extra holes that carry a stroke index — that is a longer card', () => {
    const card = [...realCard18(), { number: 19, par: 4, strokeIndex: 19 }];
    const c = checkCard(card, [72], 18);
    expect(c.trimmed).toBe(false);
    expect(c.shape).toBe('bad');
    expect(c.holes).toHaveLength(19);
  });

  it('does not trim when a listed hole is missing', () => {
    const card = [...realCard18().filter((h) => h.number !== 3), { number: 19, par: 4 }];
    expect(checkCard(card, [72], 18).trimmed).toBe(false);
  });

  it('does not trim a card with a hole listed twice — that is not padding', () => {
    const card = [...realCard18(), { ...realCard18()[6], strokeIndex: null }, { number: 19, par: 4 }];
    const c = checkCard(card, [72], 18);
    expect(c.trimmed).toBe(false);
    expect(c.shape).toBe('bad');
    expect(c.shipStrokeIndex).toBe(false);
  });

  it('does not trim a hole 0, a negative or a fractional hole off the front', () => {
    for (const odd of [0, -1, 9.5]) {
      const card = [{ number: odd, par: 4 }, ...realCard18()];
      const c = checkCard(card, [72], 18);
      expect(c.trimmed).toBe(false);
      expect(c.shape).toBe('bad');
    }
  });
});

describe('the stroke index', () => {
  it('is none, and not held against the card, when no hole has one', () => {
    const c = checkCard(nine(NINE_PARS, []), [36]);
    expect(c.strokeIndex).toBe('none');
    expect(c.shipStrokeIndex).toBe(false);
    expect(c.notes).toEqual([]);
  });

  it('is partial when only some holes have one', () => {
    const c = checkCard(nine(NINE_PARS, [5, 1, 9, null, 7, 2, 8, 4, 6]), [36]);
    expect(c.strokeIndex).toBe('partial');
    expect(c.notes).toEqual(['S']);
  });

  it('is not a ranking with a rank used twice or out of range', () => {
    expect(checkCard(nine(NINE_PARS, [5, 1, 9, 3, 7, 2, 8, 4, 4]), [36]).strokeIndex).toBe('not-ranking');
    // The front nine of an eighteen: right for the card it came from, not for nine holes.
    expect(checkCard(nine(NINE_PARS, [1, 3, 5, 7, 9, 11, 13, 15, 17]), [36]).strokeIndex).toBe(
      'not-ranking'
    );
  });

  it('counts zero and fractions as no index', () => {
    expect(checkCard(nine(NINE_PARS, [5, 1, 9, 3, 7, 2, 8, 4, 0]), [36]).strokeIndex).toBe('partial');
    expect(checkCard(nine(NINE_PARS, [5, 1, 9, 3, 7, 2, 8, 4, 6.5]), [36]).strokeIndex).toBe('partial');
  });

  it('looks generated when 1..18 runs straight down the card', () => {
    const straight = realCard18().map((h, i) => ({ ...h, strokeIndex: i + 1 }));
    const c = checkCard(straight, [72]);
    expect(c.strokeIndex).toBe('looks-generated');
    expect(c.shipStrokeIndex).toBe(false);
    expect(c.notes).toEqual(['S']);
  });

  it('gives both notes when the pars and the ranking are both wrong', () => {
    const card = realCard18().map((h, i) => ({ ...h, par: 5, strokeIndex: i + 1 }));
    expect(checkCard(card, [72]).notes).toEqual(['P', 'S']);
  });
});

describe('shipping a stroke index', () => {
  // Every way in, one at a time: only the first row ships.
  const cases: [string, CardHole[], unknown[], boolean][] = [
    ['clean', realCard18(), [72], true],
    ['bad shape', realCard18().slice(0, 17), [68], false],
    ['par out of range', realCard18().map((h, i) => ({ ...h, par: i ? h.par : 7 })), [75], false],
    ['does not add up', realCard18(), [70], false],
    ['nothing listed', realCard18(), [], false],
    ['no stroke index', realCard18().map((h) => ({ ...h, strokeIndex: undefined })), [72], false],
    ['generated-looking', realCard18().map((h, i) => ({ ...h, strokeIndex: i + 1 })), [72], false],
  ];
  it.each(cases)('%s', (_, card, listed, ships) => {
    expect(checkCard(card, listed, 18).shipStrokeIndex).toBe(ships);
  });
});

describe('agreeing with the stroke-index warnings the app shows', () => {
  // The same cards through `strokeIndexProblem`/`nineSplit` (what Setup says)
  // and through `checkCard` (what the list ships): a card one calls sound the
  // other must not throw out on its ranking, and the other way round.
  const si18 = realCard18().map((h) => h.strokeIndex as number);
  const fixtures: [string, (number | undefined)[]][] = [
    ['textbook', si18],
    ['none', si18.map(() => undefined)],
    ['partial', si18.map((s, i) => (i === 4 ? undefined : s))],
    ['duplicate', si18.map((s, i) => (i === 4 ? 1 : s))],
    ['out of range', si18.map((s, i) => (i === 4 ? 19 : s))],
    ['straight down', si18.map((_, i) => i + 1)],
    ['two holes swapped nines', [5, 1, 15, 7, 11, 3, 17, 9, 14, 6, 2, 16, 8, 12, 4, 18, 10, 13]],
    ['four holes off', [5, 1, 15, 7, 11, 6, 2, 16, 8, 3, 17, 9, 13, 12, 4, 18, 10, 14]],
  ];
  it.each(fixtures)('%s', (_, si) => {
    const holes: Hole[] = realCard18().map((h, i) => ({ ...h, strokeIndex: si[i] }));
    const app = strokeIndexProblem(holes);
    const split = nineSplit(holes);
    const expected =
      app?.kind === 'partial'
        ? 'partial'
        : app
          ? 'not-ranking'
          : holes.every((h) => h.strokeIndex === undefined)
            ? 'none'
            : split && split.matched < MIN_NINE_SPLIT
              ? 'looks-generated'
              : 'ok';
    expect(checkCard(holes, [72]).strokeIndex).toBe(expected);
  });
});

describe('notes read back from a row', () => {
  it('takes P and S and nothing else', () => {
    expect(parseCardNotes('PS')).toEqual(['P', 'S']);
    expect(parseCardNotes('SP')).toEqual(['P', 'S']);
    expect(parseCardNotes('S')).toEqual(['S']);
    expect(parseCardNotes('xyz')).toEqual([]);
    expect(parseCardNotes(undefined)).toEqual([]);
    expect(parseCardNotes(7)).toEqual([]);
  });
});
