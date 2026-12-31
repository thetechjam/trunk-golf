/**
 * The offline course list, built from a crawl (courseCrawl.ts). Run by
 * `npm run courses:snapshot` (scripts/course-snapshot.mjs), which does the
 * file reading and writing; this is the part that decides what goes in, kept
 * free of I/O so the suite can build a list and look at every byte of it.
 *
 * Imports only with explicit `.ts` paths, and types, because Node loads it
 * directly from the script.
 *
 * Each course is one array, sorted by name, so the same crawl always builds
 * the same bytes:
 *
 *   [name, city, state, par, pars, strokeIndexes?, notes?]
 *
 *   - city and state are "" when the source has none.
 *   - par is the listed par the card adds up to when it does (a tee's, it
 *     may be), otherwise the course's own, otherwise its first tee's; 0 when
 *     there is none. The same rule as `listedPar` in live search.
 *   - pars is one character per hole, hole 1 first: the par digit, or "."
 *     for a hole with no par. "" means no usable card: none at all, one
 *     that is not holes 1–9 or 1–18 (see `checkCard`), or one with no par on
 *     any hole, which live search would also come back with no holes for.
 *   - strokeIndexes is there only when the card passes every check in
 *     `checkCard`; null when a row has notes but no stroke index.
 *   - notes say why a stroke index the source had was left out: "P", "S" or
 *     "PS" (see `CardNote`).
 *
 * Trailing elements nobody needs are left off, so a row with neither is the
 * five elements every version of the app reads, and one with a stroke index
 * and no notes is the six it always has.
 */
import { checkCard, type CardCheck, type CardHole } from './cardCheck.ts';
import { normalize } from './normalize.ts';
import { compareIds, type CrawlRecord } from './courseCrawl.ts';
import type { SnapshotRow } from './snapshot.ts';

export const SNAPSHOT_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI';
export const SNAPSHOT_LICENSE = 'ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)';
export const SNAPSHOT_BUILT_BY = 'scripts/course-snapshot.mjs (https://github.com/thetechjam/trunk-golf)';
export const SNAPSHOT_FIELDS = ['name', 'city', 'state', 'par', 'pars', 'strokeIndexes?', 'notes?'];

export interface SnapshotCounts {
  rows: number;
  /** A card of 9 or 18 holes with a par on every hole, as packed. */
  cardsWithAllPars: number;
  parsAddUp: number;
  /** Rows whose source card had any stroke index at all. */
  indexInSource: number;
  indexShipped: number;
  notesP: number;
  notesS: number;
  /** Cards that had padding trimmed off the end. */
  trimmed: number;
  /** Cards that came with holes but not as 1–9 or 1–18, shipped as name only. */
  badCards: number;
  duplicatesDropped: number;
  /**
   * Measurement only, nothing ships differently for these: 9-hole cards
   * whose full stroke index is exactly 1–9 down the card, and 9-hole cards
   * whose pars come to half a listed par but not to one.
   */
  nineStraight: number;
  nineDoubledPar: number;
}

export interface SnapshotReport {
  totals: SnapshotCounts;
  states: Record<string, SnapshotCounts>;
  /** Every course in the list whose card something was said about, by state then name. */
  flagged: { id: number | string; name: string; city: string; state: string; why: string[] }[];
  duplicates: { name: string; city: string; state: string; kept: number | string; dropped: (number | string)[] }[];
  /** Courses in the list being replaced that are in this one under no name and state. */
  noLongerListed: { name: string; city: string; state: string }[];
}

export interface SnapshotBuild {
  /** The file, exactly as written to public/courses/opengolfapi-us.json. */
  json: string;
  rows: SnapshotRow[];
  report: SnapshotReport;
}

/** The `source` line: where to find the crawl the list was built from, and when it was taken. */
export function snapshotSource(file: string, crawledFrom: string | null, crawledTo: string | null): string {
  const when =
    crawledFrom && crawledTo
      ? crawledFrom === crawledTo
        ? `, crawled ${crawledFrom}`
        : `, crawled ${crawledFrom} to ${crawledTo}`
      : '';
  return `${file} in https://github.com/thetechjam/trunk-golf (OpenGolfAPI live API${when})`;
}

/**
 * How the `source` line names the crawl file: by its path in the repo, with
 * forward slashes; a crawl kept outside the repo by its file name alone, not
 * a `../../` path that means nothing to whoever reads the list. Both paths
 * absolute, as `path.resolve` gives them.
 */
export function crawlFileName(root: string, file: string): string {
  const slashes = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const dir = `${slashes(root)}/`;
  const f = slashes(file);
  return f.startsWith(dir) ? f.slice(dir.length) : f.slice(f.lastIndexOf('/') + 1);
}

interface Built {
  record: CrawlRecord;
  row: SnapshotRow;
  check: CardCheck<CardHole>;
  key: string;
}

