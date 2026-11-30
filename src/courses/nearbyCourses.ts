import { findCourses, loadCourse } from './findCourses';
import type { FetchedCourse } from './openGolfApi';

export interface NearbyCourseHit {
  name: string;
  city: string | null;
  state: string | null;
  distanceMiles: number | null;
}

export type NearbyResult =
  | { ok: true; courses: NearbyCourseHit[] }
  | { ok: false; error: string };

/** True when the browser exposes opt-in Geolocation. */
export const supportsGeolocation = (): boolean =>
  typeof navigator !== 'undefined' && 'geolocation' in navigator;

function getPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 8000,
      maximumAge: 5 * 60 * 1000,
    });
  });
}

/**
 * Opt-in GPS course detection. Requests location only when explicitly triggered
 * by the user, queries the same-origin `/api/nearby-courses` function, and
 * falls back to searching OpenGolfAPI + the local offline snapshot by detected
 * city/state if upstream pin lookups return empty.
 */
export async function detectNearbyCourses(signal?: AbortSignal): Promise<NearbyResult> {
  if (!supportsGeolocation()) {
    return { ok: false, error: 'Location isn’t available in this browser.' };
  }

  let pos: GeolocationPosition;
  try {
    pos = await getPosition();
  } catch (err) {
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

  try {
    const { latitude, longitude } = pos.coords;
    const res = await fetch(
      `/api/nearby-courses?lat=${encodeURIComponent(latitude.toFixed(4))}&lng=${encodeURIComponent(
        longitude.toFixed(4)
      )}`,
      { signal }
    );
    if (!res.ok) {
      return { ok: false, error: 'Nearby lookup unavailable — search by course name below.' };
    }
    const data = (await res.json()) as {
      courses?: NearbyCourseHit[];
      city?: string | null;
      state?: string | null;
    };
    let courses = Array.isArray(data.courses) ? data.courses : [];

    // Client-side fallback: if the server identified the city/state but upstream
    // live lookups came up empty, match directly against OpenGolfAPI + offline snapshot.
    if (!courses.length && data.city) {
      const q = [data.city, data.state].filter(Boolean).join(' ');
      const fallback = await findCourses(q, signal).catch(() => ({ hits: [], offline: true }));
      courses = fallback.hits.slice(0, 6).map((h) => ({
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
    return { ok: false, error: 'Offline — search the offline course list below.' };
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
