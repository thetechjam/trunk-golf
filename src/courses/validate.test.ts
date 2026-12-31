import { describe, it, expect } from 'vitest';
import { scorecardIssues, sortedParIssue, estimatedHoleIssues, cardNoteIssues } from './validate';
import { nextPar } from './parOptions';
import type { Hole } from '../types';

/**
 * A real par-72 eighteen: four par 3s, four par 5s, and the stroke indexes
 * allocated the way a course allocates them — odd across the front, even
 * across the back.
 *
 * It used to be eighteen par 4s ranked 1,2,3…18, which is a placeholder
 * wearing a scorecard's clothes: a complete 1..18 ranking with no duplicates
 * and every par in range, and nothing any course has ever printed. Two of the
 * checks below exist to catch exactly that shape, so the fixture standing in
 * for "clean" could not keep being it.
 */
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const SI = [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14];

const good = (n = 18): Hole[] =>
  Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    par: PARS[i % 18],
    // A nine taken off the front carries the odd indexes it was ranked with;
    // the app re-ranks those to 1..9 downstream, which is what `used` holds.
    strokeIndex: n === 18 ? SI[i] : i + 1,
  }));

/** The shape bad imports arrive in: every par the same, indexes counted off. */
const placeholder = (n = 18, par = 4): Hole[] =>
  Array.from({ length: n }, (_, i) => ({ number: i + 1, par, strokeIndex: i + 1 }));

describe('scorecardIssues', () => {
  it('has nothing to say about a clean scorecard', () => {
    expect(scorecardIssues(good(18), 18)).toEqual([]);
  });

  it('says so when nothing came back at all', () => {
    expect(scorecardIssues([], 18)).toEqual(['No holes came back for that course.']);
  });

  it('names a short scorecard rather than letting it pass as complete', () => {
    const [issue] = scorecardIssues(good(12), 18);
    expect(issue).toBe('Only 12 of 18 holes came back — the rest have been left at par 4.');
  });

  it('does not complain when the round wanted fewer holes than the course has', () => {
    expect(scorecardIssues(good(9), 9)).toEqual([]);
  });

  it('names a hole whose par is not golf', () => {
    const holes = good(9);
    holes[3].par = 12;
    expect(scorecardIssues(holes, 9)).toEqual(['Hole 4 came back as par 12.']);
  });

  it('gathers several odd pars into one line', () => {
    const holes = good(9);
    holes[0].par = 0;
    holes[8].par = 0;
    expect(scorecardIssues(holes, 9)).toEqual(['Holes 1 and 9 came back as par 0.']);
  });

  it('passes on the stroke index problem in the same words the editor uses', () => {
    const holes = good(9);
    holes[1].strokeIndex = 1;
    expect(scorecardIssues(holes, 9)).toEqual([
      'Stroke index 1 is used more than once — each hole needs its own rank from 1 to 9.',
    ]);
  });

  it('reports everything wrong at once, not just the first thing', () => {
    const holes = good(9);
    holes[0].par = 9;
    holes[1].strokeIndex = 1;
    expect(scorecardIssues(holes, 9)).toHaveLength(2);
  });

  it('says nothing about a course with no stroke indexes at all', () => {
    // Par-only data is common and perfectly usable — net games just fall back.
    const holes = good(18).map((h) => ({ number: h.number, par: h.par }));
    expect(scorecardIssues(holes, 18)).toEqual([]);
  });

  it('does not ask a card without indexes to split them across the nines', () => {
    // The split is a question about a ranking. There isn't one here.
    const holes = placeholder(18, 4).map((h) => ({ number: h.number, par: h.par }));
    expect(scorecardIssues(holes, 18).join(' ')).not.toContain('front nine have');
  });

  it('abbreviates a long list rather than naming eighteen holes', () => {
    const holes = good(18).map((h) => ({ ...h, par: 9 }));
    expect(scorecardIssues(holes, 18)[0]).toContain('and 14 more');
  });
});

