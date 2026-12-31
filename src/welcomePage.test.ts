import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { GAMES } from './games';
import { renderSite } from './site/render';
import { CALCULATOR_PATH, GAME_PAGES, gamePath } from './site/pages';
import { CHANNEL_URL, PROMO_VIDEO_URL } from './videos';
import { webpSize } from './testWebp';

/**
 * The landing page at trunk.golf/welcome/ (public/welcome/index.html). It is
 * a static file beside the app, so nothing else in the suite looks at it, and
 * the site CSP (netlify.toml) decides what it may contain: script-src 'self'
 * blocks any inline script, img-src and font-src are 'self', so every image
 * and the font have to come from this origin.
 *
 * The images are cut from the README screenshots and the take-A mark with
 * ImageMagick 7. From the repository root:
 *
 *   for n in hole board setup; do
 *     magick docs/screenshots/$n.png -resize 520x -quality 84 public/welcome/$n.webp
 *   done
 *   magick docs/screenshots/scoreboard.png -resize 640x -quality 86 public/welcome/scoreboard.webp
 *   magick docs/brand/source/mark-3d-full.png -resize 420x -quality 90 public/welcome/mark.webp
 *
 * The four screenshots come out byte-identical to the committed files with
 * ImageMagick 7.1.2; the mark comes out the same size and visually identical
 * (PSNR 77 dB) but not byte-identical, so its exact encoder settings differ
 * slightly. Re-run these when the screenshots or the mark change; the sizes
 * below and the width/height on each <img> have to match what they produce.
 *
 * The Wolf rules page's video poster (public/games/wolf-video.webp, checked
 * in src/site/site.test.ts) is the video's own thumbnail art, cut the same way
 * from the thumbnail exported with the video, which is not in this repository:
 *
 *   magick thumbnail-wolf.png -resize 960x -quality 82 public/games/wolf-video.webp
 *
 * Its size there has to match `poster` on the video in src/site/content.ts.
 */

const root = resolve(__dirname, '..');
const pub = resolve(root, 'public');
const pagePath = resolve(pub, 'welcome', 'index.html');
const html = existsSync(pagePath) ? readFileSync(pagePath, 'utf8') : '';
const SITE = 'https://trunk.golf/';
const CANONICAL = `${SITE}welcome/`;

