import { describe, it, expect, vi } from 'vitest';
import {
  createNearbyCoursesHandler,
  distanceMiles,
  parseNominatimCourses,
  parseOverpassCourses,
} from './handler';

describe('nearby-courses Netlify function handler', () => {
  it('computes accurate great-circle miles and deduplicates/sorts Overpass golf courses', () => {
    const d = distanceMiles(36.568, -121.95, 36.583, -121.958);
    expect(d).toBeGreaterThan(0.9);
    expect(d).toBeLessThan(1.4);

    const parsed = parseOverpassCourses(
      {
        elements: [
          {
            center: { lat: 36.583, lon: -121.958 },
            tags: { name: 'Spyglass Hill Golf Course', 'addr:city': 'Pebble Beach', 'addr:state': 'CA' },
          },
          {
            lat: 36.568,
            lon: -121.95,
            tags: { name: 'Pebble Beach Golf Linkstm', 'addr:city': 'Pebble Beach', 'addr:state': 'CA' },
          },
          {
            lat: 36.575,
            lon: -121.95,
            tags: { name: 'Pebble Beach Golf Links' },
          },
        ],
      },
      36.568,
      -121.95
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe('Pebble Beach Golf Links');
    expect(parsed[0].distanceMiles).toBe(0);
    expect(parsed[1].name).toBe('Spyglass Hill Golf Course');
  });

  it('parses Nominatim bounded search results sorted by distance', () => {
    const parsed = parseNominatimCourses(
      [
        {
          name: 'Spyglass Hill Golf Course',
          lat: '36.583',
          lon: '-121.958',
          address: { town: 'Pebble Beach', state: 'California' },
        },
        {
          name: 'Pebble Beach Golf Links',
          lat: '36.568',
          lon: '-121.950',
          address: { town: 'Pebble Beach', state: 'California' },
        },
      ],
      36.568,
      -121.95
    );
    expect(parsed.map((c) => c.name)).toEqual([
      'Pebble Beach Golf Links',
      'Spyglass Hill Golf Course',
    ]);
    expect(parsed[0].distanceMiles).toBe(0);
  });

  it('falls back cleanly to reverse-geocoded city + OpenGolfAPI when Nominatim and Overpass fail', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response('rate limited', { status: 429 });
      }
      if (url.includes('overpass-api.de')) {
        return new Response('timeout', { status: 504 });
      }
      if (url.includes('bigdatacloud.net')) {
        return new Response(
          JSON.stringify({
            city: 'Pebble Beach',
            principalSubdivision: 'California',
            principalSubdivisionCode: 'US-CA',
          }),
          { status: 200 }
        );
      }
      if (url.includes('api.opengolfapi.org')) {
        return new Response(
          JSON.stringify({
            courses: [
              { id: '1', name: 'Pebble Beach Golf Links', city: 'Pebble Beach', state: 'CA' },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('', { status: 404 });
    });

    const handler = createNearbyCoursesHandler({ fetchImpl: fetchMock });

    const bad = await handler(new Request('https://trunk.golf/api/nearby-courses?lat=999&lng=0'));
    expect(bad.status).toBe(400);
    expect(bad.headers.get('cache-control')).toBe('no-store');

    const ok = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.568456&lng=-121.950123')
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('public, max-age=300');
    const body = (await ok.json()) as {
      courses: { name: string }[];
      city: string | null;
      state: string | null;
    };
    expect(body.city).toBe('Pebble Beach');
    expect(body.state).toBe('CA');
    expect(body.courses[0].name).toBe('Pebble Beach Golf Links');
  });

  it('sets Cache-Control: no-store on empty results and 405 responses', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 500 }));
    const handler = createNearbyCoursesHandler({ fetchImpl: fetchMock });

    const methodNotAllowed = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.5&lng=-121.9', { method: 'POST' })
    );
    expect(methodNotAllowed.status).toBe(405);
    expect(methodNotAllowed.headers.get('cache-control')).toBe('no-store');

    const empty = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.568&lng=-121.95')
    );
    expect(empty.status).toBe(200);
    expect(empty.headers.get('cache-control')).toBe('no-store');
    expect(await empty.json()).toEqual({ courses: [], city: null, state: null });
  });

  it('handles Capacitor CORS headers and OPTIONS preflight cleanly', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 500 }));
    const handler = createNearbyCoursesHandler({ fetchImpl: fetchMock });

    const preflight = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.5&lng=-121.9', {
        method: 'OPTIONS',
        headers: { Origin: 'capacitor://localhost' },
      })
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    expect(preflight.headers.get('vary')).toBe('Origin');
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('content-type, x-live-token');
    expect(preflight.headers.get('access-control-max-age')).toBe('86400');

    const nativeGet = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.568&lng=-121.95', {
        headers: { Origin: 'https://localhost' },
      })
    );
    expect(nativeGet.status).toBe(200);
    expect(nativeGet.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(nativeGet.headers.get('vary')).toBe('Origin');

    const evilGet = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.568&lng=-121.95', {
        headers: { Origin: 'https://evil.example' },
      })
    );
    expect(evilGet.status).toBe(200);
    expect(evilGet.headers.get('access-control-allow-origin')).toBeNull();
  });
});
