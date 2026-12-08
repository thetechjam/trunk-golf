// Course search as the screen sees it: the live service first, the offline
// course list when the live one cannot answer.

import {
  CourseRequestError,
  searchCourses,
  fetchCourse,
  type CourseHit,
  type FetchedCourse,
} from './openGolfApi';
import { loadSnapshot, searchSnapshot, fetchSnapshotCourse } from './snapshot';

export interface CourseResults {
  hits: CourseHit[];
  /** The hits came from the offline course list, not the live service. */
  offline: boolean;
}

const OUTAGE_COOLDOWN_MS = 30_000;
const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 50;

let outageUntil = 0;
let lastOutageError: unknown = null;
const queryCache = new Map<string, { hits: CourseHit[]; expiresAt: number }>();

/** For tests: clears the live query cache and 30s outage circuit-breaker. */
export function resetFindCourses(): void {
  outageUntil = 0;
  lastOutageError = null;
  queryCache.clear();
}

/**
 * Search live, and fall back to the offline list when:
 *
 * - the browser is offline (`navigator.onLine === false`) or the 30s outage
 *   circuit-breaker is open after a recent live failure;
 * - the live search fails in any way — no answer within SEARCH_TIMEOUT_MS, no
 *   network, an HTTP error;
 * - the live search answers with nothing.
 *
 * Successful live hits are cached in memory per normalized query so typing
 * corrections / backspacing never double-queries OpenGolfAPI.
 */
export async function findCourses(q: string, signal?: AbortSignal): Promise<CourseResults> {
  const key = q.trim().toLowerCase();
  const now = Date.now();
  let failure: unknown = null;

  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline) {
    failure = new CourseRequestError('Offline');
  } else if (now < outageUntil) {
    failure = lastOutageError ?? new CourseRequestError('Live search unavailable');
  } else {
    const cached = key ? queryCache.get(key) : undefined;
    if (cached && now < cached.expiresAt) {
      return { hits: cached.hits, offline: false };
    }
    try {
      const hits = await searchCourses(q, signal);
      if (hits.length) {
        if (key) {
          if (queryCache.size >= MAX_CACHE_ENTRIES) {
            const oldest = queryCache.keys().next().value;
            if (oldest !== undefined) queryCache.delete(oldest);
          }
          queryCache.set(key, { hits, expiresAt: now + CACHE_TTL_MS });
        }
        return { hits, offline: false };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      outageUntil = Date.now() + OUTAGE_COOLDOWN_MS;
      lastOutageError = err;
      failure = err;
    }
  }

  try {
    const hits = searchSnapshot(await loadSnapshot(signal), q);
    return { hits, offline: hits.length > 0 || failure !== null };
  } catch (err) {
    if (signal?.aborted) throw err;
    if (failure !== null) throw failure;
    // Live said "nothing" and the list could not be read: "nothing" stands.
    return { hits: [], offline: false };
  }
}

/** The full scorecard behind a hit, from wherever the hit came from. */
export function loadCourse(hit: CourseHit, signal?: AbortSignal): Promise<FetchedCourse> {
  return hit.offline ? fetchSnapshotCourse(hit.id, signal) : fetchCourse(hit.id, signal);
}
