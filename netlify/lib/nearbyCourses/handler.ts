import { corsPreflightResponse, withCorsHeaders } from '../cors';

export interface NearbyCourse {
  name: string;
  city: string | null;
  state: string | null;
  /** Distance from the requested coordinate in miles (rounded to 1 decimal), or null if city-matched. */
  distanceMiles: number | null;
}

const EARTH_RADIUS_MI = 3958.7613;
const USER_AGENT = 'TrunkGolf/2.0 (https://trunk.golf)';

/** Great-circle distance in miles between two WGS84 coordinates. */
export function distanceMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_MI * c * 10) / 10;
}

/** Strips trademark artifacts and whitespace from upstream OSM / course names. */
export function cleanNearbyName(raw: string): string {
  return raw
    .replace(/([a-z]{3})tm\b/g, '$1')
    .replace(/[™®]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

interface OverpassElement {
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

/** Parses Overpass JSON elements into deduplicated, distance-sorted nearby golf courses. */
export function parseOverpassCourses(
  data: unknown,
  originLat: number,
  originLng: number,
  limit = 6
): NearbyCourse[] {
  const elements =
    typeof data === 'object' &&
    data !== null &&
    Array.isArray((data as { elements?: unknown }).elements)
      ? (data as { elements: OverpassElement[] }).elements
      : [];

  const byKey = new Map<string, NearbyCourse>();
  for (const el of elements) {
    const rawName = el.tags?.name;
    if (!rawName) continue;
    const name = cleanNearbyName(rawName);
    if (!name || name.length < 3) continue;

    const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    const miles = distanceMiles(originLat, originLng, lat, lon);
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const existing = byKey.get(key);
    if (!existing || existing.distanceMiles == null || miles < existing.distanceMiles) {
      byKey.set(key, {
        name,
        city: el.tags?.['addr:city'] ?? null,
        state: el.tags?.['addr:state'] ?? null,
        distanceMiles: miles,
      });
    }
  }

  return [...byKey.values()]
    .sort(
      (a, b) =>
        (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, limit);
}

interface NominatimItem {
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  class?: string;
  type?: string;
  address?: Record<string, string>;
}

/** Parses Nominatim bounded search items into deduplicated, distance-sorted golf courses. */
export function parseNominatimCourses(
  data: unknown,
  originLat: number,
  originLng: number,
  limit = 6
): NearbyCourse[] {
  if (!Array.isArray(data)) return [];
  const byKey = new Map<string, NearbyCourse>();

  for (const item of data as NominatimItem[]) {
    const rawName = item.name || item.display_name?.split(',')[0] || '';
    const name = cleanNearbyName(rawName);
    if (!name || name.length < 3) continue;

    const lat = Number(item.lat);
    const lon = Number(item.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const miles = distanceMiles(originLat, originLng, lat, lon);
    if (miles > 25) continue;

    const addr = item.address ?? {};
    const city = addr.city ?? addr.town ?? addr.village ?? addr.municipality ?? null;
    const state = addr.state ?? null;

    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const existing = byKey.get(key);
    if (!existing || existing.distanceMiles == null || miles < existing.distanceMiles) {
      byKey.set(key, { name, city, state, distanceMiles: miles });
    }
  }

  return [...byKey.values()]
    .sort(
      (a, b) =>
        (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity) ||
        a.name.localeCompare(b.name)
    )
    .slice(0, limit);
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function queryNominatim(
  rLat: number,
  rLng: number,
  fetchFn: typeof fetch
): Promise<NearbyCourse[]> {
  // ~10-mile bounding box around the rounded coordinate
  const dLat = 0.16;
  const cosLat = Math.max(0.2, Math.cos((rLat * Math.PI) / 180));
  const dLng = 0.16 / cosLat;
  const viewbox = [
    (rLng - dLng).toFixed(4),
    (rLat + dLat).toFixed(4),
    (rLng + dLng).toFixed(4),
    (rLat - dLat).toFixed(4),
  ].join(',');

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=golf+course&viewbox=${viewbox}&bounded=1&limit=10&addressdetails=1`;
    const res = await fetchWithTimeout(
      fetchFn,
      url,
      { headers: { 'user-agent': USER_AGENT, accept: 'application/json' } },
      3500
    );
    if (!res.ok) return [];
    return parseNominatimCourses(await res.json(), rLat, rLng, 6);
  } catch {
    return [];
  }
}

async function queryOverpass(
  rLat: number,
  rLng: number,
  fetchFn: typeof fetch
): Promise<NearbyCourse[]> {
  const query = `[out:json][timeout:4];(nwr["leisure"="golf_course"]["name"](around:15000,${rLat},${rLng}););out center tags 20;`;
  try {
    const res = await fetchWithTimeout(
      fetchFn,
      'https://overpass-api.de/api/interpreter',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
          'user-agent': USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
      },
      3800
    );
    if (!res.ok) return [];
    return parseOverpassCourses(await res.json(), rLat, rLng, 6);
  } catch {
    return [];
  }
}

async function reverseCity(
  rLat: number,
  rLng: number,
  fetchFn: typeof fetch
): Promise<{ city: string | null; state: string | null }> {
  try {
    const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${rLat}&longitude=${rLng}&localityLanguage=en`;
    const res = await fetchWithTimeout(
      fetchFn,
      url,
      { headers: { accept: 'application/json' } },
      3000
    );
    if (!res.ok) return { city: null, state: null };
    const data = (await res.json()) as {
      city?: string;
      locality?: string;
      principalSubdivision?: string;
      principalSubdivisionCode?: string;
    };
    const city = (data.city || data.locality || '').trim() || null;
    const stateCode = data.principalSubdivisionCode?.includes('-')
      ? data.principalSubdivisionCode.split('-')[1]
      : data.principalSubdivision || null;
    return { city, state: stateCode?.trim() || null };
  } catch {
    return { city: null, state: null };
  }
}

async function queryOpenGolfByCity(
  city: string,
  state: string | null,
  fetchFn: typeof fetch
): Promise<NearbyCourse[]> {
  try {
    const res = await fetchWithTimeout(
      fetchFn,
      `https://api.opengolfapi.org/v1/courses/search?q=${encodeURIComponent(city)}`,
      { headers: { accept: 'application/json' } },
      3000
    );
    if (!res.ok) return [];
    const data = (await res.json()) as { courses?: Record<string, unknown>[] };
    const list = Array.isArray(data.courses) ? data.courses : [];
    const stateNorm = state?.toLowerCase() ?? '';
    const mapped: NearbyCourse[] = list
      .map((c) => ({
        name: cleanNearbyName(String(c.name ?? c.course_name ?? '')),
        city: typeof c.city === 'string' ? c.city : null,
        state: typeof c.state === 'string' ? c.state : null,
        distanceMiles: null,
      }))
      .filter((c) => c.name.length >= 3);

    if (stateNorm) {
      const sameState = mapped.filter(
        (c) => c.state && c.state.toLowerCase() === stateNorm
      );
      if (sameState.length) return sameState.slice(0, 6);
    }
    return mapped.slice(0, 6);
  } catch {
    return [];
  }
}

const CACHE_HIT_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'public, max-age=300',
};

const NO_STORE_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function json(body: unknown, status = 200, cacheable = false): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: cacheable && status === 200 ? CACHE_HIT_HEADERS : NO_STORE_HEADERS,
  });
}

export interface NearbyHandlerDeps {
  fetchImpl?: typeof fetch;
}

/**
 * Pure request handler for `GET /api/nearby-courses?lat=..&lng=..`.
 * Rounds coordinates to ~110m precision, queries Overpass, Nominatim, and
 * BigDataCloud reverse-geocoding in parallel, and falls back to OpenGolfAPI
 * by reverse-geocoded city. Only non-empty 200 responses are CDN-cached.
 */
export function createNearbyCoursesHandler(deps: NearbyHandlerDeps = {}) {
  const fetchFn = deps.fetchImpl ?? fetch;

  const handle = async (req: Request): Promise<Response> => {
    if (req.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);

    const url = new URL(req.url);
    const lat = Number(url.searchParams.get('lat'));
    const lng = Number(url.searchParams.get('lng'));
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return json({ error: 'Valid lat and lng parameters are required.' }, 400);
    }

    // Round to 3 decimal places (~110m) so exact location isn't over-shared upstream.
    const rLat = Math.round(lat * 1000) / 1000;
    const rLng = Math.round(lng * 1000) / 1000;

    // Run Overpass, Nominatim, and reverse-city lookup in parallel.
    const [overpassCourses, nomCourses, place] = await Promise.all([
      queryOverpass(rLat, rLng, fetchFn),
      queryNominatim(rLat, rLng, fetchFn),
      reverseCity(rLat, rLng, fetchFn),
    ]);

    const directCourses = overpassCourses.length > 0 ? overpassCourses : nomCourses;
    if (directCourses.length > 0) {
      return json({ courses: directCourses, city: place.city, state: place.state }, 200, true);
    }

    // Fallback: OpenGolfAPI search by reverse-geocoded city
    if (place.city) {
      const cityCourses = await queryOpenGolfByCity(place.city, place.state, fetchFn);
      return json(
        { courses: cityCourses, city: place.city, state: place.state },
        200,
        cityCourses.length > 0
      );
    }

    return json({ courses: [], city: null, state: null }, 200, false);
  };

  return async function handleNearbyCourses(req: Request): Promise<Response> {
    if (req.method.toUpperCase() === 'OPTIONS') {
      return corsPreflightResponse(req, 'GET, OPTIONS');
    }
    return withCorsHeaders(req, await handle(req));
  };
}
