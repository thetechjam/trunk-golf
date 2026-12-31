/**
 * The crawl behind the offline course list: every US course's scorecard,
 * fetched one at a time from the live OpenGolfAPI and kept as a slim record.
 *
 * Why a crawl: the open-data dump the list used to be built from stopped at
 * April 2026 and carries almost no stroke indexes, and the service has no
 * bulk endpoint with holes in it — only the per-course detail the app itself
 * calls has `holes_data`. So `npm run courses:crawl` (scripts/course-crawl.mjs)
 * makes that call once per course, on the maintainer's computer, and commits
 * the result; `npm run courses:snapshot` then builds the list from the
 * committed file with no network at all.
 *
 * Everything here is free of I/O so the suite can run it: the HTTP call,
 * the clock, the sleep and the progress file are handed in by the script.
 * The API key never reaches this file; the script puts it on the request.
 * No imports, for the same reason as cardCheck.ts: Node loads this file
 * directly and strips its types.
 */

/** `[hole number, par, handicap_index]`, nulls where the source has none. */
export type CardEntry = [number, number | null, number | null];

/**
 * One course, kept to what Trunk uses. Addresses, phone numbers, coordinates
 * and everything else in the response are dropped before anything is written:
 * they are not needed, and they would only make the committed file bigger and
 * more personal than it has to be.
 */
export interface CrawlRecord {
  id: number | string;
  name: string;
  city: string;
  state: string;
  /** The course's listed par, when it has one. */
  par: number | null;
  /** The listed hole count, which is not always the number of card entries. */
  holes: number | null;
  /** Every tee's listed par, sorted, each once. */
  teePars: number[];
  /** Sorted by hole number. */
  card: CardEntry[];
}

/** The fifty states and DC, in the order the crawl walks them. */
export const US_STATES = [
  'AK', 'AL', 'AR', 'AZ', 'CA', 'CO', 'CT', 'DC', 'DE', 'FL', 'GA', 'HI', 'IA',
  'ID', 'IL', 'IN', 'KS', 'KY', 'LA', 'MA', 'MD', 'ME', 'MI', 'MN', 'MO', 'MS',
  'MT', 'NC', 'ND', 'NE', 'NH', 'NJ', 'NM', 'NV', 'NY', 'OH', 'OK', 'OR', 'PA',
  'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VA', 'VT', 'WA', 'WI', 'WV', 'WY',
];

const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const positive = (v: unknown): number | null => {
  const n = whole(v);
  return n !== null && n > 0 ? n : null;
};
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * One detail response (`GET /api/v1/courses/{id}`) as a record.
 *
 * `listedState` is the state the course was listed under, used only when the
 * detail has none. The card is `holes_data` when there is one and the
 * par-only `scorecard` otherwise — the same preference as `fetchCourse`, so
 * the list and a live lookup start from the same holes.
 */
export function slimCourse(id: number | string, detail: unknown, listedState = ''): CrawlRecord {
  const d = (detail && typeof detail === 'object' ? detail : {}) as Record<string, unknown>;
  const holesData = Array.isArray(d.holes_data) ? (d.holes_data as Record<string, unknown>[]) : [];
  const scorecard = Array.isArray(d.scorecard) ? (d.scorecard as Record<string, unknown>[]) : [];
  const entries: CardEntry[] = (
    holesData.length
      ? holesData.map((h): CardEntry => [whole(h?.number) ?? 0, positive(h?.par), positive(h?.handicap_index)])
      : scorecard.map((h): CardEntry => [whole(h?.hole) ?? 0, positive(h?.par), null])
  ).filter(([number]) => number > 0);
  entries.sort((a, b) => a[0] - b[0]);
  const tees = Array.isArray(d.tees) ? (d.tees as Record<string, unknown>[]) : [];
  const teePars = [...new Set(tees.map((t) => positive(t?.par)).filter((p): p is number => p !== null))].sort(
    (a, b) => a - b
  );
  return {
    id,
    name: text(d.course_name) || text(d.name),
    city: text(d.city),
    state: (text(d.state) || text(listedState)).toUpperCase(),
    par: positive(d.par),
    holes: positive(d.holes),
    teePars,
    card: entries,
  };
}

