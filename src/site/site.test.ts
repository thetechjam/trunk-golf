import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAMES, activeResults } from '../games';
import { GAME_RULES, SCRAMBLE_RULES } from '../games/rules';
import { computeSettlement, formatMoney, formatSignedMoney } from '../games/settlement';
import { DEFAULT_OPTIONS } from '../types';
import { isScramble } from '../games/scramble';
import { vegasReady } from '../games/vegas';
import { nassauSegments } from '../games/nassau';
import * as build from './build';
import { EXAMPLES } from './examples';
import { COPY } from './content';
import {
  CALCULATOR_PATH,
  GAMES_INDEX_PATH,
  GAME_PAGES,
  SITE_ORIGIN,
  deepLink,
  gamePath,
  isPageGame,
  sitePaths,
  sitemapXml,
  type PageGame,
} from './pages';
import { fillCalculatorHtml, renderSite, rulesParagraphs } from './render';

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
});

describe('every generated page', () => {
  it('is generated for the index and each format', () => {
    expect([...site.keys()].sort()).toEqual(
      [GAMES_INDEX_PATH, ...GAME_PAGES.map((p) => gamePath(p.slug))].sort()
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

  it.each(pages)('%s runs no script at all', (_, html) => {
    // The CSP is script-src 'self'; these pages need none and carry none.
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son\w+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/application\/ld\+json/);
  });

  it.each(allPages)('%s loads nothing from another origin', (_, html) => {
    const external = (u: string) => /^(?:[a-z][\w+.-]*:|\/\/)/i.test(u) && !u.startsWith('data:');
    const loads = [
      ...[...html.matchAll(/\s(?:src|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]),
      ...[...html.matchAll(/<link\b(?![^>]*rel="canonical")[^>]*\shref="([^"]*)"/gi)].map((m) => m[1]),
      ...[...html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]),
    ];
    expect(loads.length).toBeGreaterThan(0);
    expect(loads.filter(external)).toEqual([]);
    expect(html).not.toMatch(/<(?:iframe|object|embed|video|audio)\b/i);
  });

  it.each(allPages)('%s links only to pages that exist', (_, html) => {
    const known = new Set([...site.keys(), '/', '/welcome/', CALCULATOR_PATH, '/privacy.html']);
    const bad = hrefs(html)
      .filter((h) => !/^https:\/\/github\.com\/thetechjam\/trunk-golf$/.test(h))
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

    // The registry's blurb and player count.
    if (p.id !== 'scramble') {
      const g = GAMES.find((m) => m.id === p.id)!;
      expect(text).toContain(g.blurb);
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

  it('keeps the pages and the calculator out of the precache', () => {
    const ignores = /globIgnores:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? '';
    for (const glob of ["'**/games/**'", "'**/calculator/**'", "'**/assets/calculator-*'"]) {
      expect(ignores).toContain(glob);
    }
  });

  it('does not answer their URLs with the app shell', () => {
    const src = /navigateFallbackDenylist:\s*\[\s*\/(.+?)\/\s*\]/.exec(config)?.[1];
    const deny = new RegExp(src!);
    // Workbox matches the denylist against pathname + search.
    for (const p of [
      '/games', '/games/', '/games/wolf/', '/games/?utm_source=x', '/games/wolf/?utm_source=x',
      '/calculator', '/calculator/', '/calculator/?utm_source=x', '/calculator?x=1',
    ]) {
      expect(deny.test(p), p).toBe(true);
    }
    for (const p of ['/', '/gameshow', '/calculators', '/?game=wolf', '/privacy.html']) {
      expect(deny.test(p), p).toBe(false);
    }
  });

  it('builds the calculator as a second page beside the app', () => {
    expect(config).toMatch(/calculator: fileURLToPath\(new URL\('\.\/calculator\/index\.html'/);
    expect(calculatorHtml).toContain('<script type="module" src="/src/site/calculatorEntry.ts"></script>');
    expect(calculatorHtml).not.toMatch(/<!-- site:/);
  });
});

describe('netlify.toml', () => {
  it('serves the generated files ahead of the SPA catch-all', () => {
    // Netlify serves a file that exists before a rewrite that is not forced;
    // a `force = true` on the catch-all would swallow every page here.
    const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    const catchAll = /\[\[redirects\]\]\s*from = "\/\*"[\s\S]*?(?=\n\[|\n#|$)/.exec(toml)![0];
    expect(catchAll).toContain('to = "/index.html"');
    expect(catchAll).not.toMatch(/force\s*=\s*true/);
  });
});
