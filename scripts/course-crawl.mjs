/**
 * Crawls every US course's scorecard from the live OpenGolfAPI into
 * scripts/data/opengolfapi-us-crawl.ndjson.gz, which `npm run
 * courses:snapshot` builds the offline course list from.
 *
 *   OPENGOLFAPI_KEY=… npm run courses:crawl
 *   npm run courses:crawl -- --states DE,MD --max-requests 120 --out /tmp/de-md.ndjson.gz
 *                                            # a small keyless try
 *
 * Flags:
 *   --states DE,MD       only these (default: the fifty states and DC)
 *   --max-requests N     stop after N HTTP requests this run, retries included
 *   --delay-ms N         pause between requests (default 300)
 *   --reserve N          stop when the service says N or fewer requests are left today (default 10)
 *   --out FILE           the crawl file (default scripts/data/opengolfapi-us-crawl.ndjson.gz);
 *                        its manifest is written beside it as FILE with .json for .ndjson.gz.
 *                        Required with --states, so a trial run cannot overwrite the full crawl.
 *   --progress FILE      where runs keep what they have fetched
 *                        (default scripts/data/.crawl-progress.ndjson, not committed)
 *
 * Run it on the maintainer's computer, never in a build. It takes about
 * 17,000 requests: two days with a free key's 10,000 a day, which is why it
 * stops cleanly at the rate limit and picks up where it left off the next
 * time it is run. When every listed course has been fetched (or given up on
 * after retries) it writes the crawl file, sorted by id and gzipped, and a
 * manifest with the dates, the count, the ids that failed and the file's
 * SHA-256. Delete the progress file before the next season's crawl, or the
 * run will simply rewrite the last one.
 *
 * The key is optional (keyless is 500 requests a day per IP) and comes only
 * from the OPENGOLFAPI_KEY environment variable. It goes on the request and
 * nowhere else: never printed, logged or written to any file. It is never
 * used by the app or on Netlify; if it were, anyone could read it from the
 * page.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { crawl, crawlFileText, readProgress, US_STATES } from '../src/courses/courseCrawl.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USER_AGENT = 'trunk-course-crawl (+https://github.com/thetechjam/trunk-golf)';

function flag(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1] : fallback;
}
function count(name, fallback) {
  const v = flag(name, undefined);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) {
    console.error(`--${name} needs a whole number, not "${v}"`);
    process.exit(1);
  }
  return n;
}

const given = (name) => process.argv.includes(`--${name}`);
const states = given('states')
  ? [...new Set((flag('states', '') ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))]
  : US_STATES;
if (states.length === 0) {
  console.error('--states needs at least one state, e.g. --states DE,MD');
  process.exit(1);
}
const unknown = states.filter((s) => !US_STATES.includes(s));
if (unknown.length) {
  console.error(`Not a US state or DC: ${unknown.join(', ')}`);
  process.exit(1);
}
const partial = states.length < US_STATES.length || US_STATES.some((s) => !states.includes(s));
if (partial && !flag('out', '')) {
  console.error('A crawl of some states needs its own --out, so it cannot replace the full crawl file.');
  process.exit(1);
}
const out = path.resolve(flag('out', '') || path.join(root, 'scripts', 'data', 'opengolfapi-us-crawl.ndjson.gz'));
if (!out.endsWith('.ndjson.gz')) {
  console.error('--out must end in .ndjson.gz (the manifest is written beside it as .json)');
  process.exit(1);
}
const manifestFile = out.replace(/\.ndjson\.gz$/, '.json');
const progressFile = path.resolve(flag('progress', path.join(root, 'scripts', 'data', '.crawl-progress.ndjson')));

// Read once, held only in this closure, sent only as a request header.
const key = process.env.OPENGOLFAPI_KEY?.trim() || '';
const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json', ...(key ? { 'X-API-Key': key } : {}) };

mkdirSync(path.dirname(progressFile), { recursive: true });
const progressText = existsSync(progressFile) ? readFileSync(progressFile, 'utf8') : '';
// A run cut off mid-write leaves a half line with no newline; without one the
// next run's first line would be glued onto it and lost with it.
if (progressText && !progressText.endsWith('\n')) appendFileSync(progressFile, '\n');
const progress = readProgress(progressText);
console.log(
  `Crawling ${states.length === US_STATES.length ? 'every state and DC' : states.join(', ')} ` +
    `${key ? 'with' : 'without'} an API key; ${progress.courses.size} courses already fetched.`
);

const outcome = await crawl(
  progress,
  {
    states,
    maxRequests: count('max-requests', Infinity),
    delayMs: count('delay-ms', 300),
    reserve: count('reserve', 10),
  },
  {
    request: (url) => fetch(url, { headers, signal: AbortSignal.timeout(30_000) }),
    sleep: (ms) => sleep(ms),
    append: (line) => appendFileSync(progressFile, line),
    log: (message) => console.log(message),
    now: () => Date.now(),
  }
);

if (outcome.status !== 'complete') {
  console.log(`Stopped after ${outcome.requests} requests: ${outcome.reason}.`);
  if (outcome.status === 'paused') {
    console.log(`Progress is kept in ${path.relative(root, progressFile)}; run the same command again to carry on.`);
  }
  process.exit(outcome.status === 'paused' ? 0 : 1);
}

// Gzip of the same bytes at the same level is the same bytes (the header
// carries no file name or time), so the same crawl gives the same file and
// the same SHA-256.
const gz = gzipSync(Buffer.from(crawlFileText(outcome.records), 'utf8'), { level: 9 });
const sha256 = createHash('sha256').update(gz).digest('hex');
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, gz);
writeFileSync(
  manifestFile,
  `${JSON.stringify(
    {
      crawledFrom: outcome.crawledFrom,
      crawledTo: outcome.crawledTo,
      // Only on a partial crawl, so the snapshot's reader can tell it is one.
      ...(partial ? { states } : {}),
      courses: outcome.records.length,
      failed: outcome.failed,
      sha256,
    },
    null,
    2
  )}\n`
);
console.log(
  `${path.relative(root, out)}: ${outcome.records.length} courses, ${(gz.length / 1024).toFixed(0)} KB` +
    (outcome.failed.length ? `; ${outcome.failed.length} failed (listed in the manifest)` : '') +
    `. ${outcome.requests} requests this run.`
);
