import { describe, it, expect } from 'vitest';
import { gzipSync } from 'node:zlib';
import { buildSnapshot, crawlFileName, snapshotSource, SNAPSHOT_ATTRIBUTION } from './snapshotBuild';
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
      nineStraight: 0,
      nineDoubledPar: 0,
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

describe('after the independent review', () => {
  const one = (...records: CrawlRecord[]) => buildSnapshot({ records, source: SOURCE, sha256: SHA });
  const reasons = (...records: CrawlRecord[]) => one(...records).report.flagged.map((f) => f.why);
  const NINE = [4, 4, 3, 5, 4, 4, 3, 4, 5]; // 36

  it("gives a row the par live search would: the card's, the course's, then the first tee's", () => {
    expect(one(course(1, 'A', { par: null, teePars: [70, 72], card: card(DELCASTLE) })).rows[0][3]).toBe(70);
    expect(one(course(1, 'A', { par: null, teePars: [71], card: card(PARS.slice(0, 17)) })).rows[0][3]).toBe(71);
    expect(one(course(1, 'A', { par: 71, teePars: [72] })).rows[0][3]).toBe(72);
    expect(one(course(1, 'A', { par: 71, teePars: [70], card: card(DELCASTLE) })).rows[0][3]).toBe(71);
  });

  it('says why a clean stroke index was held back when nothing could check the pars', () => {
    expect(reasons(course(1, 'A', { par: null }))).toEqual([['stroke index withheld: no listed par to check against']]);
    expect(reasons(course(1, 'A', { card: card([4, null, ...PARS.slice(2)], SI) }))).toEqual([
      ['stroke index withheld: a hole has no par'],
    ]);
    expect(one(course(1, 'A', { par: null })).rows[0]).toEqual(['A', 'Wilmington', 'DE', 0, P]);
  });

  it('keeps the copy with every par in range over a lower id', () => {
    const outOfRange = [7, 2, ...PARS.slice(2)]; // still 72
    const kept = one(course(20, 'A', { card: card(outOfRange) }), course(21, 'A', { card: card(PARS) }));
    expect(kept.report.duplicates).toEqual([{ name: 'A', city: 'Wilmington', state: 'DE', kept: 21, dropped: [20] }]);
    expect(kept.rows[0][4]).toBe(P);
  });

  it('keeps a whole card with one odd par over a stub copy or a card the wrong shape', () => {
    const odd = [2, ...PARS.slice(1)]; // a par outside 3–6, and 70 against a listed 72
    for (const stub of [course(1, 'A', { card: [] }), course(1, 'A', { card: card(PARS.slice(0, 17)) })]) {
      const kept = one(stub, course(30, 'A', { card: card(odd) }));
      expect(kept.report.duplicates).toEqual([{ name: 'A', city: 'Wilmington', state: 'DE', kept: 30, dropped: [1] }]);
      expect(kept.rows[0][4]).toBe(odd.join(''));
    }
    // An all-blank copy is no better than an empty one.
    const blank = one(course(1, 'A', { card: card(PARS.map(() => null)) }), course(30, 'A', { card: card(odd) }));
    expect(blank.report.duplicates[0].kept).toBe(30);
  });

  it('ships a card with no par on any hole as name only, with no notes', () => {
    const blank = one(course(1, 'A', { card: card(PARS.map(() => null), IN_ORDER) }));
    expect(blank.rows).toEqual([['A', 'Wilmington', 'DE', 72, '']]);
    expect(blank.report.flagged.map((f) => f.why)).toEqual([['no hole has a par; shipped as name only']]);
    expect(blank.report.totals).toMatchObject({ cardsWithAllPars: 0, notesS: 0, indexInSource: 1 });
    expect(courseFromRow(blank.rows[0], 'a').holes).toEqual([]);
  });

  it('says a card had padding before saying it had no usable par, and which kind', () => {
    const padded = [...card(PARS.map(() => null)), [19, null, null], [20, null, null]] as CardEntry[];
    expect(reasons(course(1, 'A', { card: padded }))).toEqual([
      ['padding trimmed to 18 holes', 'no hole has a par; shipped as name only'],
    ]);
    expect(reasons(course(1, 'A', { card: card(PARS.map(() => 10)) }))).toEqual([
      ['no hole has a usable par (pars outside 1–9); shipped as name only'],
    ]);
    expect(one(course(1, 'A', { card: card(PARS.map(() => 10)) })).rows[0][4]).toBe('');
  });

  it('counts a card with all pars from what it packs, so a par the list cannot hold does not count', () => {
    const report = one(course(1, 'A', { card: card([10, ...PARS.slice(1)]) }), course(2, 'B')).report;
    expect(one(course(1, 'A', { card: card([10, ...PARS.slice(1)]) })).rows[0][4]).toBe('.' + P.slice(1));
    expect(report.totals.cardsWithAllPars).toBe(1);
  });

  it('counts nine-hole cards ranked straight down, and nines listed at twice their par', () => {
    const { totals } = one(
      course(1, 'Straight', { par: 36, holes: 9, card: card(NINE, [1, 2, 3, 4, 5, 6, 7, 8, 9]) }),
      course(2, 'Doubled', { par: 72, holes: 9, card: card(NINE) }),
      course(3, 'Both listed', { par: 36, teePars: [72], holes: 9, card: card(NINE) }),
      course(4, 'Eighteen', { card: card(PARS, IN_ORDER) })
    ).report;
    expect(totals.nineStraight).toBe(1);
    expect(totals.nineDoubledPar).toBe(1);
  });

  it('normalizes lowercase and padded state codes across rows, duplicates, and per-state report counts', () => {
    const built = one(
      course(1, 'Pinehurst', { city: 'Pinehurst', state: ' nc ', card: card(PARS) }),
      course(2, 'Pinehurst', { city: 'Pinehurst', state: 'NC', card: card(PARS, SI) }),
      course(3, 'Bay Hill', { city: 'Orlando', state: 'fl', card: card(DELCASTLE) })
    );
    expect(built.rows.map((r) => [r[0], r[2]])).toEqual([
      ['Bay Hill', 'FL'],
      ['Pinehurst', 'NC'],
    ]);
    expect(built.report.duplicates).toEqual([
      { name: 'Pinehurst', city: 'Pinehurst', state: 'NC', kept: 2, dropped: [1] },
    ]);
    expect(Object.keys(built.report.states)).toEqual(['FL', 'NC']);
    expect(built.report.states.FL.rows).toBe(1);
    expect(built.report.states.NC.rows).toBe(1);
    expect(built.report.states.NC.duplicatesDropped).toBe(1);
    expect(built.report.flagged).toEqual([
      { id: 3, name: 'Bay Hill', city: 'Orlando', state: 'FL', why: ['pars add up to 87; listed 72'] },
    ]);
  });

  it('normalizes legacy padded and lowercase state codes in report.noLongerListed', () => {
    const built = buildSnapshot({
      records: [course(1, 'Bay Hill', { city: 'Orlando', state: 'FL' })],
      source: SOURCE,
      sha256: SHA,
      previous: [
        ['Old Pines', 'Pinehurst', ' nc ', 72, ''],
        ['Old Pines', 'Pinehurst', 'NC', 72, ''],
        ['Bay Hill', 'Orlando', ' fl ', 72, ''],
        ['Marsh Links', 'Savannah', 'ga', 72, ''],
      ],
    });
    expect(built.report.noLongerListed).toEqual([
      { name: 'Marsh Links', city: 'Savannah', state: 'GA' },
      { name: 'Old Pines', city: 'Pinehurst', state: 'NC' },
    ]);
  });
});

describe('the crawl file the source line names', () => {
  it('is its path in the repo, or its file name when it is kept elsewhere', () => {
    expect(crawlFileName('/work/trunk', '/work/trunk/scripts/data/us.ndjson.gz')).toBe('scripts/data/us.ndjson.gz');
    expect(crawlFileName('/work/trunk/', '/work/trunk/scripts/data/us.ndjson.gz')).toBe('scripts/data/us.ndjson.gz');
    expect(crawlFileName('/work/trunk', '/tmp/clef-de-crawl/de-crawl.ndjson.gz')).toBe('de-crawl.ndjson.gz');
    expect(crawlFileName('/work/trunk', '/work/trunk-old/de.ndjson.gz')).toBe('de.ndjson.gz');
    expect(crawlFileName('C:\\work\\trunk', 'C:\\work\\trunk\\scripts\\data\\us.ndjson.gz')).toBe('scripts/data/us.ndjson.gz');
  });
});