const emptyCounts = (): SnapshotCounts => ({
  rows: 0,
  cardsWithAllPars: 0,
  parsAddUp: 0,
  indexInSource: 0,
  indexShipped: 0,
  notesP: 0,
  notesS: 0,
  trimmed: 0,
  badCards: 0,
  duplicatesDropped: 0,
  nineStraight: 0,
  nineDoubledPar: 0,
});

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const isPar = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p > 0;

/** Every par the source lists for the course, its own and each tee's. */
const listedPars = (r: CrawlRecord): number[] =>
  [...new Set([r.par, ...r.teePars].filter(isPar))].sort((a, b) => a - b);

/** The par a row carries: the same rule as `listedPar` in live search. */
const rowPar = (r: CrawlRecord, check: CardCheck<CardHole>): number =>
  check.matchedPar ?? r.par ?? r.teePars[0] ?? 0;

function packRow(r: CrawlRecord): Omit<Built, 'key'> {
  const listed = r.par ? [r.par, ...r.teePars] : r.teePars;
  const check = checkCard(
    r.card.map(([number, par, strokeIndex]): CardHole => ({ number, par, strokeIndex })),
    listed,
    r.holes
  );
  const name = r.name.trim();
  const state = r.state.trim().toUpperCase();
  const base: [string, string, string] = [name, r.city, state];
  const par = rowPar(r, check);
  const pars = check.holes
    .map((h) => (h.par !== null && Number.isInteger(h.par) && h.par >= 1 && h.par <= 9 ? String(h.par) : '.'))
    .join('');
  if (check.shape !== 'ok' || !pars.replaceAll('.', '')) {
    return { record: r, check, row: [...base, par, ''] };
  }
  const si = check.shipStrokeIndex ? check.holes.map((h) => h.strokeIndex as number) : null;
  const notes = check.notes.join('');
  const row: SnapshotRow = notes
    ? [...base, par, pars, si, notes]
    : si
      ? [...base, par, pars, si]
      : [...base, par, pars];
  return { record: r, check, row };
}

/**
 * Which of two rows for the same course to keep: the one with a stroke index
 * that shipped, then one whose pars are all in range and add up, then one
 * whose pars add up, then the one with more known pars, then one with known
 * pars all in range, then the lower id — so the choice never depends on
 * crawl order.
 *
 * "In range" counts only alongside pars that add up or are known: on an
 * empty or all-blank card it is true of nothing, and a stub copy must never
 * beat a whole card with one odd par.
 */
function better(a: Built, b: Built): Built {
  const rank = (x: Built): number[] => {
    const known = [...x.row[4]].filter((c) => c !== '.').length;
    const addsUp = x.check.parsAddUp === true;
    return [
      x.check.shipStrokeIndex ? 1 : 0,
      addsUp && x.check.parsInRange ? 1 : 0,
      addsUp ? 1 : 0,
      known,
      known > 0 && x.check.parsInRange ? 1 : 0,
    ];
  };
  const ra = rank(a);
  const rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i] ? a : b;
  return compareIds(a.record.id, b.record.id) <= 0 ? a : b;
}

function why(check: CardCheck<CardHole>, r: CrawlRecord, row: SnapshotRow): string[] {
  const out: string[] = [];
  if (check.shape === 'bad') out.push(`card is not holes 1–9 or 1–18 (${r.card.length} entries); shipped as name only`);
  if (check.trimmed) out.push(`padding trimmed to ${check.holes.length} holes`);
  if (check.shape === 'ok' && !row[4]) {
    out.push(
      check.holes.every((h) => h.par === null)
        ? 'no hole has a par; shipped as name only'
        : 'no hole has a usable par (pars outside 1–9); shipped as name only'
    );
    return out;
  }
  if (!check.parsInRange) out.push('a par outside 3–6');
  if (check.parsAddUp === false) {
    const total = check.holes.reduce((sum, h) => sum + (h.par ?? 0), 0);
    out.push(`pars add up to ${total}; listed ${listedPars(r).join(', ')}`);
  }
  // A clean index with nothing to check the pars against is held back too.
  if (check.shape === 'ok' && check.strokeIndex === 'ok' && check.parsInRange && check.parsAddUp === null) {
    out.push(
      check.holes.every((h) => isPar(h.par))
        ? 'stroke index withheld: no listed par to check against'
        : 'stroke index withheld: a hole has no par'
    );
  }
  // On a card the wrong shape the index verdict only repeats the shape's.
  if (
    check.shape === 'ok' &&
    (check.strokeIndex === 'partial' || check.strokeIndex === 'not-ranking' || check.strokeIndex === 'looks-generated')
  ) {
    out.push(`stroke index ${check.strokeIndex}`);
  }
  if (check.notes.length) out.push(`stroke index left out (${check.notes.join('')})`);
  return out;
}

/**
 * The list and its report from one crawl.
 *
 * `previous` is the list being replaced (its `courses`), when there is one,
 * so the report can name every course that is not coming across — a course
 * dropped from the live service drops out of Trunk's list with it, and that
 * should be seen by whoever commits the rebuild, not found later.
 */
