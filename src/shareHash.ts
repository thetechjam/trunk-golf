/** What a fragment turned out to be carrying. */
export interface SharedThing {
  kind: 'round' | 'course' | 'league';
  payload: string;
}

/**
 * What a URL's fragment is carrying, or null when it is carrying nothing of
 * ours. An unknown key is not ours: the app has other uses for a fragment,
 * and guessing at one would open a stranger's link as a round.
 */
export function sharedFromHash(hash: string): SharedThing | null {
  const match = /^#?([rcl])=([^&]+)$/i.exec(hash.trim());
  if (!match) return null;
  const k = match[1].toLowerCase();
  const kind = k === 'c' ? 'course' : k === 'l' ? 'league' : 'round';
  return { kind, payload: match[2] };
}
