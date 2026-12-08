/** What a fragment turned out to be carrying. */
export interface SharedThing {
  kind: 'round' | 'course' | 'league';
  payload: string;
}

export const SHARE_KEY = 'r';
export const COURSE_KEY = 'c';
export const LEAGUE_KEY = 'l';

/**
 * The shortest payload any reader could accept. Every payload is deflated
 * JSON in base32 (`toPayload`), and the smallest object a reader takes holds
 * a format number and at least one field more; `{"v":1}` alone already comes
 * to 15 characters.
 */
const PAYLOAD_SHAPE = /^[A-Z2-7]{16,}$/i;

/**
 * What a URL's fragment is carrying, or null when it is carrying nothing of
 * ours. An unknown key is not ours: the app has other uses for a fragment,
 * and guessing at one would open a stranger's link as a round.
 *
 * Anything after an `&` is not part of the payload, which never contains
 * one: a messenger adding `&utm_source=…` to a round link must not stop it
 * opening, as it never stopped a live or event link. But only after a value
 * shaped like a payload: `#r=1&tab=2` is somebody else's fragment that starts
 * with `r=`, and is left alone as it was before.
 */
export function sharedFromHash(hash: string): SharedThing | null {
  const match = /^#?([rcl])=([^&]+)(&.*)?$/i.exec(hash.trim());
  if (!match) return null;
  if (match[3] && !PAYLOAD_SHAPE.test(match[2])) return null;
  const k = match[1].toLowerCase();
  const kind = k === 'c' ? 'course' : k === 'l' ? 'league' : 'round';
  return { kind, payload: match[2] };
}
