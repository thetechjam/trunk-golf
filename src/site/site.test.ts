import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAMES, activeResults } from '../games';
import { GAME_RULES, SCRAMBLE_RULES } from '../games/rules';
import { computeSettlement, formatMoney, formatSignedMoney } from '../games/settlement';
import { DEFAULT_OPTIONS, type Round } from '../types';
import { CHANNEL_URL } from '../videos';
import { webpSize } from '../testWebp';
import { isScramble } from '../games/scramble';
import { vegasReady } from '../games/vegas';
import { computeMatchPlay } from '../games/matchPlay';
import { computeNassau, nassauSegments } from '../games/nassau';
import * as build from './build';
import { EXAMPLES } from './examples';
import { COPY } from './content';
import {
  BANKER_EXAMPLE_HOLES,
  BANKER_PLAYERS,
  GUIDES,
  SHAMBLE_EXAMPLE_HOLES,
  THREE_PLAYER_RECOMMENDED_GAMES,
  bankerHoleNets,
} from './guides';
import {
  CALCULATOR_PATH,
  GAMES_INDEX_PATH,
  GAME_PAGES,
  GUIDE_PAGES,
  SITE_ORIGIN,
  deepLink,
  gamePath,
  isPageGame,
  sitePaths,
  sitemapXml,
  type GuideId,
  type PageGame,
} from './pages';
import {
  SIDE_CALC_GAMES,
  SIDE_CALC_SCRIPT_SRC,
  VIDEO_FRAME_ORIGIN,
  fillCalculatorHtml,
  formatOf,
  renderSite,
  rulesParagraphs,
  videoEmbedUrl,
  videoPosterDoc,
  videoWatchUrl,
} from './render';
import { parseAmount } from './calculator';

/**
 * The rules pages, the games index and the sitemap, as the build writes
 * them (vite.config.ts writes exactly `renderSite()`). Plain string checks:
 * the pages are strings, and what matters about them — one h1, the right
 * canonical address, no script, links that land, numbers the engine agrees
 * with — can be read straight off the text.
 */

const root = resolve(__dirname, '..', '..');
const site = renderSite();
const pages = [...site.entries()];
const calculatorHtml = fillCalculatorHtml(readFileSync(resolve(root, 'calculator', 'index.html'), 'utf8'));
/** Every page the site publishes beside the app, the calculator included. */
const allPages: [string, string][] = [...pages, [CALCULATOR_PATH, calculatorHtml]];

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&middot;/g, '·')
    .replace(/&amp;/g, '&');

