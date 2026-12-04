import { describe, it, expect } from 'vitest';
import { unreadableLink } from './arrivingLink';
import { encodeRound } from './shareLink';
import { makeRound } from './games/testFixtures';

/**
 * Which fragments send the app off to fetch a newer build.
 *
 * Get this wrong one way and a link the app could open waits on an update
 * first; the other way, and a link from a newer Trunk lands on Home with no
 * word about why, which is the bug this exists for.
 */
describe('a link this copy cannot read', () => {
  it('is not any link this copy already opens', async () => {
    const payload = await encodeRound(makeRound());
    expect(unreadableLink(`#r=${payload}`)).toBe(false);
    expect(unreadableLink(`#c=${payload}`)).toBe(false);
    expect(unreadableLink(`#l=${payload}`)).toBe(false);
    expect(unreadableLink('#live=ABCDEF')).toBe(false);
    expect(unreadableLink('#live=ABCDEF&edit=tok')).toBe(false);
    // Event codes are six to twelve letters and digits (EVENT_CODE_RE).
    expect(unreadableLink('#event=ABCD2345')).toBe(false);
  });

  it('is a kind of link this copy has never heard of', () => {
    expect(unreadableLink('#zzz=ABC')).toBe(true);
  });

  it('is a known kind whose contents this copy refuses', () => {
    // Too short for a live code today; a later build might issue them.
    expect(unreadableLink('#live=AB')).toBe(true);
  });

  it('is not a fragment that is nobody’s link', () => {
    expect(unreadableLink('')).toBe(false);
    expect(unreadableLink('#')).toBe(false);
    expect(unreadableLink('#top')).toBe(false);
  });
});
