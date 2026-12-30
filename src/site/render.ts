import type { GameResult, Round } from '../types';
import { GAMES, activeResults } from '../games';
import { GAME_RULES, SCRAMBLE_RULES } from '../games/rules';
import { computeSettlement, formatMoney, formatSignedMoney, STAKE_UNIT } from '../games/settlement';
import { MAX_MEMBERS, MAX_TEAMS, MIN_MEMBERS } from '../games/scramble';
import { CHANNEL_URL } from '../videos';
import { COPY, type PageVideo } from './content';
import { EXAMPLES, type Example } from './examples';
import {
  GUIDES,
  type GuideCta,
  type GuideSection,
  type GuideTable,
  type InlinePart,
  type InlineTarget,
} from './guides';
import {
  CALCULATOR_PATH,
  GAMES_INDEX_PATH,
  GAME_PAGES,
  GUIDE_PAGES,
  SITE_ORIGIN,
  deepLink,
  gamePath,
  guideFor,
  pageFor,
  type GamePage,
  type GuidePage,
  type PageGame,
} from './pages';

/**
 * The rules pages and their index, as HTML strings.
 *
 * Pure: no DOM, no file system, nothing but the app's own data in and a page
 * out, so the suite can check every page with plain string matching and the
 * build can write them without a browser. The Vite plugin in vite.config.ts
 * is the only caller that writes them anywhere.
 *
 * Most pages carry no script at all; only calculator-enabled game pages
 * (Nassau and Wolf) load a single same-origin module script (`script-src 'self'`).
 */

/** Rules pages that embed an interactive side-game payout calculator. */
export const SIDE_CALC_GAMES: ReadonlySet<PageGame> = new Set<PageGame>(['nassau', 'wolf']);

/** Dev/default module path for the side-game calculator; the build swaps in the hashed asset path. */
export const SIDE_CALC_SCRIPT_SRC = '/src/site/sideCalcEntry.ts';

export interface RenderSiteOptions {
  /** Override the `<script type="module" src="...">` URL on side-calc game pages (used by Vite build). */
  sideCalcScript?: string;
}

/** Text into HTML, for element content and double-quoted attributes alike. */
export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PageMeta {
  /** Site path, with its trailing slash: `/games/wolf/`. */
  path: string;
  title: string;
  description: string;
}

/** The card a shared link unfurls into: the app's own, as /welcome/ uses. */
const OG_IMAGE = `${SITE_ORIGIN}/og.png`;
const OG_ALT = 'Trunk — golf side games. Settle it at the trunk.';

/**
 * Everything in the head after the charset and viewport: the title, the
 * description, the canonical address and the link-unfurl tags.
 *
 * `stylesheet` is off for the calculator, whose stylesheet arrives through its
 * script's bundle (Vite puts the link in at build time) — a link here would be
 * a file Vite cannot find while building that page.
 */
