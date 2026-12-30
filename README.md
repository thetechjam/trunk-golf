[![CI](https://github.com/thetechjam/trunk-golf/actions/workflows/ci.yml/badge.svg)](https://github.com/thetechjam/trunk-golf/actions/workflows/ci.yml)

# Trunk ⛳️

**Trunk** (formerly Press) is a mobile-first web app for tracking golf
side-games. One scorekeeper enters scores for the whole group on a single
phone, and Trunk does the math — live leaderboards and running money totals
while you play, then a settle-up summary at the end.

No accounts, no sign-up, nothing to install from a store. It runs in your
browser, works offline, and keeps your rounds on your device. Four optional
features talk to small Netlify serverless functions when you tap them —
*Scan the card* (scorecard OCR), *Nearby courses* (GPS course auto-detect),
*Live Link* (ephemeral 24-hour spectator / Cart 2 co-scoring rooms) and
*Events* (a 24-hour board over several groups' Live Links) — see
[PRIVACY.md](./PRIVACY.md) for exactly what leaves the device and when.

**▶️ Live app: [trunk.golf](https://trunk.golf)**

**🎬 Promo: [youtu.be/O3YKDwsGfwI](https://youtu.be/O3YKDwsGfwI)** — Trunk in 80 seconds

**Landing page: [trunk.golf/welcome/](https://trunk.golf/welcome/)** — the
page to send people who have not opened the app yet. It is a static file,
`public/welcome/index.html` with its images beside it, not part of the React
app, and the service worker neither precaches it nor answers it with the app
shell. It must stay script-free: the site CSP (`netlify.toml`) blocks inline
scripts. `src/welcomePage.test.ts` checks that, its links and images, and
that it names every game.

<p align="center">
  <img src="docs/screenshots/setup.png" width="180" alt="New Round: four players with handicaps, a saved course loaded, Nassau, Skins and Junk picked" />
  <img src="docs/screenshots/hole.png" width="180" alt="The Hole tab mid-round: one row per player with score chips, and the money ticker showing who is up" />
  <img src="docs/screenshots/board.png" width="180" alt="The Board: live Nassau, Skins and Junk standings with the running money" />
  <img src="docs/screenshots/scoreboard.png" width="180" alt="The shareable scoreboard image: final standings, money and awards on the felt" />
</p>
<p align="center"><sub>Real screenshots of the production build at phone width — <code>npm run screenshots:capture</code> regenerates them. The <a href="docs/screenshots/results.png">full Results screen</a> shows the settle-up and the awards.</sub></p>

**Rules for every game: [trunk.golf/games/](https://trunk.golf/games/)** and
**the settle-up calculator: [trunk.golf/calculator/](https://trunk.golf/calculator/)**
— see [Rules pages and the calculator](#rules-pages-and-the-calculator).

## Games

- **Stroke play** — gross or net, with regular-round `X` pick-ups
- **Match play** — 1v1 and 2v2 best-ball (with 1-tap auto-balanced teams)
- **Skins** — carryovers, gross/net, validation and doubles toggles
- **Stableford** — standard or modified
- **Wolf** — partner, lone, or blind off the tee
- **Vegas** — 2v2, scores written side by side, with an optional birdie flip
- **Quota** — beat your own points target, set by your handicap
- **Nassau** — 1v1 and 2v2, with manual and automatic cascading presses
- **Junk** — greenies, sandies, barkies, polies, arnies, and chip-ins
- **Nine Point** — 3-player 5-3-1, nine points split every hole
- **Sixes (6-6-6)** — 4-player rotating 2v2 partners every six holes
- **Bingo Bango Bongo** — first on green, closest to pin, first in hole
- **Golf League** — Thursday-night format (A/B singles + combined team match, league points)
- **Scramble** — teams of two to four playing one ball, with whose shot it was, a tee-shot minimum and a shotgun start

Quick Picks, a Casual Handicap Estimator (*"Usually shoots ~85 / ~95 / ~105"*),
smart game recommendations for mixed handicap spreads, Saved Crews, GPS nearby
course auto-detect, Tee Box presets, and typed/voice quick setup (*"Me, Alex,
Ben, Dan at Pebble, $5 skins, $10 Nassau"*) get a group off the first tee in
seconds.

Net scoring with per-hole handicap strokes is supported throughout — one stroke
per hole down the stroke index, and a second on the hardest holes when a
handicap exceeds the hole count. Match Play and Nassau follow the Rules of
Handicapping (Appendix C): the lowest handicap in the match plays off scratch
and the others receive the difference, cut to 90% in a four-ball. Save a
course's pars and stroke indexes once and reload them with a tap, or pull them
live from course search, which falls back to an offline course list when the
service does not answer. Course data ©
[OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL
1.0) via [OpenGolfAPI](https://opengolfapi.org); the offline list
(`public/courses/opengolfapi-us.json`, rebuilt as below), the committed crawl
it is built from (`scripts/data/opengolfapi-us-crawl.ndjson.gz`) and that
crawl's manifest (`scripts/data/opengolfapi-us-crawl.json`) are published
under the same licence. A card's stroke index is used only when its pars add up to
the course's listed par and the index ranks the holes the way a real one does;
otherwise it is left out and New Round says why.

## Scramble

A scramble has its own setup, beside League on Home: up to four teams of two
to four, a starting hole for a shotgun start, and how many times each
player's drive has to be used. Each team is one row on the card, so the score,
the Board, the money ("$5 per team", low team takes it from each of the
others) and sharing work as they do for any round. Under each team's score a
tap says whose tee shot was played — and, behind *All shots*, whose ball was
played on every shot after it. The Board and Results keep a Tee shots card per
team: each player's drives against the minimum, and a plain note when every
drive left is spoken for or the minimum can no longer be met.

## Events

For a big game across several groups, Home's **Event** row names the event and
two optional buy-in pots — skins across the field, and low score — then opens
New Round for the organizer's own group. Starting that round turns on its Live
Link and creates an event link (`#event=CODE`) to send to one person in each
other group; they tap **Score my group** and get New Round with the course
filled in. The event board ranks the whole field against par, counts a skin
once every group has played the hole, and shows what each pot is paying
(winner-take-all up to five players, 60/40 from six, 50/30/20 from twelve, ties
split). Each group's own games stay on its own card. Event boards last 24
hours and need signal; a group that starts with none scores as usual and joins
from the card's **Event** button later.

## Settling up

Play for **Cash ($)**, **Points**, or **Drinks**. Set a stake per game and Trunk
tracks everyone's net result live during the round — a pinned cumulative money
strip with per-hole swings, `Strokes ⓘ` breakdowns, and a hole-by-hole **Money
Swing** chart on Results — then resolves the final total into the fewest
payments needed to settle the whole group (exactly, for up to twelve people with
money to move; past that, at most one payment per person). Mark transfers paid,
jump straight to **Venmo** (`@handle`), **Cash App** (`$cashtag`), **Apple Cash
/ Text**, or **Zelle / Copy**, track unpaid carry-over balances in Stats'
**Running Tab**, or apply winnings straight to a shared 19th-hole **Bar Tab**.

## Awards

A finished round hands out a few superlatives — Shot of the Day, The Snowman,
The ATM, Sandbagger, Wolf's Gamble — ranked by how notable they are and capped
so no one player takes the whole card. They show on the Results screen and on
the shared scoreboard image, and each one cites the number behind it.

## Wrapped and the sample round

Any year with three counted rounds gets a **Wrapped** card on Stats — rounds,
holes, money moved, and who was The Bank and the ATM of the Year — and Home
offers it from mid-November to the end of January. An empty Home offers **Try a
sample round**: nine holes, six already scored, skins riding, and nothing
saved.

## Sharing & Live Links

Results go out as an **Augusta Leaderboard** image, a **Thermal Clubhouse
Receipt** image, a full scorecard image, or plain text — and the round itself
can be handed to another phone by link or QR code. For live rounds, tap **Live**
on the Play screen to open an optional 24-hour spectator link (`#live=CODE`) or
Cart 2 co-scoring link (`#live=CODE&edit=TOKEN`) with conflict-free offline
sync — still with zero accounts or installs. Offline snapshot links pack the
whole round into the URL fragment so they open with no signal; an arriving round
is held behind a "Keep it" button rather than saved unasked.

Saved courses can be sent the same way — the other phone gets the pars and
stroke indexes you checked, sees the card laid out before saving anything, and
is told if it differs from one they already have.

Mid-round, the same link hands the card over: the other phone carries on
scoring from where you left off. If both phones end up scoring the same round,
Trunk compares the two and asks which card is the real one — or keeps both —
rather than picking one on a timestamp.

## Getting started

Requires [Node](https://nodejs.org) 24+ (see `.nvmrc`).

```bash
npm install
npm run dev            # local dev server
npm run dev -- --host  # expose on your LAN to test on a phone
```

Other scripts:

```bash
npm run test       # run the scoring-engine test suite
npm run typecheck  # tsc -b --noEmit
npm run lint       # oxlint
npm run build      # production build
```

### Auditing the rendered app

`npm run audit:a11y` drives every screen in a real browser at 390px and 360px
and reports what a diff cannot show: controls with no accessible name, controls
whose name says nothing ("1, button"), text clipped by its own box, sideways
overflow, tap targets under 24×24, skipped heading levels, duplicate ids. It
exits non-zero on anything that is wrong at any size, and merely lists targets
between 24 and 44px — some of those are justified, and a gate that cries wolf
is a gate somebody turns off.

Playwright is deliberately not a dependency; install it when you want to run
this:

```bash
npm install --no-save playwright && npx playwright install chromium
npm run preview        # in one terminal
npm run audit:a11y    # in another
```

The accessible-name half of the same check runs in CI without a browser, in
`src/a11y.dom.test.tsx`.

### The link-preview card

`public/og.png` is what a shared trunk.golf link unfurls into. The committed
card is the take-A lockup on felt (see `BRAND.md`), and it is committed because
crawlers need a PNG. `scripts/og-image.mjs` renders it from the high-res mark
in `docs/brand/source/mark-3d-full.png` and the app's own Oswald:

```bash
npm run og:image   # uses Playwright if installed, else a Chromium/Chrome on PATH
```

### The README screenshots

`docs/screenshots/*.png` are taken from the production build in a headless
Chromium at phone width, seeded with an invented four-ball (`scripts/capture-screenshots.mjs`):

```bash
npm run build
npm run screenshots:capture   # needs Playwright (see above) or PLAYWRIGHT_CHROMIUM=/path/to/chrome
```

### Rebuilding the offline course list

The offline list is built in two steps, both run by hand on the maintainer's
computer, never in CI or on Netlify:

```bash
OPENGOLFAPI_KEY=… npm run courses:crawl   # fetch every US course's card (resumable)
npm run courses:snapshot                  # build public/courses/opengolfapi-us.json from it
```

`courses:crawl` lists each state from the live OpenGolfAPI, then fetches each
course's detail one request at a time (`--delay-ms`, default 300) and keeps only
the name, place, listed pars and card. It stops cleanly, exit 0, when the
day's requests are nearly used up (`--reserve`, default 10) or on a 429, and
says when to resume; run it again and it carries on from
`scripts/data/.crawl-progress.ndjson` (gitignored). `--states DE,MD` and
`--max-requests N` limit a run; a crawl of some states needs its own
`--out FILE.ndjson.gz`, so it cannot replace the full crawl, and its manifest
lists the states. When every course is in, it writes
`scripts/data/opengolfapi-us-crawl.ndjson.gz` and a manifest beside it with the
dates, counts and SHA-256; commit both. Delete the progress file before a new
season's crawl, or it will reuse last season's cards.

`OPENGOLFAPI_KEY` is optional (without one the crawl still works, on the keyless
allowance of 500 requests a day) and lives only in the maintainer's shell: it
is sent as a request header and never printed, logged or written. The app and
Netlify never see it.

`courses:snapshot` makes no network calls. It checks the crawl against its
manifest's SHA-256, runs every card through `src/courses/cardCheck.ts`, and
writes the list plus `scripts/data/course-snapshot-report.json`: counts per
state, every card it flagged and why, duplicates dropped, and courses the
previous list had that this one does not. The report is not committed: it is
gitignored and written again on every build. Read it before committing the
list. It refuses a crawl of some states, which would replace the whole US
list with them, unless given `--partial-ok` for a trial build that is not
committed.

`npm run dev` serves the app only. The one serverless function
(`/api/scan-card`, below) is not part of it, so *Scan the card* says scanning
"isn't available right now" there — the SPA shell answers in its place. To run
the function locally too, use `npx netlify dev` (the Netlify CLI is not a
dependency of this repo) with `TRUNK_SCAN_ANTHROPIC_KEY` in your shell.

## How it's built

Vite + React + TypeScript, shipped as an installable PWA. Each game is a
pure-function scoring engine in [`src/games/`](./src/games), kept separate from
the UI so the math is unit-tested independently. Deployed to Netlify on every
push to `main`.

The app itself has no database or accounts. Four optional Netlify Functions
support opt-in features (the fourth,
[`live-event.mts`](./netlify/functions/live-event.mts), lists the live rooms
of the groups in an event): [`scan-card.mts`](./netlify/functions/scan-card.mts)
(stateless scorecard photo OCR),
[`nearby-courses.mts`](./netlify/functions/nearby-courses.mts) (stateless GPS
course lookup), and [`live-room.mts`](./netlify/functions/live-room.mts)
(ephemeral 24-hour Live Link rooms backed by Netlify Blobs).

### Rules pages and the calculator

`/games/` and a page per format (`/games/wolf/`, `/games/nassau/`, … and
`/games/scramble/`) are generated at build time, not committed. The rendering
is pure TypeScript in [`src/site/`](./src/site) returning HTML strings: the
rules are `GAME_RULES` (`src/games/rules.ts`), the label, blurb and player
count are the registry's, and each page's worked example is a small invented
round in `src/site/examples.ts` scored by the real `compute` and
`computeSettlement` — so when an engine changes, the page does too. What the
app does not already say (titles, how the money works, the questions) is in
`src/site/content.ts`, checked against the engines. A plugin in
`vite.config.ts` writes the pages, their stylesheet and `sitemap.xml` into
`dist/`, and the dev server answers the same paths. The one-map-of-slugs is
`src/site/pages.ts`; a game added to the registry fails `src/site/site.test.ts`
until it has a page. Golf League has none on purpose: it is one league's house
rules.

Most rules and format-guide pages carry no script at all (the CSP blocks inline
scripts); only `/games/nassau/` and `/games/wolf/` carry a single hashed
same-origin module script (`src/site/sideCalcEntry.ts`) for their embedded
payout calculators. None of these pages load anything from another origin, and
— like `/welcome/` — they and their calculator chunks are neither precached by
the service worker nor answered with the app shell. Each format page's "Start a
Wolf game" links to `/?game=wolf`, which opens New Round with that game picked
and is then cleared from the address bar (`src/deepLink.ts`).

A page can have a video: `video` on its entry in `src/site/content.ts`, with a
poster file under `public/games/` (Wolf's today). It is an `<iframe>` with a
`srcdoc` and no `src`: a link around the poster, from this site, that a tap
swaps for YouTube's privacy-enhanced player. Still no script, nothing from
YouTube before the tap, and `frame-src` in the CSP allows that one host.

The settle-up calculator at `/calculator/` is Vite's second HTML entry,
`calculator/index.html`, with a small plain-DOM script
(`src/site/calculatorPage.ts`) on the app's own fewest-payments search
(`src/games/payments.ts`) — not React, and not the app bundle. It stores and
sends nothing.

## Scan setup (Netlify)

*Scan the card* reads per-hole par and stroke index from a photo of a course's
printed scorecard. The browser shrinks the photo to 1568 px on the long edge
and posts the JPEG bytes to `/api/scan-card`; the function asks Claude Haiku
5.5 to read it, checks the reading (pars 3–6, stroke index a full ranking,
pars adding up to the printed Out / In / Total), and asks Claude Sonnet 5.5
once more when the checks fail. Whatever comes back is shown beside the photo
for the user to check and correct; nothing is filled in until they tap.

It is **off until a key is set**: without one the function answers
`503 not_configured` and the app says scanning isn't switched on yet. To turn
it on:

1. In the [Claude Console](https://platform.claude.com), create a workspace
   just for Trunk and give it a **monthly spend limit**. The limit is the real
   backstop; when it is reached the app says scanning is paused.
2. Create an API key **in that workspace**.
3. In Netlify: **Site configuration → Environment variables → Add a
   variable**. Key `TRUNK_SCAN_ANTHROPIC_KEY`, mark it **secret**, scope it
   to **Functions** only, and paste the key as the value. Do not use
   `ANTHROPIC_API_KEY`: Netlify's AI Gateway can inject that name itself, and
   the function deliberately ignores it.
4. **Redeploy** (Deploys → Trigger deploy). Functions get their environment
   at deploy time.
5. Scan a card from New Round, then check the workspace's usage in the
   Console.

Limits, all in code: one photo per scan, JPEG only, 2.5 MB at most; six scans
per three minutes per IP address (a Netlify rate-limit rule declared in the
function's `config`); a 26-second budget per scan, because the deploy preview
cut off responses that took longer than 30 seconds (Haiku gets 10 s, the
Sonnet retry 14 s, and is skipped if there is no time left). The function logs
one line per scan — outcome, model, attempts, milliseconds and token counts —
and never the key, the photo or what was read.

## Feedback setup (Netlify)

In-app feedback posts to Netlify Forms. **Form detection is OFF by default on
every new Netlify site.** Three settings live in the Netlify UI, not in this
repo, and **without the first every submission is lost**:

1. **Site configuration → Forms → enable Form detection.** Off is the
   default — this is the step that's easy to skip.
2. **Forms → Form notifications → add an email notification** for the
   `press-feedback` form.
3. **Redeploy.** Detection runs at deploy time; enabling it does not
   retroactively scan the previous build.

The form definition lives in `public/__forms.html`. It is the POST target as
well as the definition — posting to `/` would hit the catch-all rewrite in
`netlify.toml`, which returns the app shell with HTTP 200 and would make a lost
report look like a successful one. Because `__forms.html` is itself a real
static file, a site with detection off (or not yet redeployed) also answers
POST with 200 and the stub's own HTML instead of a 404 — `postFeedback` in
`src/feedback.ts` checks the response body for the stub's title and treats
that as a failure rather than delivery, so a report is only counted as sent
once Netlify's actual form handler accepts it.

Free tier allows 100 submissions/month. Reports that fail to send stay queued in
the browser and retry — a report is only counted as sent once Netlify's form
handler actually accepts it. The queue holds up to 20 unsent reports; beyond
that, the oldest is discarded to make room for the newest.

## License

Trunk is released under the [PolyForm Noncommercial License 1.0.0](./LICENSE) —
free to use, modify, and share for any **noncommercial** purpose (play all the
golf games you want). Commercial rights are reserved.

The course data is not under that licence: the offline course list
(`public/courses/opengolfapi-us.json`), the committed crawl
(`scripts/data/opengolfapi-us-crawl.ndjson.gz`) and its manifest
(`scripts/data/opengolfapi-us-crawl.json`) are under the
[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), attributed
"© OpenStreetMap contributors (ODbL 1.0) via OpenGolfAPI".

**Why this license?** It matches how Trunk is meant to be used today — shared
freely with friends for their rounds — while keeping the door open to a paid
product later. As the sole copyright holder I can always loosen this to a fully
open license (e.g. MIT), but a permissive release can't be taken back, so
starting protective costs nothing and preserves every option.
