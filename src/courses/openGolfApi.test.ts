import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  searchCourses,
  fetchCourse,
  COURSE_REQUEST_TIMEOUT_MS,
  SEARCH_TIMEOUT_MS,
  CourseTimeoutError,
} from './openGolfApi';

/** A fetch that never answers, and rejects once its signal aborts. */
function hang(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
    if (init?.signal?.aborted) abort();
    else init?.signal?.addEventListener('abort', abort);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('OpenGolfAPI requests', () => {
  it('returns what a quick search answered', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({
        courses: [{ id: '1', name: 'Pebble Beach', city: 'Pebble Beach', state: 'CA', par: 72 }],
      }),
    }));
    const hits = await searchCourses('pebble');
    expect(hits).toEqual([
      { id: '1', name: 'Pebble Beach', city: 'Pebble Beach', state: 'CA', par: 72 },
    ]);
  });

  it('says when the search itself failed', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503, json: async () => ({}) }));
    const failed = searchCourses('pebble');
    await expect(failed).rejects.toThrow('Search failed (503)');
    // Not a timeout, so the screen does not show this message as is.
    await expect(failed).rejects.not.toBeInstanceOf(CourseTimeoutError);
  });

  it('stops waiting for a search after 4 seconds and says so', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hang);
    const pending = searchCourses('pebble');
    const asserted = expect(pending).rejects.toThrow(/^Course search is taking too long/);
    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS - 1);
    let settled = false;
    pending.catch(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).rejects.toBeInstanceOf(CourseTimeoutError);
    await asserted;
  });

  it('times out a scorecard fetch the same way', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hang);
    const pending = fetchCourse('course-1');
    // Its own words: this is a scorecard, not a search.
    const asserted = expect(pending).rejects.toThrow(/^Loading that course is taking too long/);
    // A scorecard keeps the longer wait: there is no offline list to hand over to.
    let settled = false;
    pending.catch(() => (settled = true));
    await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(COURSE_REQUEST_TIMEOUT_MS - SEARCH_TIMEOUT_MS);
    await asserted;
  });

  it('does not call a search the caller cancelled a timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hang);
    const ctrl = new AbortController();
    const pending = searchCourses('pebble', ctrl.signal);
    const asserted = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    ctrl.abort();
    await asserted;
  });
});

describe('a scorecard checked against the course’s listed par', () => {
  const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5]; // 72
  const SI = [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14];
  const card = (pars = PARS, si: (number | null)[] = SI) =>
    pars.map((par, i) => ({ number: i + 1, par, handicap_index: si[i] }));
  const answer = (body: unknown) =>
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => body }));

  it('keeps the stroke index of a card that adds up, and lists the par it adds up to', async () => {
    answer({ course_name: 'Rock Manor', par: 72, holes: 18, holes_data: card() });
    const c = await fetchCourse('1');
    expect(c.hasStrokeIndex).toBe(true);
    expect(c.holes[0]).toEqual({ number: 1, par: 4, strokeIndex: 5 });
    expect(c.listedPar).toBe(72);
    expect(c.notes).toBeUndefined();
  });

  it('takes a tee’s par as adding up, and lists that one, not the course’s', async () => {
    // Listed par 71 for the course, 72 off one tee. Listing 71 would have
    // Setup say "adds up to 72; listed as 71" about a card that is fine.
    answer({ course_name: 'Cavaliers', par: 71, tees: [{ par: 72 }, { par: 71 }], holes_data: card() });
    const c = await fetchCourse('1');
    expect(c.hasStrokeIndex).toBe(true);
    expect(c.listedPar).toBe(72);
  });

  it('drops the stroke index of a card that does not add up, and says why', async () => {
    // Delcastle, live on 2026-12-11: holes adding up to 87 against a listed 72.
    const pars = PARS.map((p, i) => (i < 15 ? p + 1 : p));
    answer({ course_name: 'Delcastle', par: 72, tees: [{ par: 72 }], holes_data: card(pars) });
    const c = await fetchCourse('1');
    expect(c.hasStrokeIndex).toBe(false);
    expect(c.holes.every((h) => h.strokeIndex === undefined)).toBe(true);
    // The pars stay: they are on screen, and the golfer can fix them.
    expect(c.holes.map((h) => h.par)).toEqual(pars);
    expect(c.notes).toEqual(['P']);
    expect(c.listedPar).toBe(72);
  });

  it('says nothing about a left-out index on a par-only card that does not add up', async () => {
    answer({ course_name: 'Brandywine', par: 70, holes_data: card(PARS, []) });
    const c = await fetchCourse('1');
    expect(c.notes).toBeUndefined();
    expect(c.listedPar).toBe(70);
  });

  it('falls back to the first tee’s par when the course lists none', async () => {
    answer({ course_name: 'X', tees: [{ par: 70 }, { par: 69 }], holes_data: card() });
    const c = await fetchCourse('1');
    expect(c.listedPar).toBe(70);
    expect(c.notes).toEqual(['P']);
  });

  it('changes nothing when there is no listed par to check against', async () => {
    answer({ course_name: 'X', holes_data: card() });
    const c = await fetchCourse('1');
    expect(c.hasStrokeIndex).toBe(true);
    expect(c.listedPar).toBeUndefined();
    expect(c.notes).toBeUndefined();
  });

  it('keeps an odd-looking stroke index on a card that adds up — Setup warns about it instead', async () => {
    answer({ course_name: 'X', par: 72, holes_data: card(PARS, PARS.map((_, i) => i + 1)) });
    const c = await fetchCourse('1');
    expect(c.hasStrokeIndex).toBe(true);
    expect(c.notes).toBeUndefined();
  });

  it('trims padding past the listed hole count', async () => {
    const padded = [
      ...card(PARS.map(() => 3)),
      { number: 19, par: 4, handicap_index: null },
      { number: 20, par: 4 },
    ];
    answer({ course_name: 'Dover Par 3', par: 54, holes: 18, holes_data: padded });
    const c = await fetchCourse('1');
    expect(c.holes).toHaveLength(18);
    expect(c.hasStrokeIndex).toBe(true);
    expect(c.listedPar).toBe(54);
  });

  it('ignores a row whose hole number is not a positive whole number', async () => {
    const rows = [{ number: 0, par: 4 }, { number: 3.5, par: 4 }, { number: -2, par: 4 }, ...card()];
    answer({ course_name: 'X', par: 72, holes: 18, holes_data: rows });
    const c = await fetchCourse('1');
    expect(c.holes.map((h) => h.number)).toEqual(PARS.map((_, i) => i + 1));
    expect(c.hasStrokeIndex).toBe(true);
  });
});
