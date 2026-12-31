import { describe, it, expect } from 'vitest';
import { sliceCourseHoles } from '../../courses/openGolfApi';
import { realCard18 } from '../../games/testFixtures';
import { checkScan, rowSetToCourse } from '../../courses/scanGate';
import { rawRowSet, rawScan } from '../../courses/scanFixtures';
import {
  courseToSave,
  mergeNineIntoCard,
  courseReducer,
  deriveCourse,
  noCustomRanking,
  initialCourseState,
  courseStateFromRound,
} from './courseState';
import type { Round } from '../../types';

describe('mergeNineIntoCard', () => {
  it('gives back the card unchanged when the nine was not edited', () => {
    const card = realCard18();
    for (const nine of ['front', 'back'] as const) {
      expect(mergeNineIntoCard(card, sliceCourseHoles(card, 9, { nine }), nine)).toEqual(card);
    }
  });

  it('writes a back nine into the last nine of a 27-hole card, not holes 10–18', () => {
    const card = [...realCard18(), ...realCard18().slice(0, 9).map((h) => ({ ...h, number: h.number + 18 }))];
    const back = sliceCourseHoles(card, 9, { nine: 'back' }).map((h) => ({ ...h, par: 6 }));
    const out = mergeNineIntoCard(card, back, 'back');
    expect(out.slice(18).every((h) => h.par === 6)).toBe(true);
    expect(out.slice(0, 18)).toEqual(card.slice(0, 18));
  });

  it('keeps the card’s stroke indexes when the nine’s are not a full ranking', () => {
    const card = realCard18();
    const front = sliceCourseHoles(card, 9).map((h) => ({ ...h, strokeIndex: 1 }));
    expect(mergeNineIntoCard(card, front, 'front').map((h) => h.strokeIndex)).toEqual(
      card.map((h) => h.strokeIndex)
    );
  });
});

describe('courseToSave', () => {
  const base = { name: 'X', nine: 'front' as const, slope: 120, existing: undefined };

  it('drops a rating that covers a different number of holes than are saved', () => {
    const out = courseToSave({
      ...base,
      holes: realCard18().slice(0, 9),
      source: null,
      rating: 72,
      ratingHoles: 18,
    });
    expect('refused' in out ? null : out.rating).toBeUndefined();
  });

  it('keeps the saved card’s rating when the one on screen was typed for the nine', () => {
    const card = realCard18();
    const out = courseToSave({
      ...base,
      holes: sliceCourseHoles(card, 9),
      source: card,
      rating: 36,
      ratingHoles: 9,
      existing: { id: 'c', name: 'X', holes: card, rating: 72.4 },
    });
    expect('refused' in out ? null : [out.holes.length, out.rating]).toEqual([18, 72.4]);
  });
});

