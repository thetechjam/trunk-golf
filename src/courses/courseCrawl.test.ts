import { describe, it, expect } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  crawl,
  crawlFileText,
  parseCrawlFile,
  readProgress,
  listLine,
  courseLine,
  slimCourse,
  compareIds,
  describeReset,
  type CrawlDeps,
  type CrawlProgress,
  type CrawlRecord,
} from './courseCrawl';

/**
 * The crawl that builds the offline course list runs against a service with a
 * daily allowance, on the maintainer's computer, often over several days. What
 * matters is that it stops before the allowance is gone, never asks twice for
 * a course it already has, and that the same courses always make the same
 * file. Nothing here touches the network: the service is a table of answers.
 */

const BASE = 'https://api.test';
const NOW = Date.UTC(2026, 11, 11, 12);

type Answer =
  | { status: number; body?: unknown; headers?: Record<string, string>; unreadable?: true }
  | 'network';

/** A fake service: each URL answers from a queue, falling back to its last answer. */
function service(routes: Record<string, Answer | Answer[]>) {
  const asked: string[] = [];
  const slept: number[] = [];
  const appended: string[] = [];
  const logged: string[] = [];
  const queues = new Map(Object.entries(routes).map(([k, v]) => [k, Array.isArray(v) ? [...v] : [v]]));
  const deps: CrawlDeps = {
    request: async (url) => {
      asked.push(url);
      const path = url.slice(BASE.length);
      const queue = queues.get(path);
      if (!queue) return { status: 404, headers: { get: () => null }, json: async () => ({}) };
      const answer = queue.length > 1 ? queue.shift()! : queue[0];
      if (answer === 'network') throw new TypeError('fetch failed');
      const headers = new Map(Object.entries(answer.headers ?? {}));
      return {
        status: answer.status,
        headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
        json: async () => {
          if (answer.unreadable) throw new SyntaxError('Unexpected token');
          return answer.body;
        },
      };
    },
    sleep: async (ms) => {
      slept.push(ms);
    },
    append: (line) => appended.push(line),
    log: (message) => logged.push(message),
    now: () => NOW,
  };
  return { deps, asked, slept, appended, logged };
}

const empty = (): CrawlProgress => ({ lists: new Map(), courses: new Map() });

const detail = (name: string, extra: Record<string, unknown> = {}) => ({
  course_name: name,
  city: 'Wilmington',
  state: 'DE',
  par: 36,
  holes: 9,
  address: '1 Golf Rd', // dropped
  phone: '555-0100', // dropped
  latitude: 39.7,
  tees: [{ name: 'White', par: 36 }, { name: 'Red', par: 36 }],
  holes_data: Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, handicap_index: i + 1, yardage: 380 })),
  ...extra,
});

const list = (ids: number[], total = ids.length) => ({ status: 200, body: { courses: ids.map((id) => ({ id })), total } });

describe('a course as kept', () => {
  it('keeps only what Trunk uses', () => {
    const r = slimCourse(7, detail('Rock Manor'), 'DE');
    expect(r).toEqual({
      id: 7,
      name: 'Rock Manor',
      city: 'Wilmington',
      state: 'DE',
      par: 36,
      holes: 9,
      teePars: [36],
      card: Array.from({ length: 9 }, (_, i) => [i + 1, 4, i + 1]),
    });
  });

  it('falls back to the par-only scorecard, and to the state it was listed under', () => {
    const r = slimCourse(8, { name: 'Ed Oliver', scorecard: [{ hole: 2, par: 4 }, { hole: 1, par: 0 }] }, 'DE');
    expect(r.state).toBe('DE');
    expect(r.card).toEqual([
      [1, null, null],
      [2, 4, null],
    ]);
    expect(r.par).toBeNull();
  });

  it('normalizes state codes to trimmed uppercase', () => {
    expect(slimCourse(9, detail('Pinehurst', { state: ' nc ' }), 'fl').state).toBe('NC');
    expect(slimCourse(10, detail('TPC Sawgrass', { state: 'fl' }), 'NC').state).toBe('FL');
    expect(slimCourse(11, detail('Bay Hill', { state: '   ' }), ' fl ').state).toBe('FL');
    expect(slimCourse(12, { name: 'Streamsong' }, 'fl').state).toBe('FL');
  });
});

