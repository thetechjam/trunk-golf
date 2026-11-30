import { isPageGame, type PageGame } from './site/pages';

/**
 * `/?game=wolf`: the link each rules page's "Start a Wolf game" button
 * follows, which opens New Round with that one game picked (or, for
 * `?game=scramble`, the scramble setup).
 *
 * A query parameter rather than a fragment, because the fragment already
 * belongs to rounds, live rooms and events arriving by link (App.tsx), and
 * those must win: somebody who follows a mate's live link has not asked to
 * set up a Wolf game. The value is the app's own game id — `bbb`, not
 * `bingo-bango-bongo` — and anything the app does not know is ignored.
 */

/** The format named in a `location.search`, or null. */
export function gameFromSearch(search: string): PageGame | null {
  const value = new URLSearchParams(search).get('game');
  return value != null && isPageGame(value) ? value : null;
}

/**
 * The same search without `game`, keeping anything else (a UTM tag on the
 * link, say). '' when nothing is left, so the address bar reads `/`.
 */
export function withoutGame(search: string): string {
  const params = new URLSearchParams(search);
  if (!params.has('game')) return search;
  params.delete('game');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}
