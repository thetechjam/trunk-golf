export interface NearbyCourse {
  name: string;
  city: string | null;
  state: string | null;
  /** Distance from the requested coordinate in miles (rounded to 1 decimal). */
  distanceMiles: number;
}

const EARTH_RADIUS_MI = 3958.7613;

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
    typeof data === 'object' && data !== null && Array.isArray((data as { elements?: unknown }).elements)
      ? ((data as { elements: OverpassElement[] }).elements)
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
    if (!existing || miles < existing.distanceMiles) {
      byKey.set(key, {
        name,
        city: el.tags?.['addr:city'] ?? null,
        state: el.tags?.['addr:state'] ?? null,
        distanceMiles: miles,
      });
    }
  }

  return [...byKey.values()]
    .sort((a, b) => a.distanceMiles - b.distanceMiles || a.name.localeCompare(b.name))
    .slice(0, limit);
}

const HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'public, max-age=300',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

export interface NearbyHandlerDeps {
  fetchImpl?: typeof fetch;
}

/**
 * Pure request handler for `GET /api/nearby-courses?lat=..&lng=..`.
 * Rounds coordinates to ~110m precision before querying OpenStreetMap Overpass
 * for golf courses within 15 km.
 */
export function createNearbyCoursesHandler(deps: NearbyHandlerDeps = {}) {
  const fetchFn = deps.fetchImpl ?? fetch;

  return async function handleNearbyCourses(req: Request): Promise<Response> {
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

    const query = `[out:json][timeout:6];(nwr["leisure"="golf_course"]["name"](around:15000,${rLat},${rLng}););out center tags 25;`;

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const res = await fetchFn('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded; charset=utf-8',
          'user-agent': 'TrunkGolf/2.0 (https://trunk.golf)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return json({ courses: [], error: 'Nearby lookup temporarily unavailable.' }, 502);
      }
      const data = await res.json();
      const courses = parseOverpassCourses(data, rLat, rLng, 6);
      return json({ courses }, 200);
    } catch {
      return json({ courses: [], error: 'Nearby lookup timed out.' }, 504);
    }
  };
}
