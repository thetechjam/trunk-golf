import { describe, it, expect, beforeEach, vi } from 'vitest';
import { makeRound, holes, player, scoresFrom } from './games/testFixtures';
import { listCrews, saveCrew, deleteCrew } from './storage';
import { buildBackup, parseBackup, restoreBackup } from './backup';
import { computeRunningTab, settleTabRounds } from './runningTab';
import { computeTripCup, createDefaultTripCup, listTrips, formatCupPoints } from './trips';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  get length() {
    return store.size;
  },
});

beforeEach(() => {
  store.clear();
});

describe('Saved Crews storage and backup', () => {
  it('saves, lists, updates, deletes, and roundtrips crews through backup', () => {
    saveCrew({
      id: 'crew-1',
      name: 'Saturday 4',
      members: [
        { name: 'Al', handicap: 6 },
        { name: 'Bo', handicap: 12 },
        { name: 'Cy', index: 14.5 },
        { name: 'Di', handicap: 20 },
      ],
      updatedAt: 1000,
    });
    expect(listCrews()).toHaveLength(1);
    expect(listCrews()[0].name).toBe('Saturday 4');

    const backup = buildBackup([], [], '0.2.0', new Date('2026-07-01T12:00:00Z'), undefined, listCrews());
    const parsed = parseBackup(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.file.crews).toHaveLength(1);

    // Wipe storage and restore
    deleteCrew('crew-1');
    expect(listCrews()).toHaveLength(0);
    const res = restoreBackup(JSON.stringify(backup));
    expect(res.ok).toBe(true);
    expect(listCrews()).toHaveLength(1);
    expect(listCrews()[0].members.map((m) => m.name)).toEqual(['Al', 'Bo', 'Cy', 'Di']);
  });
});

describe('Running Tab unpaid carry-over ledger', () => {
  it('nets unpaid standalone cash IOUs across rounds while skipping paid, trip, and non-cash rounds', () => {
    const hs = holes(9, 4);
    // Round 1 (unpaid): Al wins 2 skins @ $5 -> Bo owes Al $10
    const r1 = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['skins'],
      options: { stakes: { skins: 5 } },
      scores: scoresFrom(hs, {
        a: [3, 3, 4, 4, 4, 4, 4, 4, 4],
        b: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      }),
      status: 'finished',
    });
    r1.id = 'r-1';

    // Round 2 (unpaid): Bo wins 3 skins @ $5 -> Al owes Bo $15
    const r2 = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['skins'],
      options: { stakes: { skins: 5 } },
      scores: scoresFrom(hs, {
        a: [4, 4, 4, 4, 4, 4, 4, 4, 4],
        b: [3, 3, 3, 4, 4, 4, 4, 4, 4],
      }),
      status: 'finished',
    });
    r2.id = 'r-2';

    // Round 3 (drinks round): excluded from cash running tab
    const r3 = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      games: ['skins'],
      options: { stakeMode: 'drinks', stakes: { skins: 2 } },
      scores: scoresFrom(hs, {
        a: [3, 4, 4, 4, 4, 4, 4, 4, 4],
        b: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      }),
      status: 'finished',
    });
    r3.id = 'r-3';

    // Round 4 (trip round): excluded from standalone running tab
    const r4 = {
      ...makeRound({
        holes: hs,
        players: [player('a', 'Al'), player('b', 'Bo')],
        games: ['skins'],
        options: { stakes: { skins: 20 } },
        scores: scoresFrom(hs, {
          a: [3, 4, 4, 4, 4, 4, 4, 4, 4],
          b: [4, 4, 4, 4, 4, 4, 4, 4, 4],
        }),
        status: 'finished',
      }),
      id: 'r-4',
      trip: { id: 'trip-1', name: 'Bandon' },
    };

    const tab = computeRunningTab([r1, r2, r3, r4]);
    expect(tab.roundCount).toBe(2);
    expect(tab.roundIds).toEqual(['r-1', 'r-2']);
    // Net of Bo->Al $10 and Al->Bo $15 is Al pays Bo $5
    expect(tab.transactions).toEqual([{ from: 'Al', to: 'Bo', amount: 5 }]);

    // Marking the tab settled marks both open rounds paid so the tab clears
    const settled = settleTabRounds([r1, r2, r3, r4], tab.roundIds);
    expect(settled).toHaveLength(2);
    const remaining = computeRunningTab([...settled, r3, r4]);
    expect(remaining.transactions).toEqual([]);
  });
});

describe('Multi-Round Ryder Cup Trip Tracker', () => {
  it('auto-scores pure Team A vs Team B matches and merges manual per-round points', () => {
    const hs = holes(9, 4);
    const cup = {
      teamA: 'Team Pine',
      teamB: 'Team Gold',
      rosters: { al: 'A', bo: 'B' } as Record<string, 'A' | 'B'>,
      points: { 'r-manual': { a: 0.5, b: 0.5 } },
    };

    // Round 1: Match Play, Al (Team A) beats Bo (Team B) -> auto 1-0
    const rAuto = {
      ...makeRound({
        holes: hs,
        players: [player('a', 'Al'), player('b', 'Bo')],
        games: ['matchPlay'],
        scores: scoresFrom(hs, {
          a: [3, 3, 3, 3, 3, 4, 4, 4, 4],
          b: [4, 4, 4, 4, 4, 4, 4, 4, 4],
        }),
        status: 'finished',
      }),
      id: 'r-auto',
      trip: { id: 'cup-trip', name: 'Pinehurst', cup },
    };

    // Round 2: Manual halve (0.5 - 0.5)
    const rManual = {
      ...makeRound({
        holes: hs,
        players: [player('a', 'Al'), player('b', 'Bo')],
        games: ['skins'],
        status: 'finished',
      }),
      id: 'r-manual',
      trip: { id: 'cup-trip', name: 'Pinehurst', cup },
    };

    const trip = listTrips([rAuto, rManual])[0];
    expect(trip.cup?.teamA).toBe('Team Pine');

    const standing = computeTripCup(trip);
    expect(standing).not.toBeNull();
    expect(standing!.totalA).toBe(1.5);
    expect(standing!.totalB).toBe(0.5);
    expect(standing!.status).toBe('Team Pine leads 1½–½');
    expect(formatCupPoints(2.5)).toBe('2½');

    const def = createDefaultTripCup(trip);
    expect(Object.keys(def.rosters).sort()).toEqual(['al', 'bo']);
  });
});
