// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Round } from './types';
import { findTrip, tripLedger } from './trips';
import { paymentKey } from './games/settlement';
import { renderTripCard } from './tripCard';
import { makeRound, player, holes, scoresFrom } from './games/testFixtures';

let drawn: string[] = [];
let canvases: { width: number; height: number }[] = [];
let framedHeights: number[] = [];

beforeEach(() => {
  drawn = [];
  canvases = [];
  framedHeights = [];
  const ctx = new Proxy(
    {
      fillText: (t: string) => void drawn.push(t),
      measureText: (t: string) => ({ width: t.length * 20 }),
      strokeRect: (_x: number, _y: number, _w: number, h: number) => {
        framedHeights.push(h);
      },
    } as Record<string, unknown>,
    {
      get: (target, key) => (key in target ? target[key as string] : () => {}),
      set: () => true,
    }
  );
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return real(tag);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toBlob: (cb: (b: Blob) => void) => cb(new Blob(['png'])),
    };
    canvases.push(canvas);
    return canvas;
  }) as typeof document.createElement);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { load: () => Promise.resolve([]) },
  });
});
afterEach(() => vi.restoreAllMocks());

function tripRound(id: string, course: string, date: string, cards: Record<string, number>, paid?: string[]): Round {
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
    course,
    date,
    updatedAt: id === 'b' ? 200 : 100,
    trip: { id: 't1', name: "Myrtle '27", ...(paid ? { paid } : {}) },
  };
}

const at = (text: string) => {
  const i = drawn.findIndex((t) => t.includes(text));
  expect(i, `"${text}" was not drawn`).toBeGreaterThanOrEqual(0);
  return i;
};

