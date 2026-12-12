/**
 * Builds public/courses/opengolfapi-us.json — the offline course list that
 * course search falls back to when api.opengolfapi.org does not answer.
 *
 *   npm run courses:snapshot                 # from the committed crawl
 *   npm run courses:snapshot -- --from FILE  # from another crawl file (its manifest beside it)
 *   npm run courses:snapshot -- --from FILE --partial-ok
 *                                            # a crawl of some states, for a trial build only
 *
 * Source: the crawl `npm run courses:crawl` made of the live OpenGolfAPI
 * (scripts/data/opengolfapi-us-crawl.ndjson.gz) and its manifest
 * (scripts/data/opengolfapi-us-crawl.json). The crawl is checked against the
 * manifest's SHA-256 before a byte of it is read; a mismatch stops the build.
 * A crawl of some states (its manifest lists them) would replace the whole
 * US list with those states, so it is refused unless --partial-ok is given.
 * No network: anyone with the repository can rebuild the same file.
 *
 * The data is ODbL 1.0. This file is a derived database, so it ships under
 * the same licence, is served publicly at /courses/opengolfapi-us.json, and
 * the committed crawl plus this script is how anyone can rebuild it.
 *
 * What goes into each row, and why a stroke index is or is not kept, is in
 * src/courses/snapshotBuild.ts and src/courses/cardCheck.ts — the same check
 * the app runs on a live card. Alongside the list this writes
 * scripts/data/course-snapshot-report.json: per-state counts, every course
 * whose card something was said about, and every course in the list being
 * replaced that is not in the new one. The report is not committed (it is
 * gitignored and written again on every build); read it before committing a
 * rebuild.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseCrawlFile } from '../src/courses/courseCrawl.ts';
import { buildSnapshot, crawlFileName, snapshotSource } from '../src/courses/snapshotBuild.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'public', 'courses', 'opengolfapi-us.json');
const REPORT = path.join(root, 'scripts', 'data', 'course-snapshot-report.json');
const DEFAULT_CRAWL = path.join(root, 'scripts', 'data', 'opengolfapi-us-crawl.ndjson.gz');

const at = process.argv.indexOf('--from');
const from = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && (!from || from.startsWith('--'))) {
  console.error('--from needs a crawl file: --from FILE.ndjson.gz (its manifest FILE.json beside it).');
  process.exit(1);
}
const crawlFile = path.resolve(from ?? DEFAULT_CRAWL);
// The manifest sits beside its crawl: x.ndjson.gz → x.json.
const manifestFile = crawlFile.replace(/\.ndjson\.gz$/, '.json');
if (manifestFile === crawlFile || !existsSync(crawlFile) || !existsSync(manifestFile)) {
  console.error(
    `Need a crawl and its manifest: ${path.relative(root, crawlFile)} and ${path.relative(root, manifestFile)}. ` +
      'Run npm run courses:crawl first.'
  );
  process.exit(1);
}

const gz = readFileSync(crawlFile);
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
if (Array.isArray(manifest.states)) {
  const which = manifest.states.join(', ');
  if (!process.argv.includes('--partial-ok')) {
    console.error(
      `${path.relative(root, crawlFile)} is a crawl of ${which} only; building from it would replace the ` +
        `whole list with those states. Give --partial-ok for a trial build, and do not commit the list.`
    );
    process.exit(1);
  }
  console.warn(`Warning: a crawl of ${which} only (--partial-ok). This list is not the whole US: do not commit it.`);
}
const sha256 = createHash('sha256').update(gz).digest('hex');
if (sha256 !== manifest.sha256) {
  console.error(`${path.relative(root, crawlFile)}: sha256 ${sha256} does not match its manifest (${manifest.sha256})`);
  process.exit(1);
}

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).courses : undefined;
const { json, report } = buildSnapshot({
  records: parseCrawlFile(gunzipSync(gz).toString('utf8')),
  source: snapshotSource(
    crawlFileName(root, crawlFile),
    manifest.crawledFrom ?? null,
    manifest.crawledTo ?? null
  ),
  sha256,
  previous,
});

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, json);
mkdirSync(path.dirname(REPORT), { recursive: true });
writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);

const t = report.totals;
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  [
    `${path.relative(root, OUT)}: ${t.rows} courses, ${kb(Buffer.byteLength(json))} raw, ${kb(gzipSync(json, { level: 9 }).length)} gzipped`,
    `  ${t.cardsWithAllPars} with every par, ${t.parsAddUp} adding up to a listed par`,
    `  stroke index: ${t.indexInSource} in the source, ${t.indexShipped} shipped, ` +
      `${t.notesP} left out for the pars (P), ${t.notesS} for the ranking (S)`,
    `  ${t.trimmed} trimmed, ${t.badCards} unusable cards, ${t.duplicatesDropped} duplicates dropped, ` +
      `${report.noLongerListed.length} no longer listed`,
    `  9-hole cards: ${t.nineStraight} ranked 1–9 straight down, ${t.nineDoubledPar} listed at twice their par`,
    `Report: ${path.relative(root, REPORT)}`,
  ].join('\n')
);
