import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { checkCard, parseCardNotes, MIN_NINE_SPLIT, MIN_PAR, MAX_PAR } from './cardCheck';
import { parseCrawlFile, US_STATES } from './courseCrawl';
import { normalize } from './normalize';
import { buildSnapshot, crawlFileName, snapshotSource } from './snapshotBuild';

/**
 * Every row of the committed offline course list, checked against the rules
 * the build is meant to follow, and the list rebuilt from the committed crawl
 * to the same bytes. A rebuild that broke a rule, or a list edited by hand,
 * fails here instead of shipping.
 *
 * The row format and what the builder allows in it are in snapshotBuild.ts;
 * the card rules are in cardCheck.ts. No network: everything read is in the
 * repository.
 */

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const LIST = path.join(root, 'public', 'courses', 'opengolfapi-us.json');
const CRAWL = path.join(root, 'scripts', 'data', 'opengolfapi-us-crawl.ndjson.gz');
const MANIFEST = CRAWL.replace(/\.ndjson\.gz$/, '.json');

const listBytes = readFileSync(LIST);
const listText = listBytes.toString('utf8');
const list = JSON.parse(listText) as { sha256: string; courses: unknown };
/** Every entry as committed, rows or not; the shape test is the one that says which are not. */
const entries: unknown[] = Array.isArray(list.courses) ? list.courses : [];
/** The entries that are arrays, for the checks that read inside a row. */
const rows = entries.filter((e): e is unknown[] => Array.isArray(e));

const STATES = new Set(US_STATES);
/** A par the builder packs into `pars`: one digit 1–9, or "." for a hole with none. */
const PARS = /^[1-9.]*$/;

const label = (row: unknown) =>
  Array.isArray(row) ? `${String(row[0])} (${String(row[2])})` : JSON.stringify(row)?.slice(0, 60) ?? String(row);
const hasIndex = (row: unknown[]) => Array.isArray(row[5]);
const notesOf = (row: unknown[]) => (row.length > 6 ? row[6] : undefined);

/** Fails naming the first few offending rows and how many there are, not the whole list. */
function expectNone(what: string, offenders: string[]) {
  const shown = offenders.slice(0, 5).join('; ');
  const more = offenders.length > 5 ? `; and ${offenders.length - 5} more` : '';
  expect(offenders.length, `${offenders.length} rows ${what}: ${shown}${more}`).toBe(0);
}

/** What is wrong with a row's shape, or null. */
function shapeProblem(row: unknown): string | null {
  if (!Array.isArray(row)) return 'not an array';
  const [name, city, state, par, pars] = row;
  if (row.length < 5 || row.length > 7) return `${row.length} elements`;
  if (typeof name !== 'string' || !name || name !== name.trim()) return 'name';
  if (typeof city !== 'string') return 'city';
  if (typeof state !== 'string' || !STATES.has(state)) return `state ${JSON.stringify(state)}`;
  if (typeof par !== 'number' || !Number.isInteger(par) || par < 0) return `par ${JSON.stringify(par)}`;
  if (typeof pars !== 'string' || !PARS.test(pars)) return `pars ${JSON.stringify(pars)}`;
  if (![0, 9, 18].includes(pars.length)) return `${pars.length} holes`;
  // A card with no par on any hole ships as name only, "".
  if (pars && !pars.replaceAll('.', '')) return 'pars all unknown';
  // Name only: the five elements, nothing after.
  if (!pars && row.length !== 5) return 'stroke index or notes on a name-only row';
  // Six elements is a stroke index and no notes; seven is notes and no stroke index (null).
  if (row.length === 6 && !hasIndex(row)) return 'sixth element is not a stroke index';
  if (row.length === 7 && row[5] !== null) return 'notes beside a stroke index';
  return null;
}