/**
 * Ids in a stable order: numeric ids (or all-digit strings) first, by number,
 * then any others by code unit. Never by locale, which would let two computers
 * sort the same crawl differently — and never mixing the two comparisons
 * pairwise, which is not an order at all ('7a' < 9 < 100 < '7a') and would make
 * the file depend on the order the courses arrived in.
 */
export function compareIds(a: number | string, b: number | string): number {
  const digits = (v: number | string) => (typeof v === 'number' ? Number.isFinite(v) : /^\d+$/.test(v));
  const sa = String(a);
  const sb = String(b);
  const byText = sa < sb ? -1 : sa > sb ? 1 : 0;
  const da = digits(a);
  const db = digits(b);
  if (da !== db) return da ? -1 : 1;
  return da ? Number(a) - Number(b) || byText : byText;
}

/** The crawl file's text: one record per line, sorted by id, so the same crawl is the same bytes. */
export function crawlFileText(records: CrawlRecord[]): string {
  return [...records]
    .sort((a, b) => compareIds(a.id, b.id))
    .map((r) => `${JSON.stringify(r)}\n`)
    .join('');
}

/** The crawl file read back. */
export function parseCrawlFile(textIn: string): CrawlRecord[] {
  return textIn
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as CrawlRecord);
}

/**
 * What earlier runs got done, read from the progress file: each state's
 * list of ids, and each course fetched with the date it was fetched on.
 *
 * The file is appended a line at a time as the crawl goes, so a run cut off
 * by the rate limit, a closed laptop or Ctrl-C leaves everything it fetched
 * behind. A line that was half written when it stopped is skipped, and that
 * course is simply fetched again.
 */
export interface CrawlProgress {
  lists: Map<string, (number | string)[]>;
  courses: Map<string, { fetched: string; course: CrawlRecord }>;
}

export function readProgress(textIn: string): CrawlProgress {
  const progress: CrawlProgress = { lists: new Map(), courses: new Map() };
  for (const line of textIn.split('\n')) {
    if (!line.trim()) continue;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const e = entry as { list?: unknown; ids?: unknown; fetched?: unknown; course?: CrawlRecord };
    if (typeof e.list === 'string' && Array.isArray(e.ids)) {
      progress.lists.set(e.list, e.ids as (number | string)[]);
    } else if (typeof e.fetched === 'string' && e.course && e.course.id != null) {
      progress.courses.set(String(e.course.id), { fetched: e.fetched, course: e.course });
    }
  }
  return progress;
}

export const listLine = (state: string, ids: (number | string)[]): string =>
  `${JSON.stringify({ list: state, ids })}\n`;
export const courseLine = (fetched: string, course: CrawlRecord): string =>
  `${JSON.stringify({ fetched, course })}\n`;

/**
 * An `x-ratelimit-reset` (or `retry-after`) value as a time a person can
 * wait for. The header's format is not documented, so all three seen in the
 * wild are taken: seconds since 1970, seconds from now, or a date.
 */
export function describeReset(value: string | null, now: number): string | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Number(v);
    return new Date(n > 1e9 ? n * 1000 : now + n * 1000).toISOString();
  }
  const date = Date.parse(v);
  return Number.isNaN(date) ? v : new Date(date).toISOString();
}

/** What the crawl needs from the outside world. */
export interface CrawlDeps {
  /** One GET. Throws on a network failure; any HTTP status comes back as a response. */
  request: (url: string) => Promise<{
    status: number;
    headers: { get: (name: string) => string | null };
    json: () => Promise<unknown>;
  }>;
  sleep: (ms: number) => Promise<void>;
  /** Appends a line to the progress file. */
  append: (line: string) => void;
  log: (message: string) => void;
  /** Milliseconds since 1970. */
  now: () => number;
}

export interface CrawlOptions {
  base: string;
  states: string[];
  /** Hard cap on HTTP requests this run, retries included. */
  maxRequests: number;
  /** Pause between requests. */
  delayMs: number;
  /** Stop once the service says this many requests or fewer are left today. */
  reserve: number;
  /** Retries after a 5xx or a network failure, each after twice the last wait. */
  retries: number;
  backoffMs: number;
  pageSize: number;
}