describe('a course from the offline list', () => {
  // Eighteen holes, 17 and 18 missing from the list; listed as par 72, adds up to 70.
  const offline = {
    id: 'offline:0',
    name: 'Offline Links',
    holes: [4, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 3, 5, 4, 3, 3, 4, 4].map((par, i) => ({ number: i + 1, par })),
    hasStrokeIndex: false,
    offline: true,
    estimated: [17, 18],
    listedPar: 72,
  };
  const loaded = courseReducer(
    { ...initialCourseState, holeCount: 18 },
    { type: 'loadSearch', course: offline }
  );

  it('loads the whole card and says which holes to check', () => {
    expect(loaded.holes).toHaveLength(18);
    expect(loaded.savedNote?.text).toBe('Loaded "Offline Links" from the offline list — par only');
    expect(deriveCourse(loaded).importIssues.slice(0, 2)).toEqual([
      'Holes 17 and 18 are missing from the offline course list, so they are set to par 4.',
      'The card adds up to par 70; the course is listed as par 72.',
    ]);
  });

  it('drops a hole from the list once its par is set by hand', () => {
    const fixed = courseReducer(
      courseReducer(loaded, { type: 'par', number: 17, par: 5 }),
      { type: 'par', number: 18, par: 5 }
    );
    expect(deriveCourse(fixed).importIssues).toEqual([]);
  });

  it('keeps the note to the nine being played', () => {
    const back = courseReducer(courseReducer(loaded, { type: 'holeCount', count: 9 }), {
      type: 'nine',
      nine: 'back',
    });
    expect(back.holes.map((h) => h.number)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(deriveCourse(back).importIssues[0]).toBe(
      'Holes 17 and 18 are missing from the offline course list, so they are set to par 4.'
    );
    const front = courseReducer(loaded, { type: 'holeCount', count: 9 });
    expect(deriveCourse(front).importIssues).toEqual([]);
  });
});

describe('a card whose stroke index was left out', () => {
  const pars = [5, 5, 4, 6, 5, 5, 4, 5, 6, 5, 5, 4, 6, 5, 5, 4, 4, 4]; // 87
  const course = {
    id: '1',
    name: 'Delcastle',
    holes: pars.map((par, i) => ({ number: i + 1, par })),
    hasStrokeIndex: false,
    listedPar: 72,
    notes: ['P' as const],
  };
  const loaded = courseReducer(initialCourseState, { type: 'loadSearch', course });

  it('says why, after the total that gave it away', () => {
    expect(loaded.savedNote?.text).toBe('Loaded "Delcastle" — par only (stroke index left out)');
    const issues = deriveCourse(loaded).importIssues;
    expect(issues[0]).toBe('The card adds up to par 87; the course is listed as par 72.');
    expect(issues[1]).toMatch(/^This card’s stroke index has been left out/);
  });

  it('keeps saying so on a nine of it', () => {
    const front = courseReducer(loaded, { type: 'holeCount', count: 9 });
    expect(deriveCourse(front).importIssues).toContainEqual(
      expect.stringMatching(/stroke index has been left out/)
    );
  });

  it('stops once the course is saved, like every other caveat', () => {
    const saved = courseReducer(loaded, { type: 'saved', name: 'Delcastle', from: 'check' });
    expect(deriveCourse(saved).importIssues).toEqual([]);
  });

  const leftOut = (s: typeof loaded) =>
    deriveCourse(s).importIssues.some((line) => /stroke index has been left out/.test(line));

  it('stays while the holes are still ranked in order, as the editor seeds them', () => {
    const editing = courseReducer(loaded, { type: 'toggleAdvanced' });
    expect(editing.holes.map((h) => h.strokeIndex)).toEqual(pars.map((_, i) => i + 1));
    expect(leftOut(editing)).toBe(true);
  });

  it('goes once the golfer enters a ranking of their own', () => {
    const editing = courseReducer(loaded, { type: 'toggleAdvanced' });
    const typed = courseReducer(editing, { type: 'strokeIndex', number: 1, si: 7 });
    expect(leftOut(typed)).toBe(false);
    // The par-total line is about the pars, and stays.
    expect(deriveCourse(typed).importIssues[0]).toMatch(/adds up to par 87/);
  });

  it('says the offline list left it out too', () => {
    const offline = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: { ...course, offline: true, estimated: [] },
    });
    expect(offline.savedNote?.text).toBe(
      'Loaded "Delcastle" from the offline list — par only (stroke index left out)'
    );
  });

  it('says an offline index that was no ranking was left out, on a card whose pars add up', () => {
    const par72 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
    const s = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: {
        ...course,
        name: 'Back Creek',
        holes: par72.map((par, i) => ({ number: i + 1, par })),
        offline: true,
        estimated: [],
        notes: ['S' as const],
      },
    });
    expect(s.savedNote?.text).toBe('Loaded "Back Creek" from the offline list — par only (stroke index left out)');
    expect(deriveCourse(s).importIssues).toEqual([
      'This card’s stroke index was left out of the offline course list because it didn’t look like a real ranking. Holes are ranked in order until you enter the real ones.',
    ]);
  });

  it('gives one line, the pars’ reason, when the offline list says both', () => {
    const s = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: { ...course, offline: true, estimated: [], notes: ['P' as const, 'S' as const] },
    });
    expect(s.savedNote?.text).toBe('Loaded "Delcastle" from the offline list — par only (stroke index left out)');
    const notes = deriveCourse(s).importIssues.filter((line) => /stroke index/.test(line));
    expect(notes).toEqual([expect.stringMatching(/^This card’s stroke index has been left out because its pars/)]);
  });
});

