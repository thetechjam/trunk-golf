import { describe, it, expect } from 'vitest';
import {
  applyRemoteRoom,
  contentSignature,
  initialScoreTimestamps,
  liveFromHash,
  liveShareUrl,
  stampScoreDiff,
} from './liveSync';
import { makeRound, holes, player, scoresFrom } from './games/testFixtures';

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
});