describe('a crawl from nothing', () => {
  it('lists each state a page at a time, then fetches every course once', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=2&offset=0': list([1, 2], 3),
      '/api/v1/courses/state/DE?limit=2&offset=2': list([3], 3),
      '/api/v1/courses/1': { status: 200, body: detail('A') },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
      '/api/v1/courses/3': { status: 200, body: detail('C') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'], pageSize: 2 }, s.deps);

    expect(out.status).toBe('complete');
    if (out.status !== 'complete') return;
    expect(out.records.map((r) => r.name)).toEqual(['A', 'B', 'C']);
    expect(out.failed).toEqual([]);
    expect(out.crawledFrom).toBe('2026-12-11');
    expect(out.crawledTo).toBe('2026-12-11');
    expect(s.asked).toHaveLength(5);
    // One request at a time, a pause between each.
    expect(s.slept).toEqual([300, 300, 300, 300]);
  });

  it('takes a short page as the last when the service sends no total', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=2&offset=0': { status: 200, body: { courses: [{ id: 1 }, { id: 2 }] } },
      '/api/v1/courses/state/DE?limit=2&offset=2': { status: 200, body: { courses: [{ id: 3 }] } },
      '/api/v1/courses/1': { status: 200, body: detail('A') },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
      '/api/v1/courses/3': { status: 200, body: detail('C') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'], pageSize: 2 }, s.deps);
    expect(out.status === 'complete' && out.records.length).toBe(3);
  });
});

describe('carrying on from an earlier run', () => {
  it('asks for nothing it already has', async () => {
    const progress = readProgress(
      listLine('DE', [1, 2]) + courseLine('2026-12-10', slimCourse(1, detail('A'), 'DE'))
    );
    const s = service({ '/api/v1/courses/2': { status: 200, body: detail('B') } });
    const out = await crawl(progress, { base: BASE, states: ['DE'] }, s.deps);

    expect(s.asked).toEqual([`${BASE}/api/v1/courses/2`]);
    expect(out.status === 'complete' && out.records.map((r) => r.name)).toEqual(['A', 'B']);
    expect(out.status === 'complete' && [out.crawledFrom, out.crawledTo]).toEqual(['2026-12-10', '2026-12-11']);
  });

  it('writes each course down as it arrives, so a stop loses nothing', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': { status: 200, body: detail('A') },
      '/api/v1/courses/2': { status: 429 },
    });
    await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);

    const again = readProgress(s.appended.join(''));
    expect(again.lists.get('DE')).toEqual([1, 2]);
    expect([...again.courses.keys()]).toEqual(['1']);
  });

  it('skips a line left half written', () => {
    const whole = courseLine('2026-12-10', slimCourse(1, detail('A'), 'DE'));
    const half = courseLine('2026-12-10', slimCourse(2, detail('B'), 'DE')).slice(0, 30);
    const p = readProgress(whole + half);
    expect([...p.courses.keys()]).toEqual(['1']);
  });
});

describe('the daily allowance', () => {
  it('stops cleanly on a 429 and says when to resume', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': {
        status: 429,
        headers: { 'x-ratelimit-reset': String(Date.UTC(2026, 11, 12) / 1000) },
      },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out).toEqual({
      status: 'paused',
      reason: 'rate limited (HTTP 429); resume after 2026-12-12T00:00:00.000Z',
      requests: 1,
    });
  });

  it('stops before the allowance runs out, keeping the answer it just got', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2, 3]),
      '/api/v1/courses/1': { status: 200, body: detail('A'), headers: { 'x-ratelimit-remaining': '10' } },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out.status).toBe('paused');
    expect(s.asked).toHaveLength(2);
    expect(readProgress(s.appended.join('')).courses.has('1')).toBe(true);
  });

  it('keeps going while there is more than the reserve left', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1]),
      '/api/v1/courses/1': { status: 200, body: detail('A'), headers: { 'x-ratelimit-remaining': '11' } },
    });
    expect((await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps)).status).toBe('complete');
  });

  it('never makes more requests than it was allowed', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2, 3]),
      '/api/v1/courses/1': { status: 200, body: detail('A') },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'], maxRequests: 3 }, s.deps);
    expect(out).toEqual({ status: 'paused', reason: 'reached --max-requests 3', requests: 3 });
    expect(s.asked).toHaveLength(3);
  });

  it('finishes, not pauses, when the answer that reached the reserve was the last one needed', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': { status: 200, body: detail('A') },
      '/api/v1/courses/2': { status: 200, body: detail('B'), headers: { 'x-ratelimit-remaining': '3' } },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out.status).toBe('complete');
    expect(out.status === 'complete' && out.records).toHaveLength(2);
  });

  it('still stops at the reserve when the answer that reported it could not be read', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': { status: 200, unreadable: true, headers: { 'x-ratelimit-remaining': '2' } },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out).toEqual({ status: 'paused', reason: '2 requests left today', requests: 2 });
    expect(s.asked).toHaveLength(2);
  });

  it('stops at the reserve on a server error, rather than spend what is left retrying', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': { status: 503, headers: { 'x-ratelimit-remaining': '2' } },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out).toEqual({ status: 'paused', reason: '2 requests left today', requests: 2 });
    expect(s.asked).toHaveLength(2);
    // Nothing kept for it, so the next run asks for it again.
    expect(readProgress(s.appended.join('')).courses.has('1')).toBe(false);
  });

  it('reads when to resume from retry-after when there is no reset header', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': {
        status: 429,
        headers: { 'x-ratelimit-reset': '', 'retry-after': '120' },
      },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out.status === 'paused' && out.reason).toBe(
      'rate limited (HTTP 429); resume after 2026-12-11T12:02:00.000Z'
    );
  });

  it('gives up straight away when the key is forbidden', async () => {
    const s = service({ '/api/v1/courses/state/DE?limit=500&offset=0': { status: 403 } });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out).toEqual({ status: 'refused', reason: 'HTTP 403: check OPENGOLFAPI_KEY', requests: 1 });
  });

  it('gives up straight away when the key is refused', async () => {
    const s = service({ '/api/v1/courses/state/DE?limit=500&offset=0': { status: 401 } });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out.status).toBe('refused');
    expect(s.asked).toHaveLength(1);
  });
});