export function buildSnapshot(input: {
  records: CrawlRecord[];
  source: string;
  sha256: string;
  previous?: readonly unknown[];
}): SnapshotBuild {
  const built: Built[] = input.records
    .map((r) => {
      const b = packRow(r);
      return { ...b, key: `${normalize(b.row[0])}|${normalize(b.row[1])}|${normalize(b.row[2])}` };
    })
    .filter((b) => b.row[0]);

  // Duplicates: the same course listed twice under the same name and town.
  const byKey = new Map<string, Built[]>();
  for (const b of built) byKey.set(b.key, [...(byKey.get(b.key) ?? []), b]);
  const kept: Built[] = [];
  const duplicates: SnapshotReport['duplicates'] = [];
  const dropped: Built[] = [];
  for (const group of byKey.values()) {
    const best = group.reduce(better);
    kept.push(best);
    if (group.length > 1) {
      const others = group.filter((g) => g !== best);
      dropped.push(...others);
      duplicates.push({
        name: best.row[0],
        city: best.row[1],
        state: best.row[2],
        kept: best.record.id,
        dropped: others.map((g) => g.record.id).sort(compareIds),
      });
    }
  }

  const order = (a: Built, b: Built) =>
    byText(a.row[0], b.row[0]) ||
    byText(a.row[2], b.row[2]) ||
    byText(a.row[1], b.row[1]) ||
    compareIds(a.record.id, b.record.id);
  kept.sort(order);
  duplicates.sort((a, b) => byText(a.state, b.state) || byText(a.name, b.name) || byText(a.city, b.city));

  const totals = emptyCounts();
  const states: Record<string, SnapshotCounts> = {};
  const counts = (state: string) => (states[state] ??= emptyCounts());
  const flagged: SnapshotReport['flagged'] = [];
  for (const b of kept) {
    const c = b.check;
    const [, , state, , pars, si, notes = ''] = b.row;
    const nine = c.shape === 'ok' && c.holes.length === 9;
    const nineTotal = nine && pars && !pars.includes('.') ? [...pars].reduce((sum, ch) => sum + Number(ch), 0) : 0;
    const listed = listedPars(b.record);
    for (const n of [totals, counts(state)]) {
      n.rows++;
      if (pars && !pars.includes('.')) n.cardsWithAllPars++;
      if (c.parsAddUp === true) n.parsAddUp++;
      if (c.strokeIndex !== 'none') n.indexInSource++;
      if (Array.isArray(si)) n.indexShipped++;
      if (notes.includes('P')) n.notesP++;
      if (notes.includes('S')) n.notesS++;
      if (c.trimmed) n.trimmed++;
      if (c.shape === 'bad') n.badCards++;
      if (nine && c.strokeIndex === 'ok' && c.holes.every((h, i) => h.strokeIndex === i + 1)) n.nineStraight++;
      if (nineTotal && listed.includes(nineTotal * 2) && !listed.includes(nineTotal)) n.nineDoubledPar++;
    }
    const reasons = why(c, b.record, b.row);
    if (reasons.length) {
      flagged.push({ id: b.record.id, name: b.row[0], city: b.row[1], state: b.row[2], why: reasons });
    }
  }
  for (const d of dropped) {
    totals.duplicatesDropped++;
    counts(d.row[2]).duplicatesDropped++;
  }
  flagged.sort((a, b) => byText(a.state, b.state) || byText(a.name, b.name) || compareIds(a.id, b.id));

  const listedNow = new Set(kept.map((b) => `${normalize(b.row[0])}|${normalize(b.row[2])}`));
  const gone = new Map<string, SnapshotReport['noLongerListed'][number]>();
  for (const old of input.previous ?? []) {
    if (!Array.isArray(old) || typeof old[0] !== 'string') continue;
    const [name, city, state] = [
      String(old[0]),
      String(old[1] ?? ''),
      String(old[2] ?? '').trim().toUpperCase(),
    ];
    const key = `${normalize(name)}|${normalize(state)}`;
    if (!listedNow.has(key) && !gone.has(key)) gone.set(key, { name, city, state });
  }
  const noLongerListed = [...gone.values()].sort(
    (a, b) => byText(a.state, b.state) || byText(a.name, b.name) || byText(a.city, b.city)
  );

  const rows = kept.map((b) => b.row);
  const json = JSON.stringify({
    format: 1,
    attribution: SNAPSHOT_ATTRIBUTION,
    license: SNAPSHOT_LICENSE,
    source: input.source,
    sha256: input.sha256,
    builtBy: SNAPSHOT_BUILT_BY,
    fields: SNAPSHOT_FIELDS,
    courses: rows,
  });
  const sortedStates: Record<string, SnapshotCounts> = {};
  for (const state of Object.keys(states).sort(byText)) sortedStates[state] = states[state];
  return {
    json,
    rows,
    report: { totals, states: sortedStates, flagged, duplicates, noLongerListed },
  };
}
