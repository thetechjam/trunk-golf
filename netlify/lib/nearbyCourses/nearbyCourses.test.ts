import { describe, it, expect, vi } from 'vitest';
import {
  createNearbyCoursesHandler,
  distanceMiles,
  parseOverpassCourses,
} from './handler';

describe('nearby-courses Netlify function handler', () => {
  it('computes accurate great-circle miles and deduplicates/sorts Overpass golf courses', () => {
    // Pebble Beach (~36.568, -121.950) to Spyglass Hill (~36.583, -121.958) is ~1.1 mi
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
            // Duplicate further away should be collapsed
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

  it('rejects invalid coordinates and serves parsed courses on valid GET', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          elements: [
            {
              center: { lat: 36.568, lon: -121.95 },
              tags: { name: 'Pebble Beach Golf Links', 'addr:city': 'Pebble Beach', 'addr:state': 'CA' },
            },
          ],
        }),
        { status: 200 }
      )
    );
    const handler = createNearbyCoursesHandler({ fetchImpl: fetchMock });

    const bad = await handler(new Request('https://trunk.golf/api/nearby-courses?lat=999&lng=0'));
    expect(bad.status).toBe(400);

    const ok = await handler(
      new Request('https://trunk.golf/api/nearby-courses?lat=36.568456&lng=-121.950123')
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { courses: { name: string }[] };
    expect(body.courses[0].name).toBe('Pebble Beach Golf Links');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
