import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The privacy page makes claims about the code. Each claim here is one the
 * code can be checked against; if a feature changes what leaves the device,
 * the page has to change with it, and this is the reminder.
 */

const root = resolve(__dirname, '..');
const html = readFileSync(resolve(root, 'public', 'privacy.html'), 'utf8');
const md = readFileSync(resolve(root, 'PRIVACY.md'), 'utf8');
const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
const plain = (s: string) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

/** The claims both copies must carry, word for word. */
const CLAIMS = [
  'no accounts, no analytics',
  'local storage',
  'api.opengolfapi.org',
  // The fallback: where it comes from and that searching it sends nothing.
  'offline course list',
  'searched on your device',
  'Course data © OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI (opengolfapi.org)',
  'Netlify Forms',
  'Include this round',
  'compressed, not encrypted',
  'plain JSON',
  'Clear waiting reports',
  'Erase everything',
  // Served at the old address too, where "this site (trunk.golf)" alone is
  // wrong; it says the old address is going and how the rounds come across.
  'pressgolf.netlify.app if that is where you opened Trunk',
  'older address is being retired',
  'restore it at trunk.golf',
  // Scan the card: where the photo goes, what is and is not kept, and what
  // travels with it.
  'Scanning a scorecard',
  "Anthropic's API, where an AI model",
  'shrunk and re-encoded',
  'drops location and camera',
  'handwriting included',
  'neither stores nor logs the photo',
  'https://www.anthropic.com/legal/privacy',
  'https://www.netlify.com/privacy/',
  // Live Link, optional GPS nearby courses, and browser voice setup
  'trunk.golf/api/nearby-courses',
  'rounds it to roughly 110 metres',
  'trunk.golf/api/live-room',
  'temporary 24-hour room',
  // Events: a second room listing the groups' live rooms.
  'trunk.golf/api/live-event',
  'Anyone with the event link can see',
  'never records or uploads audio',
  // The settle-up calculator: a page of its own, and nothing leaves it.
  'trunk.golf/calculator/',
  'runs in your browser and sends nothing',
  // Installing exempts the home screen app, not the Safari tab's copy.
  'exempts it from that limit',
  "keeps its own storage, separate from Safari's",
  // The Wolf rules page's video: nothing from YouTube until a tap, and what
  // YouTube gets after one.
  'Watching a rules video',
  'www.youtube-nocookie.com',
  'loads nothing from YouTube',
  'Only if you tap play',
  'https://policies.google.com/privacy',
  'does not learn whether you watched',
];

describe('the privacy page', () => {
  it('exists as a real file the SPA redirect will not swallow', () => {
    expect(html).toContain('<title>Trunk — Privacy</title>');
    expect(html).toContain('<link rel="canonical" href="https://trunk.golf/privacy.html" />');
  });

  it('makes the same claims in the page and in PRIVACY.md', () => {
    const htmlPlain = plain(html);
    const mdPlain = plain(md);
    for (const claim of CLAIMS) {
      expect(html.includes(claim) || htmlPlain.includes(claim), `privacy.html: ${claim}`).toBe(true);
      expect(md.includes(claim) || mdPlain.includes(claim), `PRIVACY.md: ${claim}`).toBe(true);
    }
    expect(html).toContain('href="https://www.openstreetmap.org/copyright"');
    expect(html).toContain('href="https://opengolfapi.org"');
    expect(html).toContain('href="/courses/opengolfapi-us.json"');
    expect(html).not.toContain('Contains data from OpenGolfAPI');
    expect(md).not.toContain('Contains data from OpenGolfAPI');
  });

  it('names the one external API the app calls, and nothing else', () => {
    // If a second host ever appears in connect-src, the page must say what it
    // is for. Read the CSP so the two cannot drift apart silently.
    const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)![1];
    const connect = /connect-src ([^;]+)/.exec(csp)![1].split(/\s+/).filter((s) => s.startsWith('http'));
    expect(connect).toEqual(['https://api.opengolfapi.org']);
    for (const host of connect) expect(html).toContain(host.replace('https://', ''));
  });

  it('names every host a page may frame', () => {
    // frame-src is the rules video's player. A second framed host would be a
    // second site that runs inside Trunk's pages; the page must say so first.
    const toml = readFileSync(resolve(root, 'netlify.toml'), 'utf8');
    const csp = /Content-Security-Policy = "([^"]+)"/.exec(toml)![1];
    const frame = /frame-src ([^;]+)/.exec(csp)![1].split(/\s+/).filter((s) => s.startsWith('http'));
    expect(frame.length).toBeGreaterThan(0);
    for (const host of frame) {
      expect(html, `privacy.html: ${host}`).toContain(host.replace('https://', ''));
      expect(md, `PRIVACY.md: ${host}`).toContain(host.replace('https://', ''));
    }
  });

  it('points people at the renamed GitHub repo', () => {
    for (const [name, text] of [['privacy.html', html], ['PRIVACY.md', md]] as const) {
      expect(text, name).toContain('github.com/thetechjam/trunk-golf');
      expect(text, name).not.toContain('github.com/thetechjam/press-golf');
    }
    expect(html).toContain('href="https://github.com/thetechjam/trunk-golf"');
  });

  it('is linked from the README', () => {
    expect(readme).toMatch(/\(\.\/PRIVACY\.md\)|\(PRIVACY\.md\)|privacy\.html/);
  });
});
