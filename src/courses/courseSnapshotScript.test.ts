import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/**
 * `npm run courses:snapshot` refusing what it should before it writes
 * anything. (Runs that build a list write the committed one, so the building
 * itself is tested through `buildSnapshot`; every run here stops first.)
 */

const SCRIPT = fileURLToPath(new URL('../../scripts/course-snapshot.mjs', import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });

let dir = '';
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = '';
});

/** A crawl of Delaware alone, and its manifest; `sha` overrides the true checksum. */
const partialCrawl = (sha?: string) => {
  dir = mkdtempSync(path.join(tmpdir(), 'snapshot-'));
  const file = path.join(dir, 'de.ndjson.gz');
  const gz = gzipSync('');
  writeFileSync(file, gz);
  writeFileSync(
    path.join(dir, 'de.json'),
    JSON.stringify({
      sha256: sha ?? createHash('sha256').update(gz).digest('hex'),
      courses: 0,
      failed: [],
      states: ['DE'],
      crawledFrom: '2026-12-11',
      crawledTo: '2026-12-11',
    })
  );
  return file;
};

describe('the snapshot script', () => {
  it.each([[['--from']], [['--from', '--quiet']], [['--from', '']]])('refuses %j with no crawl file', (args) => {
    const r = run(...args);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--from needs a crawl file/);
    expect(r.stdout).toBe('');
  });

  it('will not build the US list from a crawl of some states', () => {
    const r = run('--from', partialCrawl());
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/is a crawl of DE only; .*Give --partial-ok/);
    expect(r.stdout).toBe('');
  });

  it('lets --partial-ok past that check, with a warning', () => {
    // A wrong checksum stops it at the next check, before anything is written.
    const r = run('--from', partialCrawl('0'.repeat(64)), '--partial-ok');
    expect(r.stderr).toMatch(/Warning: a crawl of DE only \(--partial-ok\)\. .*do not commit it/);
    expect(r.stderr).toMatch(/does not match its manifest/);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe('');
  });
});