/** What is wrong with a row that carries a stroke index, or null. */
function indexProblem(row: unknown[]): string | null {
  const par = row[3] as number;
  const pars = row[4];
  const si = row[5] as unknown[];
  if (typeof pars !== 'string') return `pars ${JSON.stringify(pars)}`;
  const n = pars.length;
  if (n !== 9 && n !== 18) return `${n} holes`;
  if (si.length !== n) return `${si.length} indexes for ${n} holes`;
  const ranks = new Set(si);
  for (let k = 1; k <= n; k++) if (!ranks.has(k)) return `not a ranking of 1–${n}: ${JSON.stringify(si)}`;
  const holePars = [...pars].map(Number);
  if (holePars.some((p) => !Number.isInteger(p) || p < MIN_PAR || p > MAX_PAR)) return `a par outside ${MIN_PAR}–${MAX_PAR}: ${pars}`;
  const total = holePars.reduce((sum, p) => sum + p, 0);
  if (total !== par) return `pars add up to ${total}, row par ${par}`;
  if (n === 18) {
    const odd = (si.slice(0, 9) as number[]).filter((r) => r % 2 === 1).length;
    if (Math.max(odd, 9 - odd) < MIN_NINE_SPLIT) return `nine split ${Math.max(odd, 9 - odd)}`;
  }
  if (row.length > 6) return `notes ${JSON.stringify(row[6])}`;
  const check = checkCard(
    holePars.map((p, i) => ({ number: i + 1, par: p, strokeIndex: si[i] as number })),
    [par],
    n
  );
  if (!check.shipStrokeIndex) return 'checkCard would not ship it';
  return null;
}

const offenders = <R>(problem: (row: R) => string | null, of: readonly R[]) =>
  of.flatMap((row) => {
    const p = problem(row);
    return p ? [`${label(row)}: ${p}`] : [];
  });

describe('every row of the committed offline course list', () => {
  it('has a row to check', () => {
    expect(entries.length).toBeGreaterThan(10_000);
  });

  it('is the right shape', () => {
    expectNone('the wrong shape', offenders(shapeProblem, entries));
  });

  it('carries notes only as "P", "S" or "PS"', () => {
    expectNone(
      'with notes other than P, S or PS',
      offenders((row: unknown[]) => {
        const notes = notesOf(row);
        if (notes === undefined) return null;
        return typeof notes === 'string' && notes === parseCardNotes(notes).join('') && notes
          ? null
          : `notes ${JSON.stringify(notes)}`;
      }, rows)
    );
  });

  it('carries a stroke index only for a whole card that passes every check', () => {
    const withIndex = rows.filter(hasIndex);
    expect(withIndex.length).toBeGreaterThan(0);
    expectNone('with a stroke index that should not have shipped', offenders(indexProblem, withIndex));
  });

  it('carries no stroke index beside a P or S note', () => {
    expectNone(
      'with a stroke index and a note',
      offenders(
        (row: unknown[]) => (parseCardNotes(notesOf(row)).length && row[5] != null ? `notes ${String(row[6])}` : null),
        rows
      )
    );
  });

  it('lists each course once by name, city and state', () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const row of rows) {
      const key = `${normalize(String(row[0]))}|${normalize(String(row[1]))}|${normalize(String(row[2]))}`;
      if (seen.has(key)) dupes.push(`${label(row)}, ${String(row[1])}`);
      seen.add(key);
    }
    expectNone('listed twice', dupes);
  });
});

describe('the committed offline course list rebuilt', () => {
  const gz = readFileSync(CRAWL);
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
    sha256: string;
    states?: unknown;
    crawledFrom?: string;
    crawledTo?: string;
  };
  const sha256 = createHash('sha256').update(gz).digest('hex');

  it('comes from the committed crawl, by its checksum', () => {
    expect(manifest.states, 'the committed crawl is a crawl of some states only').toBeUndefined();
    expect(manifest.sha256).toBe(sha256);
    expect(list.sha256).toBe(sha256);
  });

  // The same inputs scripts/course-snapshot.mjs gives buildSnapshot. `previous`
  // only feeds the report, not the list, but is passed as the script does.
  it(
    'is the same bytes as the list built from that crawl',
    () => {
      const { json } = buildSnapshot({
        records: parseCrawlFile(gunzipSync(gz).toString('utf8')),
        source: snapshotSource(crawlFileName(root, CRAWL), manifest.crawledFrom ?? null, manifest.crawledTo ?? null),
        sha256,
        previous: entries,
      });
      // Not toBe on 1.6 MB of JSON: say where they part, not the whole diff.
      if (!Buffer.from(json, 'utf8').equals(listBytes)) {
        let at = 0;
        while (at < json.length && json[at] === listText[at]) at++;
        expect.fail(
          `rebuilt list differs from the committed one at character ${at} ` +
            `(rebuilt ${json.length} chars, committed ${listText.length}):\n` +
            `  rebuilt:   …${json.slice(Math.max(0, at - 60), at + 60)}\n` +
            `  committed: …${listText.slice(Math.max(0, at - 60), at + 60)}`
        );
      }
    },
    60_000
  );
});
