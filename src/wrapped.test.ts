import { describe, it, expect } from 'vitest';
import type { Round } from './types';
import { computeWrapped, wrappedYearDue, WRAPPED_MIN_ROUNDS } from './wrapped';
import { wrappedRows, wrappedTotals } from './wrappedCard';
import { makeRound, player, holes, scoresFrom } from './games/testFixtures';

/** A finished nine at $5 skins: the lone low card takes all nine. */
function round(id: string, date: string, cards: Record<string, number>, course = 'Pine Hollow'): Round {
  const hs = holes(9);
  const ps = Object.keys(cards).map((name, i) => player(`${id}-${i}`, name));
  const per: Record<string, number[]> = {};
  ps.forEach((p) => (per[p.id] = Array(9).fill(cards[p.name])));
  return {
    ...makeRound({
      players: ps,
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 5 } },
      scores: scoresFrom(hs, per),
      status: 'finished',
    }),
    id,
    date,
    course,
  };
}

const YEAR = [
  round('a', '2026-05-02', { Al: 4, Bo: 5 }),
  round('b', '2026-06-13', { Al: 4, Bo: 5 }),
  round('c', '2026-08-01', { Al: 5, Bo: 3 }, 'Dunes'),
];

describe('computeWrapped', () => {
  it('is null until the year has enough rounds to be worth a card', () => {
    expect(WRAPPED_MIN_ROUNDS).toBe(3);
    expect(computeWrapped(YEAR.slice(0, 2), 2026)).toBeNull();
    expect(computeWrapped(YEAR, 2025)).toBeNull();
  });

  it('adds up the year and names who it was good and bad for', () => {
    const w = computeWrapped(YEAR, 2026)!;
    expect(w.rounds).toBe(3);
    expect(w.holes).toBe(27);
    // Two rounds to Al at $45, one to Bo at $45.
    expect(w.moneyMoved).toBe(135);
    expect(w.bank).toEqual({ name: 'Al', value: 45 });
    expect(w.atm).toEqual({ name: 'Bo', value: -45 });
    expect(w.skins).toEqual({ name: 'Al', value: 18 });
    expect(w.homeCourse).toEqual({ name: 'Pine Hollow', rounds: 2 });
    expect(w.courses).toBe(2);
    // Bo's nine threes at Dunes: nine under.
    expect(w.best).toEqual({ name: 'Bo', value: -9, course: 'Dunes' });
    expect(w.birdies).toBe(9);
    expect(w.rivalry).toMatchObject({ a: 'Al', b: 'Bo', shared: 3, aWins: 2, bWins: 1 });
  });

  it('leaves unfinished rounds and other years out', () => {
    const extra: Round[] = [
      ...YEAR,
      { ...round('d', '2026-09-01', { Al: 4, Bo: 5 }), status: 'in_progress', scores: {} },
      round('e', '2025-09-01', { Al: 4, Bo: 5 }),
    ];
    expect(computeWrapped(extra, 2026)!.rounds).toBe(3);
  });

  it('has no bank or ATM in a year nobody played for money', () => {
    const friendly = YEAR.map((r) => ({ ...r, options: { ...r.options, stakes: {} } }));
    const w = computeWrapped(friendly, 2026)!;
    expect(w.moneyMoved).toBe(0);
    expect(w.bank).toBeNull();
    expect(w.atm).toBeNull();
  });
});

describe('a year with a drinks round in it', () => {
  // Bo takes all nine skins at ten drinks a skin, 90 drinks: added in as
  // dollars they made Bo the Bank.
  const drinks: Round = {
    ...round('d', '2026-09-05', { Al: 5, Bo: 3 }),
    options: { ...round('d', '2026-09-05', {}).options, stakes: { skins: 10 }, stakeMode: 'drinks' },
  };

  it('keeps every dollar figure to the cash rounds, so the Bank and Moved agree', () => {
    const w = computeWrapped([...YEAR, drinks], 2026)!;
    expect(w.rounds).toBe(4);
    expect(w.moneyMoved).toBe(135);
    expect(w.bank).toEqual({ name: 'Al', value: 45 });
    expect(w.atm).toEqual({ name: 'Bo', value: -45 });
    // The drinks round is not a money round between them either.
    expect(w.rivalry).toMatchObject({ shared: 3, aWins: 2, bWins: 1 });
    // The same card as the year without it, but for the round count.
    expect(wrappedRows(w)).toEqual(wrappedRows(computeWrapped(YEAR, 2026)!));
    expect(wrappedTotals(w).map((t) => `${t.n} ${t.label}`)).toEqual(['4 Rounds', '36 Holes', '$135 Moved']);
  });
});

describe('wrappedYearDue', () => {
  it('offers this year from mid-November and last year through January', () => {
    expect(wrappedYearDue(YEAR, new Date(2026, 10, 14))).toBeNull();
    expect(wrappedYearDue(YEAR, new Date(2026, 10, 15))).toBe(2026);
    expect(wrappedYearDue(YEAR, new Date(2026, 11, 31))).toBe(2026);
    expect(wrappedYearDue(YEAR, new Date(2027, 0, 20))).toBe(2026);
    expect(wrappedYearDue(YEAR, new Date(2027, 1, 1))).toBeNull();
    expect(wrappedYearDue(YEAR, new Date(2026, 6, 4))).toBeNull();
  });

  it('offers nothing for a year too thin to wrap', () => {
    expect(wrappedYearDue(YEAR.slice(0, 2), new Date(2026, 11, 1))).toBeNull();
  });
});

describe('the Wrapped card’s rows', () => {
  it('lists the superlatives in order, each with its figure', () => {
    const rows = wrappedRows(computeWrapped(YEAR, 2026)!);
    expect(rows.map((r) => [r.title, r.who, r.figure])).toEqual([
      ['The Bank', 'Al', '+$45'],
      ['ATM of the Year', 'Bo', '−$45'],
      ['Round of the Year', 'Bo · Dunes', '−9'],
      ['Skin Collector', 'Al', '18 skins'],
      ['The Rivalry', 'Al v Bo', '2–1'],
    ]);
  });

  it('leads with money moved, or birdies in a year without any', () => {
    const w = computeWrapped(YEAR, 2026)!;
    expect(wrappedTotals(w).map((t) => `${t.n} ${t.label}`)).toEqual(['3 Rounds', '27 Holes', '$135 Moved']);
    expect(wrappedTotals({ ...w, moneyMoved: 0 })[2]).toEqual({ n: '9', label: 'Birdies' });
  });
});