describe('the trip settle-up image', () => {
  it('draws trip leader, settlement with ✓ PAID, net standings, rounds, and sign-off in order', async () => {
    const rounds = [
      tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5, Cy: 5 }),
      tripRound('b', 'True Blue', '2026-10-02', { Al: 5, Bo: 3, Cy: 5 }, [
        paymentKey({ from: 'Cy', to: 'Al', amount: 45 }),
      ]),
    ];
    const trip = findTrip(rounds, 't1')!;
    const ledger = tripLedger(trip.rounds);
    await renderTripCard(trip, ledger, 'Oct 1–2');

    const title = at("MYRTLE '27");
    const leader = at('AL & BO');
    const settlement = at('SETTLEMENT');
    const paidLine = at('$45 ✓ PAID');
    const standings = at('NET STANDINGS');
    const roundsHead = drawn.indexOf('ROUNDS');
    const course = at('TRUE BLUE');
    const signOff = at('SCORED WITH TRUNK · TRUNK.GOLF');

    expect(title).toBeLessThan(leader);
    expect(leader).toBeLessThan(settlement);
    expect(settlement).toBeLessThan(paidLine);
    expect(paidLine).toBeLessThan(standings);
    expect(standings).toBeLessThan(roundsHead);
    expect(roundsHead).toBeLessThan(course);
    expect(course).toBeLessThan(signOff);
    expect(signOff).toBe(drawn.length - 1);
    expect(canvases).toHaveLength(1);
    expect(canvases[0].height).toBeLessThan(1600);
    expect(framedHeights[0]).toBe(canvases[0].height - 52);
  });

  it('draws a points round on the trip without any of its points as money', async () => {
    const cash = tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 });
    const pts = tripRound('b', 'True Blue', '2026-10-02', { Al: 5, Bo: 3, Cy: 9 });
    const points = { ...pts, options: { ...pts.options, stakeMode: 'points' as const } };
    const trip = findTrip([cash, points], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–2');

    // The cash round alone: Bo pays Al $45. Cy, only in the points round,
    // is not in the standings at all.
    expect(drawn.filter((t) => t.includes('PAYS'))).toEqual(['BO PAYS AL']);
    expect(drawn.some((t) => t.includes('CY'))).toBe(false);
    // Still listed among the rounds played.
    at('TRUE BLUE');
  });

  const as = (r: Round, stakeMode: 'cash' | 'drinks' | 'points'): Round => ({
    ...r,
    options: { ...r.options, stakeMode },
  });

  it('draws the cash round’s dollars, then the drinks on their own (mixed trip)', async () => {
    const cash = tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 });
    const drinks = as(tripRound('b', 'True Blue', '2026-10-02', { Al: 3, Bo: 5 }), 'drinks');
    const trip = findTrip([cash, drinks], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–2');

    // $45, not $90: the drinks round adds nothing to the dollars.
    at('AL WINS $45');
    expect(drawn.filter((t) => t.includes('PAYS'))).toEqual(['BO PAYS AL']);
    expect(drawn).toContain('$45');
    expect(drawn.some((t) => t.includes('$90'))).toBe(false);
    const standings = at('NET STANDINGS');
    const owed = at('DRINKS OWED');
    const line = drawn.indexOf('BO OWES AL');
    expect(drawn[line - 1]).toBe('45 drinks');
    expect(standings).toBeLessThan(owed);
    expect(owed).toBeLessThan(line);
    expect(line).toBeLessThan(drawn.indexOf('ROUNDS'));
  });

  it('draws a drinks-only trip with no dollars and no money settlement', async () => {
    const paid = ['drinks|bo>al:4500'];
    const drinks = as(tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 }, paid), 'drinks');
    const trip = findTrip([drinks], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1');

    expect(drawn.some((t) => t.includes('$'))).toBe(false);
    expect(drawn).not.toContain('SETTLEMENT');
    expect(drawn.some((t) => t.includes('EVERYONE’S EVEN'))).toBe(false);
    at('DRINKS OWED');
    at('45 drinks ✓ SETTLED');
    at('BO OWES AL');
  });

  it('ticks "Bo owes Al 45 drinks" without ticking "Bo pays Al $45", and the reverse', async () => {
    const draw = async (paid: string[]) => {
      drawn = [];
      const cash = tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 }, paid);
      const drinks = as(tripRound('b', 'True Blue', '2026-10-02', { Al: 3, Bo: 5 }, paid), 'drinks');
      const trip = findTrip([cash, drinks], 't1')!;
      await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–2');
      return drawn;
    };
    let d = await draw(['drinks|bo>al:4500']);
    expect(d).toContain('45 drinks ✓ SETTLED');
    expect(d).toContain('$45');
    expect(d.some((t) => t.includes('PAID'))).toBe(false);
    d = await draw(['bo>al:4500']);
    expect(d).toContain('$45 ✓ PAID');
    expect(d).toContain('45 drinks');
    expect(d.some((t) => t.includes('SETTLED'))).toBe(false);
  });

  it('draws MONEY ALL SQUARE when the cash came out even and drinks are on the trip', async () => {
    const a = tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 });
    const b = tripRound('b', 'True Blue', '2026-10-02', { Al: 5, Bo: 3 });
    const d = as(tripRound('c', 'Dunes', '2026-10-03', { Al: 3, Bo: 5 }), 'drinks');
    let trip = findTrip([a, b, d], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–3');
    at('MONEY ALL SQUARE');
    expect(drawn.some((t) => t.includes('EVERYONE’S EVEN'))).toBe(false);
    expect(drawn.indexOf('MONEY ALL SQUARE')).toBeLessThan(drawn.indexOf('DRINKS OWED'));
    // Cash alone, even: the wording it always had.
    drawn = [];
    trip = findTrip([a, b], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–2');
    at('ALL SQUARE — EVERYONE’S EVEN');
    expect(drawn).not.toContain('MONEY ALL SQUARE');
  });

  it('draws no drinks section on a cash-only trip', async () => {
    const trip = findTrip([tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 })], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1');
    expect(drawn.some((t) => t.includes('DRINK') || t.includes('drink'))).toBe(false);
    at('SETTLEMENT');
  });

  it('draws a points-only trip with no dollars and no drinks', async () => {
    const pts = as(tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 }), 'points');
    const trip = findTrip([pts], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1');
    expect(drawn.some((t) => t.includes('$') || t.includes('PAYS') || t.includes('DRINK'))).toBe(false);
    expect(drawn).not.toContain('SETTLEMENT');
    expect(drawn.some((t) => t.includes('EVERYONE’S EVEN'))).toBe(false);
    at('CALEDONIA');
  });

  it('draws no money settlement on a trip with no stakes set', async () => {
    const r = tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 });
    const trip = findTrip([{ ...r, options: { ...r.options, stakes: {} } }], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1');
    expect(drawn).not.toContain('SETTLEMENT');
    expect(drawn.some((t) => t.includes('EVERYONE’S EVEN'))).toBe(false);
  });

  it('draws DRINKS ALL SQUARE on a drinks-only trip that came out even', async () => {
    const a = as(tripRound('a', 'Caledonia', '2026-10-01', { Al: 3, Bo: 5 }), 'drinks');
    const b = as(tripRound('b', 'True Blue', '2026-10-02', { Al: 5, Bo: 3 }), 'drinks');
    const trip = findTrip([a, b], 't1')!;
    await renderTripCard(trip, tripLedger(trip.rounds), 'Oct 1–2');
    at('DRINKS ALL SQUARE');
    expect(drawn.some((t) => t.includes('$') || t.includes('OWES'))).toBe(false);
    expect(drawn).not.toContain('SETTLEMENT');
  });
});
