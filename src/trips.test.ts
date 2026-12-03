import { describe, it, expect } from 'vitest';
import type { Round } from './types';
import {
  activeTrip,
  computeTripAwards,
  findTrip,
  listTrips,
  tripCandidates,
  tripLedger,
  tripSettleText,
  withTrip,
  ACTIVE_TRIP_DAYS,
} from './trips';
import { computeSettlement } from './games/settlement';
import { makeRound, player, holes, scoresFrom, scrambleRound } from './games/testFixtures';
import { packRound, unpackRound } from './shareLink';

const MYRTLE = { id: 't1', name: "Myrtle '27" };
const DAY = 864e5;

/**
 * A skins round at $5 a skin. `cards` gives each named player one score for
 * every hole, so whoever is alone at the lowest score wins all nine skins.
 */
function round(
  id: string,
  date: string,
  cards: Record<string, number>,
  over: Partial<Round> = {}
): Round {
  const hs = holes(9);
  const ps = Object.keys(cards).map((name, i) => player(`${id}-${i}`, name));
  const per: Record<string, number[]> = {};
  ps.forEach((p) => (per[p.id] = Array(9).fill(cards[p.name])));
  const r = makeRound({
    players: ps,
    holes: hs,
    games: ['skins'],
    options: { stakes: { skins: 5 } },
    scores: scoresFrom(hs, per),
    status: 'finished',
  });
  return { ...r, id, date, trip: MYRTLE, ...over };
}