export function headTags(meta: PageMeta, { stylesheet = true } = {}): string {
  const url = `${SITE_ORIGIN}${meta.path}`;
  const title = esc(meta.title);
  const description = esc(meta.description);
  return [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}">`,
    `<meta name="theme-color" content="#14694e">`,
    `<link rel="canonical" href="${url}">`,
    `<link rel="icon" type="image/svg+xml" href="/favicon.svg">`,
    `<link rel="preload" href="/fonts/oswald-latin.woff2" as="font" type="font/woff2" crossorigin>`,
    ...(stylesheet ? [`<link rel="stylesheet" href="/games/site.css">`] : []),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Trunk">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:image" content="${OG_IMAGE}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${esc(OG_ALT)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${OG_IMAGE}">`,
  ].join('\n');
}

/** The bar across the top: the wordmark home to the app, and the two site pages. */
export function siteHeader(): string {
  return `<header class="site-head">
  <div class="wrap">
    <a class="lockup" href="/"><img src="/mark-3d.webp" width="143" height="144" alt="">Trunk</a>
    <nav aria-label="Site">
      <a href="${GAMES_INDEX_PATH}">Rules</a>
      <a href="${CALCULATOR_PATH}">Calculator</a>
      <a class="btn btn-gold" href="/">Open Trunk</a>
    </nav>
  </div>
</header>`;
}

/**
 * The welcome page's footer, less its course-data credit: these pages show no
 * course data, so there is nothing of OpenStreetMap's on them to credit.
 */
export function siteFooter(): string {
  return `<footer class="site-foot">
  <div class="wrap">
    <span class="sign">Scored with Trunk &middot; trunk.golf</span>
    <nav aria-label="Footer">
      <a href="/">Open the app</a>
      <a href="${GAMES_INDEX_PATH}">Rules</a>
      <a href="${CALCULATOR_PATH}">Calculator</a>
      <a href="/privacy.html">Privacy</a>
      <a href="${CHANNEL_URL}" rel="noopener">YouTube</a>
      <a href="https://github.com/thetechjam/trunk-golf" rel="noopener">Source</a>
    </nav>
  </div>
</footer>`;
}

function page(meta: PageMeta, main: string, { scriptSrc }: { scriptSrc?: string } = {}): string {
  const script = scriptSrc ? `\n<script type="module" src="${esc(scriptSrc)}"></script>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!--
  Generated at build time from the app's own rules and scoring engines
  (src/site/). Do not edit the output: change src/site/ or the engine.
-->
${headTags(meta)}${script}
</head>
<body>
${siteHeader()}
<main class="wrap page">
${main}
</main>
${siteFooter()}
</body>
</html>
`;
}

// --- One format's facts ---------------------------------------------------

interface Format {
  id: PageGame;
  label: string;
  blurb: string;
  players: string;
  rules: string;
  /** What one stake buys, as the app says it: "per skin". */
  unit: string;
}

/**
 * A format's facts, from the registry — or, for the scramble, from the
 * scramble module's own limits, since it is not a registry game.
 */
export function formatOf(id: PageGame): Format {
  if (id === 'scramble') {
    return {
      id,
      label: 'Scramble',
      blurb: `Teams of ${MIN_MEMBERS} to ${MAX_MEMBERS} playing one ball, with a tee-shot minimum and a shotgun start.`,
      players: `Teams of ${MIN_MEMBERS} to ${MAX_MEMBERS}, up to ${MAX_TEAMS} teams on one phone`,
      rules: SCRAMBLE_RULES,
      unit: 'team',
    };
  }
  const g = GAMES.find((m) => m.id === id)!;
  const count =
    g.maxPlayers != null && g.maxPlayers === g.minPlayers
      ? `Exactly ${g.minPlayers}`
      : g.minPlayers === 1
        ? '1 or more (2 or more to play for money)'
        : `${g.minPlayers} or more`;
  const note = COPY[id].playersNote;
  return {
    id,
    label: g.label,
    blurb: g.blurb,
    players: note ? `${count} (${note})` : count,
    rules: GAME_RULES[id],
    unit: STAKE_UNIT[id],
  };
}

/**
 * Rules text in paragraphs of two sentences, which reads better on a page
 * than the single block the app shows in a sheet. Split only between
 * sentences, so the words are exactly the app's: "e.g." is not a sentence end.
 */
export function rulesParagraphs(text: string): string[] {
  const sentences = text.split(/(?<!\be\.g\.)(?<=[.!?]["”]?)\s+(?=["“A-Z])/);
  const out: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) out.push(sentences.slice(i, i + 2).join(' '));
  return out;
}

// --- A rules video ---------------------------------------------------------

/** The only host a rules page ever frames, and only after a tap. Must match frame-src in netlify.toml. */
export const VIDEO_FRAME_ORIGIN = 'https://www.youtube-nocookie.com';
export const videoWatchUrl = (id: string): string => `https://youtu.be/${id}`;
export const videoEmbedUrl = (id: string): string => `${VIDEO_FRAME_ORIGIN}/embed/${id}?autoplay=1&rel=0`;

/**
 * The poster's look: the picture filling the frame and a gold play button on
 * it. Inline, because this document has no address of its own to link a
 * stylesheet from, and the CSP allows inline styles (never inline scripts).
 */
const POSTER_STYLE = [
  'html,body{height:100%;margin:0;background:#0b3d2e}',
  'a{display:block;position:relative;height:100%}',
  'img{display:block;width:100%;height:100%;object-fit:cover}',
  'span{position:absolute;inset:0;margin:auto;width:76px;height:76px;border-radius:50%;background:rgba(7,42,32,.86);border:3px solid #e7b53c}',
  'span::after{content:"";position:absolute;left:29px;top:21px;border-style:solid;border-width:16px 0 16px 26px;border-color:transparent transparent transparent #e7b53c}',
  'a:focus-visible span{outline:4px solid #fff;outline-offset:4px}',
].join('');

/**
 * The document inside the frame before the tap: a link around the poster.
 * Unescaped HTML; videoFigure escapes it once more as the srcdoc value.
 *
 * The link is the whole play button and needs no script: tapping it
 * navigates the frame itself to YouTube's player, which starts playing.
 * Until then the only file this loads is the poster, from this site.
 */
export function videoPosterDoc(video: PageVideo): string {
  const { src, width, height } = video.poster;
  return (
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Play the video</title>` +
    `<style>${POSTER_STYLE}</style>` +
    `<a href="${esc(videoEmbedUrl(video.id))}" aria-label="${esc(`Play the video: ${video.title}`)}">` +
    `<img src="${esc(src)}" width="${esc(String(width))}" height="${esc(String(height))}" alt=""><span></span></a></html>`
  );
}

/**
 * The figure: the frame and its caption.
 *
 * - No `src` on the frame, ever: with one, the browser would contact YouTube
 *   as the page loads, before anybody asked to watch anything. `srcdoc` holds
 *   the poster instead, and only a tap on it leaves this site.
 * - The `allow` list names the player's origin. A `srcdoc` frame's default
 *   `allow` target is this site, so a bare `allow="autoplay"` would not reach
 *   the player the frame navigates to (picture-in-picture was refused that way).
 * - `referrerpolicy`: YouTube's player refuses to play when it gets no
 *   referrer, so the frame sends this site's origin: the same policy the
 *   site's Referrer-Policy header (netlify.toml) sets everywhere else.
 *
 * The caption's plain link is for a browser that shows no frame at all.
 */
export function videoFigure(video: PageVideo): string {
  const o = VIDEO_FRAME_ORIGIN;
  const allow = `autoplay ${o}; encrypted-media ${o}; picture-in-picture ${o}; fullscreen ${o}`;
  return `<figure class="video">
<iframe class="video-frame" title="${esc(`Video: ${video.title}`)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="${esc(allow)}" srcdoc="${esc(videoPosterDoc(video))}"></iframe>
<figcaption>${esc(video.caption)} Nothing loads from YouTube until you tap play. <a href="${esc(videoWatchUrl(video.id))}" rel="noopener">Watch it on YouTube</a></figcaption>
</figure>`;
}

const startLabel = (f: Format): string =>
  f.id === 'scramble' ? 'Start a scramble' : `Start a ${f.label} game`;

// --- The worked example ---------------------------------------------------

/** The result the page shows: the registry's, titled as the app titles it. */
export function exampleResult(ex: Example): GameResult {
  return activeResults(ex.round)[0];
}

function scoreTable(ex: Example, label: string): string {
  const r = ex.round;
  const notes = ex.notes?.(r);
  const head = [
    '<th scope="col">Hole</th>',
    '<th scope="col">Par</th>',
    ...r.players.map((p) => `<th scope="col">${esc(p.name)}</th>`),
    ...(notes ? [`<th scope="col">${esc(ex.notesLabel ?? 'Notes')}</th>`] : []),
  ].join('');
  const rows = r.holes
    .map((h) => {
      const cells = [
        `<th scope="row">${h.number}</th>`,
        `<td>${h.par}</td>`,
        ...r.players.map((p) => `<td>${r.scores[h.number]?.[p.id] ?? '—'}</td>`),
        ...(notes ? [`<td class="note">${esc(notes[h.number] ?? '')}</td>`] : []),
      ];
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('\n');
  return `<div class="table-wrap">
<table class="card">
<caption>${esc(label)} example: the card, hole by hole</caption>
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>`;
}

function standingsTable(result: GameResult, head: string): string {
  const byPlayer = result.standings.every((s) => s.playerId);
  const th = byPlayer
    ? `<th scope="col">Place</th><th scope="col">${esc(head)}</th><th scope="col">Result</th>`
    : `<th scope="col">${esc(head)}</th><th scope="col">Result</th>`;
  const rows = result.standings
    .map((s) =>
      byPlayer
        ? `<tr><td>${s.rank}</td><th scope="row">${esc(s.label)}</th><td>${esc(s.detail)}</td></tr>`
        : `<tr><th scope="row">${esc(s.label)}</th><td>${esc(s.detail)}</td></tr>`
    )
    .join('\n');
  return `<div class="table-wrap">
<table class="standings">
<caption>${esc(result.title)}: ${esc(result.status)}</caption>
<thead><tr>${th}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>`;
}

function moneyBlock(ex: Example): string {
  const r: Round = ex.round;
  const s = computeSettlement(r);
  const game = s.perGame[0];
  const verb = ex.payVerb ?? 'pays';
  const nets = r.players
    .map((p) => `<tr><th scope="row">${esc(p.name)}</th><td>${esc(formatSignedMoney(s.totals[p.id]))}</td></tr>`)
    .join('\n');
  const payments = s.transactions.length
    ? `<ul class="payments">\n${s.transactions
        .map((t) => `<li>${esc(t.from)} ${verb} ${esc(t.to)} <b>${esc(formatMoney(t.amount))}</b></li>`)
        .join('\n')}\n</ul>`
    : '<p>Nobody owes anybody anything.</p>';
  return `<h3>Who pays whom</h3>
<p>At ${esc(formatMoney(game.stake))} per ${esc(game.unit)}:</p>
<div class="table-wrap">
<table class="nets">
<caption>Each ${r.options.scramble ? 'team' : 'player'}’s net</caption>
<thead><tr><th scope="col">${r.options.scramble ? 'Team' : 'Player'}</th><th scope="col">Net</th></tr></thead>
<tbody>
${nets}
</tbody>
</table>
</div>
${payments}`;
}

const STANDINGS_HEAD: Partial<Record<PageGame, string>> = {
  matchPlay: 'Side',
  vegas: 'Side',
  nassau: 'Bet',
  sixes: 'Segment',
  scramble: 'Team',
};

function exampleSection(f: Format): string {
  const ex = EXAMPLES[f.id];
  const result = exampleResult(ex);
  const extra = ex.extra?.(ex.round) ?? [];
  return `<section aria-labelledby="example">
<h2 id="example">A worked example</h2>
<p>${esc(ex.setup)}</p>
${scoreTable(ex, f.label)}
<h3>The result</h3>
${standingsTable(result, STANDINGS_HEAD[f.id] ?? 'Player')}
${result.note ? `<p class="engine-note">${esc(result.note)}</p>` : ''}
${extra.map((line) => `<p class="engine-note">${esc(line)}</p>`).join('\n')}
${moneyBlock(ex)}
<p class="fine">Scored by the same code that scores the game in the app, every time this page is built.</p>
</section>`;
}

// --- Guide page helpers ---------------------------------------------------

function inlineHref(target: InlineTarget): string {
  if (target.kind === 'calculator') return CALCULATOR_PATH;
  if (target.kind === 'guide') return gamePath(guideFor(target.id)!.slug);
  return gamePath(pageFor(target.id)!.slug);
}

function renderInline(parts: InlinePart[]): string {
  return parts
    .map((p) => (typeof p === 'string' ? esc(p) : `<a href="${inlineHref(p.to)}">${esc(p.label)}</a>`))
    .join('');
}

function renderGuideCtas(ctas: GuideCta[]): string {
  const links = ctas
    .map((c) => {
      const href = 'game' in c ? deepLink(c.game) : c.href;
      const cls = c.style === 'outline' ? 'btn btn-outline' : 'btn btn-green';
      return `<a class="${cls}" href="${href}">${esc(c.label)}</a>`;
    })
    .join('\n');
  return `<p class="cta-row">\n${links}\n</p>`;
}

function renderGuideTable(t: GuideTable): string {
  const head = t.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('');
  const rows = t.rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.head)}</th>${r.cells.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`
    )
    .join('\n');
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(t.caption)}">
<table class="guide-table guide-table--${t.kind}">
<caption>${esc(t.caption)}</caption>
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div>`;
}

function renderGuideSection(s: GuideSection): string {
  const parts: string[] = [
    `<section aria-labelledby="${esc(s.id)}">`,
    `<h2 id="${esc(s.id)}">${esc(s.heading)}</h2>`,
  ];
  if (s.paragraphs) {
    for (const p of s.paragraphs) parts.push(`<p>${renderInline(p)}</p>`);
  }
  if (s.bullets) {
    const items = s.bullets
      .map((b) => `<li><strong>${esc(b.lead)}</strong> — ${renderInline(b.body)}</li>`)
      .join('\n');
    parts.push(`<ul class="guide-list">\n${items}\n</ul>`);
  }
  if (s.tables) {
    for (const t of s.tables) parts.push(renderGuideTable(t));
  }
  if (s.afterParagraphs) {
    for (const p of s.afterParagraphs) parts.push(`<p>${renderInline(p)}</p>`);
  }
  if (s.note) {
    parts.push(`<p class="engine-note">${renderInline(s.note)}</p>`);
  }
  if (s.ctas) {
    parts.push(renderGuideCtas(s.ctas));
  }
  parts.push('</section>');
  return parts.join('\n');
}

function sideCalcSection(id: PageGame): string {
  if (!SIDE_CALC_GAMES.has(id)) return '';
  const isNassau = id === 'nassau';
  const heading = isNassau ? 'Nassau payout calculator' : 'Wolf payout calculator';
  const intro = isNassau
    ? 'Scored your Nassau on paper? Pick who won each bet, add any presses, and get each player’s net and the fewest payments to settle up. Nothing is stored or sent anywhere.'
    : 'Scored Wolf on paper? Type each player’s total points — or log holes one by one below — and get each player’s net and the fewest payments to settle up. Nothing is stored or sent anywhere.';
  const noscript = isNassau
    ? `The Nassau calculator needs JavaScript, which is off in this browser. <a href="${deepLink('nassau')}">Trunk</a> scores Nassau and works out the settle-up automatically.`
    : `The Wolf calculator needs JavaScript, which is off in this browser. <a href="${deepLink('wolf')}">Trunk</a> scores Wolf and works out the settle-up automatically.`;
  return `\n<section class="side-calc-section" aria-labelledby="calculator">
<h2 id="calculator">${esc(heading)}</h2>
<p>${esc(intro)}</p>
<noscript>
<style>#side-calc-fallback{display:none}</style>
<p class="engine-note">${noscript}</p>
</noscript>
<p id="side-calc-fallback" class="engine-note side-calc-fallback">Loading calculator… If it doesn’t appear, reload the page or use the <a href="${CALCULATOR_PATH}">settle-up calculator</a>.</p>
<form id="side-calc" class="calc side-calc" data-game="${esc(id)}" hidden novalidate></form>
</section>\n`;
}

// --- The pages ------------------------------------------------------------

export function renderGamePage(p: GamePage, opts: RenderSiteOptions = {}): string {
  const f = formatOf(p.id);
  const copy = COPY[p.id];
  const h1 = copy.h1 ?? `How to play ${copy.name} in golf`;
  const cta = `<a class="btn btn-green" href="${deepLink(p.id)}">${esc(startLabel(f))}</a>`;
  const related = copy.related
    .map((id) => {
      const rp = pageFor(id)!;
      const rf = formatOf(id);
      return `<li><a href="${gamePath(rp.slug)}">${esc(rf.label)}</a> — ${esc(rf.blurb)}</li>`;
    })
    .join('\n');
  const relatedGuides = copy.relatedGuides?.length
    ? `\n<h3>Format guides</h3>\n<ul class="related">\n${copy.relatedGuides
        .map((id) => {
          const rg = guideFor(id)!;
          const rcopy = GUIDES[id];
          return `<li><a href="${gamePath(rg.slug)}">${esc(rcopy.label)}</a> — ${esc(rcopy.blurb)}</li>`;
        })
        .join('\n')}\n</ul>`
    : '';

  const main = `<p class="eyebrow"><a href="${GAMES_INDEX_PATH}">Golf side games</a></p>
<h1>${esc(h1)}</h1>
<p class="lede">${esc(copy.lede ?? f.blurb)}</p>
<dl class="facts">
  <div><dt>Players</dt><dd>${esc(f.players)}</dd></div>
  <div><dt>Stake</dt><dd>Per ${esc(f.unit)}</dd></div>
</dl>
<p class="cta-row">${cta}</p>

<section aria-labelledby="rules">
<h2 id="rules">The rules</h2>
${rulesParagraphs(f.rules).map((t) => `<p>${esc(t)}</p>`).join('\n')}
${copy.video ? videoFigure(copy.video) : ''}
</section>

<section aria-labelledby="money">
<h2 id="money">How the money works</h2>
${copy.money.map((t) => `<p>${esc(t)}</p>`).join('\n')}
<p>However many games a group plays at once, Trunk adds each player’s games together and settles the round in the fewest payments. Scored on paper? The <a href="${CALCULATOR_PATH}">settle-up calculator</a> does that part.</p>
</section>
${sideCalcSection(p.id)}
${exampleSection(f)}

<section aria-labelledby="questions">
<h2 id="questions">Questions</h2>
${copy.faq.map((q) => `<h3>${esc(q.q)}</h3>\n<p>${esc(q.a)}</p>`).join('\n')}
</section>

<section aria-labelledby="related">
<h2 id="related">Played with it</h2>
<ul class="related">
${related}
</ul>${relatedGuides}
</section>

<section class="cta-final" aria-labelledby="play">
<h2 id="play">Play it on your next round</h2>
<p>Trunk keeps the score and the money on one phone, then works out who pays whom. Free, no account, no app store.</p>
<p class="cta-row">${cta}</p>
</section>`;

  const scriptSrc = SIDE_CALC_GAMES.has(p.id)
    ? (opts.sideCalcScript ?? SIDE_CALC_SCRIPT_SRC)
    : undefined;
  return page(
    { path: gamePath(p.slug), title: copy.title, description: copy.description },
    main,
    { scriptSrc }
  );
}

export function renderGuidePage(g: GuidePage): string {
  const copy = GUIDES[g.id];
  const facts = copy.facts
    .map((f) => `  <div><dt>${esc(f.term)}</dt><dd>${esc(f.value)}</dd></div>`)
    .join('\n');
  const sections = copy.sections.map(renderGuideSection).join('\n\n');
  const related = [
    ...copy.relatedGames.map((id) => {
      const rp = pageFor(id)!;
      const rf = formatOf(id);
      return `<li><a href="${gamePath(rp.slug)}">${esc(rf.label)}</a> — ${esc(rf.blurb)}</li>`;
    }),
    ...copy.relatedGuides.map((id) => {
      const rg = guideFor(id)!;
      const rcopy = GUIDES[id];
      return `<li><a href="${gamePath(rg.slug)}">${esc(rcopy.label)}</a> — ${esc(rcopy.blurb)}</li>`;
    }),
  ].join('\n');

  const main = `<p class="eyebrow"><a href="${GAMES_INDEX_PATH}">Golf side games</a></p>
<h1>${esc(copy.h1)}</h1>
<p class="lede">${esc(copy.lede)}</p>
<dl class="facts">
${facts}
</dl>

${sections}

<section aria-labelledby="questions">
<h2 id="questions">Questions</h2>
${copy.faq.map((q) => `<h3>${esc(q.q)}</h3>\n<p>${esc(q.a)}</p>`).join('\n')}
</section>

<section aria-labelledby="related">
<h2 id="related">Related formats and guides</h2>
<ul class="related">
${related}
</ul>
</section>

<section class="cta-final" aria-labelledby="play">
<h2 id="play">${esc(copy.finalCta.heading)}</h2>
<p>${renderInline(copy.finalCta.body)}</p>
${renderGuideCtas(copy.finalCta.ctas)}
</section>`;

  return page({ path: gamePath(g.slug), title: copy.title, description: copy.description }, main);
}

export const INDEX_META: PageMeta = {
  path: GAMES_INDEX_PATH,
  title: 'Golf side games: rules and payouts for every format — Trunk',
  description: `Rules for ${GAME_PAGES.length} golf side games — Nassau, skins, Wolf, Vegas and more — with how the money works and a worked example of each.`,
};

export function renderGamesIndex(): string {
  const cards = GAME_PAGES.map((p) => {
    const f = formatOf(p.id);
    return `<li class="format">
  <h2><a href="${gamePath(p.slug)}">${esc(f.label)}</a></h2>
  <p>${esc(f.blurb)}</p>
  <p class="players">Players: ${esc(f.players)}</p>
</li>`;
  }).join('\n');

  const guideCards = GUIDE_PAGES.map((g) => {
    const c = GUIDES[g.id];
    return `<li class="format">
  <h3><a href="${gamePath(g.slug)}">${esc(c.label)}</a></h3>
  <p>${esc(c.blurb)}</p>
</li>`;
  }).join('\n');

  const main = `<p class="eyebrow">Golf side games</p>
<h1>Golf side games and how the money works</h1>
<p class="lede">The rules for every format Trunk scores, how each one pays, and a worked example of each — scored by the app itself.</p>
<ul class="formats">
${cards}
</ul>
<section aria-labelledby="guides">
<h2 id="guides">Format guides</h2>
<p>Formats people search for and compare before the first tee.</p>
<ul class="formats">
${guideCards}
</ul>
</section>
<section class="cta-final" aria-labelledby="paper">
<h2 id="paper">Scored it on paper?</h2>
<p>Type in what everyone won or lost and the <a href="${CALCULATOR_PATH}">settle-up calculator</a> works out the fewest payments. Or <a href="/">open Trunk</a> and let it keep the score next time.</p>
</section>`;

  return page(INDEX_META, main);
}

/** Every generated page by its path, for the plugin, the dev server and the tests. */
export function renderSite(opts: RenderSiteOptions = {}): Map<string, string> {
  const out = new Map<string, string>();
  out.set(GAMES_INDEX_PATH, renderGamesIndex());
  for (const p of GAME_PAGES) out.set(gamePath(p.slug), renderGamePage(p, opts));
  for (const g of GUIDE_PAGES) out.set(gamePath(g.slug), renderGuidePage(g));
  return out;
}

// --- The calculator's shell ----------------------------------------------

export const CALCULATOR_META: PageMeta = {
  path: CALCULATOR_PATH,
  title: 'Golf bet settle-up calculator: fewest payments — Trunk',
  description:
    'Type in what each player won or lost on the round and get the fewest payments that settle the group. Runs in your browser; nothing is sent anywhere.',
};

/**
 * Fills the calculator's hand-written page (calculator/index.html) with the
 * shared head, header and footer. Run by the plugin's transformIndexHtml, and
 * by the tests on the same file, so both see the page the build serves.
 */
export function fillCalculatorHtml(html: string): string {
  return html
    .replace('<!-- site:head -->', headTags(CALCULATOR_META, { stylesheet: false }))
    .replace('<!-- site:header -->', siteHeader())
    .replace('<!-- site:footer -->', siteFooter());
}
