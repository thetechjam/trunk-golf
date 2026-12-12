// Live course lookup via OpenGolfAPI (https://opengolfapi.org).
// Keyless, CORS-enabled open data (ODbL), so the client can call it directly —
// no backend, no API key. Used at setup time to pre-fill pars + stroke indexes.
// When the service does not answer, search falls back to the bundled course
// list (snapshot.ts, findCourses.ts); Favorite Courses covers anything else.

import type { Hole } from '../types';
import { checkCard, type CardNote } from './cardCheck';

const BASE = 'https://api.opengolfapi.org';

/** How long a scorecard fetch is allowed to sit with no answer. */
export const COURSE_REQUEST_TIMEOUT_MS = 8000;

/**
 * How long a live search gets before the offline course list answers instead.
 * Shorter than a scorecard fetch: a search that has not answered in four
 * seconds is a service in trouble (it spent late November 2026 hanging and
 * returning 522s), and the offline list can answer the same question at once.
 */
export const SEARCH_TIMEOUT_MS = 4000;

/**
 * A lookup that failed. The message carries the HTTP status for logs and bug
 * reports; it is not written for the screen, which has its own words for a
 * service that is down.
 */
export class CourseRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CourseRequestError';
  }
}

/**
 * A lookup that got no answer in time. The one failure whose message is meant
 * to be shown as is, because it tells the user something they can act on.
 */
export class CourseTimeoutError extends CourseRequestError {
  constructor(message: string) {
    super(message);
    this.name = 'CourseTimeoutError';
  }
}

const SEARCH_TIMEOUT_MESSAGE =
  'Course search is taking too long. Check your connection and try again.';
const COURSE_TIMEOUT_MESSAGE =
  'Loading that course is taking too long. Check your connection and try again.';

/**
 * Abort the request after `ms`, and also when the caller does. The caller's
 * abort is theirs — typing on past a search — and must not be reported as a
 * timeout.
 */
export function withTimeout(
  parent: AbortSignal | undefined,
  ms: number
): {
  signal: AbortSignal;
  done: () => void;
  timedOut: () => boolean;
} {
  const ctrl = new AbortController();
  let timed = false;
  const timer = setTimeout(() => {
    timed = true;
    ctrl.abort();
  }, ms);
  const onParent = () => ctrl.abort();
  if (parent) {
    if (parent.aborted) ctrl.abort();
    else parent.addEventListener('abort', onParent);
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timed && !parent?.aborted,
    done: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParent);
    },
  };
}

async function fetchJson(
  url: string,
  signal: AbortSignal | undefined,
  failure: string,
  timeoutMessage: string,
  timeoutMs: number
): Promise<unknown> {
  if (typeof navigator !== 'undefined' && (navigator as { onLine?: boolean }).onLine === false) {
    throw new CourseRequestError('Offline');
  }
  const timed = withTimeout(signal, timeoutMs);
  try {
    const res = await fetch(url, { signal: timed.signal });
    if (!res.ok) throw new CourseRequestError(`${failure} (${res.status})`);
    return await res.json();
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timed.timedOut()) throw new CourseTimeoutError(timeoutMessage);
    throw err;
  } finally {
    timed.done();
  }
}

// The two calls below sit on different prefixes — search on `/v1`, the course
// lookup on `/api/v1`. That reads like a typo and is not: both paths are what
// the service answers on, and the pair is confirmed working against the live
// API. Left alone deliberately; "tidying" them onto one prefix breaks
// whichever one gets moved.

export interface CourseHit {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  par: number | null;
  /** From the offline course list rather than the live service. */
  offline?: boolean;
}

export interface FetchedCourse {
  id: string;
  name: string;
  /** Full scorecard: par always, strokeIndex (from handicap_index) when the DB has it. */
  holes: Hole[];
  /** True only when every hole has a stroke index — required for net handicap allocation. */
  hasStrokeIndex: boolean;
  /** From the offline course list rather than the live service. */
  offline?: boolean;
  /**
   * Holes the source had no entry for, filled in at par 4 so the card is whole.
   * The offline list is missing some holes on almost every course; the screen
   * names these so they get checked against the real card.
   */
  estimated?: number[];
  /** The course's total par as the source lists it, to check the card against. */
  listedPar?: number;
  /**
   * Why a stroke index the source had was left out (see `CardNote`). A live
   * card only ever carries 'P'; the offline list can carry either.
   */
  notes?: CardNote[];
}

/**
 * Strip broken trademark suffixes ("Pebble Beach Golf Linkstm", "Spyglass Hilltm")
 * and stray ™/® marks from upstream OpenGolfAPI course names.
 */