describe('trips', () => {
  it('groups rounds by trip, newest trip and newest round first', () => {
    const rounds = [
      round('a', '2027-04-01', { Al: 4, Bo: 5 }),
      round('b', '2027-04-02', { Al: 4, Bo: 5 }),
      round('c', '2026-09-01', { Al: 4, Bo: 5 }, { trip: { id: 't0', name: 'Vegas' } }),
      round('d', '2027-04-03', { Al: 4, Bo: 5 }, { trip: undefined }),
    ];
    const trips = listTrips(rounds);
    expect(trips.map((t) => t.name)).toEqual(["Myrtle '27", 'Vegas']);
    expect(trips[0].rounds.map((r) => r.id)).toEqual(['b', 'a']);
    expect(trips[0]).toMatchObject({ first: '2027-04-01', last: '2027-04-02' });
    expect(findTrip(rounds, 't0')?.rounds).toHaveLength(1);
  });

  it('takes the name from the most recently changed round', () => {
    const rounds = [
      round('a', '2027-04-01', { Al: 4 }, { updatedAt: 1 }),
      round('b', '2027-04-02', { Al: 4 }, { updatedAt: 2, trip: { id: 't1', name: 'Myrtle Beach' } }),
    ];
    expect(listTrips(rounds)[0].name).toBe('Myrtle Beach');
  });

  it('is active for a few days after its last round, then not', () => {
    const now = new Date(2027, 3, 10, 12).getTime();
    const r = round('a', '2027-04-08', { Al: 4 }, { updatedAt: now - DAY });
    expect(activeTrip([r], now)?.id).toBe('t1');
    const old = round('a', '2027-04-01', { Al: 4 }, { updatedAt: now - (ACTIVE_TRIP_DAYS + 1) * DAY });
    expect(activeTrip([old], now)).toBeNull();
  });

  it('goes by the day it was played, not the day a round was last edited', () => {
    // Renaming June's trip in October used to put it back on Home for four
    // days and start the next round on it.
    const now = new Date(2027, 9, 10, 12).getTime();
    const edited = round('a', '2027-06-05', { Al: 4 }, { updatedAt: now - 60_000 });
    expect(activeTrip([edited], now)).toBeNull();
  });

  it('adds up money across rounds by name, and settles the sum once', () => {
    // Round 1: Al wins all 9 skins from Bo and Cy → Al +90, Bo −45, Cy −45.
    // Round 2: Bo wins all 9 → Bo +90, Al −45, Cy −45.
    const rounds = [
      round('a', '2027-04-01', { Al: 3, Bo: 5, Cy: 5 }),
      round('b', '2027-04-02', { Al: 5, Bo: 3, Cy: 5 }),
    ];
    const ledger = tripLedger(rounds);
    const total = (n: string) => ledger.players.find((p) => p.name === n)!.total;
    expect(total('Al')).toBe(45);
    expect(total('Bo')).toBe(45);
    expect(total('Cy')).toBe(-90);
    // Two payments where settling each round would have taken four.
    expect(ledger.transactions).toHaveLength(2);
    expect(ledger.transactions.every((t) => t.from === 'Cy')).toBe(true);
    expect(ledger.moneyRounds).toBe(2);
    // The per-round figures agree with each round's own settlement.
    const al = ledger.players.find((p) => p.name === 'Al')!;
    expect(al.byRound.a).toBe(computeSettlement(rounds[0]).totals['a-0']);
  });

  it('matches a player across rounds whatever case they were typed in', () => {
    const rounds = [
      round('a', '2027-04-01', { Al: 3, Bo: 5 }),
      round('b', '2027-04-02', { 'al ': 3, BO: 5 }),
    ];
    expect(tripLedger(rounds).players).toHaveLength(2);
  });

  it('counts unfinished rounds and leaves out rounds with no stake', () => {
    const noMoney = round('b', '2027-04-02', { Al: 3, Bo: 5 }, { options: makeRound().options });
    const live = round('c', '2027-04-03', { Al: 3, Bo: 5 }, { status: 'in_progress' });
    const ledger = tripLedger([round('a', '2027-04-01', { Al: 3, Bo: 5 }), noMoney, live]);
    expect(ledger.moneyRounds).toBe(2);
    expect(ledger.unfinished).toBe(1);
  });

  it('nets to zero, with no one-cent payments left over', () => {
    const rounds = ['a', 'b', 'c'].map((id, i) =>
      round(id, `2027-04-0${i + 1}`, { Al: 3 + (i % 2), Bo: 4, Cy: 5 - (i % 2) })
    );
    const ledger = tripLedger(rounds);
    const sum = ledger.players.reduce((s, p) => s + Math.round(p.total * 100), 0);
    expect(sum).toBe(0);
    expect(ledger.transactions.every((t) => t.amount >= 0.01)).toBe(true);
  });

  it('sets and clears a round’s trip', () => {
    const r = round('a', '2027-04-01', { Al: 4 });
    expect(withTrip(r, null).trip).toBeUndefined();
    expect(withTrip(r, { id: 't2', name: '  Pinehurst ' }).trip).toEqual({ id: 't2', name: 'Pinehurst' });
  });

  it('travels with a share link', () => {
    const packed = packRound(round('a', '2027-04-01', { Al: 4, Bo: 5 }));
    const back = unpackRound(JSON.parse(JSON.stringify(packed)));
    expect(back.ok && back.round.trip).toEqual(MYRTLE);
  });
});

describe('a scramble on a trip', () => {
  /** Two teams, $10 low team, finished, with a team named like a player. */
  const scramble = (id: string, date: string, over: Partial<Round> = {}): Round => {
    const hs = holes(9);
    const r = scrambleRound({
      holes: hs,
      teams: [
        { name: 'Al', members: ['Al', 'Bo'] },
        { name: 'Cy & Di', members: ['Cy', 'Di'] },
      ],
      scores: scoresFrom(hs, { t1: Array(9).fill(3), t2: Array(9).fill(4) }),
      stake: 10,
      status: 'finished',
    });
    expect(computeSettlement(r).active).toBe(true);
    return { ...r, id, date, ...over };
  };

  it('moves no money in the trip’s ledger, as a league night does not', () => {
    const skins = round('a', '2027-04-01', { Al: 4, Bo: 5 });
    const ledger = tripLedger([skins, scramble('s', '2027-04-02', { trip: MYRTLE })]);
    expect(ledger.moneyRounds).toBe(1);
    expect(ledger.players.map((p) => [p.name, p.total])).toEqual(
      tripLedger([skins]).players.map((p) => [p.name, p.total])
    );
  });

  it('is never offered as a round to add to the trip', () => {
    const skins = round('a', '2027-04-01', { Al: 4, Bo: 5 });
    const trip = findTrip([skins], MYRTLE.id)!;
    const loose = round('b', '2027-04-02', { Al: 4, Bo: 5 }, { trip: undefined });
    const offered = tripCandidates([skins, loose, scramble('s', '2027-04-02')], trip);
    expect(offered.map((r) => r.id)).toEqual(['b', 'a']);
  });
});