/** The page as a reader sees it: no tags, entities decoded, whitespace folded. */
const textOf = (html: string) =>
  decode(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();

const meta = (html: string, attr: 'property' | 'name', key: string) =>
  decode(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(html)?.[1] ?? '');
const titleOf = (html: string) => decode(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map((m) => decode(m[1]));
const pageOf = (id: PageGame) => site.get(gamePath(GAME_PAGES.find((p) => p.id === id)!.slug))!;

/** The video a page at this path carries, if any: only a rules page can. */
const videoAt = (path: string) => {
  const p = GAME_PAGES.find((g) => gamePath(g.slug) === path);
  return p ? COPY[p.id].video : undefined;
};

/** One tag's attributes as a map, values as written (still escaped). */
const attrsOf = (tag: string): Record<string, string> =>
  Object.fromEntries(
    [...tag.matchAll(/\s([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)].map(([, k, v]) => [k.toLowerCase(), v ?? ''])
  );

/** The same game result the page shows: as the app titles it. */
const resultOf = (id: PageGame) => activeResults(EXAMPLES[id].round)[0];

describe('the slug map', () => {
  it('gives every registry game a page, and nothing else but the scramble', () => {
    // A game added to the registry fails here until it has a page.
    const ids = GAME_PAGES.map((p) => p.id);
    expect([...ids].sort()).toEqual([...GAMES.map((g) => g.id), 'scramble'].sort());
  });

  it('uses the agreed slugs, unique and URL-safe', () => {
    const slugs = GAME_PAGES.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect([...slugs].sort()).toEqual(
      [
        'stroke-play', 'match-play', 'skins', 'stableford', 'wolf', 'vegas', 'quota',
        'junk', 'nassau', 'nine-point', 'sixes', 'bingo-bango-bongo', 'scramble',
      ].sort()
    );
  });

  it('has no page for Golf League, which is one league’s house rules', () => {
    expect(GAME_PAGES.some((p) => /league/.test(p.slug))).toBe(false);
  });

  it('keeps guide page slugs unique, URL-safe, disjoint from game pages and out of deep links', () => {
    const guideSlugs = GUIDE_PAGES.map((g) => g.slug);
    const gameSlugs = new Set(GAME_PAGES.map((p) => p.slug));
    expect(new Set(guideSlugs).size).toBe(guideSlugs.length);
    for (const s of guideSlugs) {
      expect(s).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(gameSlugs.has(s)).toBe(false);
    }
    expect([...guideSlugs].sort()).toEqual([
      'banker',
      'best-ball-vs-scramble',
      'golf-games-for-3-players',
      'shamble',
      'stroke-play-vs-match-play',
    ]);
    for (const bad of [
      'shamble',
      'bestBallVsScramble',
      'best-ball-vs-scramble',
      'strokeVsMatch',
      'stroke-play-vs-match-play',
      'threePlayers',
      'golf-games-for-3-players',
      'banker',
    ]) {
      expect(isPageGame(bad), bad).toBe(false);
    }
  });
});

describe('every generated page', () => {
  it('is generated for the index, each format and each format guide', () => {
    expect([...site.keys()].sort()).toEqual(
      [
        GAMES_INDEX_PATH,
        ...GAME_PAGES.map((p) => gamePath(p.slug)),
        ...GUIDE_PAGES.map((g) => gamePath(g.slug)),
      ].sort()
    );
  });

  it.each(allPages)('%s has one h1, lang, a canonical and the unfurl tags', (path, html) => {
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain('<html lang="en">');
    expect(html.match(/<h1\b/g)?.length).toBe(1);
    const url = `${SITE_ORIGIN}${path}`;
    expect(path.endsWith('/')).toBe(true);
    expect(html).toContain(`<link rel="canonical" href="${url}">`);
    expect(meta(html, 'property', 'og:url')).toBe(url);
    expect(meta(html, 'property', 'og:title')).toBe(titleOf(html));
    expect(meta(html, 'name', 'twitter:title')).toBe(titleOf(html));
    expect(meta(html, 'property', 'og:description')).toBe(meta(html, 'name', 'description'));
    expect(meta(html, 'property', 'og:image')).toBe(`${SITE_ORIGIN}/og.png`);
    expect(meta(html, 'name', 'twitter:image')).toBe(`${SITE_ORIGIN}/og.png`);
    expect(meta(html, 'name', 'twitter:card')).toBe('summary_large_image');
    expect(html).not.toMatch(/noindex/i);
  });

  it('has a title and description of its own, of a length a search result shows', () => {
    const titles = allPages.map(([, h]) => titleOf(h));
    const descriptions = allPages.map(([, h]) => meta(h, 'name', 'description'));
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const t of titles) {
      expect(t.length, t).toBeGreaterThanOrEqual(25);
      expect(t.length, t).toBeLessThanOrEqual(70);
      expect(t, t).toMatch(/ — Trunk$/);
    }
    for (const d of descriptions) {
      expect(d.length, d).toBeGreaterThanOrEqual(70);
      expect(d.length, d).toBeLessThanOrEqual(160);
    }
  });

  const EXPECTED_SIDE_CALC_PATHS = new Set(['/games/nassau/', '/games/wolf/']);

  it('enables the side-game calculator on exactly Nassau and Wolf', () => {
    expect(
      GAME_PAGES.filter((p) => SIDE_CALC_GAMES.has(p.id))
        .map((p) => gamePath(p.slug))
        .sort()
    ).toEqual([...EXPECTED_SIDE_CALC_PATHS].sort());
  });

  it.each(pages)('%s carries no inline scripts, and only calculator-enabled game pages carry the module script', (path, html) => {
    // The CSP is script-src 'self'; no inline scripts, no event handlers, no javascript: URLs.
    expect(html).not.toMatch(/\son\w+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/application\/ld\+json/);

    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    if (EXPECTED_SIDE_CALC_PATHS.has(path)) {
      expect(scripts).toHaveLength(1);
      const attrs = attrsOf(`<script${scripts[0][1]}>`);
      expect(attrs.type).toBe('module');
      expect(decode(attrs.src)).toBe(SIDE_CALC_SCRIPT_SRC);
      expect(decode(attrs.src)).toMatch(/^\/(?!\/)/);
      expect(scripts[0][2].trim()).toBe('');
      expect(html).toContain('id="side-calc-fallback"');
    } else {
      expect(scripts).toEqual([]);
      expect(html).not.toMatch(/<script/i);
    }
  });

  it.each(allPages)('%s loads nothing from another origin', (path, html) => {
    const external = (u: string) => /^(?:[a-z][\w+.-]*:|\/\/)/i.test(u) && !u.startsWith('data:');
    const loads = [
      ...[...html.matchAll(/\s(?:src|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]),
      ...[...html.matchAll(/<link\b(?![^>]*rel="canonical")[^>]*\shref="([^"]*)"/gi)].map((m) => m[1]),
      ...[...html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]),
    ];
    expect(loads.length).toBeGreaterThan(0);
    expect(loads.filter(external)).toEqual([]);
    expect(html).not.toMatch(/<(?:object|embed|video|audio)\b/i);
    // A frame only where the page's copy has a video, and then exactly one:
    // its poster is from this site and nothing else loads before a tap (see
    // 'a rules page with a video' below).
    expect(html.match(/<iframe\b/gi)?.length ?? 0).toBe(videoAt(path) ? 1 : 0);
  });

  it.each(allPages)('%s links only to pages that exist', (path, html) => {
    const known = new Set([...site.keys(), '/', '/welcome/', CALCULATOR_PATH, '/privacy.html']);
    const video = videoAt(path);
    // The only other sites: the source, Trunk's channel, and this page's video.
    const outside = new Set([CHANNEL_URL, ...(video ? [videoWatchUrl(video.id)] : [])]);
    const bad = hrefs(html)
      .filter((h) => !/^https:\/\/github\.com\/thetechjam\/trunk-golf$/.test(h))
      .filter((h) => !outside.has(h))
      .filter((h) => {
        const game = /^\/\?game=([^&#]+)$/.exec(h);
        if (game) return !isPageGame(decodeURIComponent(game[1]));
        return !known.has(h);
      });
    expect(bad).toEqual([]);
  });

  it.each(allPages)('%s opens other sites with rel="noopener"', (_, html) => {
    const outbound = [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => m[1]).filter((a) => /href="https?:/.test(a));
    expect(outbound.filter((a) => !/rel="[^"]*\bnoopener\b/.test(a))).toEqual([]);
  });

  it.each(allPages)('%s has a header to the app and the rules, and the welcome page’s footer', (_, html) => {
    const header = /<header class="site-head">[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
    expect(header).toContain('href="/"');
    expect(header).toContain('href="/games/"');
    const footer = /<footer class="site-foot">[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
    expect(footer).toContain('Scored with Trunk &middot; trunk.golf');
    expect(footer).toContain('href="/privacy.html"');
    expect(footer).toContain(`<a href="${CHANNEL_URL}" rel="noopener">YouTube</a>`);
    // No course data on these pages, so no course-data credit.
    expect(html).not.toMatch(/OpenStreetMap|OpenGolfAPI/);
  });

  it.each(allPages)('%s gives every table a caption and scoped headers', (_, html) => {
    for (const [table] of html.matchAll(/<table\b[\s\S]*?<\/table>/g)) {
      expect(table).toMatch(/<caption>[^<]+<\/caption>/);
      const ths = [...table.matchAll(/<th\b([^>]*)>/g)].map((m) => m[1]);
      expect(ths.length).toBeGreaterThan(0);
      expect(ths.filter((a) => !/scope="(?:col|row)"/.test(a))).toEqual([]);
    }
  });

  it.each(allPages)('%s keeps to the brand’s words', (_, html) => {
    const text = textOf(html);
    expect(text).not.toMatch(/\bsimply\b|\bseamless/i);
    // In the source, not the folded text, where "Open Trunk" and the next
    // heading's "Golf side games" would run together into the retired name.
    expect(html).not.toMatch(/Trunk Golf/);
    // The bet keeps its name in lower case; "Press 3–9" is a bet's label
    // from the engine, and a capital at a sentence start is a capital.
    expect(text.match(/(?<![.?!:] |^)\bPress(?!\s\d)/g) ?? []).toEqual([]);
  });
});

describe('each rules page', () => {
  it.each(GAME_PAGES.map((p) => [p.slug, p] as const))('%s says how to play it and starts that game', (_, p) => {
    const html = site.get(gamePath(p.slug))!;
    const text = textOf(html);
    const copy = COPY[p.id];
    expect(html).toContain(`<h1>${(copy.h1 ?? `How to play ${copy.name} in golf`).replace(/&/g, '&amp;')}</h1>`);

    // The rules are the app's own words, every one of them.
    const rules = p.id === 'scramble' ? SCRAMBLE_RULES : GAME_RULES[p.id];
    expect(text).toContain(rules);
    expect(rulesParagraphs(rules).join(' ')).toBe(rules);

    // The registry's blurb (or page-only lede override) and player count.
    if (p.id !== 'scramble') {
      const g = GAMES.find((m) => m.id === p.id)!;
      expect(text).toContain(copy.lede ?? g.blurb);
      expect(text).toContain(g.maxPlayers === g.minPlayers ? `Exactly ${g.minPlayers}` : `${g.minPlayers} or more`);
    }

    // The call to action deep-links into the app with this game's id.
    const label = p.id === 'scramble' ? 'Start a scramble' : `Start a ${GAMES.find((g) => g.id === p.id)!.label} game`;
    const cta = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].filter(([, , l]) => decode(l) === label);
    expect(cta.length).toBeGreaterThan(0);
    for (const [, href] of cta) expect(href).toBe(deepLink(p.id));

    // Questions, and two to four of them.
    expect(copy.faq.length).toBeGreaterThanOrEqual(2);
    expect(copy.faq.length).toBeLessThanOrEqual(4);
    for (const q of copy.faq) expect(text).toContain(q.q);

    // Two or three related games, each linked, none of them this one.
    expect(copy.related.length).toBeGreaterThanOrEqual(2);
    expect(copy.related.length).toBeLessThanOrEqual(3);
    expect(copy.related).not.toContain(p.id);
    for (const id of copy.related) {
      expect(hrefs(html)).toContain(gamePath(GAME_PAGES.find((x) => x.id === id)!.slug));
    }
  });

  it('names Wolf’s default multipliers as the app’s defaults', () => {
    // The rules text (shown in the app too) quotes them; they are settings.
    expect(GAME_RULES.wolf).toContain(`"lone wolf" wins ${DEFAULT_OPTIONS.loneWolfMultiplier} points`);
    expect(GAME_RULES.wolf).toContain(`wins ${DEFAULT_OPTIONS.blindWolfMultiplier} (`);
    expect(COPY.wolf.faq.map((q) => q.a).join(' ')).toContain(
      `a lone wolf wins ${DEFAULT_OPTIONS.loneWolfMultiplier} points and a blind wolf ${DEFAULT_OPTIONS.blindWolfMultiplier}`
    );
  });

  it('uses page-only lede overrides on Stableford and Nassau without changing the index or registry blurbs', () => {
    const ledeOf = (html: string) => decode(/<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '');
    const indexText = textOf(site.get(GAMES_INDEX_PATH)!);

    const stablefordHtml = pageOf('stableford');
    const stablefordLede = ledeOf(stablefordHtml);
    expect(COPY.stableford.lede).toBeTruthy();
    expect(stablefordLede).toBe(COPY.stableford.lede);
    expect(stablefordLede).toContain('often misspelled Stapleford');
    expect(textOf(stablefordHtml).match(/Stapleford/g)).toHaveLength(1);
    expect(stablefordLede).not.toContain('—');
    const stablefordGame = GAMES.find((g) => g.id === 'stableford')!;
    expect(indexText).toContain(stablefordGame.blurb);

    const nassauHtml = pageOf('nassau');
    const nassauLede = ledeOf(nassauHtml);
    expect(COPY.nassau.lede).toBeTruthy();
    expect(nassauLede).toBe(COPY.nassau.lede);
    expect(nassauLede).toContain('front nine');
    expect(nassauLede).toContain('back nine');
    expect(nassauLede).toContain('overall 18');
    expect(nassauLede).not.toContain('—');
    const nassauGame = GAMES.find((g) => g.id === 'nassau')!;
    expect(indexText).toContain(nassauGame.blurb);

    const pagesWithText = (needle: string) =>
      [...site.entries()].filter(([, html]) => textOf(html).includes(needle)).map(([path]) => path);
    expect(pagesWithText(COPY.stableford.lede!)).toEqual(['/games/stableford/']);
    expect(pagesWithText(COPY.nassau.lede!)).toEqual(['/games/nassau/']);

    for (const p of GAME_PAGES) {
      if (p.id === 'stableford' || p.id === 'nassau') continue;
      expect(COPY[p.id].lede, p.id).toBeUndefined();
      expect(ledeOf(pageOf(p.id)), p.id).toBe(formatOf(p.id).blurb);
    }
  });
});

describe('a rules page with a video', () => {
  const withVideo = GAME_PAGES.filter((p) => COPY[p.id].video);
  const cases = withVideo.map((p) => [p.slug, p.id] as const);
  const frameOf = (html: string) => attrsOf(/<iframe\b[^>]*>/.exec(html)![0]);

  it('is Wolf’s, and only Wolf’s, today', () => {
    // Adding a video to another page is a decision; it should fail here first.
    expect(withVideo.map((p) => p.id)).toEqual(['wolf']);
  });

  it.each(cases)('%s frames no address until a tap, and lets only the player have its features', (_, id) => {
    const frame = frameOf(pageOf(id));
    // A src would make the browser contact YouTube as the page loads.
    expect(frame).not.toHaveProperty('src');
    expect(frame.srcdoc).toBeTruthy();
    expect(frame.title).toBeTruthy();
    expect(frame.loading).toBe('lazy');
    const allow = decode(frame.allow).split(';').map((e) => e.trim().split(/\s+/));
    expect(allow.length).toBeGreaterThan(0);
    for (const [feature, ...origins] of allow) expect(origins, feature).toEqual([VIDEO_FRAME_ORIGIN]);
  });

  it.each(cases)('%s shows a poster from this site, and a link to the player around it', (_, id) => {
    const video = COPY[id].video!;
    const doc = decode(frameOf(pageOf(id)).srcdoc);
    expect(doc).toBe(videoPosterDoc(video));
    expect(doc).not.toMatch(/<script/i);
    expect(doc).not.toMatch(/\son\w+\s*=/i);
    expect(doc).not.toMatch(/javascript:/i);
    const links = doc.match(/<a\b[^>]*>/g) ?? [];
    expect(links).toHaveLength(1);
    expect(decode(attrsOf(links[0]).href)).toBe(videoEmbedUrl(video.id));
    const srcs = [...doc.matchAll(/\ssrc="([^"]*)"/g)].map((m) => decode(m[1]));
    expect(srcs.length).toBeGreaterThan(0);
    for (const src of srcs) {
      expect(src).toMatch(/^\/(?!\/)/);
      const file = resolve(root, 'public', `.${src}`);
      expect(existsSync(file) && statSync(file).isFile(), src).toBe(true);
      expect(webpSize(readFileSync(file), src), src).toEqual([video.poster.width, video.poster.height]);
    }
  });

  it.each(cases)('%s names YouTube only in the frame, the caption and the footer, and loads nothing from it', (_, id) => {
    const html = pageOf(id);
    const frame = frameOf(html);
    const rest = html
      .replace(`srcdoc="${frame.srcdoc}"`, '')
      .replace(`allow="${frame.allow}"`, '')
      .replace(/<figcaption>[\s\S]*?<\/figcaption>/, '')
      .replace(`<a href="${CHANNEL_URL}" rel="noopener">YouTube</a>`, '');
    expect(rest).not.toMatch(/youtube/i);
    for (const doc of [html, decode(frame.srcdoc)]) {
      const loads = [
        ...[...doc.matchAll(/\s(?:src|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]),
        ...[...doc.matchAll(/<link\b[^>]*\shref="([^"]*)"/gi)].map((m) => m[1]),
        ...[...doc.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]),
      ];
      expect(loads.filter((u) => /youtube/i.test(u))).toEqual([]);
    }
  });

  it.each(cases)('%s says nothing loads before play, and links the video on YouTube', (_, id) => {
    const video = COPY[id].video!;
    const caption = /<figcaption>([\s\S]*?)<\/figcaption>/.exec(pageOf(id))![1];
    expect(textOf(caption)).toContain(video.caption);
    expect(textOf(caption)).toContain('Nothing loads from YouTube until you tap play.');
    expect(caption).toContain(`<a href="${videoWatchUrl(video.id)}" rel="noopener">`);
  });

  it.each(cases)('%s sits in the rules section, after the rules', (_, id) => {
    const html = pageOf(id);
    const section = /<section aria-labelledby="rules">[\s\S]*?<\/section>/.exec(html)![0];
    expect(html.match(/<figure\b/g)).toHaveLength(1);
    const at = section.indexOf('<figure class="video">');
    expect(at).toBeGreaterThan(-1);
    const before = section.slice(0, at);
    expect(before.match(/<p>/g)).toHaveLength(rulesParagraphs(formatOf(id).rules).length);
    expect(section.slice(at)).not.toMatch(/<p\b/);
  });
});

describe('the worked examples', () => {
  const ids = GAME_PAGES.map((p) => p.id);

  it.each(ids)('%s is a valid finished round for its game', (id) => {
    const r = EXAMPLES[id].round;
    expect(r.status).toBe('finished');
    if (id === 'scramble') {
      expect(isScramble(r)).toBe(true);
      expect(r.games).toEqual(['strokePlay']);
      for (const t of r.options.scramble!.teams) {
        expect(t.members.length).toBeGreaterThanOrEqual(2);
        expect(t.members.length).toBeLessThanOrEqual(4);
      }
    } else {
      expect(r.games).toEqual([id]);
      const g = GAMES.find((m) => m.id === id)!;
      expect(r.players.length).toBeGreaterThanOrEqual(g.minPlayers);
      if (g.maxPlayers != null) expect(r.players.length).toBeLessThanOrEqual(g.maxPlayers);
    }
    // Every hole scored by everyone: no blank in a worked example.
    for (const h of r.holes) for (const p of r.players) expect(r.scores[h.number]?.[p.id], `${id} ${h.number}`).toBeTypeOf('number');
    // There is money on it, and it moves.
    const s = computeSettlement(r);
    expect(s.perGame).toHaveLength(1);
    expect(s.transactions.length).toBeGreaterThan(0);
  });

  it('sets up the round state each game needs', () => {
    const wolf = EXAMPLES.wolf.round;
    for (const h of wolf.holes) expect(wolf.wolf[h.number]?.choice, `wolf ${h.number}`).toBeTruthy();
    expect(new Set(Object.values(wolf.wolf).map((w) => w.choice!.type))).toEqual(new Set(['partner', 'lone', 'blind']));
    expect(Object.keys(EXAMPLES.junk.round.junk ?? {}).length).toBeGreaterThan(0);
    for (const h of EXAMPLES.bbb.round.holes) expect(Object.keys(EXAMPLES.bbb.round.bbb?.[h.number] ?? {})).toHaveLength(3);
    expect(vegasReady(EXAMPLES.vegas.round)).toBe(true);
    expect(EXAMPLES.matchPlay.round.options.matchPlay?.mode).toBe('2v2');
    expect(EXAMPLES.nassau.round.options.nassau?.mode).toBe('1v1');
    expect(EXAMPLES.sixes.round.players).toHaveLength(4);
    expect(EXAMPLES.nines.round.players).toHaveLength(3);
  });

  it('shows what the pages say they show', () => {
    // The copy points at these outcomes; if a fixture or engine change loses
    // one, the sentence about it has to change too.
    expect(resultOf('skins').note).toMatch(/died/);
    expect(nassauSegments(EXAMPLES.nassau.round).some((s) => s.isPress && s.isAuto)).toBe(true);
    expect(resultOf('scramble').title).toBe('Scramble');
  });

  it.each(ids)('%s prints the standings the engine returns', (id) => {
    const html = pageOf(id);
    const result = resultOf(id);
    expect(result.standings.length).toBeGreaterThan(0);
    const section = /<section aria-labelledby="example">[\s\S]*?<\/section>/.exec(html)![0];
    const table = /<table class="standings">[\s\S]*?<\/table>/.exec(section)![0];
    const rows = [...table.matchAll(/<tbody>([\s\S]*?)<\/tbody>/g)][0][1]
      .split('\n')
      .filter(Boolean)
      .map((tr) => [...tr.matchAll(/<t[hd]\b[^>]*>([^<]*)<\/t[hd]>/g)].map((m) => decode(m[1])));
    const byPlayer = result.standings.every((s) => s.playerId);
    expect(rows).toEqual(
      result.standings.map((s) => (byPlayer ? [String(s.rank), s.label, s.detail] : [s.label, s.detail]))
    );
    expect(decode(table)).toContain(`${result.title}: ${result.status}`);
    if (result.note) expect(textOf(section)).toContain(result.note);
  });

  it.each(ids)('%s prints the money and the payments the settlement returns, summing to zero', (id) => {
    const r = EXAMPLES[id].round;
    const s = computeSettlement(r);
    const section = /<section aria-labelledby="example">[\s\S]*?<\/section>/.exec(pageOf(id))![0];
    const text = textOf(section);

    const totalCents = Object.values(s.totals).reduce((a, v) => a + Math.round(v * 100), 0);
    expect(totalCents).toBe(0);
    const nets = /<table class="nets">[\s\S]*?<\/table>/.exec(section)![0];
    for (const p of r.players) {
      expect(decode(nets)).toContain(`<th scope="row">${p.name}</th><td>${formatSignedMoney(s.totals[p.id])}</td>`);
    }

    const verb = EXAMPLES[id].payVerb ?? 'pays';
    const listed = [...section.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => textOf(m[1]));
    expect(listed).toEqual(s.transactions.map((t) => `${t.from} ${verb} ${t.to} ${formatMoney(t.amount)}`));
    // What is paid is what is owed: each player's payments net to their total.
    const paid: Record<string, number> = {};
    for (const t of s.transactions) {
      paid[t.from] = (paid[t.from] ?? 0) - Math.round(t.amount * 100);
      paid[t.to] = (paid[t.to] ?? 0) + Math.round(t.amount * 100);
    }
    for (const p of r.players) expect(paid[p.name] ?? 0, p.name).toBe(Math.round(s.totals[p.id] * 100));
    expect(text).toContain(`At ${formatMoney(s.perGame[0].stake)} per ${s.perGame[0].unit}`);
  });

  it.each(ids)('%s prints every score on the card', (id) => {
    const r = EXAMPLES[id].round;
    const card = /<table class="card">[\s\S]*?<\/table>/.exec(pageOf(id))![0];
    const rows = card.split('<tbody>')[1].split('\n').filter((l) => l.startsWith('<tr>'));
    expect(rows).toHaveLength(r.holes.length);
    r.holes.forEach((h, i) => {
      const cells = [...rows[i].matchAll(/<t[hd]\b[^>]*>([^<]*)<\/t[hd]>/g)].map((m) => decode(m[1]));
      expect(cells.slice(0, 2 + r.players.length)).toEqual([
        String(h.number),
        String(h.par),
        ...r.players.map((p) => String(r.scores[h.number][p.id])),
      ]);
    });
  });
});

describe('each guide page', () => {
  const h1Of = (html: string) => decode(/<h1>([^<]*)<\/h1>/.exec(html)?.[1] ?? '');
  const ledeOf = (html: string) => decode(/<p class="lede">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? '');

  it('covers shamble golf in title, h1 and lede, links scramble and best-ball-vs-scramble, and checks table math', () => {
    const html = site.get('/games/shamble/')!;
    expect(titleOf(html).toLowerCase()).toContain('shamble golf');
    expect(h1Of(html).toLowerCase()).toContain('shamble golf');
    expect(textOf(ledeOf(html)).toLowerCase()).toContain('shamble golf');

    const links = hrefs(html);
    expect(links).toContain('/games/scramble/');
    expect(links).toContain('/games/best-ball-vs-scramble/');

    const table = /<table class="guide-table guide-table--scores">[\s\S]*?<\/table>/.exec(html)![0];
    const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(table)![1];
    const rows = body
      .split('\n')
      .filter((line) => line.startsWith('<tr>'))
      .map((tr) => [...tr.matchAll(/<t[hd]\b[^>]*>([^<]*)<\/t[hd]>/g)].map((m) => decode(m[1])));

    expect(rows).toHaveLength(SHAMBLE_EXAMPLE_HOLES.length + 1);

    let parTotal = 0;
    let alTotal = 0;
    let boTotal = 0;
    let cyTotal = 0;
    let diTotal = 0;
    let best1Total = 0;
    let best2Total = 0;

    SHAMBLE_EXAMPLE_HOLES.forEach((h, i) => {
      const sorted = [h.scores.al, h.scores.bo, h.scores.cy, h.scores.di].sort((a, b) => a - b);
      const best1 = sorted[0];
      const best2 = sorted[0] + sorted[1];
      parTotal += h.par;
      alTotal += h.scores.al;
      boTotal += h.scores.bo;
      cyTotal += h.scores.cy;
      diTotal += h.scores.di;
      best1Total += best1;
      best2Total += best2;
      expect(rows[i]).toEqual([
        String(h.hole),
        String(h.par),
        h.drive,
        String(h.scores.al),
        String(h.scores.bo),
        String(h.scores.cy),
        String(h.scores.di),
        String(best1),
        String(best2),
      ]);
    });

    expect(rows[SHAMBLE_EXAMPLE_HOLES.length]).toEqual([
      'Total',
      String(parTotal),
      '—',
      String(alTotal),
      String(boTotal),
      String(cyTotal),
      String(diTotal),
      String(best1Total),
      String(best2Total),
    ]);
  });

  it('covers best ball vs scramble, explains four-ball, renders the 6-row comparison and links related pages', () => {
    const html = site.get('/games/best-ball-vs-scramble/')!;
    const text = textOf(html);
    expect(titleOf(html).toLowerCase()).toContain('best ball vs scramble');
    expect(h1Of(html).toLowerCase()).toContain('best ball vs scramble');
    expect(textOf(ledeOf(html)).toLowerCase()).toContain('best ball vs scramble');
    expect(textOf(ledeOf(html)).toLowerCase()).toContain('best ball golf');
    expect(text.toLowerCase()).toContain('four-ball');

    const compareTables = [...html.matchAll(/<table class="guide-table guide-table--compare">[\s\S]*?<\/table>/g)].map(
      (m) => m[0]
    );
    const sideBySide = compareTables.find((t) => t.includes('<caption>Best ball vs scramble at a glance</caption>'));
    expect(sideBySide).toBeTruthy();
    const rows = /<tbody>([\s\S]*?)<\/tbody>/.exec(sideBySide!)![1]
      .split('\n')
      .filter((line) => line.startsWith('<tr>'));
    expect(rows).toHaveLength(6);

    const links = hrefs(html);
    expect(links).toContain('/games/scramble/');
    expect(links).toContain('/games/match-play/');
    expect(links).toContain('/games/nassau/');
    expect(links).toContain('/games/shamble/');
  });

  it('covers stroke play vs match play R&A/USGA rules differences with a comparison table', () => {
    const html = site.get('/games/stroke-play-vs-match-play/')!;
    const text = textOf(html);
    expect(titleOf(html)).toBe('Stroke play vs match play: rules and bets — Trunk');
    expect(h1Of(html).toLowerCase()).toContain('stroke play vs match play');
    expect(text).toMatch(/concession/i);
    expect(text).toMatch(/hole out/i);
    expect(text).toMatch(/two penalty strokes/i);
    expect(text).toMatch(/loss of hole/i);
    expect(text).toMatch(/out of turn/i);

    const compareTables = [...html.matchAll(/<table class="guide-table guide-table--compare">[\s\S]*?<\/table>/g)].map(
      (m) => m[0]
    );
    expect(compareTables.length).toBeGreaterThanOrEqual(1);
    const rows = /<tbody>([\s\S]*?)<\/tbody>/.exec(compareTables[0])![1]
      .split('\n')
      .filter((line) => line.startsWith('<tr>'));
    expect(rows.length).toBeGreaterThanOrEqual(6);

    const links = hrefs(html);
    expect(links).toContain('/games/stroke-play/');
    expect(links).toContain('/games/match-play/');
    expect(links).toContain('/games/nassau/');
    expect(links).toContain('/games/skins/');
  });

  it('recommends only valid 3-player Trunk games on the 3-player guide and excludes 4-player-only formats', () => {
    const html = site.get('/games/golf-games-for-3-players/')!;
    const text = textOf(html);
    expect(titleOf(html)).toBe('Golf games for 3 players: rules and payouts — Trunk');
    expect(h1Of(html).toLowerCase()).toContain('golf games for 3 players');

    // Every Trunk game listed in the rendered 3-player comparison table must resolve to a
    // registry game whose player bounds allow 3 players (not just a separate constant).
    const compareTable = /<table class="guide-table guide-table--compare">[\s\S]*?<\/table>/.exec(html)![0];
    const tableRowHeads = [
      ...(/<tbody>([\s\S]*?)<\/tbody>/.exec(compareTable)![1].matchAll(/<th scope="row">([^<]+)<\/th>/g)),
    ].map((m) => decode(m[1]));
    expect(tableRowHeads.length).toBeGreaterThanOrEqual(6);
    for (const head of tableRowHeads) {
      const normalized = head.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      const meta = GAMES.find((g) => g.label.toLowerCase() === normalized);
      expect(meta, `table row "${head}" should match a registry game`).toBeTruthy();
      expect(meta!.minPlayers, head).toBeLessThanOrEqual(3);
      expect(meta!.maxPlayers == null || meta!.maxPlayers >= 3, head).toBe(true);
    }

    // Every game linked in the recommended 3-player sections must also allow 3 players.
    const threeCopy = GUIDES.threePlayers;
    for (const secId of ['nine-point-and-wolf', 'more-threesome-games']) {
      const sec = threeCopy.sections.find((s) => s.id === secId)!;
      const parts = [
        ...(sec.paragraphs?.flat() ?? []),
        ...(sec.bullets?.flatMap((b) => b.body) ?? []),
      ];
      for (const part of parts) {
        if (typeof part !== 'string' && part.to.kind === 'game') {
          const meta = GAMES.find((g) => g.id === part.to.id)!;
          expect(meta, part.to.id).toBeTruthy();
          expect(meta.minPlayers, part.to.id).toBeLessThanOrEqual(3);
          expect(meta.maxPlayers == null || meta.maxPlayers >= 3, part.to.id).toBe(true);
        }
      }
    }

    // Every Trunk game recommended for 3 players must satisfy registry minPlayers <= 3 && (maxPlayers == null || maxPlayers >= 3).
    expect(THREE_PLAYER_RECOMMENDED_GAMES).toEqual(['nines', 'wolf', 'skins', 'stableford', 'bbb', 'quota']);
    for (const id of THREE_PLAYER_RECOMMENDED_GAMES) {
      const meta = GAMES.find((g) => g.id === id)!;
      expect(meta, id).toBeTruthy();
      expect(meta.minPlayers, id).toBeLessThanOrEqual(3);
      expect(meta.maxPlayers == null || meta.maxPlayers >= 3, id).toBe(true);
    }
    for (const id of threeCopy.relatedGames) {
      expect(id).not.toBe('scramble');
      expect(id).not.toBe('nassau');
      expect(id).not.toBe('matchPlay');
      const meta = GAMES.find((g) => g.id === id)!;
      expect(meta.minPlayers, id).toBeLessThanOrEqual(3);
      expect(meta.maxPlayers == null || meta.maxPlayers >= 3, id).toBe(true);
    }
    // CTAs must not pitch Nassau or Match Play as 3-way Trunk games.
    const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)![1];
    const ctaHrefs = [...main.matchAll(/<a\b[^>]*>/g)]
      .map((m) => attrsOf(m[0]))
      .filter((a) => /\bbtn\b/.test(a.class ?? ''))
      .map((a) => decode(a.href));
    expect(ctaHrefs).not.toContain(deepLink('nassau'));
    expect(ctaHrefs).not.toContain(deepLink('matchPlay'));

    // Notes 4-player games explicitly.
    expect(text).toContain('Vegas');
    expect(text).toContain('Sixes');
    expect(text).toMatch(/2v2.*Match Play|Match Play.*2v2/i);
    expect(text).toMatch(/2v2.*Nassau|Nassau.*2v2/i);
  });

  it('covers Banker with "agree before the first tee", states Trunk does not score it, and verifies every table row sums to $0', () => {
    const html = site.get('/games/banker/')!;
    const text = textOf(html);
    expect(titleOf(html)).toBe('Banker golf game: rules, bets and payouts — Trunk');
    expect(h1Of(html).toLowerCase()).toContain('banker golf game');
    expect(text.toLowerCase()).toContain('agree before the first tee');
    expect(text).toMatch(/Trunk does not score Banker directly/);
    expect(hrefs(html)).toContain(CALCULATOR_PATH);

    const table = /<table class="guide-table guide-table--scores">[\s\S]*?<\/table>/.exec(html)![0];
    const body = /<tbody>([\s\S]*?)<\/tbody>/.exec(table)![1];
    const rows = body
      .split('\n')
      .filter((line) => line.startsWith('<tr>'))
      .map((tr) => [...tr.matchAll(/<t[hd]\b[^>]*>([^<]*)<\/t[hd]>/g)].map((m) => decode(m[1])));

    expect(rows).toHaveLength(BANKER_EXAMPLE_HOLES.length + 1);

    const runningTotals = { al: 0, bo: 0, cy: 0, di: 0 };
    BANKER_EXAMPLE_HOLES.forEach((h, i) => {
      const expected = bankerHoleNets(h);
      const payoutCells = rows[i].slice(4); // Al, Bo, Cy, Di
      expect(payoutCells).toHaveLength(BANKER_PLAYERS.length);
      const cents = payoutCells.map((c) => parseAmount(c)!);
      expect(cents.every((v) => v != null)).toBe(true);
      // Every hole row sums to $0.
      expect(cents.reduce((a, b) => a + b, 0), `hole ${h.hole}`).toBe(0);
      BANKER_PLAYERS.forEach((p, idx) => {
        expect(cents[idx], `hole ${h.hole} ${p.id}`).toBe(expected[p.id] * 100);
        runningTotals[p.id] += expected[p.id];
      });
    });

    const totalRow = rows[BANKER_EXAMPLE_HOLES.length];
    expect(totalRow[0]).toBe('Total');
    const totalCents = totalRow.slice(4).map((c) => parseAmount(c)!);
    expect(totalCents.reduce((a, b) => a + b, 0)).toBe(0);
    BANKER_PLAYERS.forEach((p, idx) => {
      expect(totalCents[idx], `total ${p.id}`).toBe(runningTotals[p.id] * 100);
    });
  });

  const EXPECTED_GUIDE_INBOUND: Record<GuideId, PageGame[]> = {
    shamble: ['scramble', 'matchPlay'],
    bestBallVsScramble: ['scramble', 'matchPlay'],
    strokeVsMatch: ['strokePlay', 'matchPlay'],
    threePlayers: ['nines', 'wolf', 'skins'],
    banker: ['nassau', 'skins'],
  };

  it.each(GUIDE_PAGES.map((g) => [g.slug, g] as const))(
    '%s has 3–4 FAQs, only allowed CTA destinations, keyboard-scrollable tables, and inbound links from index and relevant game pages',
    (_, g) => {
      const path = gamePath(g.slug);
      const html = site.get(path)!;
      const text = textOf(html);
      const copy = GUIDES[g.id];

      expect(copy.faq.length).toBeGreaterThanOrEqual(3);
      expect(copy.faq.length).toBeLessThanOrEqual(4);
      for (const q of copy.faq) expect(text).toContain(q.q);

      const gameLinks = hrefs(html)
        .map((h) => /^\/\?game=([^&#]+)$/.exec(h))
        .filter((m): m is RegExpExecArray => Boolean(m));
      expect(gameLinks.length).toBeGreaterThan(0);
      for (const m of gameLinks) {
        expect(isPageGame(decodeURIComponent(m[1])), m[0]).toBe(true);
      }

      const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)![1];
      const allowedCtaHrefs = new Set([
        deepLink('matchPlay'),
        deepLink('nassau'),
        deepLink('scramble'),
        deepLink('strokePlay'),
        deepLink('nines'),
        deepLink('wolf'),
        deepLink('skins'),
        CALCULATOR_PATH,
      ]);
      const ctaHrefs = [...main.matchAll(/<a\b[^>]*>/g)]
        .map((m) => attrsOf(m[0]))
        .filter((a) => /\bbtn\b/.test(a.class ?? ''))
        .map((a) => decode(a.href));
      expect(ctaHrefs.length).toBeGreaterThan(0);
      for (const href of ctaHrefs) {
        expect(allowedCtaHrefs.has(href), `${path} CTA ${href}`).toBe(true);
      }

      const tableCount = (main.match(/<table\b/g) ?? []).length;
      const wrappedTables = [
        ...main.matchAll(
          /<div\b([^>]*\bclass="table-wrap"[^>]*)>\s*<table\b[^>]*>\s*<caption>([^<]+)<\/caption>/g
        ),
      ];
      expect(tableCount).toBeGreaterThan(0);
      expect(wrappedTables).toHaveLength(tableCount);
      for (const [, wrapAttrs, caption] of wrappedTables) {
        const attrs = attrsOf(`<div${wrapAttrs}>`);
        expect(attrs.tabindex).toBe('0');
        expect(attrs.role).toBe('region');
        expect(decode(attrs['aria-label'] ?? '')).toBe(decode(caption));
      }

      expect(hrefs(site.get(GAMES_INDEX_PATH)!)).toContain(path);
      for (const gameId of EXPECTED_GUIDE_INBOUND[g.id]) {
        expect(hrefs(pageOf(gameId)), `${gameId} -> ${path}`).toContain(path);
      }
    }
  );

  it('proves 2v2 Match Play and 2v2 Nassau score a 2v2 shamble by each side’s low ball and settle to zero', () => {
    const holes = [4, 4, 3, 5, 4, 4, 3, 4, 5].map((par, i) => ({ number: i + 1, par, strokeIndex: i + 1 }));
    const byPlayer: Record<string, number[]> = {
      al: [4, 5, 3, 6, 4, 5, 4, 4, 5],
      bo: [6, 4, 5, 5, 5, 4, 3, 6, 5],
      cy: [5, 4, 4, 4, 5, 4, 3, 5, 5],
      di: [5, 6, 4, 6, 5, 5, 5, 5, 6],
    };
    const scores: Round['scores'] = {};
    holes.forEach((h, i) => {
      scores[h.number] = {
        al: byPlayer.al[i],
        bo: byPlayer.bo[i],
        cy: byPlayer.cy[i],
        di: byPlayer.di[i],
      };
    });
    const teams = { mode: '2v2' as const, teamA: ['al', 'bo'], teamB: ['cy', 'di'] };
    const round: Round = {
      id: 'shamble-2v2-proof',
      date: '2026-06-06',
      createdAt: 0,
      updatedAt: 0,
      players: [
        { id: 'al', name: 'Al' },
        { id: 'bo', name: 'Bo' },
        { id: 'cy', name: 'Cy' },
        { id: 'di', name: 'Di' },
      ],
      holes,
      games: ['matchPlay', 'nassau'],
      options: {
        ...DEFAULT_OPTIONS,
        matchPlay: teams,
        nassau: teams,
        stakes: { matchPlay: 10, nassau: 5 },
      },
      scores,
      wolf: {},
      status: 'finished',
    };

    const mp = computeMatchPlay(round);
    expect(mp.title).toBe('Match Play (2v2)');
    expect(mp.status).toBe('Al & Bo won 3&1');

    const nas = computeNassau(round);
    expect(nas.title).toBe('Nassau (2v2)');
    expect(nas.status).toBe('Al & Bo lead 1–0');
    expect(nas.standings).toEqual([
      expect.objectContaining({ label: 'Total', detail: 'Al & Bo won 3&1' }),
    ]);

    const settlement = computeSettlement(round);
    expect(settlement.totals).toEqual({ al: 15, bo: 15, cy: -15, di: -15 });
    const totalCents = Object.values(settlement.totals).reduce((a, v) => a + Math.round(v * 100), 0);
    expect(totalCents).toBe(0);
    expect(settlement.transactions.length).toBeGreaterThan(0);
    const paid: Record<string, number> = {};
    for (const t of settlement.transactions) {
      paid[t.from] = (paid[t.from] ?? 0) - Math.round(t.amount * 100);
      paid[t.to] = (paid[t.to] ?? 0) + Math.round(t.amount * 100);
    }
    for (const p of round.players) {
      expect(paid[p.name] ?? 0, p.name).toBe(Math.round(settlement.totals[p.id] * 100));
    }
  });

  it('applies 90% four-ball strokes once from gross scores in a net 2v2 shamble (no double-deduction)', () => {
    const holes = [4, 4, 3, 5, 4, 4, 3, 4, 5].map((par, i) => ({ number: i + 1, par, strokeIndex: i + 1 }));
    // Gross scores: Al shoots par every hole; Bo and Cy shoot par+1;
    // Di shoots par on holes 1–4 and par+1 on holes 5–9.
    const grossScores: Round['scores'] = {};
    const preNettedScores: Round['scores'] = {};
    holes.forEach((h, i) => {
      const diGross = i < 4 ? h.par : h.par + 1;
      grossScores[h.number] = {
        al: h.par,
        bo: h.par + 1,
        cy: h.par + 1,
        di: diGross,
      };
      // If a player wrongly entered already-netted scores while useNet is on,
      // Di's 1-stroke-per-hole allowance would be deducted a second time.
      preNettedScores[h.number] = {
        al: h.par,
        bo: h.par + 1,
        cy: h.par + 1,
        di: diGross - 1,
      };
    });
    const teams = { mode: '2v2' as const, teamA: ['al', 'bo'], teamB: ['cy', 'di'] };
    // Course handicaps 2, 2, 2, 12 at 90% four-ball allowance -> playing 2, 2, 2, 11
    // -> off the low man: 0, 0, 0, 9 (Di receives 1 stroke per hole on 9 holes).
    const baseRound: Round = {
      id: 'shamble-2v2-net-proof',
      date: '2026-06-06',
      createdAt: 0,
      updatedAt: 0,
      players: [
        { id: 'al', name: 'Al', handicap: 2 },
        { id: 'bo', name: 'Bo', handicap: 2 },
        { id: 'cy', name: 'Cy', handicap: 2 },
        { id: 'di', name: 'Di', handicap: 12 },
      ],
      holes,
      games: ['matchPlay', 'nassau'],
      options: {
        ...DEFAULT_OPTIONS,
        useNet: true,
        matchPlay: teams,
        nassau: teams,
        stakes: { matchPlay: 10, nassau: 5 },
      },
      scores: grossScores,
      wolf: {},
      status: 'finished',
    };

    // Gross with the same card: holes 1–4 halved, Al wins 5–7 -> Al & Bo won 3&2.
    const grossMp = computeMatchPlay({
      ...baseRound,
      options: { ...baseRound.options, useNet: false },
    });
    expect(grossMp.status).toBe('Al & Bo won 3&2');

    // Net with gross scores entered: Di gets 9 shots (1/hole), wins 1–4 and halves 5–6 -> Cy & Di won 4&3.
    const netMp = computeMatchPlay(baseRound);
    expect(netMp.note).toBe('Al & Bo vs Cy & Di · Di gets 9 shots');
    expect(netMp.status).toBe('Cy & Di won 4&3');

    const netNas = computeNassau(baseRound);
    expect(netNas.status).toBe('Cy & Di lead 1–0');
    expect(netNas.standings).toEqual([
      expect.objectContaining({ label: 'Total', detail: 'Cy & Di won 4&3' }),
    ]);

    const settlement = computeSettlement(baseRound);
    expect(settlement.totals).toEqual({ al: -15, bo: -15, cy: 15, di: 15 });

    // Contrast: entering already-netted scores with useNet: true double-deducts strokes (5&4 instead of 4&3).
    const doubleDeductedMp = computeMatchPlay({ ...baseRound, scores: preNettedScores });
    expect(doubleDeductedMp.status).toBe('Cy & Di won 5&4');
  });
});

describe('the games index', () => {
  const html = site.get(GAMES_INDEX_PATH)!;

  it('lists every format with its blurb and player count, linked to its page', () => {
    const text = textOf(html);
    for (const p of GAME_PAGES) {
      expect(hrefs(html)).toContain(gamePath(p.slug));
      if (p.id !== 'scramble') {
        const g = GAMES.find((m) => m.id === p.id)!;
        expect(text).toContain(g.label);
        expect(text).toContain(g.blurb);
      }
    }
    expect(text).toContain('Scramble');
    expect(hrefs(html)).toContain(CALCULATOR_PATH);
  });
});

describe('the sitemap', () => {
  it('lists exactly the site’s pages, by absolute address', () => {
    const locs = [...sitemapXml().matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([
      `${SITE_ORIGIN}/`,
      `${SITE_ORIGIN}/welcome/`,
      `${SITE_ORIGIN}/games/`,
      ...GAME_PAGES.map((p) => `${SITE_ORIGIN}/games/${p.slug}/`),
      ...GUIDE_PAGES.map((g) => `${SITE_ORIGIN}/games/${g.slug}/`),
      `${SITE_ORIGIN}/calculator/`,
      `${SITE_ORIGIN}/privacy.html`,
    ]);
    expect(sitePaths()).toHaveLength(locs.length);
    expect(sitemapXml()).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  });

  it('is named in robots.txt', () => {
    const robots = readFileSync(resolve(root, 'public', 'robots.txt'), 'utf8');
    expect(robots).toMatch(/^Sitemap: https:\/\/trunk\.golf\/sitemap\.xml$/m);
  });
});

describe('the build', () => {
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');

  it('loads exactly what vite.config.ts says it does from build.ts', () => {
    // The config types the module by hand (it does not import src/), so the
    // two are held together here.
    const declared = /interface SiteBuild \{([\s\S]*?)\n\}/.exec(config)![1];
    const names = [...declared.matchAll(/^\s+(\w+)\(/gm)].map((m) => m[1]).sort();
    expect(Object.keys(build).sort()).toEqual(names);
    for (const n of names) expect(typeof (build as Record<string, unknown>)[n]).toBe('function');
  });

  it('keeps the pages and the calculators out of the precache', () => {
    const ignores = /globIgnores:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? '';
    for (const glob of [
      "'**/games/**'",
      "'**/calculator/**'",
      "'**/assets/calculator-*'",
      "'**/assets/calculator-core-*'",
      "'**/assets/side-calc-*'",
    ]) {
      expect(ignores).toContain(glob);
    }
  });

  it('does not answer their URLs with the app shell', () => {
    const src = /navigateFallbackDenylist:\s*\[\s*\/(.+?)\/\s*\]/.exec(config)?.[1];
    const deny = new RegExp(src!);
    // Workbox matches the denylist against pathname + search.
    for (const p of [
      '/games', '/games/', '/games/wolf/', '/games/shamble/', '/games/best-ball-vs-scramble/',
      '/games/stroke-play-vs-match-play/', '/games/golf-games-for-3-players/', '/games/banker/',
      '/games/?utm_source=x', '/games/wolf/?utm_source=x',
      '/calculator', '/calculator/', '/calculator/?utm_source=x', '/calculator?x=1',
    ]) {
      expect(deny.test(p), p).toBe(true);
    }
    for (const p of ['/', '/gameshow', '/calculators', '/?game=wolf', '/privacy.html']) {
      expect(deny.test(p), p).toBe(false);
    }
  });

  it('builds the calculator and side-calc as separate entries beside the app', () => {
    expect(config).toMatch(/calculator: fileURLToPath\(new URL\('\.\/calculator\/index\.html'/);
    expect(config).toMatch(/'side-calc': fileURLToPath\(new URL\('\.\/src\/site\/sideCalcEntry\.ts'/);
    expect(calculatorHtml).toContain('<script type="module" src="/src/site/calculatorEntry.ts"></script>');
    expect(calculatorHtml).not.toMatch(/<!-- site:/);
  });
});

describe('netlify.toml', () => {
  const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
  const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)![1];
  /** One directive's sources, in order; [] when the directive is absent. */
  const sources = (name: string) =>
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([n]) => n === name)
      ?.slice(1) ?? [];

  it('lets a page frame only the video player, and still runs only its own scripts', () => {
    // The rules video swaps its poster for YouTube's player inside the frame;
    // that is the one thing anywhere on the site that may be framed.
    expect(sources('frame-src')).toEqual([VIDEO_FRAME_ORIGIN]);
    expect(sources('script-src')).toEqual(["'self'"]);
  });

  it('serves the generated files ahead of the SPA catch-all and returns 404 for missing /assets/*', () => {
    // Missing hashed assets must return 404 rather than falling through to
    // index.html under the immutable /assets/* cache header.
    const assetsRule = /\[\[redirects\]\]\s*from = "\/assets\/\*"[\s\S]*?(?=\n\[|\n#|$)/.exec(toml)?.[0] ?? '';
    expect(assetsRule).toContain('to = "/404.html"');
    expect(assetsRule).toContain('status = 404');
    expect(assetsRule).not.toMatch(/force\s*=\s*true/);

    // Netlify serves a file that exists before a rewrite that is not forced;
    // a `force = true` on the catch-all would swallow every page here.
    const catchAll = /\[\[redirects\]\]\s*from = "\/\*"[\s\S]*?(?=\n\[|\n#|$)/.exec(toml)![0];
    expect(catchAll).toContain('to = "/index.html"');
    expect(catchAll).not.toMatch(/force\s*=\s*true/);
    expect(toml.indexOf('from = "/assets/*"')).toBeLessThan(toml.indexOf('from = "/*"'));
  });
});

const distDir = resolve(root, 'dist');
describe.skipIf(!existsSync(resolve(distDir, 'sw.js')))('built dist/ artifacts', () => {
  it('rewrites side-calc scripts on Nassau and Wolf to existing hashed chunks and leaves other game/guide pages script-free', () => {
    const expectedCalcSlugs = new Set(['nassau', 'wolf']);
    const allSlugs = [...GAME_PAGES.map((p) => p.slug), ...GUIDE_PAGES.map((g) => g.slug)];

    for (const slug of allSlugs) {
      const htmlPath = resolve(distDir, 'games', slug, 'index.html');
      expect(existsSync(htmlPath), htmlPath).toBe(true);
      const html = readFileSync(htmlPath, 'utf8');
      const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];

      if (expectedCalcSlugs.has(slug)) {
        expect(scripts, slug).toHaveLength(1);
        const src = decode(attrsOf(`<script${scripts[0][1]}>`).src);
        expect(src, slug).toMatch(/^\/assets\/side-calc-[^/]+\.js$/);
        expect(src, slug).not.toBe(SIDE_CALC_SCRIPT_SRC);
        const assetPath = resolve(distDir, src.slice(1));
        expect(existsSync(assetPath), assetPath).toBe(true);
        const js = readFileSync(assetPath, 'utf8');
        for (const [, relImport] of js.matchAll(/\bfrom\s*["'](\.[^"']+)["']/g)) {
          const depPath = resolve(distDir, 'assets', relImport);
          expect(existsSync(depPath), `${src} -> ${relImport}`).toBe(true);
        }
        expect(html, slug).toContain('id="side-calc-fallback"');
      } else {
        expect(scripts, slug).toEqual([]);
      }
    }
  });

  it('excludes /games/, /calculator/, and calculator JS chunks from the built service worker precache', () => {
    const sw = readFileSync(resolve(distDir, 'sw.js'), 'utf8');
    expect(sw).not.toMatch(/games\/|calculator\/|side-calc-|calculator-core-|assets\/calculator-/);
    const sideCalcAssets = readdirSync(resolve(distDir, 'assets')).filter((f) =>
      f.startsWith('side-calc-')
    );
    expect(sideCalcAssets.length).toBe(1);
  });
});