export function cleanCourseName(raw: string): string {
  return raw
    .replace(/([a-z]{3})tm\b/g, '$1')
    .replace(/[™®]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Search courses by name. Returns lightweight hits (no scorecard yet). */
export async function searchCourses(q: string, signal?: AbortSignal): Promise<CourseHit[]> {
  const data = (await fetchJson(
    `${BASE}/v1/courses/search?q=${encodeURIComponent(q)}`,
    signal,
    'Search failed',
    SEARCH_TIMEOUT_MESSAGE,
    SEARCH_TIMEOUT_MS
  )) as { courses?: Record<string, unknown>[] };
  return (data.courses ?? []).map(
    (c: Record<string, unknown>): CourseHit => ({
      id: String(c.id),
      name: cleanCourseName(String(c.name ?? c.course_name ?? 'Unknown course')),
      city: (c.city as string) ?? null,
      state: (c.state as string) ?? null,
      par: typeof c.par === 'number' ? c.par : null,
    })
  );
}

interface HoleRow {
  number: number;
  par: number;
  handicap_index?: number | null;
}

/** A positive whole number, or nothing: how the source's pars are read. */
const listedNumber = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined;

/**
 * Fetch one course's full scorecard (par + stroke index per hole).
 *
 * The card is put through the same check the offline list is built with
 * (cardCheck.ts), for two things:
 *
 * - padding past the listed hole count (holes 19 and 20 at par 4, no stroke
 *   index) is trimmed, so an eighteen loads as eighteen;
 * - a card whose pars do not add up to any par listed for the course — its
 *   own or a tee's — loses its stroke index, and says so in `notes`. A card
 *   that fails its own total is often another course's card
 *   (opengolfapi/data#8), and its stroke index would move handicap strokes
 *   with nothing on screen to show it. The pars stay, because a wrong par is
 *   on screen and gets corrected.
 *
 * Nothing else is withheld live: a partial, broken or generated-looking
 * stroke index comes through as it did, and `scorecardIssues` says what is
 * wrong with it. Only the offline list, which has no screen to explain itself
 * on at build time, leaves those out.
 */
export async function fetchCourse(id: string, signal?: AbortSignal): Promise<FetchedCourse> {
  const data = (await fetchJson(
    `${BASE}/api/v1/courses/${encodeURIComponent(id)}`,
    signal,
    'Course lookup failed',
    COURSE_TIMEOUT_MESSAGE,
    COURSE_REQUEST_TIMEOUT_MS
  )) as {
    holes_data?: HoleRow[];
    scorecard?: { hole: number; par: number }[];
    course_name?: string;
    name?: string;
    par?: unknown;
    holes?: unknown;
    tees?: { par?: unknown }[];
  };

  // Prefer holes_data (has handicap_index); fall back to the par-only scorecard.
  const rows: HoleRow[] = Array.isArray(data.holes_data) && data.holes_data.length
    ? data.holes_data
    : (data.scorecard ?? []).map((h: { hole: number; par: number }) => ({
        number: h.hole,
        par: h.par,
      }));

  const fetched: Hole[] = rows
    // A hole number that is not a positive whole number is no hole at all —
    // the same rule as the offline list's crawl (`slimCourse`).
    .filter((h) => typeof h.par === 'number' && Number.isInteger(h.number) && h.number > 0)
    .map((h) => ({
      number: h.number,
      par: h.par,
      strokeIndex:
        typeof h.handicap_index === 'number' && h.handicap_index > 0
          ? h.handicap_index
          : undefined,
    }))
    .sort((a, b) => a.number - b.number);

  const coursePar = listedNumber(data.par);
  const teePars = (Array.isArray(data.tees) ? data.tees : [])
    .map((t) => listedNumber(t?.par))
    .filter((p): p is number => p !== undefined);
  const check = checkCard(
    fetched,
    coursePar ? [coursePar, ...teePars] : teePars,
    listedNumber(data.holes)
  );
  const wrongTotal = check.parsAddUp === false;
  const holes: Hole[] = wrongTotal
    ? check.holes.map((h) => ({ number: h.number, par: h.par }))
    : check.holes;
  // Said only when there was a stroke index to leave out: a par-only card
  // that misses its total is told so by the total line alone.
  const notes = wrongTotal && check.strokeIndex !== 'none' ? (['P'] as const) : null;

  // The total the screen checks the card against (`estimatedHoleIssues`).
  // The one it adds up to when it does — a card that matches a tee's par is
  // not then told it misses the course's — otherwise the course's own.
  const listedPar = check.matchedPar ?? coursePar ?? teePars[0];
  const hasStrokeIndex = holes.length > 0 && holes.every((h) => typeof h.strokeIndex === 'number');
  return {
    id,
    name: cleanCourseName(String(data.course_name ?? data.name ?? '')),
    holes,
    hasStrokeIndex,
    ...(listedPar ? { listedPar } : {}),
    ...(notes ? { notes: [...notes] } : {}),
  };
}

/**
 * Slice a fetched scorecard to `count` holes and renumber them.
 * - `nine: 'front'` (default) takes the first `count`, numbered 1..count.
 * - `nine: 'back'` takes the last `count`, numbered 10..(9+count) — so a
 *   back-nine round reads as holes 10–18.
 * When every selected hole has a stroke index, re-rank those indexes into
 * 1..count (hardest = 1) so handicap allocation is correct on a partial course
 * (the back nine's raw indexes are e.g. even-only, and handicap.ts needs a
 * contiguous 1..N set). If any is missing, stroke indexes are dropped entirely —
 * handicap.ts requires a full set or it ignores them.
 */
export function sliceCourseHoles(
  holes: Hole[],
  count: number,
  opts: { nine?: 'front' | 'back' } = {}
): Hole[] {
  const back = opts.nine === 'back';
  const source = back ? holes.slice(-count) : holes.slice(0, count);
  const startNumber = back ? 10 : 1;
  const sliced = source.map((h, i) => ({
    number: startNumber + i,
    par: h.par,
    strokeIndex: h.strokeIndex,
  }));

  const complete =
    sliced.length === count && sliced.every((h) => typeof h.strokeIndex === 'number');
  if (!complete) {
    return sliced.map((h) => ({ number: h.number, par: h.par }));
  }

  const rankByHole = new Map<number, number>();
  [...sliced]
    .sort((a, b) => (a.strokeIndex as number) - (b.strokeIndex as number))
    .forEach((h, i) => rankByHole.set(h.number, i + 1));
  return sliced.map((h) => ({ number: h.number, par: h.par, strokeIndex: rankByHole.get(h.number) }));
}