const meta = (attr: 'property' | 'name', key: string): string | null => {
  const m = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`).exec(html);
  return m ? m[1] : null;
};

/** Every tag of one name, with its attributes as a map. */
const tags = (name: string): Record<string, string>[] =>
  [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))].map(([, attrs]) =>
    Object.fromEntries(
      [...attrs.matchAll(/([\w:-]+)(?:\s*=\s*"([^"]*)")?/g)].map(([, k, v]) => [k.toLowerCase(), v ?? '']),
    ),
  );

/** The page as a reader sees it: no tags, no style block, entities decoded. */
const text = html
  .replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&#39;|&rsquo;/g, "'")
  .replace(/\s+/g, ' ')
  .toLowerCase();

/** Every src / href / srcset value and every CSS url(), wherever it sits. */
const refs = [
  ...[...html.matchAll(/\s(?:src|href|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]),
  ...[...html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]),
];

describe('public/welcome/index.html under the site CSP', () => {
  it('exists', () => {
    expect(html).toMatch(/^<!doctype html>/i);
  });

  it('runs no script of any kind', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son\w+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it('points every root-relative reference at a real file, a generated page, or the app', () => {
    // The rules pages and the calculator are not under public/: the build
    // writes them (vite.config.ts), so they are checked against what it writes.
    const generated = new Set([...renderSite().keys(), CALCULATOR_PATH]);
    const local = refs.filter((r) => r.startsWith('/') && !r.startsWith('//'));
    expect(local.length).toBeGreaterThan(0);
    const missing = local
      .filter((r) => r !== '/' && !r.startsWith('/#'))
      .map((r) => r.split(/[?#]/)[0])
      .filter((p) => !generated.has(p))
      .filter((p) => {
        const file = resolve(pub, `.${p}`);
        return !existsSync(file) || !statSync(file).isFile();
      });
    expect(missing).toEqual([]);
  });

  it('loads no image, font or stylesheet from another origin', () => {
    const external = (u: string) => /^(?:[a-z][\w+.-]*:|\/\/)/i.test(u) && !u.startsWith('data:');
    // img/source/etc. src and srcset, and CSS url(): this origin only.
    const loads = [
      ...[...html.matchAll(/\s(?:src|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]),
      ...[...html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map((m) => m[1]),
    ];
    expect(loads.filter(external)).toEqual([]);
    // <link> fetches (icon, preload, stylesheet) too; only canonical names a URL.
    const links = tags('link').filter((l) => l.rel !== 'canonical');
    expect(links.filter((l) => external(l.href ?? ''))).toEqual([]);
    expect(html).not.toMatch(/<(?:iframe|object|embed|video|audio)\b/i);
  });

  it('opens other sites with rel="noopener"', () => {
    const outbound = tags('a').filter((a) => /^https?:/.test(a.href ?? ''));
    expect(outbound.length).toBeGreaterThan(0);
    expect(outbound.filter((a) => !/\bnoopener\b/.test(a.rel ?? '')).map((a) => a.href)).toEqual([]);
  });

  it('embeds nothing bigger than a small data: URI', () => {
    // The mock-up inlined every image as base64; the page must not.
    const big = [...html.matchAll(/data:[^"')\s]*/g)].filter(([d]) => d.length > 2048);
    expect(big.length).toBe(0);
  });
});

describe('public/welcome/index.html for crawlers and link unfurls', () => {
  it('is indexable', () => {
    expect(html).not.toMatch(/noindex/i);
  });

  it('carries the public title', () => {
    expect(html).toContain('<title>Trunk — Golf Side Games</title>');
    expect(meta('property', 'og:title')).toBe('Trunk — Golf Side Games');
    expect(meta('name', 'twitter:title')).toBe('Trunk — Golf Side Games');
  });

  it('is canonical at /welcome/ with the trailing slash', () => {
    expect(html).toContain(`<link rel="canonical" href="${CANONICAL}">`);
    expect(meta('property', 'og:url')).toBe(CANONICAL);
  });

  it("unfurls with the app's card", () => {
    expect(meta('property', 'og:image')).toBe(`${SITE}og.png`);
    expect(meta('property', 'og:image:alt')).toBe('Trunk — golf side games. Settle it at the trunk.');
    expect(meta('name', 'twitter:image')).toBe(`${SITE}og.png`);
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
    expect(meta('name', 'description')).toBeTruthy();
    expect(meta('name', 'theme-color')).toBe('#14694e');
  });
});

describe('public/welcome/index.html images', () => {
  const imgs = tags('img');

  it('gives every image alt text and its size', () => {
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) {
      expect(img, img.src).toHaveProperty('alt');
      expect(img.width, img.src).toMatch(/^\d+$/);
      expect(img.height, img.src).toMatch(/^\d+$/);
    }
  });

  it('declares each image at the size of its file', () => {
    for (const img of imgs) {
      expect(img.src, 'images live under /welcome/').toMatch(/^\/welcome\/[\w-]+\.webp$/);
      const file = resolve(pub, `.${img.src}`);
      expect(existsSync(file), img.src).toBe(true);
      expect(webpSize(readFileSync(file), img.src), img.src).toEqual([Number(img.width), Number(img.height)]);
    }
  });

  it('lazy-loads only what is below the hero', () => {
    const hero = html.slice(0, html.indexOf('</header>'));
    const heroImgs = [...hero.matchAll(/<img\b[^>]*>/g)].map(([t]) => t);
    expect(heroImgs.length).toBeGreaterThan(0);
    expect(heroImgs.filter((t) => /loading=/.test(t))).toEqual([]);
    const below = imgs.length - heroImgs.length;
    expect(imgs.filter((i) => i.loading === 'lazy').length).toBe(below);
  });
});

describe('public/welcome/index.html content', () => {
  it('sends every call to action to the app at /', () => {
    const anchors = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, inner]) => ({
      href: /href="([^"]*)"/.exec(attrs)?.[1],
      label: inner.replace(/<[^>]+>/g, '').replace(/&rarr;/g, '').trim(),
    }));
    for (const label of ['Start a round', 'Open Trunk', 'Open the app', 'Trunk']) {
      const hits = anchors.filter((a) => a.label === label);
      expect(hits.length, label).toBeGreaterThan(0);
      expect(hits.map((a) => a.href), label).toEqual(hits.map(() => '/'));
    }
  });

  it('names every game in the registry', () => {
    // A game added to src/games/index.ts fails here until the page lists it.
    const missing = GAMES.map((g) => g.label).filter((label) => !text.includes(label.toLowerCase()));
    expect(missing).toEqual([]);
  });

  it('names the two round formats that are not registry games', () => {
    expect(text).toContain('golf league');
    expect(text).toContain('scramble');
  });

  it('links every format that has a rules page to it, and the rules and calculator from nav and footer', () => {
    const hrefs = tags('a').map((a) => a.href);
    const unlinked = GAME_PAGES.map((p) => gamePath(p.slug)).filter((path) => !hrefs.includes(path));
    expect(unlinked).toEqual([]);
    for (const region of [/<nav class="nav-links"[\s\S]*?<\/nav>/, /<footer>[\s\S]*?<\/footer>/]) {
      const block = region.exec(html)?.[0] ?? '';
      expect(block, String(region)).toContain('href="/games/"');
      expect(block, String(region)).toContain('href="/calculator/"');
    }
  });

  it('links the promo on Trunk’s channel from the hero and the last section', () => {
    // The promo moved channels once already; every youtu.be link on the page
    // is the one address in src/videos.ts, so a stale copy cannot linger.
    const videos = tags('a').map((a) => a.href ?? '').filter((h) => /youtu\.be\//.test(h));
    expect(videos).toEqual([PROMO_VIDEO_URL, PROMO_VIDEO_URL]);
  });

  it('links Trunk’s YouTube channel from the footer, as another site', () => {
    const footer = /<footer>[\s\S]*?<\/footer>/.exec(html)?.[0] ?? '';
    expect(footer).toContain(`<a href="${CHANNEL_URL}" rel="noopener">YouTube</a>`);
  });

  it('mentions last week’s features: events, Wrapped and the sample round', () => {
    expect(text).toContain('one leaderboard and one skins pot');
    expect(text).toContain('wrapped');
    expect(text).toContain('try a sample round');
  });
});

describe('the service worker leaves /welcome alone (vite.config.ts)', () => {
  // A source check: the generated worker is only built by `npm run build`.
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');

  it('does not precache the page, its images, or /courses/', () => {
    const ignores = /globIgnores:\s*\[([^\]]*)\]/.exec(config)?.[1] ?? '';
    expect(ignores).toContain("'**/welcome/**'");
    expect(ignores).toContain("'**/courses/**'");
  });

  it('does not answer /welcome or /courses navigations with the app shell', () => {
    const src = /navigateFallbackDenylist:\s*\[\s*\/(.+?)\/\s*\]/.exec(config)?.[1];
    expect(src).toBeTruthy();
    const deny = new RegExp(src!);
    // Workbox matches the denylist against pathname + search.
    for (const p of [
      '/welcome',
      '/welcome/',
      '/welcome/?utm_source=x',
      '/welcome?utm_source=x',
      '/courses',
      '/courses/',
      '/courses/opengolfapi-us.json',
      '/courses/opengolfapi-us.json?v=1',
    ]) {
      expect(deny.test(p), p).toBe(true);
    }
    for (const p of ['/', '/welcomes', '/coursess', '/privacy.html', '/?r=abc']) {
      expect(deny.test(p), p).toBe(false);
    }
  });

  it('keeps the runtimeCaching rule for /courses/ alongside globIgnores and navigateFallbackDenylist', () => {
    const runtimeCaching = /runtimeCaching:\s*\[([\s\S]*?)\n\s*\],/.exec(config)?.[1] ?? '';
    expect(runtimeCaching).toContain("url.pathname.startsWith('/courses/')");
    expect(runtimeCaching).toContain("handler: 'StaleWhileRevalidate'");
    expect(runtimeCaching).toContain("cacheName: 'trunk-course-list'");
  });
});
