#!/usr/bin/env node
/**
 * Verifies the built `dist/` output after `npm run build`:
 * - /games/nassau/ and /games/wolf/ reference an existing hashed /assets/side-calc-*.js
 *   chunk (never the dev /src/site/sideCalcEntry.ts path) and include the visible fallback.
 * - Every relative chunk imported by side-calc-*.js exists under dist/assets/.
 * - All other generated pages under dist/games/ carry zero <script> tags.
 * - dist/sw.js does not precache /games/, /calculator/, or calculator asset chunks.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const fail = (msg) => {
  console.error(`check-dist FAILED: ${msg}`);
  process.exit(1);
};

if (!existsSync(dist)) fail('dist/ does not exist — run `npm run build` first.');

const swPath = resolve(dist, 'sw.js');
if (!existsSync(swPath)) fail('dist/sw.js is missing.');
const sw = readFileSync(swPath, 'utf8');
for (const forbidden of [
  'games/',
  'calculator/',
  'side-calc-',
  'calculator-core-',
  'assets/calculator-',
]) {
  if (sw.includes(forbidden)) fail(`dist/sw.js precaches forbidden entry matching "${forbidden}".`);
}

const gamesDir = resolve(dist, 'games');
if (!existsSync(gamesDir)) fail('dist/games/ is missing.');
const calcSlugs = new Set(['nassau', 'wolf']);

const entries = readdirSync(gamesDir, { withFileTypes: true }).filter((d) => d.isDirectory());
if (entries.length === 0) fail('No subdirectories found under dist/games/.');

for (const slug of calcSlugs) {
  if (!entries.some((d) => d.name === slug)) fail(`Missing dist/games/${slug}/ directory.`);
}

for (const entry of entries) {
  const htmlPath = resolve(gamesDir, entry.name, 'index.html');
  if (!existsSync(htmlPath)) fail(`Missing ${htmlPath}`);
  const html = readFileSync(htmlPath, 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];

  if (calcSlugs.has(entry.name)) {
    if (scripts.length !== 1) fail(`${entry.name} expected 1 <script>, found ${scripts.length}.`);
    const srcMatch = /\bsrc="([^"]+)"/.exec(scripts[0][1]);
    if (!srcMatch) fail(`${entry.name} <script> has no src attribute.`);
    const src = srcMatch[1];
    if (!/^\/assets\/side-calc-[^/]+\.js$/.test(src)) {
      fail(`${entry.name} script src "${src}" is not a hashed /assets/side-calc-*.js file.`);
    }
    const assetPath = resolve(dist, src.slice(1));
    if (!existsSync(assetPath)) fail(`Referenced chunk ${src} does not exist in dist/.`);
    const js = readFileSync(assetPath, 'utf8');
    for (const [, rel] of js.matchAll(/\bfrom\s*["'](\.[^"']+)["']/g)) {
      const dep = resolve(dirname(assetPath), rel);
      if (!existsSync(dep)) fail(`Chunk ${src} imports missing dependency "${rel}".`);
    }
    if (!html.includes('id="side-calc-fallback"')) {
      fail(`${entry.name} is missing visible #side-calc-fallback.`);
    }
  } else if (scripts.length > 0) {
    fail(`dist/games/${entry.name}/index.html unexpectedly contains ${scripts.length} <script> tag(s).`);
  }
}

console.log(`check-dist OK: verified ${entries.length} pages under dist/games/, side-calc chunk deps, and dist/sw.js.`);
