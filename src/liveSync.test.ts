import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  applyRemoteRoom,
  contentSignature,
  fetchLiveRoom,
  initialScoreTimestamps,
  liveFromHash,
  liveShareUrl,
  stampScoreDiff,
  stampSectionDiff,
} from './liveSync';
import { makeRound, holes, player, scoresFrom } from './games/testFixtures';

afterEach(() => {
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
});