describe('no custom ranking', () => {
  const holes = (si: (number | undefined)[]) => si.map((strokeIndex, i) => ({ number: i + 1, par: 4, strokeIndex }));
  it('is true for blanks and for hole order, false once one index differs', () => {
    expect(noCustomRanking(holes([undefined, undefined, undefined]))).toBe(true);
    expect(noCustomRanking(holes([1, 2, undefined]))).toBe(true);
    expect(noCustomRanking(holes([2, 1, 3]))).toBe(false);
  });
});

describe('a card read from a photo', () => {
  const rated = { ...initialCourseState, slope: 131, rating: 71.8, ratingHoles: 18 };

  it('loads as a scan, clears the last course’s slope and rating, and keeps checking', () => {
    const rs = checkScan(rawScan([rawRowSet()])).rowSets[0];
    const loaded = courseReducer(rated, { type: 'loadScan', course: rowSetToCourse(rs, 'Pine Valley') });
    expect(loaded.holesSource).toBe('scan');
    expect(loaded.course).toBe('Pine Valley');
    expect(loaded.holes).toHaveLength(18);
    expect([loaded.slope, loaded.rating, loaded.ratingHoles]).toEqual([undefined, undefined, undefined]);
    expect(loaded.savedNote?.text).toBe('Loaded "Pine Valley" from your photo — par + stroke index');
    expect(deriveCourse(loaded).importIssues).toEqual([]);

    // A par changed to one the card's printed total disagrees with: the
    // check is live, as it is for search.
    const edited = courseReducer(loaded, { type: 'par', number: 1, par: 5 });
    expect(deriveCourse(edited).importIssues).toEqual(['The card adds up to par 73; the course is listed as par 72.']);
  });

  it('plays a back nine as holes 10–18, ranked 1–9', () => {
    const rs = checkScan(rawScan([rawRowSet({}, { first: 10, n: 9 })])).rowSets[0];
    const loaded = courseReducer(initialCourseState, { type: 'loadScan', course: rowSetToCourse(rs, 'Back') });
    expect(loaded.holeCount).toBe(9);
    expect(loaded.holes.map((h) => h.number)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(loaded.holes.map((h) => h.strokeIndex).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(loaded.nine).toBe('back');
    expect(deriveCourse(loaded).importIssues).toEqual([]);
  });

  it('re-ranks a front nine’s odd indexes to 1–9', () => {
    const rs = checkScan(rawScan([rawRowSet({}, { n: 9 })])).rowSets[0];
    const loaded = courseReducer(initialCourseState, { type: 'loadScan', course: rowSetToCourse(rs, '') });
    expect(loaded.holes.map((h) => h.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(loaded.holes[1].strokeIndex).toBe(1);
    expect(loaded.savedNote?.text).toBe('Loaded from your photo — par + stroke index');
  });

  it('is vouched for, like search, once saved', () => {
    const rs = checkScan(rawScan([rawRowSet()])).rowSets[0];
    const loaded = courseReducer(initialCourseState, { type: 'loadScan', course: rowSetToCourse(rs, 'X') });
    const saved = courseReducer(loaded, { type: 'saved', name: 'X', from: 'check' });
    expect(saved.holesSource).toBe('saved');
    expect(deriveCourse(saved).importIssues).toEqual([]);
  });
});

describe('courseStateFromRound', () => {
  const round = (patch: Partial<Round> = {}): Round => ({
    id: 'r1',
    course: 'Sunset Ridge',
    date: '2026-09-01',
    createdAt: 1,
    updatedAt: 1,
    players: [{ id: 'p1', name: 'Mike' }],
    holes: realCard18(),
    games: ['skins'],
    options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes: {} },
    scores: {},
    wolf: {},
    status: 'finished',
    ...patch,
  });

  it('carries the round’s own eighteen, stroke indexes, slope and rating, without a note or caveat', () => {
    const s = courseStateFromRound(round({ slope: 128, rating: 71.4 }))!;
    expect(s.course).toBe('Sunset Ridge');
    expect(s.holeCount).toBe(18);
    expect(s.holes).toEqual(realCard18());
    expect(s.source).toEqual(realCard18());
    expect(s.nine).toBe('front');
    expect(s.slope).toBe(128);
    expect(s.rating).toBe(71.4);
    expect(s.advancedHoles).toBe(true);
    expect(s.holesSource).toBe('saved');
    expect(s.savedNote).toBeNull();
    expect(s.imported).toBeNull();
    expect(deriveCourse(s).rated).toBe(true);
  });

  it('keeps a back nine played off an eighteen-hole rating', () => {
    const back = sliceCourseHoles(realCard18(), 9, { nine: 'back' });
    const s = courseStateFromRound(round({ holes: back, slope: 128, rating: 71.4, ratingHoles: 18 }))!;
    expect(s.holeCount).toBe(9);
    expect(s.holes.map((h) => h.number)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(s.nine).toBe('back');
    expect(s.source).toBeNull();
    expect(s.ratingHoles).toBe(18);
    expect(deriveCourse(s).rated).toBe(true);
  });

  it('keeps the saved eighteen behind a remembered nine when its pars agree', () => {
    const back = sliceCourseHoles(realCard18(), 9, { nine: 'back' });
    const saved = [{ id: 'c1', name: 'sunset ridge ', holes: realCard18() }];
    const s = courseStateFromRound(round({ holes: back }), saved)!;
    expect(s.holes).toEqual(back);
    expect(s.source).toEqual(sliceCourseHoles(realCard18(), 18));
    // 18 holes is that course's card, and back to 9 is the same back nine.
    const eighteen = courseReducer(s, { type: 'holeCount', count: 18 });
    expect(eighteen.holes.map((h) => h.par)).toEqual(realCard18().map((h) => h.par));
    expect(courseReducer(eighteen, { type: 'holeCount', count: 9 }).holes).toEqual(back);
  });

  it('does not use a saved card of the same name whose pars differ, or an eighteen', () => {
    const front = sliceCourseHoles(realCard18(), 9);
    const other = realCard18().map((h) => (h.number === 3 ? { ...h, par: h.par === 3 ? 4 : 3 } : h));
    expect(
      courseStateFromRound(round({ holes: front }), [{ id: 'c1', name: 'Sunset Ridge', holes: other }])!.source
    ).toBeNull();
    expect(
      courseStateFromRound(round({ holes: front }), [{ id: 'c1', name: 'Elsewhere', holes: realCard18() }])!
        .source
    ).toBeNull();
    // An eighteen is its own source, whatever is saved.
    expect(
      courseStateFromRound(round(), [{ id: 'c1', name: 'Sunset Ridge', holes: other }])!.source
    ).toEqual(realCard18());
  });

  it('still gives a state for a round with no course name, with pars only', () => {
    const s = courseStateFromRound(
      round({ course: undefined, holes: realCard18().map(({ number, par }) => ({ number, par })) })
    )!;
    expect(s.course).toBe('');
    expect(s.advancedHoles).toBe(false);
    expect(s.slope).toBeUndefined();
    expect(s.rating).toBeUndefined();
  });

  it('is null for a round of any other length, and for no round', () => {
    expect(courseStateFromRound(round({ holes: realCard18().slice(0, 7) }))).toBeNull();
    expect(courseStateFromRound(null)).toBeNull();
  });

  it('does not share hole objects with the round', () => {
    const r = round();
    const s = courseStateFromRound(r)!;
    expect(s.holes[0]).not.toBe(r.holes[0]);
  });
});

describe('sorted-par warnings in courseReducer / deriveCourse', () => {
  const SI = [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14];
  const DESC_18 = [5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 3, 3, 3, 3];
  const DESC_9 = [5, 5, 5, 4, 4, 3, 3, 3, 3];

  it('clears the sorted-par warning immediately when a par is corrected on a sorted 9- or 18-hole card', () => {
    const nine = courseReducer(
      { ...initialCourseState, holeCount: 9 },
      {
        type: 'loadSearch',
        course: {
          id: 's9',
          name: 'Sorted Nine',
          holes: DESC_9.map((par, i) => ({ number: i + 1, par })),
          hasStrokeIndex: false,
        },
      }
    );
    expect(deriveCourse(nine).importIssues).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
    const nineFixed = courseReducer(nine, { type: 'par', number: 2, par: 3 });
    expect(deriveCourse(nineFixed).importIssues).toEqual([]);

    const eighteen = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: {
        id: 's18',
        name: 'Sorted Eighteen',
        holes: DESC_18.map((par, i) => ({ number: i + 1, par, strokeIndex: SI[i] })),
        hasStrokeIndex: true,
      },
    });
    expect(deriveCourse(eighteen).importIssues).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
    const eighteenFixed = courseReducer(eighteen, { type: 'par', number: 2, par: 3 });
    expect(deriveCourse(eighteenFixed).importIssues).toEqual([]);
  });

  it('keeps the warning cleared across front, back, and 18-hole views after correcting a par on a sliced nine', () => {
    const loaded9 = courseReducer(
      { ...initialCourseState, holeCount: 9 },
      {
        type: 'loadSearch',
        course: {
          id: 's18',
          name: 'Sorted Eighteen',
          holes: DESC_18.map((par, i) => ({ number: i + 1, par, strokeIndex: SI[i] })),
          hasStrokeIndex: true,
        },
      }
    );
    expect(deriveCourse(loaded9).importIssues).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);

    const fixedFront = courseReducer(loaded9, { type: 'par', number: 2, par: 3 });
    expect(deriveCourse(fixedFront).importIssues).toEqual([]);

    const switchedBack = courseReducer(fixedFront, { type: 'nine', nine: 'back' });
    expect(deriveCourse(switchedBack).importIssues).toEqual([]);

    const switched18 = courseReducer(switchedBack, { type: 'holeCount', count: 18 });
    expect(deriveCourse(switched18).importIssues).toEqual([]);
    expect(switched18.holes[1].par).toBe(3);

    const backToFront = courseReducer(
      courseReducer(switched18, { type: 'holeCount', count: 9 }),
      { type: 'nine', nine: 'front' }
    );
    expect(deriveCourse(backToFront).importIssues).toEqual([]);
  });

  it('retains a valid stroke index through loadSearch while emitting the sorted-par warning', () => {
    const loaded = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: {
        id: 's18-si',
        name: 'Sorted With SI',
        holes: DESC_18.map((par, i) => ({ number: i + 1, par, strokeIndex: SI[i] })),
        hasStrokeIndex: true,
      },
    });
    expect(loaded.holes.map((h) => h.strokeIndex)).toEqual(SI);
    expect(loaded.advancedHoles).toBe(true);
    expect(loaded.savedNote?.text).toBe('Loaded "Sorted With SI" — par + stroke index');
    expect(deriveCourse(loaded).importIssues).toEqual([
      'The hole pars are listed in order from 5 to 3 — they may not match the real hole order, so check the card.',
    ]);
  });

  it('does not trigger a sorted-par warning on an offline card whose monotonic order comes from estimated pars', () => {
    const prairie = courseReducer(initialCourseState, {
      type: 'loadSearch',
      course: {
        id: 'offline:prairie',
        name: 'The Prairie Club',
        holes: [...Array(9).fill(3), ...Array(9).fill(4)].map((par, i) => ({
          number: i + 1,
          par,
        })),
        hasStrokeIndex: false,
        offline: true,
        estimated: [10, 11, 12, 13, 14, 15, 16, 17, 18],
        listedPar: 54,
      },
    });
    const issues = deriveCourse(prairie).importIssues;
    expect(issues.join(' ')).not.toContain('listed in order');
    expect(issues[0]).toContain('missing from the offline course list');
    expect(issues[1]).toBe('The card adds up to par 63; the course is listed as par 54.');
  });
});

describe('reset', () => {
  it('goes back to the blank course', () => {
    const loaded = courseStateFromRound({
      id: 'r1',
      course: 'Sunset Ridge',
      date: '2026-09-01',
      createdAt: 1,
      updatedAt: 1,
      players: [],
      holes: realCard18(),
      games: ['skins'],
      options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes: {} },
      scores: {},
      wolf: {},
      slope: 120,
      rating: 70,
    })!;
    expect(courseReducer(loaded, { type: 'reset' })).toEqual(initialCourseState);
  });
});
