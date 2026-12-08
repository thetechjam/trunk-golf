import { findCourses, loadCourse } from './findCourses';
import { withTimeout, type FetchedCourse } from './openGolfApi';
import { loadSnapshot, searchSnapshot } from './snapshot';
import { isNative } from '../native';
import { NEW_ORIGIN } from '../oldHost';

export interface NearbyCourseHit {
  name: string;
  city: string | null;
  state: string | null;
  distanceMiles: number | null;
}

export type NearbyResult =
  | { ok: true; courses: NearbyCourseHit[] }
  | { ok: false; error: string };

const NEARBY_TIMEOUT_MS = 9000;
const apiUrl = (path: string) => (isNative() ? `${NEW_ORIGIN}${path}` : path);

/** True when the browser exposes opt-in Geolocation. */
export const supportsGeolocation = (): boolean =>
  typeof navigator !== 'undefined' && 'geolocation' in navigator;

function getPosition(signal?: AbortSignal): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(pos);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
      {
        enableHighAccuracy: false,
        timeout: 8000,
        maximumAge: 5 * 60 * 1000,
      }
    );
  });
}

/**
 * Opt-in GPS course detection. Requests location only when explicitly triggered
 * by the user, queries the `/api/nearby-courses` function (or trunk.golf on native),
 * and falls back to the local offline snapshot by detected city/state if upstream
 * pin lookups return empty.
 */
export async function detectNearbyCourses(signal?: AbortSignal): Promise<NearbyResult> {
  if (!supportsGeolocation()) {
    return { ok: false, error: 'Location isn’t available in this browser.' };
  }

  let pos: GeolocationPosition;
  try {
    pos = await getPosition(signal);
  } catch (err) {
    if (signal?.aborted) return { ok: false, error: '' };
    const code = (err as GeolocationPositionError | undefined)?.code;
    if (code === 1) {
      return {
        ok: false,
        error: 'Location permission was declined — type your course name instead.',
      };
    }
    return {
      ok: false,
      error: 'Couldn’t get a GPS fix right now — try again or search by name.',
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: 'Offline — search the offline course list below.' };
  }

  const timed = withTimeout(signal, NEARBY_TIMEOUT_MS);
  try {
    const { latitude, longitude } = pos.coords;
    const res = await fetch(
      apiUrl(
        `/api/nearby-courses?lat=${encodeURIComponent(latitude.toFixed(3))}&lng=${encodeURIComponent(
          longitude.toFixed(3)
        )}`
      ),
      { signal: timed.signal }
    );
    if (!res.ok) {
      return { ok: false, error: 'Nearby lookup unavailable — search by course name below.' };
    }
    const contentType = res.headers.get('content-type') ?? '';
    let data: { courses?: NearbyCourseHit[]; city?: string | null; state?: string | null } | null = null;
    if (contentType.includes('application/json')) {
      try {
        data = (await res.json()) as {
          courses?: NearbyCourseHit[];
          city?: string | null;
          state?: string | null;
        };
      } catch {
        data = null;
      }
    }
    if (!data || typeof data !== 'object') {
      return { ok: false, error: 'Nearby lookup unavailable — search by course name below.' };
    }
    let courses = Array.isArray(data.courses) ? data.courses : [];

    // Offline snapshot fallback when the server identified city/state without live hits
    // (server already queried OpenGolfAPI, so we avoid duplicating that network call).
    if (!courses.length && data.city) {
      const q = [data.city, data.state].filter(Boolean).join(' ');
      const snapHits = await loadSnapshot(signal)
        .then((entries) => searchSnapshot(entries, q))
        .catch(() => []);
      courses = snapHits.slice(0, 6).map((h) => ({
        name: h.name,
        city: h.city,
        state: h.state,
        distanceMiles: null,
      }));
    }

    if (!courses.length) {
      return {
        ok: false,
        error: data.city
          ? `No courses matched near ${data.city} — search by course name below.`
          : 'No golf courses found nearby — search by course name below.',
      };
    }
    return { ok: true, courses };
  } catch {
    if (signal?.aborted) return { ok: false, error: '' };
    if (timed.timedOut()) {
      return { ok: false, error: 'Nearby lookup timed out — search by course name below.' };
    }
    return { ok: false, error: 'Offline — search the offline course list below.' };
  } finally {
    timed.done();
  }
}

/**
 * Resolves a nearby course name against OpenGolfAPI (or the offline snapshot)
 * so picking a GPS-detected course automatically loads its full scorecard when
 * available, or falls back cleanly to the course name.
 */
export async function resolveCourseByName(
  name: string,
  signal?: AbortSignal
): Promise<FetchedCourse | null> {
  try {
    const { hits } = await findCourses(name, signal);
    if (!hits.length) return null;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const target = norm(name);
    const best =
      hits.find((h) => norm(h.name) === target) ??
      hits.find((h) => norm(h.name).includes(target) || target.includes(norm(h.name))) ??
      hits[0];
    const full = await loadCourse(best, signal);
    return full.holes.length ? full : null;
  } catch {
    return null;
  }
}