describe('a points round on a trip', () => {
  /** The same $5 skins round, played for points: 5 points a skin. */
  const points = (id: string, date: string, cards: Record<string, number>, over: Partial<Round> = {}) => {
    const r = round(id, date, cards, over);
    return { ...r, options: { ...r.options, stakeMode: 'points' as const } };
  };

  it('adds nothing to the trip’s money, as if it were not there', () => {
    const cash = round('a', '2027-04-01', { Al: 4, Bo: 5, Cy: 5 });
    // Its points would have moved 90 the other way.
    const pts = points('b', '2027-04-02', { Al: 5, Bo: 3, Cy: 5 });
    expect(computeSettlement(pts).transactions.length).toBeGreaterThan(0);
    expect(tripLedger([cash, pts])).toEqual(tripLedger([cash]));
  });

  it('leaves a trip of only points rounds with no money and no payments', () => {
    const ledger = tripLedger([
      points('a', '2027-04-01', { Al: 3, Bo: 5 }),
      points('b', '2027-04-02', { Al: 5, Bo: 3 }, { status: 'in_progress' }),
    ]);
    expect(ledger.players).toEqual([]);
    expect(ledger.transactions).toEqual([]);
    expect(ledger.moneyRounds).toBe(0);
    // Still a round being played, even with nothing to settle.
    expect(ledger.unfinished).toBe(1);
  });

  it('keeps drinks in the trip’s settle-up, as before', () => {
    const drinks = round('a', '2027-04-01', { Al: 3, Bo: 5 });
    const asDrinks = { ...drinks, options: { ...drinks.options, stakeMode: 'drinks' as const } };
    expect(tripLedger([asDrinks])).toEqual(tripLedger([drinks]));
    expect(tripLedger([asDrinks]).transactions).toHaveLength(1);
  });

  it('writes a settle-up text with no amounts from points', () => {
    const rounds = [points('a', '2027-04-01', { Al: 3, Bo: 5 })];
    const trip = findTrip(rounds, MYRTLE.id)!;
    const text = tripSettleText(trip, tripLedger(trip.rounds));
    expect(text).not.toContain('$');
    expect(text).not.toContain('pays');
  });
});

describe('computeTripAwards', () => {
  it('computes Trip MVP, Biggest Haul, and Most Skins across a multi-round trip', () => {
    const r1 = round('a', '2027-04-01', { Al: 3, Bo: 5, Cy: 5 }); // Al +90 (9 skins)
    const r2 = round('b', '2027-04-02', { Al: 3, Bo: 5, Cy: 5 }); // Al +90 (9 skins)
    const trip = findTrip([r1, r2], MYRTLE.id)!;
    const ledger = tripLedger(trip.rounds);
    const awards = computeTripAwards(trip, ledger);
    expect(awards.map((a) => a.id)).toEqual(['trip-mvp', 'trip-haul', 'trip-skins']);
    expect(awards[0]).toMatchObject({ title: 'Trip MVP', line: 'Al led the weekend' });
    expect(awards[2]).toMatchObject({ title: 'Most Skins', detail: '18 skins' });
  });

  it('returns nothing for a single-round trip', () => {
    const r1 = round('a', '2027-04-01', { Al: 3, Bo: 5 });
    const trip = findTrip([r1], MYRTLE.id)!;
    expect(computeTripAwards(trip, tripLedger(trip.rounds))).toEqual([]);
  });
});
