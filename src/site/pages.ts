import type { GameType } from '../types';

/**
 * The public pages beside the app: one rules page per format, the index of
 * them, and the settle-up calculator.
 *
 * This is the one map from a format to its address. The pages, the sitemap,
 * the app's `?game=` deep link and the tests all read it, so a page cannot be
 * linked under one slug and published under another. A game added to the
 * registry fails `site.test.ts` until it has an entry here — which is the
 * point: a game the app plays and the site does not explain is a page
 * somebody searched for and did not find.
 *
 * Scramble is here though it is not a registry game: it is a format people
 * search for by name, and the app sets it up on its own screen. Golf League is
 * not, deliberately. It is one league's house rules, not a format anybody
 * else plays, and a page claiming to explain "golf league" would be wrong for
 * every other league.
 */

/** What a page can deep-link into: a registry game, or the scramble setup. */
export type PageGame = GameType | 'scramble';

export interface GamePage {
  slug: string;
  id: PageGame;
}

/** In the order the index lists them: the common money games first. */
export const GAME_PAGES: readonly GamePage[] = [
  { slug: 'nassau', id: 'nassau' },
  { slug: 'skins', id: 'skins' },
  { slug: 'wolf', id: 'wolf' },
  { slug: 'match-play', id: 'matchPlay' },
  { slug: 'stroke-play', id: 'strokePlay' },
  { slug: 'stableford', id: 'stableford' },
  { slug: 'vegas', id: 'vegas' },
  { slug: 'quota', id: 'quota' },
  { slug: 'junk', id: 'junk' },
  { slug: 'nine-point', id: 'nines' },
  { slug: 'sixes', id: 'sixes' },
  { slug: 'bingo-bango-bongo', id: 'bbb' },
  { slug: 'scramble', id: 'scramble' },
];

export type GuideId =
  | 'shamble'
  | 'bestBallVsScramble'
  | 'strokeVsMatch'
  | 'threePlayers'
  | 'banker';

export interface GuidePage {
  slug: string;
  id: GuideId;
}

export const GUIDE_PAGES: readonly GuidePage[] = [
  { slug: 'shamble', id: 'shamble' },
  { slug: 'best-ball-vs-scramble', id: 'bestBallVsScramble' },
  { slug: 'stroke-play-vs-match-play', id: 'strokeVsMatch' },
  { slug: 'golf-games-for-3-players', id: 'threePlayers' },
  { slug: 'banker', id: 'banker' },
];

export const SITE_ORIGIN = 'https://trunk.golf';

/** `/games/wolf/` — always with the trailing slash, which is the canonical form. */
export const gamePath = (slug: string): string => `/games/${slug}/`;

export const GAMES_INDEX_PATH = '/games/';
export const CALCULATOR_PATH = '/calculator/';

/** The page for a format, by its app id. */
export function pageFor(id: PageGame): GamePage | undefined {
  return GAME_PAGES.find((p) => p.id === id);
}

/** The page for a format guide, by its guide id. */
export function guideFor(id: GuideId): GuidePage | undefined {
  return GUIDE_PAGES.find((g) => g.id === id);
}

/** Whether `value` names something the app's `?game=` link can open. */
export function isPageGame(value: string): value is PageGame {
  return GAME_PAGES.some((p) => p.id === value);
}

/**
 * The app, opened on New Round with this format picked. The id is the app's
 * own (`bbb`, `strokePlay`), not the slug: the slug is for people and search
 * engines, the id is what the app reads.
 */
export const deepLink = (id: PageGame): string => `/?game=${encodeURIComponent(id)}`;

/** Every page the site build publishes, as paths, in sitemap order. */
export function sitePaths(): string[] {
  return [
    '/',
    '/welcome/',
    GAMES_INDEX_PATH,
    ...GAME_PAGES.map((p) => gamePath(p.slug)),
    ...GUIDE_PAGES.map((g) => gamePath(g.slug)),
    CALCULATOR_PATH,
    '/privacy.html',
  ];
}

/** The sitemap, absolute URLs only, as the protocol requires. */
export function sitemapXml(): string {
  const urls = sitePaths()
    .map((p) => `  <url><loc>${SITE_ORIGIN}${p}</loc></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