describe('stroke index integrity is judged on the raw data', () => {
  it('sees a duplicate that slicing would have tidied away', () => {
    // Slicing re-ranks a complete set into 1..N, so by the time the round has
    // its scorecard the duplicate is gone and the ranking looks authoritative.
    // It is still invented, and the raw data is the only place that shows it.
    const raw = good(18);
    raw[5].strokeIndex = 1;
    const used = good(18); // what the re-rank produced: a valid ranking
    expect(scorecardIssues(used, 18)).toEqual([]);
    expect(scorecardIssues(used, 18, raw)[0]).toMatch(/used more than once/);
  });

  it('stays quiet when the raw indexes are merely a slice of a bigger card', () => {
    // A front nine out of an eighteen: raw indexes are odd-numbered, which is
    // not a fault — it is why the re-rank exists.
    const raw = Array.from({ length: 9 }, (_, i) => ({
      number: i + 1,
      par: 4,
      strokeIndex: i * 2 + 1,
    }));
    expect(scorecardIssues(good(9), 9, raw)).toEqual([]);
  });
});

/**
 * The two checks that judge a card by its shape rather than its numbers.
 *
 * Everything above catches a scorecard that is *invalid* — a par of 12, a rank
 * used twice, holes that never arrived. These catch one that is perfectly
 * valid and still isn't a golf course: the placeholder an importer leaves
 * behind when it has a course's name and none of its card. That shape passes
 * every other check in this file, and a round played on it computes every net
 * score, Stableford point and Quota target off numbers nobody measured.
 */
describe('a card that is valid and still not a scorecard', () => {
  it('names an eighteen where every hole is the same par', () => {
    expect(scorecardIssues(placeholder(18, 4), 18)).toContain(
      'Every hole came back as par 4, which is a placeholder rather than a scorecard.'
    );
  });

  it('leaves an eighteen-hole par-3 course alone', () => {
    // Pitch-and-putt eighteens exist and people play them. Par 4 and par 5 all
    // the way down do not, which is the difference being drawn.
    const issues = scorecardIssues(placeholder(18, 3), 18);
    expect(issues.join(' ')).not.toContain('placeholder');
  });

  it('does not judge a nine on its par spread', () => {
    // Nine identical pars is a par-3 nine, a short course, or half a card.
    expect(scorecardIssues(placeholder(9, 4), 9).join(' ')).not.toContain('placeholder');
  });

  it('catches stroke indexes counted straight down the card', () => {
    const [, split] = scorecardIssues(placeholder(18, 4), 18);
    expect(split).toBe(
      'Only 5 of the front nine have odd stroke indexes — a course ranks one nine odd and the ' +
        'other even, so this ranking looks generated rather than measured.'
    );
  });

  it('accepts either nine carrying the odd indexes', () => {
    // Appendix E switches the allocation when the back nine rates harder, so
    // evens-on-the-front is equally correct and must not be flagged.
    const flipped = good(18).map((h) => ({
      ...h,
      strokeIndex: (h.strokeIndex as number) % 2 === 1
        ? (h.strokeIndex as number) + 1
        : (h.strokeIndex as number) - 1,
    }));
    expect(scorecardIssues(flipped, 18)).toEqual([]);
  });

  it('tolerates a card that deviates by a hole or two', () => {
    // Real cards drift — a hole changes nines in a redesign and nobody
    // re-ranks the whole thing. Two out of place is still the convention.
    const drifted = good(18).map((h) => ({ ...h }));
    const a = drifted[0].strokeIndex as number;
    drifted[0].strokeIndex = drifted[9].strokeIndex as number;
    drifted[9].strokeIndex = a;
    expect(scorecardIssues(drifted, 18)).toEqual([]);
  });

  it('judges the split on the raw card, not the re-ranked nine', () => {
    // A front nine sliced out is re-ranked to 1..9, which erases the evidence.
    // The raw eighteen is where the question can still be answered.
    const raw = placeholder(18, 4);
    const used = good(9);
    expect(scorecardIssues(used, 9).join(' ')).not.toContain('front nine have');
    expect(scorecardIssues(used, 9, raw).join(' ')).toContain('front nine have');
  });
});

