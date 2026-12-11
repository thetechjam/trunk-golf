import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/**
 * The committed offline course list, as the app downloads it.
 *
 * Every copy of the app already installed reads `format: 1`; a rebuild that
 * changed it would leave them with no offline search. And the file is fetched
 * the first time anyone searches, often on a course's patchy signal — so a
 * rebuild that swelled it (a crawl that kept more than it should, say) has to
 * be noticed before it ships, not after. 520 KB gzipped leaves room for the
 * stroke indexes a crawl adds to today's list.
 */

const MAX_GZIP_BYTES = 520 * 1024;
const bytes = readFileSync(fileURLToPath(new URL('../../public/courses/opengolfapi-us.json', import.meta.url)));

describe('the committed offline course list', () => {
  it('is a format every installed copy of the app reads', () => {
    const file = JSON.parse(bytes.toString('utf8'));
    expect(file.format).toBe(1);
    expect(Array.isArray(file.courses)).toBe(true);
    expect(file.courses.length).toBeGreaterThan(0);
  });

  it('stays small enough to fetch on a course', () => {
    expect(gzipSync(bytes, { level: 9 }).length).toBeLessThanOrEqual(MAX_GZIP_BYTES);
  });
});
