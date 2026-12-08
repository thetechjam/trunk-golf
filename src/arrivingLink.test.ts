import { describe, it, expect } from 'vitest';
import { ourLinkKind, unreadableLink } from './arrivingLink';
import { encodeRound, sharedFromHash } from './shareLink';
import { liveFromHash } from './liveSync';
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
    // In capitals, as a QR reader or a retyped link can leave it.
    expect(unreadableLink('#EVENT=ABCD2345')).toBe(false);
    expect(unreadableLink('#Event=abcd2345')).toBe(false);
    expect(unreadableLink('#Live=ABCDEF')).toBe(false);
    expect(unreadableLink('#LIVE=ABCDEF&Edit=tok')).toBe(false);
  });

  it('is not one of ours with another site’s keys after it', async () => {
    const payload = await encodeRound(makeRound());
    expect(unreadableLink(`#r=${payload}&utm_source=chat`)).toBe(false);
    expect(unreadableLink(`#r=${payload}&`)).toBe(false);
    expect(sharedFromHash(`#c=${payload}&fbclid=x`)).toEqual({ kind: 'course', payload });
  });

  it('is not someone else’s fragment that starts with r=, c= or l=', () => {
    // Only a payload that could be ours makes what follows an `&` an add-on.
    expect(sharedFromHash('#r=1&x=y')).toBeNull();
    expect(sharedFromHash('#r=x&utm_source=chat')).toBeNull();
    expect(sharedFromHash('#c=abc&tab=2')).toBeNull();
    expect(sharedFromHash('#l=en&ref=home')).toBeNull();
    expect(unreadableLink('#r=1&x=y')).toBe(true);
    expect(ourLinkKind('#r=1&x=y')).toBe(false);
  });

  it('keeps a live link’s edit token whatever case its key is in', () => {
    expect(liveFromHash('#live=ABCDEF&Edit=Tok9')).toEqual({ code: 'ABCDEF', token: 'Tok9' });
    expect(liveFromHash('#Live=abcdef')).toEqual({ code: 'ABCDEF' });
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

/**
 * Which unreadable fragments are wholly one of Trunk's own kinds of link, and
 * so damaged when no newer build reads them either. Anything else may be some
 * other site's fragment, and lands on Home as it did before links waited.
 */
describe('one of Trunk’s own kinds of link', () => {
  it('is each kind, with only its own keys, in any case', () => {
    expect(ourLinkKind('#r=x')).toBe(true);
    expect(ourLinkKind('#C=x')).toBe(true);
    expect(ourLinkKind('#l=x')).toBe(true);
    expect(ourLinkKind('#live=AB')).toBe(true);
    expect(ourLinkKind('#live=AB&edit=tok')).toBe(true);
    expect(ourLinkKind('#LIVE=AB&EDIT=tok')).toBe(true);
    expect(ourLinkKind('#event=x')).toBe(true);
    // Its own key need not come first.
    expect(ourLinkKind('#edit=tok&live=AB')).toBe(true);
  });

  it('is not an anchor with no value', () => {
    expect(ourLinkKind('#live')).toBe(false);
    expect(ourLinkKind('#event')).toBe(false);
    expect(ourLinkKind('#r')).toBe(false);
  });

  it('is not a key Trunk has never used', () => {
    expect(ourLinkKind('#ref=x')).toBe(false);
    expect(ourLinkKind('#zzz=ABC')).toBe(false);
    expect(ourLinkKind('')).toBe(false);
    expect(ourLinkKind('#')).toBe(false);
  });

  it('is not one of ours with another site’s keys added', () => {
    expect(ourLinkKind('#r=x&utm_source=chat')).toBe(false);
    expect(ourLinkKind('#live=AB&ref=x')).toBe(false);
    // A key of one kind does not belong to another.
    expect(ourLinkKind('#r=x&edit=tok')).toBe(false);
    expect(ourLinkKind('#edit=tok')).toBe(false);
  });
});
