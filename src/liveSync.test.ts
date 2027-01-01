// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import {
  applyRemoteRoom,
  contentSignature,
  fetchLiveRoom,
  pushLiveRoom,
  initialScoreTimestamps,
  liveFromHash,
  liveShareUrl,
  mergeSectionTimestamps,
  stampScoreDiff,
  stampSectionDiff,
  useLiveSync,
  type SectionTimestamps,
} from './liveSync';
import { makeRound, holes, player, scoresFrom } from './games/testFixtures';
import type { Round } from './types';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

describe('liveSync URL and LWW timestamp helpers', () => {
  it('parses spectator and Cart 2 co-score live hashes', () => {
    expect(liveFromHash('#live=ab12cd34')).toEqual({ code: 'AB12CD34' });
    expect(liveFromHash('#live=K7M3P9QX&edit=secret99')).toEqual({
      code: 'K7M3P9QX',
      token: 'secret99',
    });
    expect(liveFromHash('#r=PAYLOAD')).toBeNull();
    expect(liveFromHash('#live=bad!')).toBeNull();
  });

  it('builds spectator and Cart 2 URLs cleanly', () => {
    expect(liveShareUrl('https://trunk.golf/#old', 'k7m3p9qx')).toBe(
      'https://trunk.golf/#live=K7M3P9QX'
    );
    expect(liveShareUrl('https://trunk.golf/', 'K7M3P9QX', 'tok123')).toBe(
      'https://trunk.golf/#live=K7M3P9QX&edit=tok123'
    );
  });

  it('stamps only changed score or pickup cells', () => {
    const hs = holes(9, 4);
    const prev = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      scores: scoresFrom(hs, { a: [4], b: [5] }),
    });
    prev.live = { code: 'ROOM1234', token: 't', scoreTs: initialScoreTimestamps(prev, 1000) };

    const next = {
      ...prev,
      scores: { ...prev.scores, 1: { a: 3, b: 5 }, 2: { a: 4 } },
    };
    const ts = stampScoreDiff(prev, next, 5000);
    expect(ts[1].a).toBe(5000);
    expect(ts[1].b).toBe(1000); // untouched!
    expect(ts[2].a).toBe(5000);
  });

  it('never drops rapid local taps entered while a server push or poll is in flight', () => {
    const hs = holes(9, 4);
    const local = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo'), player('c', 'Cy')],
      scores: { 1: { a: 4, b: 5 } },
      updatedAt: 2000,
    });
    local.live = {
      code: 'ROOM1234',
      token: 'tok',
      scoreTs: { 1: { a: 1000, b: 2000 } },
    };

    // Stale server response from before `b: 5` was tapped, with a newer server clock + Cart 2's `c: 3`
    const remoteRound = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo'), player('c', 'Cy')],
      scores: { 1: { a: 4, c: 3 } },
      updatedAt: 9999,
    });
    const merged = applyRemoteRoom(
      local,
      {
        code: 'ROOM1234',
        version: 2,
        updatedAt: 9999,
        expiresAt: 99999,
        round: remoteRound,
        scoreTs: { 1: { a: 1000, c: 1500 } },
      },
      true
    );

    // Local rapid tap `b: 5` survives AND Cart 2's `c: 3` merges in cleanly!
    expect(merged.scores[1]).toEqual({ a: 4, b: 5, c: 3 });
    expect(merged.live?.token).toBe('tok');
  });

  it('ignores server updatedAt and live metadata in contentSignature', () => {
    const hs = holes(9, 4);
    const r1 = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      scores: { 1: { a: 4 } },
      updatedAt: 1000,
    });
    const r2 = {
      ...r1,
      updatedAt: 99999,
      live: { code: 'ROOM1234', token: 'tok', scoreTs: { 1: { a: 1000 } } },
    };
    expect(contentSignature(r1)).toBe(contentSignature(r2));
  });

  it('merges wolf, junk, bbb, presses, and shots granularly without clobbering side-game edits', () => {
    const hs = holes(9, 4);
    const local = {
      ...makeRound({
        holes: hs,
        players: [player('a', 'Al'), player('b', 'Bo')],
        scores: { 1: { a: 4 } },
        wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'lone' } } },
        junk: { 1: { a: ['greenie'] } },
        bbb: { 1: { bingo: 'a' } },
        presses: [3],
      }),
      shots: { 1: { t1: [0, 1] } },
      updatedAt: 2000,
    };
    local.live = { code: 'ROOM1234', token: 'tok', scoreTs: { 1: { a: 1000 } } };

    const remoteRound = {
      ...makeRound({
        holes: hs,
        players: [player('a', 'Al'), player('b', 'Bo')],
        scores: { 1: { a: 4, b: 5 } },
        wolf: { 2: { wolfPlayerId: 'b', choice: { type: 'blind' } } },
        junk: { 1: { b: ['sandie'] } },
        bbb: { 1: { bango: 'b' } },
        presses: [5],
      }),
      shots: { 1: { t2: [1, 0] } },
      updatedAt: 9000,
    };

    const merged = applyRemoteRoom(local, {
      code: 'ROOM1234',
      version: 2,
      updatedAt: 9000,
      expiresAt: 99999,
      round: remoteRound,
      scoreTs: { 1: { a: 1000, b: 8000 } },
    });

    expect(merged.scores[1]).toEqual({ a: 4, b: 5 });
    expect(merged.wolf).toEqual({
      1: { wolfPlayerId: 'a', choice: { type: 'lone' } },
      2: { wolfPlayerId: 'b', choice: { type: 'blind' } },
    });
    expect(merged.junk?.[1]).toEqual({ a: ['greenie'], b: ['sandie'] });
    expect(merged.bbb?.[1]).toEqual({ bingo: 'a', bango: 'b' });
    expect(merged.presses).toEqual([3, 5]);
    expect(merged.shots?.[1]).toEqual({ t1: [0, 1], t2: [1, 0] });
  });

  it('stamps per-section diffs and resolves native /api/live-room against trunk.golf', async () => {
    const hs = holes(9, 4);
    const r1 = makeRound({ holes: hs, players: [player('a', 'Al'), player('b', 'Bo')] });
    const r2 = {
      ...r1,
      wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'lone' as const } } },
      junk: { 1: { a: ['greenie' as const] } },
      bbb: { 1: { bingo: 'a' } },
    };
    const metaTs = stampSectionDiff(r1, r2, {}, 4000);
    expect(metaTs.wolf?.[1]).toBe(4000);
    expect(metaTs.junk?.[1]?.a).toBe(4000);
    expect(metaTs.bbb?.[1]?.bingo).toBe(4000);

    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url);
      return new Response(null, { status: 204 });
    });
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    const res = await fetchLiveRoom('ROOM1234', 1);
    expect(res).toEqual({ status: 'unchanged' });
    expect(urls).toEqual(['https://trunk.golf/api/live-room/ROOM1234?since=1']);
  });

  it('propagates manual Nassau press removal in applyRemoteRoom without resurrecting it on concurrent score edits', () => {
    const hs = holes(9, 4);
    // Cart 2 still has presses [3, 6] from t=1000 and enters a score for player b at t=3000
    const cart2Local = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      scores: { 1: { a: 4, b: 5 } },
      presses: [3, 6],
      updatedAt: 3000,
    });
    cart2Local.live = {
      code: 'ROOM1234',
      token: 'tok',
      scoreTs: { 1: { a: 1000, b: 3000 } },
    };

    // Remote room reflects Cart 1's removal of press 3 (leaving [6]) stamped at t=2000
    const remoteRound = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      scores: { 1: { a: 4 } },
      presses: [6],
      updatedAt: 2000,
    });

    const syncedCart2 = applyRemoteRoom(
      cart2Local,
      {
        code: 'ROOM1234',
        version: 2,
        updatedAt: 2000,
        expiresAt: 99999,
        round: remoteRound,
        scoreTs: { 1: { a: 1000 } },
        metaTs: { presses: 2000 },
      },
      true,
      { presses: 1000 }
    );

    // Press 3 stays removed AND Cart 2's score for b survives!
    expect(syncedCart2.presses).toEqual([6]);
    expect(syncedCart2.scores[1]).toEqual({ a: 4, b: 5 });

    // Conversely, an older remote snapshot with presses [3, 6] at t=1000 must NOT resurrect
    // a newer local removal (presses: [] at t=4000)
    const cart1Local = { ...cart2Local, presses: [] };
    const afterStaleRemote = applyRemoteRoom(
      cart1Local,
      {
        code: 'ROOM1234',
        version: 3,
        updatedAt: 9999,
        expiresAt: 99999,
        round: { ...remoteRound, presses: [3, 6] },
        scoreTs: { 1: { a: 1000 } },
        metaTs: { presses: 1000 },
      },
      true,
      { presses: 4000 }
    );
    expect(afterStaleRemote.presses).toEqual([]);
  });

  it('merges SectionTimestamps by taking Math.max per hole, key, and section', () => {
    const local: SectionTimestamps = {
      wolf: { 1: 5000, 2: 1000 },
      junk: { 1: { a: 6000, b: 2000 } },
      bbb: { 1: { bingo: 3000 } },
      shots: { 1: { t1: 4000 } },
      presses: 7000,
      status: 2000,
      meta: 1500,
    };
    const remote: SectionTimestamps = {
      wolf: { 1: 3000, 2: 4000, 3: 2500 },
      junk: { 1: { a: 2000, b: 8000 }, 2: { c: 1200 } },
      bbb: { 1: { bingo: 1000, bango: 3500 } },
      shots: { 1: { t1: 2000, t2: 4500 } },
      presses: 5000,
      status: 9000,
      meta: 1000,
    };
    expect(mergeSectionTimestamps(local, remote)).toEqual({
      wolf: { 1: 5000, 2: 4000, 3: 2500 },
      junk: { 1: { a: 6000, b: 8000 }, 2: { c: 1200 } },
      bbb: { 1: { bingo: 3000, bango: 3500 } },
      shots: { 1: { t1: 4000, t2: 4500 } },
      presses: 7000,
      status: 9000,
      meta: 1500,
    });
  });

  it('does not clobber an in-flight local wolf/junk edit while push() or poll() is awaiting response', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const hs = holes(9, 4);
    const baseRound = makeRound({
      holes: hs,
      players: [player('a', 'Al'), player('b', 'Bo')],
      scores: { 1: { a: 4 } },
      wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'partner', partnerId: 'b' } } },
      junk: { 1: { a: ['greenie'] } },
      updatedAt: 1000,
    });
    baseRound.live = {
      code: 'ROOM1234',
      token: 'tok',
      scoreTs: { 1: { a: 1000 } },
    };

    const initialMetaTs: SectionTimestamps = {
      wolf: { 1: 1000 },
      junk: { 1: { a: 1000 } },
    };

    const putBodies: { round: Round; metaTs?: SectionTimestamps }[] = [];
    let resolveFirstPut!: (res: Response) => void;
    let resolvePollGet!: (res: Response) => void;

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'PUT') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          round: Round;
          metaTs?: SectionTimestamps;
        };
        putBodies.push(parsed);
        if (putBodies.length === 1) {
          return new Promise<Response>((resolve) => {
            resolveFirstPut = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              code: 'ROOM1234',
              version: 3,
              updatedAt: Date.now(),
              expiresAt: Date.now() + 60_000,
              round: parsed.round,
              scoreTs: { 1: { a: 1000, b: 9000 } },
              metaTs: parsed.metaTs,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      // GET (poll)
      return new Promise<Response>((resolve) => {
        resolvePollGet = resolve;
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    let currentRound: Round = baseRound;
    const mergedUpdates: Round[] = [];
    const onRemoteMerge = vi.fn((merged: Round) => {
      mergedUpdates.push(merged);
      currentRound = merged;
    });

    const { result, rerender } = renderHook(
      ({ r }: { r: Round }) => useLiveSync(r, onRemoteMerge, 1, initialMetaTs),
      { initialProps: { r: currentRound } }
    );

    // 1. Trigger a push() that stays in-flight
    act(() => {
      result.current.syncNow();
    });
    expect(putBodies).toHaveLength(1);
    // Seeded initialMetaTs was sent on the initial push
    expect(putBodies[0].metaTs).toEqual(initialMetaTs);

    // 2. While PUT #1 is in flight, user edits wolf on hole 1 -> lone and junk[1].a -> ['greenie', 'sandie']
    vi.setSystemTime(20_000);
    currentRound = {
      ...currentRound,
      wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'lone' } } },
      junk: { 1: { a: ['greenie', 'sandie'] } },
      updatedAt: 20_000,
    };
    rerender({ r: currentRound });

    // 3. PUT #1 resolves with an OLDER remote snapshot (wolf: partner @ 1000, junk: ['greenie'] @ 1000, plus Cart 2's score b=5)
    await act(async () => {
      resolveFirstPut(
        new Response(
          JSON.stringify({
            code: 'ROOM1234',
            version: 2,
            updatedAt: 15_000,
            expiresAt: 99_999,
            round: {
              ...baseRound,
              scores: { 1: { a: 4, b: 5 } },
              wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'partner', partnerId: 'b' } } },
              junk: { 1: { a: ['greenie'] } },
            },
            scoreTs: { 1: { a: 1000, b: 9000 } },
            metaTs: { wolf: { 1: 1000 }, junk: { 1: { a: 1000 } } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    // Local wolf & junk edits MUST survive the merge AND be sent on follow-up PUT #2 with t=20_000!
    expect(mergedUpdates.length).toBeGreaterThanOrEqual(1);
    const afterPushMerge = mergedUpdates[mergedUpdates.length - 1];
    expect(afterPushMerge.scores[1]).toEqual({ a: 4, b: 5 });
    expect(afterPushMerge.wolf[1]).toEqual({ wolfPlayerId: 'a', choice: { type: 'lone' } });
    expect(afterPushMerge.junk?.[1]?.a).toEqual(['greenie', 'sandie']);
    expect(putBodies.length).toBeGreaterThanOrEqual(2);
    expect(putBodies[1].metaTs?.wolf?.[1]).toBe(20_000);
    expect(putBodies[1].metaTs?.junk?.[1]?.a).toBe(20_000);

    // Sync React prop to the latest merged round and let any debounce timer settle
    rerender({ r: currentRound });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });

    // 4. Advance past POLL_INTERVAL_MS (5000ms) so poll() starts a GET request
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(resolvePollGet).toBeTypeOf('function');

    // 5. While poll GET is in flight, user edits wolf on hole 1 -> blind and junk[1].a -> ['barkie']
    vi.setSystemTime(35_000);
    currentRound = {
      ...currentRound,
      wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'blind' } } },
      junk: { 1: { a: ['barkie'] } },
      updatedAt: 35_000,
    };
    rerender({ r: currentRound });

    // 6. Poll GET resolves with an older remote snapshot (wolf: lone @ 20_000, junk: ['greenie', 'sandie'] @ 20_000, plus hole 2 score for b)
    await act(async () => {
      resolvePollGet(
        new Response(
          JSON.stringify({
            code: 'ROOM1234',
            version: 4,
            updatedAt: 30_000,
            expiresAt: 99_999,
            round: {
              ...baseRound,
              scores: { 1: { a: 4, b: 5 }, 2: { b: 3 } },
              wolf: { 1: { wolfPlayerId: 'a', choice: { type: 'lone' } } },
              junk: { 1: { a: ['greenie', 'sandie'] } },
            },
            scoreTs: { 1: { a: 1000, b: 9000 }, 2: { b: 28_000 } },
            metaTs: { wolf: { 1: 20_000 }, junk: { 1: { a: 20_000 } } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
      await vi.advanceTimersByTimeAsync(0);
    });

    // Local in-flight poll edits MUST survive while Cart 2's hole 2 score merges in!
    const afterPollMerge = mergedUpdates[mergedUpdates.length - 1];
    expect(afterPollMerge.scores[2]).toEqual({ b: 3 });
    expect(afterPollMerge.wolf[1]).toEqual({ wolfPlayerId: 'a', choice: { type: 'blind' } });
    expect(afterPollMerge.junk?.[1]?.a).toEqual(['barkie']);
  });
});

it.each([[400, 'invalid'], [413, 'invalid'], [415, 'invalid'], [403, 'unauthorized'], [404, 'expired'],
  [200, 'invalid'], [503, 'offline']] as const)('classifies GET and PUT %s', async (status, outcome) => {
  vi.stubGlobal('fetch', async () => new Response('html', { status }));
  expect((await fetchLiveRoom('ROOM1234')).status).toBe(outcome);
  expect((await pushLiveRoom({ ...makeRound(), live: { code: 'ROOM1234', token: 't' } })).status).toBe(outcome);
});

it.each([403, 413])('stops retrying a permanent %i and ignores visibility changes', async (status) => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetch);
  const merge = vi.fn();
  const round = { ...makeRound(), live: { code: 'ROOM1234', token: 'token' } };
  const { result } = renderHook(() => useLiveSync(round, merge));
  await act(async () => result.current.syncNow());
  await act(async () => {
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(merge).not.toHaveBeenCalled();
});
