import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * `npm run courses:snapshot` refusing a bad `--from` before it reads or
 * writes anything. (Runs that build a list write the committed one, so the
 * building itself is tested through `buildSnapshot`.)
 */

const SCRIPT = fileURLToPath(new URL('../../scripts/course-snapshot.mjs', import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '' } });

describe('the snapshot script', () => {
  it.each([[['--from']], [['--from', '--quiet']], [['--from', '']]])('refuses %j with no crawl file', (args) => {
    const r = run(...args);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--from needs a crawl file/);
    expect(r.stdout).toBe('');
  });
});
