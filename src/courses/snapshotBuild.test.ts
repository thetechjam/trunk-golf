import { describe, it, expect } from 'vitest';
import { gzipSync } from 'node:zlib';
import { buildSnapshot, snapshotSource, SNAPSHOT_ATTRIBUTION } from './snapshotBuild';
import { courseFromRow } from './snapshot';
import type { CardEntry, CrawlRecord } from './courseCrawl';

/**
 * The offline course list built from a crawl. A small crawl stands in for the
 * real one, with one of each kind of card the real one is known to have, and
 * every row the build makes from it is checked whole: a stroke index that
 * ships when it should not moves handicap strokes with nothing on screen to
 * say so.
 */

const PARS = [4, 5, 3, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 4, 5, 4]; // 72
// Odd on the front nine, even on the back, the way a course allocates them.
const SI = [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14];
// 1 to 18 in hole order: a valid ranking, and what a generator writes.
const IN_ORDER = PARS.map((_, i) => i + 1);
// Delcastle, live on 2026-12-11: a card adding up to 87 against a listed 72.
const DELCASTLE = [5, 5, 4, 6, 5, 5, 4, 5, 6, 5, 5, 4, 6, 5, 5, 4, 4, 4];

const card = (pars: (number | null)[], si: (number | null)[] = []): CardEntry[] =>
  pars.map((par, i) => [i + 1, par, si[i] ?? null]);

const course = (id: number, name: string, extra: Partial<CrawlRecord> = {}): CrawlRecord => ({
  id,
  name,
  city: 'Wilmington',
  state: 'DE',
  par: 72,
  holes: 18,
  teePars: [],
  card: card(PARS, SI),
  ...extra,
});

const CRAWL: CrawlRecord[] = [
  course(1, 'Delcastle Golf Club', { teePars: [70, 72], card: card(DELCASTLE, SI) }),
  course(2, 'Delcastle Golf Club', { city: 'Newark', card: card(DELCASTLE) }),
  // Twenty entries for an eighteen-hole par 3, the last two blank.
  course(3, 'Rock Manor Par 3', {
    par: 54,
    card: [...card(PARS.map(() => 3), SI), [19, 3, null], [20, 3, null]],
  }),
  // The same course twice; the copy with the stroke index wins over the lower id.
  course(4, 'Ed Oliver Golf Club', { card: card(PARS) }),
  course(12, 'Ed Oliver Golf Club'),
  course(5, 'Porky Oliver Nine', {
    par: 36,
    holes: 9,
    card: card([4, 4, 3, 5, 4, 4, 3, 4, 5], [5, 1, 9, 3, 7, 2, 8, 4, 6]),
  }),
  course(6, 'Garrisons Lake', { card: [] }),
  course(7, 'Three Little Bakers', { card: card(PARS, IN_ORDER) }),
  course(8, 'Back Creek', { card: card(DELCASTLE, IN_ORDER) }),
  // Listed at 71, but the back tees' 72 is the one its card adds up to.
  course(9, 'Bayside', { par: 71, teePars: [72] }),
  course(10, 'Frog Hollow', { card: card(PARS.slice(0, 17), SI) }),
  course(11, 'Maple Dale', { par: null, card: card([4, null, 3, ...PARS.slice(3)]) }),
  course(13, '   ', { state: 'DE' }),
  course(14, 'Cripple Creek', { state: 'MD', city: 'Berlin' }),
];

const SOURCE = snapshotSource('scripts/data/opengolfapi-us-crawl.ndjson.gz', '2026-12-10', '2026-12-11');
const SHA = 'a'.repeat(64);
const PREVIOUS = [
  ['Delcastle Golf Club', 'Wilmington', 'DE', 72, ''],
  ['Gone Links', 'Dover', 'DE', 72, ''],
  ['Gone Links', 'Dover', 'DE', 72, ''],
  ['Ed Oliver GC', 'Wilmington', 'DE', 72, ''],
];
const build = (records = CRAWL) => buildSnapshot({ records, source: SOURCE, sha256: SHA, previous: PREVIOUS });

const P = PARS.join('');
const D = DELCASTLE.join('');

