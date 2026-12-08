import { describe, it, expect, afterEach, vi } from 'vitest';
import { detectNearbyCourses } from './nearbyCourses';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubGeo(lat = 36.568456, lng = -121.950123) {
  vi.stubGlobal('navigator', {
    onLine: true,
    geolocation: {
      getCurrentPosition: (ok: (pos: GeolocationPosition) => void) => {
        ok({ coords: { latitude: lat, longitude: lng } } as GeolocationPosition);
      },
    },
  });
}

describe('detectNearbyCourses', () => {
  it('rounds coordinates to 3 decimals and returns nearby hits', async () => {
    stubGeo(36.568456, -121.950123);
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(
        JSON.stringify({
          courses: [{ name: 'Pebble Beach', city: 'Pebble Beach', state: 'CA', distanceMiles: 0.1 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const res = await detectNearbyCourses();
    expect(urls).toEqual(['/api/nearby-courses?lat=36.568&lng=-121.950']);
    expect(res).toEqual({
      ok: true,
      courses: [{ name: 'Pebble Beach', city: 'Pebble Beach', state: 'CA', distanceMiles: 0.1 }],
    });
  });

  it('handles non-JSON HTML responses cleanly instead of claiming Offline', async () => {
    stubGeo();
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
    );

    const res = await detectNearbyCourses();
    expect(res).toEqual({
      ok: false,
      error: 'Nearby lookup unavailable — search by course name below.',
    });
  });

  it('honors AbortSignal while waiting on geolocation', async () => {
    vi.stubGlobal('navigator', {
      onLine: true,
      geolocation: {
        getCurrentPosition: () => {
          // never resolves
        },
      },
    });
    const ctrl = new AbortController();
    const pending = detectNearbyCourses(ctrl.signal);
    ctrl.abort();
    expect(await pending).toEqual({ ok: false, error: '' });
  });
});