export const CRAWL_DEFAULTS = {
  base: 'https://api.opengolfapi.org',
  maxRequests: Infinity,
  delayMs: 300,
  reserve: 10,
  retries: 3,
  backoffMs: 2000,
  pageSize: 500,
} satisfies Omit<CrawlOptions, 'states'>;

export type CrawlOutcome =
  /** Every listed course fetched or given up on: the crawl file can be written. */
  | {
      status: 'complete';
      records: CrawlRecord[];
      failed: (number | string)[];
      crawledFrom: string | null;
      crawledTo: string | null;
      requests: number;
    }
  /** Stopped on purpose — the request cap or the rate limit. Run again to carry on. */
  | { status: 'paused'; reason: string; requests: number }
  /** The service refused the key. Running again will not help until that is fixed. */
  | { status: 'refused'; reason: string; requests: number }
  /** A state could not be listed. Running again tries it again. */
  | { status: 'incomplete'; reason: string; requests: number };

type Call =
  | { kind: 'ok'; body: unknown }
  | { kind: 'failed'; why: string }
  | { kind: 'stop'; outcome: 'paused' | 'refused'; reason: string };

/**
 * Lists the states, then fetches every listed course the progress does not
 * already have, writing each to the progress file as it arrives.
 *
 * Polite by construction: one request at a time, `delayMs` apart; it stops
 * before the day's allowance is gone rather than when it is, and on a 429 it
 * stops instead of retrying into it. A course that keeps failing (5xx or no
 * answer, after `retries`) is given up on for this run and listed in the
 * outcome; the next run tries it again.
 */
