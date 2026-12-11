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
 *     may be), otherwise the course's own; 0 when there is none.
 *   - pars is one character per hole, hole 1 first: the par digit, or "."
 *     for a hole with no par. "" means no usable card: none at all, or one
 *     that is not holes 1–9 or 1–18 (see `checkCard`).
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
import type { SnapshotRow } from './snapshot';

export const SNAPSHOT_ATTRIBUTION = '© OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI';
export const SNAPSHOT_LICENSE = 'ODbL-1.0 (https://opendatacommons.org/licenses/odbl/1-0/)';
export const SNAPSHOT_BUILT_BY = 'scripts/course-snapshot.mjs (https://github.com/thetechjam/trunk-golf)';
export const SNAPSHOT_FIELDS = ['name', 'city', 'state', 'par', 'pars', 'strokeIndexes?', 'notes?'];

export interface SnapshotCounts {
  rows: number;
  /** A card of 9 or 18 holes with a par on every hole. */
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
});

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function packRow(r: CrawlRecord): Omit<Built, 'key'> {
  const listed = r.par ? [r.par, ...r.teePars] : r.teePars;
  const check = checkCard(
    r.card.map(([number, par, strokeIndex]): CardHole => ({ number, par, strokeIndex })),
    listed,
    r.holes
  );
  const name = r.name.trim();
  const base: [string, string, string] = [name, r.city, r.state];
  if (check.shape !== 'ok') {
    return { record: r, check, row: [...base, r.par ?? 0, ''] };
  }
  const pars = check.holes
    .map((h) => (h.par !== null && Number.isInteger(h.par) && h.par >= 1 && h.par <= 9 ? String(h.par) : '.'))
    .join('');
  const par = check.matchedPar ?? r.par ?? 0;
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
 * that shipped, then one whose pars add up, then the one with more known
 * pars, then the lower id — so the choice never depends on crawl order.
 */
function better(a: Built, b: Built): Built {
  const rank = (x: Built): number[] => [
    x.check.shipStrokeIndex ? 1 : 0,
    x.check.parsAddUp === true ? 1 : 0,
    [...x.row[4]].filter((c) => c !== '.').length,
  ];
  const ra = rank(a);
  const rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i] ? a : b;
  return compareIds(a.record.id, b.record.id) <= 0 ? a : b;
}

function why(check: CardCheck<CardHole>, r: CrawlRecord): string[] {
  const out: string[] = [];
  if (check.shape === 'bad') out.push(`card is not holes 1–9 or 1–18 (${r.card.length} entries); shipped as name only`);
  if (check.trimmed) out.push(`padding trimmed to ${check.holes.length} holes`);
  if (!check.parsInRange) out.push('a par outside 3–6');
  if (check.parsAddUp === false) {
    const total = check.holes.reduce((sum, h) => sum + (h.par ?? 0), 0);
    const listed = [...new Set([r.par, ...r.teePars].filter((p): p is number => !!p))].sort((a, b) => a - b);
    out.push(`pars add up to ${total}; listed ${listed.join(', ')}`);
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
    for (const n of [totals, counts(b.row[2])]) {
      n.rows++;
      if (c.shape === 'ok' && c.holes.every((h) => h.par !== null)) n.cardsWithAllPars++;
      if (c.parsAddUp === true) n.parsAddUp++;
      if (c.strokeIndex !== 'none') n.indexInSource++;
      if (c.shipStrokeIndex) n.indexShipped++;
      if (c.notes.includes('P')) n.notesP++;
      if (c.notes.includes('S')) n.notesS++;
      if (c.trimmed) n.trimmed++;
      if (c.shape === 'bad') n.badCards++;
    }
    const reasons = why(c, b.record);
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
    const [name, city, state] = [String(old[0]), String(old[1] ?? ''), String(old[2] ?? '')];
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