describe('the rows', () => {
  it('are exactly these, sorted by name, state and town', () => {
    expect(build().rows).toEqual([
      ['Back Creek', 'Wilmington', 'DE', 72, D, null, 'PS'],
      ['Bayside', 'Wilmington', 'DE', 72, P, SI],
      ['Cripple Creek', 'Berlin', 'MD', 72, P, SI],
      ['Delcastle Golf Club', 'Newark', 'DE', 72, D],
      ['Delcastle Golf Club', 'Wilmington', 'DE', 72, D, null, 'P'],
      ['Ed Oliver Golf Club', 'Wilmington', 'DE', 72, P, SI],
      ['Frog Hollow', 'Wilmington', 'DE', 72, ''],
      ['Garrisons Lake', 'Wilmington', 'DE', 72, ''],
      ['Maple Dale', 'Wilmington', 'DE', 0, '4.3' + P.slice(3)],
      ['Porky Oliver Nine', 'Wilmington', 'DE', 36, '443544345', [5, 1, 9, 3, 7, 2, 8, 4, 6]],
      ['Rock Manor Par 3', 'Wilmington', 'DE', 54, '3'.repeat(18), SI],
      ['Three Little Bakers', 'Wilmington', 'DE', 72, P, null, 'S'],
    ]);
  });

  it('read back in the app as the courses they describe', () => {
    const rows = JSON.parse(build().json).courses;
    const named = (name: string, city = 'Wilmington') =>
      courseFromRow(rows.find((r: string[]) => r[0] === name && r[1] === city), name);

    const delcastle = named('Delcastle Golf Club');
    expect(delcastle.hasStrokeIndex).toBe(false);
    expect(delcastle.holes.every((h) => h.strokeIndex === undefined)).toBe(true);
    expect(delcastle.notes).toEqual(['P']);
    expect(named('Back Creek').notes).toEqual(['P', 'S']);
    expect(named('Rock Manor Par 3').holes).toHaveLength(18);
    expect(named('Rock Manor Par 3').hasStrokeIndex).toBe(true);
    expect(named('Delcastle Golf Club', 'Newark').notes).toBeUndefined();
  });
});

describe('the file', () => {
  it('is format 1, with the new credit and where the crawl came from', () => {
    const file = JSON.parse(build().json);
    expect(file.format).toBe(1);
    expect(file.attribution).toBe(SNAPSHOT_ATTRIBUTION);
    expect(file.attribution).toBe('© OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI');
    expect(file.source).toBe(
      'scripts/data/opengolfapi-us-crawl.ndjson.gz in https://github.com/thetechjam/trunk-golf (OpenGolfAPI live API, crawled 2026-12-10 to 2026-12-11)'
    );
    expect(file.sha256).toBe(SHA);
    expect(file.fields).toEqual(['name', 'city', 'state', 'par', 'pars', 'strokeIndexes?', 'notes?']);
  });

  it('is the same bytes from the same crawl, whatever order it was read in', () => {
    const a = build().json;
    const b = build([...CRAWL].reverse()).json;
    expect(b).toBe(a);
    expect(gzipSync(b, { level: 9 }).equals(gzipSync(a, { level: 9 }))).toBe(true);
  });
});

describe('the report', () => {
  it('counts every kind of card', () => {
    const { report } = build();
    expect(report.totals).toEqual({
      rows: 12,
      cardsWithAllPars: 9,
      parsAddUp: 6,
      indexInSource: 9,
      indexShipped: 5,
      notesP: 2,
      notesS: 2,
      trimmed: 1,
      badCards: 1,
      duplicatesDropped: 1,
    });
    expect(Object.keys(report.states)).toEqual(['DE', 'MD']);
    expect(report.states.MD.rows).toBe(1);
    expect(report.states.DE.duplicatesDropped).toBe(1);
  });

  it('names the duplicate it dropped, and which one it kept', () => {
    expect(build().report.duplicates).toEqual([
      { name: 'Ed Oliver Golf Club', city: 'Wilmington', state: 'DE', kept: 12, dropped: [4] },
    ]);
  });

  it('says why each flagged card was flagged', () => {
    const flagged = Object.fromEntries(build().report.flagged.map((f) => [`${f.name}|${f.city}`, f.why]));
    expect(flagged).toEqual({
      'Back Creek|Wilmington': [
        'pars add up to 87; listed 72',
        'stroke index looks-generated',
        'stroke index left out (PS)',
      ],
      'Delcastle Golf Club|Newark': ['pars add up to 87; listed 72'],
      'Delcastle Golf Club|Wilmington': ['pars add up to 87; listed 70, 72', 'stroke index left out (P)'],
      'Frog Hollow|Wilmington': ['card is not holes 1–9 or 1–18 (17 entries); shipped as name only'],
      'Rock Manor Par 3|Wilmington': ['padding trimmed to 18 holes'],
      'Three Little Bakers|Wilmington': ['stroke index looks-generated', 'stroke index left out (S)'],
    });
  });

  it('lists each course the old list had that this one does not, once', () => {
    expect(build().report.noLongerListed).toEqual([
      { name: 'Ed Oliver GC', city: 'Wilmington', state: 'DE' },
      { name: 'Gone Links', city: 'Dover', state: 'DE' },
    ]);
  });
});