describe('a course that will not come', () => {
  it('is tried three more times, further apart each time, then listed as failed', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': [{ status: 503 }, 'network', { status: 502 }, { status: 500 }],
      '/api/v1/courses/2': { status: 200, body: detail('B') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);

    expect(s.asked.filter((u) => u.endsWith('/courses/1'))).toHaveLength(4);
    expect(s.slept).toEqual([300, 2000, 4000, 8000, 300]);
    expect(out.status === 'complete' && out.failed).toEqual([1]);
    expect(out.status === 'complete' && out.records.map((r) => r.id)).toEqual([2]);
    // Not written down, so the next run asks again.
    expect(readProgress(s.appended.join('')).courses.has('1')).toBe(false);
  });

  it('recovers when a retry answers', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1]),
      '/api/v1/courses/1': ['network', { status: 200, body: detail('A') }],
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out.status === 'complete' && out.failed).toEqual([]);
  });

  it('is not retried when the service says it is not there', async () => {
    const s = service({ '/api/v1/courses/state/DE?limit=500&offset=0': list([1]) });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(s.asked).toHaveLength(2);
    expect(out.status === 'complete' && out.failed).toEqual([1]);
  });

  it('leaves the crawl unfinished when a whole state cannot be listed', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': { status: 500 },
      '/api/v1/courses/state/MD?limit=500&offset=0': list([]),
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE', 'MD'] }, s.deps);
    expect(out).toMatchObject({ status: 'incomplete', reason: 'could not list DE' });
  });
});

describe('a state listing that does not make sense', () => {
  it('is a failed listing, not an empty state, when the answer has no course list', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': { status: 200, body: { error: 'maintenance' } },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(out).toMatchObject({ status: 'incomplete', reason: 'could not list DE' });
    // Not written down as listed, so the next run lists it again.
    expect(readProgress(s.appended.join('')).lists.has('DE')).toBe(false);
  });

  it('skips ids that are blank or not finite', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': {
        status: 200,
        body: { courses: [{ id: '' }, { id: '  ' }, { id: Infinity }, { id: NaN }, { id: null }, { id: 1 }], total: 6 },
      },
      '/api/v1/courses/1': { status: 200, body: detail('A') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE'] }, s.deps);
    expect(readProgress(s.appended.join('')).lists.get('DE')).toEqual([1]);
    expect(out.status === 'complete' && out.records.map((r) => r.id)).toEqual([1]);
  });

  it('fetches a course listed under two states once, and gives up on it once', async () => {
    const s = service({
      '/api/v1/courses/state/DE?limit=500&offset=0': list([1]),
      '/api/v1/courses/state/MD?limit=500&offset=0': list([1, 2]),
      '/api/v1/courses/1': { status: 404 },
      '/api/v1/courses/2': { status: 200, body: detail('B') },
    });
    const out = await crawl(empty(), { base: BASE, states: ['DE', 'MD'] }, s.deps);
    expect(s.asked.filter((u) => u.endsWith('/courses/1'))).toHaveLength(1);
    expect(out.status === 'complete' && out.failed).toEqual([1]);
    expect(s.logged).toContain('2 courses to fetch');
  });
});

describe('the crawl file', () => {
  const records: CrawlRecord[] = [10, 9, '7a', 100].map((id) => slimCourse(id, detail(`C${id}`), 'DE'));

  it('is the same bytes for the same courses, whatever order they came in', () => {
    const a = crawlFileText(records);
    const b = crawlFileText([...records].reverse());
    expect(a).toBe(b);
    expect(gzipSync(a, { level: 9 }).equals(gzipSync(b, { level: 9 }))).toBe(true);
    expect(parseCrawlFile(a).map((r) => r.id)).toEqual([9, 10, 100, '7a']);
  });

  it('orders ids by number, never by locale', () => {
    expect(['10', 9, '9', 'b', 'B'].sort(compareIds)).toEqual([9, '9', '10', 'B', 'b']);
  });
});

describe('when to resume', () => {
  it('reads all three forms the reset header comes in', () => {
    expect(describeReset('1797033600', NOW)).toBe('2026-12-12T00:00:00.000Z');
    expect(describeReset('60', NOW)).toBe('2026-12-11T12:01:00.000Z');
    expect(describeReset('Sat, 12 Dec 2026 00:00:00 GMT', NOW)).toBe('2026-12-12T00:00:00.000Z');
    expect(describeReset(null, NOW)).toBeNull();
  });
});
