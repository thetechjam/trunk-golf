import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { courseLine, listLine, slimCourse } from './courseCrawl';

/**
 * `npm run courses:crawl` itself: what it refuses before it starts, and what
 * it writes from a progress file that already holds the whole crawl. Every
 * run here has `--max-requests 0` and nothing left to fetch, so none of them
 * can reach the network.
 */

const SCRIPT = fileURLToPath(new URL('../../scripts/course-crawl.mjs', import.meta.url));
let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

const run = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, '--max-requests', '0', ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '' },
  });

const delaware = () => {
  dir = mkdtempSync(path.join(tmpdir(), 'crawl-'));
  const progress = path.join(dir, 'progress.ndjson');
  const course = slimCourse(1, { course_name: 'Rock Manor', state: 'DE', holes_data: [] }, 'DE');
  return { progress, out: path.join(dir, 'de.ndjson.gz'), text: listLine('DE', [1]) + courseLine('2026-12-11', course) };
};

describe('the crawl script', () => {
  it('refuses an empty --states', () => {
    const r = run('--states', ',');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--states needs at least one state/);
  });

  it('will not let a crawl of some states replace the full crawl file', () => {
    const r = run('--states', 'DE');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/needs its own --out/);
  });

  it('mends a progress file left without its last newline, and names the states it covered', () => {
    const { progress, out, text } = delaware();
    // Cut off mid-line, the way a closed laptop leaves it.
    writeFileSync(progress, text + '{"fetched":"2026-12-11","cou');
    const r = run('--states', 'DE', '--out', out, '--progress', progress);
    expect(r.status).toBe(0);
    expect(readFileSync(progress, 'utf8').endsWith('\n')).toBe(true);
    expect(existsSync(out)).toBe(true);
    const manifest = JSON.parse(readFileSync(out.replace(/\.ndjson\.gz$/, '.json'), 'utf8'));
    expect(manifest).toMatchObject({ courses: 1, failed: [], states: ['DE'], crawledFrom: '2026-12-11' });
  });
});
