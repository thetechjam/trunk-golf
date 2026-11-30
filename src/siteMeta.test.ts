import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * What a crawler sees. None of this is reachable from the app's own tests —
 * it lives in index.html and public/ — and all of it is the kind of thing
 * that quietly rots: a tag deleted in a tidy-up, a PNG regenerated at the
 * wrong size, a robots.txt that starts disallowing the app.
 */

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const SITE = 'https://trunk.golf/';

const meta = (attr: 'property' | 'name', key: string): string | null => {
  const m = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`).exec(html);
  return m ? m[1] : null;
};

describe('index.html for crawlers and link unfurls', () => {
  it('names the page the same way everywhere', () => {
    expect(html).toContain('<title>Trunk — Golf Side Games</title>');
    expect(meta('property', 'og:title')).toBe('Trunk — Golf Side Games');
    expect(meta('name', 'twitter:title')).toBe('Trunk — Golf Side Games');
  });

  it('gives the short name to the site and the home-screen icon', () => {
    expect(meta('property', 'og:site_name')).toBe('Trunk');
    expect(meta('name', 'apple-mobile-web-app-title')).toBe('Trunk');
  });

  it('points everything at the one canonical URL', () => {
    expect(html).toContain(`<link rel="canonical" href="${SITE}" />`);
    expect(meta('property', 'og:url')).toBe(SITE);
    expect(meta('property', 'og:type')).toBe('website');
  });

  it('carries a description in both vocabularies, and a plain one', () => {
    const og = meta('property', 'og:description');
    expect(og).toMatch(/^Trunk is a mobile-first web app/);
    expect(meta('name', 'twitter:description')).toBe(og);
    expect(meta('name', 'description')).toBeTruthy();
  });

  it('names a large-image card at its absolute URL, with its size', () => {
    expect(meta('property', 'og:image')).toBe(`${SITE}og.png`);
    expect(meta('property', 'og:image:width')).toBe('1200');
    expect(meta('property', 'og:image:height')).toBe('630');
    expect(meta('property', 'og:image:alt')).toBe('Trunk — golf side games. Settle it at the trunk.');
    expect(meta('name', 'twitter:card')).toBe('summary_large_image');
    expect(meta('name', 'twitter:image')).toBe(`${SITE}og.png`);
  });

  it('says something without JavaScript', () => {
    expect(html).toMatch(/<noscript>[\s\S]*JavaScript[\s\S]*<\/noscript>/);
  });
});

/** Width and height from a PNG's IHDR chunk, after checking the signature. */
const pngSize = (name: string): [number, number] => {
  const png = readFileSync(resolve(root, 'public', name));
  // PNG signature, then the IHDR chunk holds width and height at 16 and 20.
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return [png.readUInt32BE(16), png.readUInt32BE(20)];
};

describe('public/og.png', () => {
  it('is the 1200×630 the tags promise', () => {
    expect(pngSize('og.png')).toEqual([1200, 630]);
  });
});

describe('the icon PNGs', () => {
  // The manifest (vite.config.ts) and index.html declare these sizes; a
  // browser that gets a different one scales it or skips the icon.
  it.each([
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-maskable-192.png', 192],
    ['icon-maskable-512.png', 512],
    ['apple-touch-icon.png', 180],
  ])('%s is %i square', (name, size) => {
    expect(pngSize(name)).toEqual([size, size]);
  });
});

describe('the manifest icons in vite.config.ts', () => {
  // The install icon is the photographic take-A art. app-icon.svg once led
  // this list as `purpose: 'any'`, and some browsers installed the vector
  // instead of the PNGs.
  const config = readFileSync(resolve(root, 'vite.config.ts'), 'utf8');
  const block = /\bicons:\s*\[([\s\S]*?)\n\s*\],/.exec(config)?.[1] ?? '';
  const icons = [...block.matchAll(/\{([^{}]*)\}/g)].map(([, body]) => ({
    src: /src:\s*'([^']+)'/.exec(body)?.[1],
    sizes: /sizes:\s*'([^']+)'/.exec(body)?.[1],
    purpose: /purpose:\s*'([^']+)'/.exec(body)?.[1],
  }));

  it('lists the take-A PNGs as the any icons', () => {
    expect(icons.filter((i) => i.purpose === 'any')).toEqual([
      { src: 'icon-192.png', sizes: '192x192', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', purpose: 'any' },
    ]);
  });

  it('keeps the maskable pair', () => {
    expect(icons.filter((i) => i.purpose === 'maskable').map((i) => i.src)).toEqual([
      'icon-maskable-192.png',
      'icon-maskable-512.png',
    ]);
  });

  it('does not offer the SVG tile as an install icon', () => {
    expect(icons.length).toBe(4);
    expect(block).not.toContain('app-icon.svg');
    expect(icons.every((i) => i.src?.endsWith('.png'))).toBe(true);
  });
});

describe('public/robots.txt', () => {
  it('lets everything in except the forms stub', () => {
    const robots = readFileSync(resolve(root, 'public', 'robots.txt'), 'utf8');
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
    expect(robots).not.toMatch(/^Disallow: \/$/m);
  });

  it('names the sitemap the build writes, by its absolute address', () => {
    const robots = readFileSync(resolve(root, 'public', 'robots.txt'), 'utf8');
    expect(robots).toMatch(/^Sitemap: https:\/\/trunk\.golf\/sitemap\.xml$/m);
  });
});
