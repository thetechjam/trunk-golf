import { describe, it, expect } from 'vitest';
import { liveFromHash, liveShareUrl, stampScoreDiff, initialScoreTimestamps } from './liveSync';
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
});