describe('sorted hole pars', () => {
  const fromPars = (pars: number[], si?: number[]): Hole[] =>
    pars.map((par, i) => ({
      number: i + 1,
      par,
      ...(si ? { strokeIndex: si[i] } : {}),
    }));

  const DESC_18 = [5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3];
  const ASC_18 = [3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5];
  const DESC_9 = [5, 5, 5, 4, 4, 3, 3, 3, 3];

  it('warns on an 18-hole card with descending pars while keeping a valid stroke index clean', () => {
    expect(scorecardIssues(fromPars(DESC_18, SI), 18)).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
  });

  it('warns on an 18-hole card with ascending pars', () => {
    expect(scorecardIssues(fromPars(ASC_18, SI), 18)).toEqual([
      'The hole pars are listed in order from 3 to 5 — they may not match the real hole order, so check the card.',
    ]);
  });

  it('warns on a 9-hole card with descending pars', () => {
    expect(scorecardIssues(fromPars(DESC_9), 9)).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
  });

  it('warns on a 9-hole slice taken from a sorted 18-hole raw card', () => {
    const raw = fromPars(DESC_18, SI);
    // Middle nine (all par 4) or front nine sliced from the sorted 18 still warns via raw.
    const front9 = fromPars(DESC_18.slice(0, 9), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(scorecardIssues(front9, 9, raw)).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
  });

  it('stays quiet on a 9-hole slice from a normal 18-hole raw card even if the front 9 is monotonic', () => {
    const normalRawPars = [5, 5, 4, 4, 4, 4, 4, 3, 3, 4, 5, 3, 4, 4, 3, 5, 4, 4];
    const raw = fromPars(normalRawPars, SI);
    const front9 = fromPars(normalRawPars.slice(0, 9), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(scorecardIssues(front9, 9, raw)).toEqual([]);
  });

  it('leaves real all-par-3 cards (9 and 18 holes) alone', () => {
    expect(scorecardIssues(fromPars(Array(9).fill(3)), 9)).toEqual([]);
    expect(scorecardIssues(fromPars(Array(18).fill(3), SI), 18)).toEqual([]);
  });

  it('keeps only the existing placeholder warning on identical par-4 eighteens', () => {
    const issues = scorecardIssues(fromPars(Array(18).fill(4), SI), 18);
    expect(issues).toEqual([
      'Every hole came back as par 4, which is a placeholder rather than a scorecard.',
    ]);
  });

  it('does not warn on a normal realistic 18-hole card', () => {
    expect(scorecardIssues(good(18), 18)).toEqual([]);
  });

  it('suppresses the sorted-par warning when estimated pars are still present on the card', () => {
    // E.g. The Prairie Club: 9 real par-3s plus holes 10–18 filled as par 4.
    const prairie = fromPars([...Array(9).fill(3), ...Array(9).fill(4)]);
    const estimated = [10, 11, 12, 13, 14, 15, 16, 17, 18];
    expect(sortedParIssue(prairie, estimated)).toBeNull();
    expect(scorecardIssues(prairie, 18, prairie, { parCard: prairie, estimated })).toEqual([]);
    // Once all estimated holes have been edited, monotonic pars are checked normally.
    expect(sortedParIssue(prairie, [])).toBe(
      'The hole pars are listed in order from 3 to 4 — they may not match the real hole order, so check the card.'
    );
  });

  it('suppresses the sorted-par warning on a 9-hole slice from an incomplete raw card', () => {
    const raw17 = fromPars([...DESC_9, 4, 3, 5, 4, 4, 3, 5, 4]);
    const front9 = fromPars(DESC_9);
    expect(scorecardIssues(front9, 9, raw17)).toEqual([]);
    expect(scorecardIssues(front9, 9, raw17, { parCard: front9 })).toEqual([]);
  });

  it('suppresses the sorted-par warning when any par is fractional', () => {
    const fractional = fromPars([3, 3, 3.5, 4, 4, 4, 5, 5, 5]);
    expect(sortedParIssue(fractional)).toBeNull();
    expect(scorecardIssues(fractional, 9)).toEqual([]);
  });

  it('warns on a back-nine slice from a sorted 18-hole card and stays quiet on a normal 18-hole card', () => {
    const sortedRaw = fromPars(DESC_18, SI);
    const backFromSorted = DESC_18.slice(9).map((par, i) => ({
      number: 10 + i,
      par,
      strokeIndex: i + 1,
    }));
    expect(scorecardIssues(backFromSorted, 9, sortedRaw)).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);

    const normalRawPars = [4, 5, 3, 4, 4, 3, 5, 4, 4, 5, 5, 4, 4, 4, 4, 3, 3, 3];
    const normalRaw = fromPars(normalRawPars, SI);
    const backFromNormal = normalRawPars.slice(9).map((par, i) => ({
      number: 10 + i,
      par,
      strokeIndex: i + 1,
    }));
    expect(scorecardIssues(backFromNormal, 9, normalRaw)).toEqual([]);
  });

  it('uses options.parCard for sorted-par checks while keeping raw stroke-index checks', () => {
    const rawWithDupes = fromPars(DESC_18, [1, 1, ...SI.slice(2)]);
    const editedCard = fromPars([5, 3, 5, ...DESC_18.slice(3)], SI);
    const used = editedCard.map((h) => ({ ...h }));
    const issues = scorecardIssues(used, 18, rawWithDupes, { parCard: editedCard });
    expect(issues.join(' ')).not.toContain('listed in order');
    expect(issues).toEqual([
      'Stroke index 1 is used more than once — each hole needs its own rank from 1 to 18. They have been re-ranked to fit, so the order shown is a guess.',
    ]);

    const rawBadSplit = fromPars(
      DESC_18,
      Array.from({ length: 18 }, (_, i) => i + 1)
    );
    const frontEdited = editedCard.slice(0, 9).map((h, i) => ({ ...h, strokeIndex: i + 1 }));
    const splitIssues = scorecardIssues(frontEdited, 9, rawBadSplit, { parCard: editedCard });
    expect(splitIssues.join(' ')).not.toContain('listed in order');
    expect(splitIssues.join(' ')).toContain('front nine have');
  });
});

describe('nextPar', () => {
  it('steps up through the usual pars and round again', () => {
    expect([3, 4, 5, 6].map(nextPar)).toEqual([4, 5, 6, 3]);
  });

  it('sends a value from outside that range to 3', () => {
    expect(nextPar(7)).toBe(3);
    expect(nextPar(0)).toBe(3);
    expect(nextPar(72)).toBe(3);
  });
});

describe('estimatedHoleIssues', () => {
  const card = (pars: number[]): Hole[] => pars.map((par, i) => ({ number: i + 1, par }));
  // Par 72 with two par 5s missing from the list and set to 4: adds up to 70.
  const pars = [4, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 3, 5, 4, 3, 3, 4, 4];

  it('names the holes that were set to par 4 and checks the total', () => {
    expect(estimatedHoleIssues(card(pars), [17, 18], 72, 18)).toEqual([
      'Holes 17 and 18 are missing from the offline course list, so they are set to par 4.',
      'The card adds up to par 70; the course is listed as par 72.',
    ]);
  });

  it('names only the holes being played, and skips the total on a nine', () => {
    const front = card(pars).slice(0, 9);
    expect(estimatedHoleIssues(front, [2, 17], 72, 18)).toEqual([
      'Hole 2 is missing from the offline course list, so it is set to par 4.',
    ]);
  });

  it('says nothing about a whole card that adds up', () => {
    expect(estimatedHoleIssues(card(pars), [], 70, 18)).toEqual([]);
    expect(estimatedHoleIssues(card(pars), [], undefined, 18)).toEqual([]);
  });
});

describe('cardNoteIssues', () => {
  it('says the stroke index was left out over the pars, and what happens instead', () => {
    expect(cardNoteIssues(['P'])).toEqual([
      'This card’s stroke index has been left out because its pars don’t check out — it may belong to another course. Holes are ranked in order until you enter the real ones.',
    ]);
  });

  it('says the offline list left out a ranking that did not look real', () => {
    expect(cardNoteIssues(['S'])[0]).toMatch(/^This card’s stroke index was left out of the offline course list because it didn’t look like a real ranking\./);
  });

  it('says it once when both apply, and nothing with no notes', () => {
    expect(cardNoteIssues(['P', 'S'])).toEqual(cardNoteIssues(['P']));
    expect(cardNoteIssues([])).toEqual([]);
    expect(cardNoteIssues(undefined)).toEqual([]);
  });
});
