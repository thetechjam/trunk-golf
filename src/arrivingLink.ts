import { sharedFromHash } from './shareLink';
import { liveFromHash } from './liveSync';
import { eventFromHash } from './eventSync';

/**
 * The shape every Trunk link's fragment has had so far: a short word, an
 * equals sign, and something after it — `#r=…`, `#live=CODE`, `#event=CODE`.
 * Loose on purpose. It is not a parser; it is the question "does this look
 * like one of ours?", asked of a link this copy could not read.
 */
const LINK_SHAPE = /^#[a-z]{1,12}=.+/i;

/**
 * True for a fragment that looks like a Trunk link which no reader in this
 * build accepts.
 *
 * The app is precached, and a release waits until it is applied, so the first
 * open after one runs the copy before it. A link of a kind that copy has never
 * heard of (live and event links were both new once) used to be ignored, and
 * the user landed on Home with no idea why. Seeing one of these is the cue to
 * fetch the newer build and try again rather than give up. A fragment that is
 * not link-shaped at all (`#top`, `#`) is nobody's link and stays ignored.
 */
export function unreadableLink(hash: string): boolean {
  if (!LINK_SHAPE.test(hash)) return false;
  return !sharedFromHash(hash) && !liveFromHash(hash) && !eventFromHash(hash);
}

/**
 * Each kind of Trunk link, as the keys its fragment may carry; the first is
 * the one that makes it that kind, wherever it comes in the fragment.
 */
const OUR_KINDS: readonly (readonly string[])[] = [['r'], ['c'], ['l'], ['live', 'edit'], ['event']];

/**
 * True for a fragment that is wholly one of Trunk's own kinds of link — only
 * that kind's keys, in any case — so that when neither this copy nor a newer
 * build reads it, what is wrong is its contents: the link is damaged.
 *
 * Anything else that `unreadableLink` waits on may be a fragment another site
 * put there (`#ref=…`, or one of ours with `&utm=…` added), which before links
 * waited on a newer build was ignored, and still is once there is none.
 */
export function ourLinkKind(hash: string): boolean {
  // `#live` alone is an anchor, not a link with anything in it.
  if (!hash.includes('=')) return false;
  const keys = [...new URLSearchParams(hash.replace(/^#/, '')).keys()].map((k) => k.toLowerCase());
  if (keys.length === 0) return false;
  return OUR_KINDS.some((kind) => keys.includes(kind[0]) && keys.every((k) => kind.includes(k)));
}
