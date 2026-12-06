import { describe, it, expect } from 'vitest';
import type { Round, StakeMode } from './types';
import {
  activeTrip,
  computeTripAwards,
  findTrip,
  listTrips,
  tripCandidates,
  tripLedger,
  tripMeta,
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
    expect(ledger.unfinishedCash).toBe(1);
  });

  it('counts only cash rounds in play as able to move the money', () => {
    const live = (id: string, stakeMode: 'points' | 'drinks') => {
      const r = round(id, '2027-04-03', { Al: 3, Bo: 5 }, { status: 'in_progress' });
      return { ...r, options: { ...r.options, stakeMode } };
    };
    const ledger = tripLedger([round('a', '2027-04-01', { Al: 3, Bo: 5 }), live('b', 'points'), live('c', 'drinks')]);
    expect(ledger.unfinished).toBe(2);
    expect(ledger.unfinishedCash).toBe(0);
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

  it('keeps its paid marks and cup when a round from a share link becomes its newest', () => {
    const cup = { teamA: 'Pine', teamB: 'Gold', rosters: { al: 'A' as const, bo: 'B' as const }, points: {} };
    const marked = { ...MYRTLE, paid: ['bo>al:4500', 'drinks|bo>al:200'], cup };
    const here = round('a', '2027-04-01', { Al: 3, Bo: 5 }, { trip: marked, updatedAt: 1 });
    // A mate's round on the same trip, sent by link: the link carries the
    // trip's id and name only. Kept, it is the newest round on the phone.
    const sent = unpackRound(JSON.parse(JSON.stringify(packRound(round('b', '2027-04-02', { Al: 4, Bo: 5 })))));
    expect(sent.ok && sent.round.trip).toEqual(MYRTLE);
    const kept = { ...(sent.ok ? sent.round : here), updatedAt: 2 };
    const trip = findTrip([here, kept], MYRTLE.id)!;
    expect(trip.rounds.map((r) => r.id)).toEqual(['b', 'a']);
    expect(trip.paid).toEqual(['bo>al:4500', 'drinks|bo>al:200']);
    expect(trip.cup).toEqual(cup);
  });

  it('gives a round joining a trip all of the trip: name, paid marks and cup', () => {
    const cup = { teamA: 'Pine', teamB: 'Gold', rosters: {}, points: {} };
    const marked = { ...MYRTLE, paid: ['bo>al:4500'], cup };
    const trip = findTrip([round('a', '2027-04-01', { Al: 4 }, { trip: marked })], MYRTLE.id)!;
    expect(tripMeta(trip)).toEqual(marked);
    expect(tripMeta({ id: 't1', name: ' Myrtle ', paid: [] })).toEqual({ id: 't1', name: 'Myrtle' });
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

  it('writes a settle-up text with no amounts from points', () => {
    const rounds = [points('a', '2027-04-01', { Al: 3, Bo: 5 })];
    const trip = findTrip(rounds, MYRTLE.id)!;
    const text = tripSettleText(trip, tripLedger(trip.rounds));
    expect(text).not.toContain('$');
    expect(text).not.toContain('pays');
  });
});

describe('drinks on a trip', () => {
  /**
   * Al and Bo, Al alone low on every hole, a skin of `stake` a hole: Al wins
   * `holeCount × stake` from Bo. `stakeMode` left out is a round saved
   * before stake modes, which was played for cash.
   */
  const skins = (
    id: string,
    date: string,
    holeCount: number,
    stake: number,
    stakeMode?: StakeMode,
    over: Partial<Round> = {}
  ): Round => {
    const hs = holes(holeCount);
    const r = makeRound({
      players: [player(`${id}-1`, 'Al'), player(`${id}-2`, 'Bo')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: stake }, ...(stakeMode ? { stakeMode } : {}) },
      scores: scoresFrom(hs, {
        [`${id}-1`]: Array(holeCount).fill(3),
        [`${id}-2`]: Array(holeCount).fill(5),
      }),
      status: 'finished',
    });
    return { ...r, id, date, trip: MYRTLE, ...over };
  };
  // The worked example: $10 in cash, and two drinks, both from Bo to Al.
  const cash = skins('a', '2027-04-01', 2, 5, 'cash');
  const drinks = skins('b', '2027-04-02', 2, 1, 'drinks');

  it('keeps $10 and two drinks apart, rather than making Bo pay Al $12', () => {
    const ledger = tripLedger([cash, drinks]);
    expect(ledger.transactions).toEqual([{ from: 'Bo', to: 'Al', amount: 10 }]);
    expect(ledger.players.map((p) => [p.name, p.total])).toEqual([['Al', 10], ['Bo', -10]]);
    expect(ledger.moneyRounds).toBe(1);
    expect(ledger.drinks.transactions).toEqual([{ from: 'Bo', to: 'Al', amount: 2 }]);
    expect(ledger.drinks.players.map((p) => [p.name, p.total])).toEqual([['Al', 2], ['Bo', -2]]);
    expect(ledger.drinks.rounds).toBe(1);
    // Each ledger's per-round figures name only its own rounds.
    expect(ledger.players[0].byRound).toEqual({ a: 10 });
    expect(ledger.drinks.players[0].byRound).toEqual({ b: 2 });
  });

  it('settles cash exactly as a trip without the drinks round would', () => {
    const { drinks: _d, ...withDrinks } = tripLedger([cash, drinks]);
    const { drinks: _n, ...without } = tripLedger([cash]);
    expect(withDrinks).toEqual(without);
  });

  it('has no money at all on a trip played only for drinks', () => {
    const ledger = tripLedger([drinks, skins('c', '2027-04-03', 3, 1, 'drinks')]);
    expect(ledger.players).toEqual([]);
    expect(ledger.transactions).toEqual([]);
    expect(ledger.moneyRounds).toBe(0);
    expect(ledger.drinks.transactions).toEqual([{ from: 'Bo', to: 'Al', amount: 5 }]);
    expect(ledger.drinks.rounds).toBe(2);
  });

  it('has neither money nor drinks on a trip played only for points', () => {
    const ledger = tripLedger([skins('a', '2027-04-01', 2, 5, 'points')]);
    expect(ledger.players).toEqual([]);
    expect(ledger.transactions).toEqual([]);
    expect(ledger.moneyRounds).toBe(0);
    expect(ledger.drinks).toEqual({ players: [], transactions: [], rounds: 0 });
  });

  it('counts a round saved with no stake mode as cash', () => {
    const legacy = skins('a', '2027-04-01', 2, 5);
    expect(legacy.options.stakeMode).toBeUndefined();
    const ledger = tripLedger([legacy, drinks]);
    expect(ledger.transactions).toEqual([{ from: 'Bo', to: 'Al', amount: 10 }]);
    expect(ledger.drinks.transactions).toEqual([{ from: 'Bo', to: 'Al', amount: 2 }]);
  });

  it('matches a player across drinks rounds by name, under one spelling in both ledgers', () => {
    const later = skins('c', '2027-04-03', 3, 1, 'drinks');
    const renamed: Round = {
      ...later,
      players: [player('c-1', 'al '), player('c-2', 'BO')],
      scores: later.scores,
    };
    const ledger = tripLedger([cash, drinks, renamed]);
    expect(ledger.drinks.players.map((p) => [p.name, p.total])).toEqual([['al', 5], ['BO', -5]]);
    // The latest spelling wins for the cash side too: one person, one name.
    expect(ledger.players.map((p) => p.name)).toEqual(['al', 'BO']);
    expect(ledger.drinks.transactions).toEqual([{ from: 'BO', to: 'al', amount: 5 }]);
  });

  it('adds drinks in whole hundredths, with nothing left over', () => {
    // Four players, a drink of stroke play, three tied for low: Di's drink is
    // split three ways, 0.34 / 0.33 / 0.33, in each of two rounds. Thirds
    // added up in floating point would leave the totals off zero.
    const tie = (id: string, date: string): Round => {
      const hs = holes(9);
      const ps = ['Al', 'Bo', 'Cy', 'Di'].map((n, i) => player(`${id}-${i}`, n));
      const r = makeRound({
        players: ps,
        holes: hs,
        games: ['strokePlay'],
        options: { stakes: { strokePlay: 1 }, stakeMode: 'drinks' },
        scores: scoresFrom(hs, {
          [`${id}-0`]: Array(9).fill(4),
          [`${id}-1`]: Array(9).fill(4),
          [`${id}-2`]: Array(9).fill(4),
          [`${id}-3`]: Array(9).fill(5),
        }),
        status: 'finished',
      });
      return { ...r, id, date, trip: MYRTLE };
    };
    const first = tie('d', '2027-04-01');
    expect(computeSettlement(first).totals).toEqual({ 'd-0': 0.34, 'd-1': 0.33, 'd-2': 0.33, 'd-3': -1 });
    const ledger = tripLedger([first, tie('e', '2027-04-02')]);
    expect(ledger.drinks.players.map((p) => [p.name, p.total])).toEqual([
      ['Al', 0.68],
      ['Bo', 0.66],
      ['Cy', 0.66],
      ['Di', -2],
    ]);
    expect(ledger.drinks.players.reduce((n, p) => n + Math.round(p.total * 100), 0)).toBe(0);
    expect(ledger.drinks.transactions).toEqual([
      { from: 'Di', to: 'Al', amount: 0.68 },
      { from: 'Di', to: 'Bo', amount: 0.66 },
      { from: 'Di', to: 'Cy', amount: 0.66 },
    ]);
    expect(ledger.players).toEqual([]);
  });

  it('says a drinks-only trip that came out even is all square', () => {
    const back = { ...skins('c', '2027-04-03', 2, 1, 'drinks'), players: [player('c-1', 'Bo'), player('c-2', 'Al')] };
    const trip = findTrip([drinks, back], MYRTLE.id)!;
    const ledger = tripLedger(trip.rounds);
    expect(ledger.drinks.transactions).toEqual([]);
    const text = tripSettleText(trip, ledger);
    expect(text).toContain('Drinks all square');
    expect(text).toContain('Al: even');
    expect(text).not.toContain('$');
  });

  it('writes the settle-up text with dollars, then drinks under their own heading', () => {
    const trip = findTrip([cash, drinks], MYRTLE.id)!;
    const text = tripSettleText(trip, tripLedger(trip.rounds));
    expect(text).toContain('Bo pays Al $10');
    expect(text).not.toContain('$12');
    expect(text).toContain('\nDrinks\n');
    expect(text).toContain('Bo owes Al 2 drinks');
    expect(text).toContain('Al: 2 drinks');
    expect(text.indexOf('Bo pays Al $10')).toBeLessThan(text.indexOf('Drinks'));
  });

  it('writes a drinks-only trip with no dollars in it', () => {
    const trip = findTrip([drinks], MYRTLE.id)!;
    const text = tripSettleText(trip, tripLedger(trip.rounds));
    expect(text).not.toContain('$');
    expect(text).not.toContain('pays');
    expect(text).toContain('Bo owes Al 2 drinks');
  });

  it('marks a drinks debt settled from the trip’s paid list', () => {
    const paid = ['drinks|bo>al:200'];
    const rounds = [{ ...drinks, trip: { ...MYRTLE, paid } }];
    const trip = findTrip(rounds, MYRTLE.id)!;
    expect(tripSettleText(trip, tripLedger(trip.rounds))).toContain('Bo owes Al 2 drinks ✓ settled');
  });

  describe('"Bo pays Al $2" and "Bo owes Al 2 drinks" on one trip', () => {
    // Same pair, same direction, same number: the plain key would be one.
    const two = skins('a', '2027-04-01', 2, 1, 'cash');
    const twoDrinks = skins('b', '2027-04-02', 2, 1, 'drinks');
    const text = (paid: string[]) => {
      // The screen writes the trip's paid list to every round on it.
      const on = (r: Round) => ({ ...r, trip: { ...MYRTLE, paid } });
      const trip = findTrip([on(two), on(twoDrinks)], MYRTLE.id)!;
      return tripSettleText(trip, tripLedger(trip.rounds));
    };
    it('ticks the drinks without ticking the cash', () => {
      // The stored form of a trip's drinks mark.
      const t = text(['drinks|bo>al:200']);
      expect(t).toContain('Bo owes Al 2 drinks ✓ settled');
      expect(t).toMatch(/Bo pays Al \$2$/m);
    });

    it('ticks the cash without ticking the drinks, from a mark saved before drinks had their own key', () => {
      // The plain key, exactly as every trip payment marked paid until now.
      const t = text(['bo>al:200']);
      expect(t).toContain('Bo pays Al $2 ✓ paid');
      expect(t).toMatch(/Bo owes Al 2 drinks$/m);
    });
  });

  it('writes a cash-only trip as it always has', () => {
    const trip = findTrip([cash], MYRTLE.id)!;
    const text = tripSettleText(trip, tripLedger(trip.rounds));
    expect(text).toBe(
      [`Myrtle '27 — trip settle-up`, '1 round', '', 'Al: $10', 'Bo: −$10', '', 'Bo pays Al $10', '', 'Scored with Trunk · trunk.golf'].join('\n')
    );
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