export async function crawl(
  progress: CrawlProgress,
  options: Partial<CrawlOptions> & { states: string[] },
  deps: CrawlDeps
): Promise<CrawlOutcome> {
  const o: CrawlOptions = { ...CRAWL_DEFAULTS, ...options };
  let requests = 0;
  // Set when an answer says the day's allowance is down to the reserve, and
  // acted on only when another request is actually wanted: a crawl whose
  // last request was that one is finished, not paused, and an answer whose
  // body then fails to read still counts.
  let lowHit: string | null = null;

  const call = async (url: string): Promise<Call> => {
    let why = '';
    for (let attempt = 0; attempt <= o.retries; attempt++) {
      if (requests >= o.maxRequests) {
        return { kind: 'stop', outcome: 'paused', reason: `reached --max-requests ${o.maxRequests}` };
      }
      if (lowHit !== null) return { kind: 'stop', outcome: 'paused', reason: lowHit };
      if (attempt > 0) await deps.sleep(o.backoffMs * 2 ** (attempt - 1));
      else if (requests > 0) await deps.sleep(o.delayMs);
      requests++;
      let res: Awaited<ReturnType<CrawlDeps['request']>>;
      try {
        res = await deps.request(url);
      } catch (err) {
        why = `no answer (${err instanceof Error ? err.name : 'error'})`;
        continue;
      }
      const remaining = res.headers.get('x-ratelimit-remaining');
      // `||`, not `??`: an empty reset header is no answer either.
      const reset = describeReset(
        res.headers.get('x-ratelimit-reset') || res.headers.get('retry-after'),
        deps.now()
      );
      const resume = reset ? `; resume after ${reset}` : '';
      if (remaining !== null && remaining.trim() !== '' && Number(remaining) <= o.reserve) {
        lowHit = `${remaining.trim()} requests left today${resume}`;
      }
      if (res.status === 429) {
        return { kind: 'stop', outcome: 'paused', reason: `rate limited (HTTP 429)${resume}` };
      }
      if (res.status === 401 || res.status === 403) {
        return { kind: 'stop', outcome: 'refused', reason: `HTTP ${res.status}: check OPENGOLFAPI_KEY` };
      }
      if (res.status >= 500) {
        why = `HTTP ${res.status}`;
        continue;
      }
      if (res.status < 200 || res.status >= 300) return { kind: 'failed', why: `HTTP ${res.status}` };
      try {
        return { kind: 'ok', body: await res.json() };
      } catch {
        return { kind: 'failed', why: 'unreadable JSON' };
      }
    }
    return { kind: 'failed', why };
  };

  // 1. The list of ids for each state not already listed.
  const unlisted: string[] = [];
  for (const state of o.states) {
    if (progress.lists.has(state)) continue;
    const ids: (number | string)[] = [];
    let offset = 0;
    let done = false;
    while (!done) {
      const url = `${o.base}/api/v1/courses/state/${encodeURIComponent(state)}?limit=${o.pageSize}&offset=${offset}`;
      const c = await call(url);
      if (c.kind === 'stop') return { status: c.outcome, reason: c.reason, requests };
      if (c.kind === 'failed') {
        deps.log(`${state}: could not list (${c.why}); it will be tried again next run`);
        unlisted.push(state);
        break;
      }
      const body = (c.body ?? {}) as { courses?: unknown; total?: unknown };
      // An answer with no list in it is not an empty state; listing it as
      // one would drop every course in it from the crawl without a word.
      if (!Array.isArray(body.courses)) {
        deps.log(`${state}: could not list (no course list in the answer); it will be tried again next run`);
        unlisted.push(state);
        break;
      }
      const page = body.courses as { id?: unknown }[];
      for (const course of page) {
        const id = course?.id;
        if ((typeof id === 'number' && Number.isFinite(id)) || (typeof id === 'string' && id.trim())) {
          ids.push(id);
        }
      }
      offset += page.length;
      // `total` when the service sends one; otherwise a short page is the last.
      const total = typeof body.total === 'number' ? body.total : null;
      done = page.length === 0 || (total !== null ? offset >= total : page.length < o.pageSize);
      if (done) {
        const unique = [...new Map(ids.map((id) => [String(id), id])).values()];
        progress.lists.set(state, unique);
        deps.append(listLine(state, unique));
        deps.log(`${state}: ${unique.length} courses listed`);
      }
    }
  }

  // 2. Each listed course not already fetched.
  const failed: (number | string)[] = [];
  // Each id once, under the first state that lists it, so a course listed
  // twice is neither fetched twice nor, if it fails, given up on twice.
  const todoById = new Map<string, { id: number | string; state: string }>();
  for (const state of o.states) {
    for (const id of progress.lists.get(state) ?? []) {
      const key = String(id);
      if (!progress.courses.has(key) && !todoById.has(key)) todoById.set(key, { id, state });
    }
  }
  const todo = [...todoById.values()];
  if (todo.length) deps.log(`${todo.length} courses to fetch`);
  for (const [i, { id, state }] of todo.entries()) {
    const c = await call(`${o.base}/api/v1/courses/${encodeURIComponent(String(id))}`);
    if (c.kind === 'stop') return { status: c.outcome, reason: c.reason, requests };
    if (c.kind === 'failed') {
      failed.push(id);
      deps.log(`course ${id}: gave up (${c.why})`);
    } else {
      const fetched = new Date(deps.now()).toISOString().slice(0, 10);
      const course = slimCourse(id, c.body, state);
      progress.courses.set(String(id), { fetched, course });
      deps.append(courseLine(fetched, course));
    }
    if ((i + 1) % 250 === 0) deps.log(`${i + 1} of ${todo.length} courses fetched`);
  }

  if (unlisted.length) {
    return { status: 'incomplete', reason: `could not list ${unlisted.join(', ')}`, requests };
  }

  const wanted = new Map<string, number | string>();
  for (const state of o.states) for (const id of progress.lists.get(state) ?? []) wanted.set(String(id), id);
  const records: CrawlRecord[] = [];
  const dates: string[] = [];
  for (const key of wanted.keys()) {
    const got = progress.courses.get(key);
    if (!got) continue;
    records.push(got.course);
    dates.push(got.fetched);
  }
  dates.sort();
  return {
    status: 'complete',
    records: records.sort((a, b) => compareIds(a.id, b.id)),
    failed: [...failed].sort(compareIds),
    crawledFrom: dates[0] ?? null,
    crawledTo: dates[dates.length - 1] ?? null,
    requests,
  };
}
