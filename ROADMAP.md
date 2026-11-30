# Trunk — Roadmap

Trunk (formerly Press) is a mobile PWA for tracking golf side games. **Trunk is
local-first, no-login, and offline-first** — one scorekeeper can run a full
round on one phone with zero signal, or optionally turn on a 24-hour Live Link
so other carts follow along or co-score without installing anything. This doc
captures what's built, what's deferred, and how to expand without a rewrite.

## Shipped

- **Games with correct scoring engines** (`src/games/*`): stroke play, match play,
  skins (with carryovers, validation & doubles toggles), Stableford (standard +
  modified), Wolf (partner / lone / blind), Nassau (front/back/total) with
  manual + automatic cascading presses, Vegas (2v2, optional birdie flip),
  Quota (gross card against a handicap-set target), Junk, **Nine Point**
  (3-player 5-3-1), **Sixes (6-6-6)** (rotating 2v2 partners every six holes),
  and **Bingo Bango Bongo** (first on green, closest to pin, first in hole).
- **Junk** (`src/games/junk.ts`, `src/components/JunkControls.tsx`): the one
  game here that derives nothing. A sandie is a par out of a bunker and the card
  shows a 4, so six of them — greenie, sandie, barkie, arnie, chip-in, polie —
  are claimed by hand on the hole and counted, each worth the stake from every
  other player through the same field-difference model skins uses. Claims are
  keyed by hole and player like `scores`, travel over a share link with the
  player ids rewritten, and count as entries in the handover comparison: two
  copies whose scores match but whose claims do not are not the same round, and
  nothing else on the card could tell you so.
- **Money / settlement** (`src/games/settlement.ts`): per-game stakes → zero-sum
  net per player → fewest payments ("Bo pays Al $45"), editable on the results
  screen, included in the shared summary.
- **Play flow**: hole-by-hole entry, live per-game leaderboards, scorecard grid
  view, swipe between holes.
- **Guardrails**: warns on unentered scores before advancing/finishing, with
  auto-jump to the first blank player.
- **Handicaps**: net scoring, per-hole stroke index, par presets. A Handicap
  Index converts against the course's slope and rating wherever one is known —
  including a league night, and including a nine played off an eighteen-hole
  rating, which `Round.ratingHoles` is what makes possible. Gross/net is
  **per game** (`games/scoring.ts`), so a gross skins game can run alongside a
  net match on one card; the round default is still derived from whether
  anybody entered a handicap, and `netByGame` records only explicit overrides.
- **Favorite courses** (`storage.ts`, `press.courses.v1`): save pars + stroke
  indexes once, one-tap load later.
- **Course search** (`courses/openGolfApi.ts`, `components/CourseSearch.tsx`):
  live lookup via OpenGolfAPI (keyless, CORS, ODbL open data) prefills pars +
  stroke indexes on the New Round and Golf League screens. Front-nine stroke
  indexes are re-ranked 1–9 for League. Needs signal at setup; Favorite Courses
  is the offline fallback.
- **Scan the card** (`netlify/functions/scan-card.mts`, `netlify/lib/scanCard`):
  photograph a course's printed scorecard on New Round and a vision model reads
  par and stroke index per hole. The app's one piece of server code, at
  `/api/scan-card`; it is stateless and stores and logs nothing of the photo or
  the reading.
- **PWA**: installable, offline, splash screen, install prompt.
- **Backup / restore** (`src/backup.ts`): writes every round and favorite course
  to one JSON file and reads one back, from the Settings sheet. A restore merges
  and never deletes — newest-wins by `updatedAt`, so it is safe to run at any
  time and idempotent when run twice. The answer to the one unrecoverable
  failure of a localStorage-only app, and the way to move *everything* between
  two devices with no backend.
- **Share a round by link or QR** (`src/shareLink.ts`, `src/qr.ts`,
  `src/components/SendRound.tsx`): the round is packed, deflated and base32'd
  into a URL *fragment*, so it is decoded by the recipient's copy of Trunk and
  never reaches a server — no account, no backend, works with no signal. A
  four-ball on eighteen holes is a 535-character payload, which the hand-rolled
  encoder draws as a 69-module QR code. A round that arrives is held unsaved
  behind a "Keep it" button: being shown a round is not the same as having
  played one. The QR encoder is verified by decoding its own output with a real
  scanner (`jsqr`, a devDependency — nothing is shipped).
- **Share a course** (`src/shareCourse.ts`, `src/screens/ArrivingCourse.tsx`):
  the same link mechanism for a saved scorecard, under the `#c=` fragment key.
  The point is the accuracy problem: checking an imported card is done once, by
  one person, and this is how the other three get the checked one. Matched to
  local courses by *name*, never by id — an id means "this record on this
  phone", so carrying the sender's would let it overwrite a differently-edited
  one of yours. `scorecardIssues` runs on arrival, so the card is read before
  it is saved.
- **Mid-round handover** (`src/handover.ts`, `src/screens/Arrival.tsx`): the
  same link, sent from Settings during a round, hands the card to another phone
  to carry on. Both phones then hold the round, so an arriving copy is compared
  against the local one cell by cell (by player *position* — a decoded round
  never carries the ids the phone that scored it used) and the user is asked
  only in the case that cannot be decided safely: both sides scored. "Keep
  both" forks the arriving copy under a new id, so the two can never collide
  again. This is what stops `mergeRounds`' newest-wins rule from quietly eating
  a back nine.
- **Round history** (`src/history.ts`, `src/screens/History.tsx`): search over
  course, player and game names (every word must match, substrings count, the
  date deliberately does not), a status filter, month grouping, and a select
  mode for bulk delete. Home keeps only the five most recent and links here —
  a launcher with an unbounded archive under it pushes its own buttons further
  from the thumb with every round played.
- **Stats** (`src/stats.ts`, `src/screens/Stats.tsx`): cross-round history
  derived from the saved rounds — scoring average against par, best round,
  scoring mix, skins won, money across rounds. Players are matched by name,
  since a `Player.id` is per-round. Local only; nothing new is stored. The
  same search as Round history, plus a year filter, narrows which rounds the
  figures come from, so "how do I score at Torrey" and "was last season
  better" are the same screen asked twice.

- **League season standings** (`src/games/leagueSeason.ts`,
  `src/screens/LeagueStandings.tsx`): team points and records, player singles
  records, and the nights, added up from the league rounds on the phone. Local
  only, and says so: one phone holds one foursome's nights, so a whole-league
  table is the league director's sheet until rounds can be pooled — which is
  the sync work below.

- **Trip mode** (`src/trips.ts`, `src/screens/TripScreen.tsx`): several
  rounds settled once. A trip is not stored on its own — it is the rounds
  whose `trip.id` matches, so backups, share links and handovers carry it with
  nothing new to keep in step. Players are matched across rounds by name, the
  sum is kept in cents, and the same fewest-payments settle runs on it.

- **Scramble** (`src/games/scramble.ts`, `src/screens/ScrambleSetup.tsx`):
  teams of two to four playing one ball. Each team is a `Player`, so stroke
  play ranks the teams and the money, sharing, backups and hand-over need
  nothing new; what rides beside the card is the teams' members
  (`options.scramble`) and whose ball was played on each shot (`shots`). A
  tee-shot minimum, a shotgun start and a Tee shots card per team on the
  Board and Results. Design: `docs/dev/specs/2026-11-18-press-scramble-design.md`.
- **Zero-App Live Link & Multi-Cart Sync** (`netlify/functions/live-room.mts`,
  `src/liveSync.ts`, `src/screens/LiveViewer.tsx`): optional 24-hour ephemeral
  Netlify Blobs live rooms (`#live=CODE` spectator view and
  `#live=CODE&edit=TOKEN` Cart 2 co-scoring) with conflict-free per-`(hole,
  player)` LWW merging, offline delta queueing, and inline QR sharing. No
  accounts or installs required.
- **First-Tee Intelligence** (`netlify/functions/nearby-courses.mts`,
  `src/courses/nearbyCourses.ts`, `src/courses/teePresets.ts`,
  `src/setupParser.ts`, `src/games/recommendations.ts`): opt-in GPS nearby
  course auto-detect, 1-tap par-scaled USGA Tee Box presets, natural-language
  and browser voice round setup, Quick Picks, Casual Handicap Estimator, 1-tap
  Auto-Balance 2v2 Teams, and smart format recommendations for mixed-skill
  groups.
- **Saved Crews, Running Tab & Ryder Cup Trips** (`src/storage.ts`,
  `src/screens/Stats.tsx`, `src/screens/TripScreen.tsx`): named recurring
  rosters with 1-tap Setup recall, carry-over unpaid balances across rounds in
  Stats, and two-team Ryder Cup cup-points tracking across multi-round trips.
- **Clubhouse Daylight & Twilight Themes, Money Swing & Trunk Receipt**
  (`src/styles/`, `src/components/MoneySwingChart.tsx`, `src/shareCard.ts`,
  `src/components/PaymentList.tsx`): daylight-first Clubhouse linen + Augusta
  pine design system, interactive hole-by-hole Money Swing SVG chart, both
  **Augusta Leaderboard** and **Thermal Clubhouse Receipt** PNG share cards,
  Cash / Points / Drinks stake modes, regular-round `X` pickup, paid tracking,
  Venmo (`@handle`), Cash App (`$cashtag`), Apple Cash / Text, Zelle / Copy,
  and a 19th-hole **Bar Tab** split calculator.

- **Event mode, Wrapped, sample round** (`src/event.ts`, `src/eventSync.ts`,
  `netlify/functions/live-event.mts`, `src/wrapped.ts`, `src/sampleRound.ts`):
  several groups on one board with field-wide skins and a low-score pot; the
  year as a shareable card; and a never-saved sample round for a first visit.
  An event is a 24-hour record of the groups' live rooms and holds no scores
  of its own. Not in this pass: collecting buy-ins, flights, a team (scramble)
  event, and an event board that outlives its 24 hours.

- **Rules pages, settle-up calculator, `?game=` links** (`src/site/`,
  `calculator/index.html`): a page per format at `/games/<slug>/` and an index
  at `/games/`, generated at build time from `GAME_RULES`, the registry and a
  worked example the real engines score, so a page cannot drift from the game;
  a no-account settle-up calculator at `/calculator/` on the app's own
  fewest-payments search; and `/?game=wolf` opening New Round on that game.
  Plus `sitemap.xml`. Not in this pass: a page for Golf League (one league's
  house rules), structured data, and pages in other languages.

## Where data lives today

Everything is in **localStorage**, per browser, per device:

- `press.rounds.v1` — saved/finished rounds
- `press.courses.v1` — favorite courses
- `press.crews.v1` — saved crews
- `press.settings.v1` — appearance, preferences, and local Venmo / Cash App handles

Nothing is synced across accounts, and permanent history never leaves the
browser unless you export a backup or share a link. Four optional serverless
functions exist on Netlify — `/api/scan-card` (stateless scorecard OCR),
`/api/nearby-courses` (stateless GPS course lookup), `/api/live-room`
(optional 24-hour ephemeral live-round rooms in Netlify Blobs that expire
automatically), and `/api/live-event` (a 24-hour record listing the live rooms
of the groups in an event). Keeping cross-device history synced permanently is what
accounts and cloud sync are for, below.

## Deferred features

| Feature | Notes |
|---|---|
| Accounts + cloud sync | Optional cross-device history sync (or encrypted sync code); enables permanent multi-device history and pooled league standings. |
| ~~Live multi-phone sync~~ | **Shipped (v2)** via optional 24-hour Zero-App Live Links (`#live=CODE` spectator view + `#live=CODE&edit=TOKEN` Cart 2 co-scoring on Netlify Blobs, no accounts). |
| ~~Cross-round stats / history~~ | **Shipped local-only** via the Stats screen (`stats.ts`) — scoring average, best round, skins, money, all derived from `press.rounds.v1`. *Cross-device* history still needs accounts + sync. |
| ~~Automatic Nassau presses~~ | **Shipped** — setup toggle, with presses derived from the card by `autoPressStarts()` rather than stored, so correcting a score re-decides them. Presses cascade: a press that goes 2 down presses again. |
| ~~Course database~~ | **Shipped** via OpenGolfAPI course search (keyless + CORS, so no backend needed; returns per-hole par and `handicap_index`). Coverage is US-strong; Favorite Courses covers gaps and offline use. |
| Scramble, next pass | Left out of the first cut (see the design note's *Not in this pass*): team handicaps as a setup field (the Board's *Edit handicaps* already works on a team), a tee-initials row on the scorecard, scramble rounds in trips and Stats, yardages, and renaming a member through the same-person merge. |
| ~~Tagline refresh~~ | **Resolved** with the rename to Trunk: "Settle it at the trunk." replaces "Track golf side games — the fun way." on Home, the link-preview card and `BRAND.md`. "Settle it on 18." is retired; "Nobody plays for free." / "Every hole's a bet." / "Keep your friends honest." stay parked. |

## How to expand without a rewrite

The architecture was kept deliberately layered so growth is a swap, not a teardown:

1. **Scoring engine is pure and isolated** (`src/games/*`). All game math and the
   settlement engine are pure functions of a `Round`. Cloud/multiplayer work does
   **not** touch them.
2. **Storage is behind one module** (`src/storage.ts`). It's the only place that
   reads/writes persistence. Going cloud mostly means reimplementing this file
   against a backend (and making its functions async).
3. **A `Round` is one serializable object** (`src/types.ts`) — already ready to
   send over a network.

### Suggested migration path (if traction warrants it)

1. **Backend**: Supabase or Firebase (both low-lift, generous free tiers, built-in
   auth + realtime).
2. **Auth**: add a light sign-in; keep local-only mode as an offline fallback.
3. **Sync**: back `storage.ts` with the DB; store rounds under a user id.
4. **Live multiplayer**: a round gets a short join code; players subscribe to
   realtime updates on that round; the scorekeeper (or anyone) writes scores.
   Conflict handling can stay simple (last-write-wins per hole/player cell).
5. **Deploy**: still static frontend on Netlify; backend is a managed service.

Keeping the local-first path intact means the app still works on a course with no
signal, syncing when a connection returns.

---

## Monetization (research brief)

_Added 2026-07-01. Research pass on how Trunk could realistically make money **if
it gains traction**, and what each path actually costs to build. Trunk was 100%
client-side then (no backend, no accounts, no DB), so the load-bearing question
for every model below is: **does it force a backend?**_

_Note 2026-11-21: one stateless Netlify Function now backs Scan the card. It
stores nothing and changes nothing here: still no accounts, no database, no
sync._

**License angle first:** Trunk ships under [PolyForm Noncommercial 1.0.0](./LICENSE),
which reserves all commercial rights to the sole copyright holder. Nothing here
requires a license change — the owner is already clear to monetize. (Public copies
stay noncommercial; a paid build is the owner's private commercial fork.)

### The models, by lift

Legend — **Lift**: 🟢 client-side only (ship this weekend) · 🟡 one integration ·
🔴 forces a backend + accounts + sync.

| Model | What it is | Revenue potential | Lift | Forces a backend? |
|---|---|---|---|---|
| **One-time "Pro" unlock** | Pay once to unlock premium games/views; unlock stored locally (or via a license key / store IAP). | Low–moderate; no recurring revenue. | 🟢 | No — a client-side entitlement flag or store IAP is enough. |
| **Freemium hosted "Pro"** | Free core, paywall advanced games (Wolf/League), settlement export, extra course saves. | Moderate. | 🟢–🟡 | No, *if* the gate is client-side. A hosted checkout (Stripe/Gumroad/Lemon Squeezy) needs no backend of your own. |
| **Subscription (monthly / season)** | Recurring access, ideally seasonal ("$X for the golf season"). | Highest per-user, but hardest to justify on a client-only app. | 🔴 | Effectively yes — recurring billing wants server-side entitlement checks + accounts, or you lean entirely on a store's subscription plumbing. |
| **Cloud sync across a foursome** | Rounds follow you across devices; live multi-phone scoring via a join code. | Indirect (it's the feature that *justifies* a subscription). | 🔴 | **Yes.** This is the deferred "Accounts + cloud sync" work already scoped above (Supabase/Firebase). |
| **Cross-round stats / history** | Trends over time (skins won, Wolf record, net average). | Indirect; strong retention/upsell hook. | ~~🟡~~–🔴 | Local-only history **shipped** (it was 🟡, as predicted — a pure derivation over `localStorage`). *Cross-device* history is still 🔴. |
| **Affiliate — gear & tee times** | Contextual links: tee-time booking, golf gear. | Low–moderate; scales with traffic, not features. | 🟢 | No — plain outbound links. |
| **Sponsorship / local-course partnerships** | A course or local shop sponsors a branded round / league mode. | Lumpy but real for a niche league audience. | 🟢–🟡 | No — a config flag / themed build. |
| **Ads** | Banner/interstitial ad network. | Low at this scale; hurts the clean, offline feel. | 🟢 | No. |

### Which models force the backend

The single biggest cost cliff is **accounts + cloud sync**. Everything genuinely
recurring (subscriptions, foursome sync, cross-device history) sits on the far
side of it. That's not a reason to avoid them — it's a reason to sequence them
_after_ traction, since the migration path above (Supabase/Firebase) is exactly
the enabling work. Everything else (one-time unlock, affiliate, sponsorship,
local-only stats, a client-side paywall) ships without touching the current
architecture.

### Competitive / pricing benchmarks

Real price points, verified where noted. These are full GPS/handicap platforms —
Trunk is narrower (side games + settlement), so treat them as a **ceiling**, not
a comparable.

| App | Price | Confidence |
|---|---|---|
| **TheGrint** | Handicap ~$19.99/yr · Pro ~$39.99/yr (one source lists a ~$80 premium tier) | Medium — tiers vary by source |
| **Golf GameBook** | Gold ~$39.99/yr; 14-day trial; core scoring/side games free | High |
| **18Birdies** | ~$7.99/wk · ~$19.99/mo · ~$99.99/yr; 7-day trial | High |
| **Golfshot** | ~$30/yr | Medium |
| **Hole19** | ~$40/yr | Medium |
| **Arccos** | ~$12/mo / ~$100/yr (+ ~$200 sensors) | Medium |
| **Shot Scope** | one-time ~$200 hardware, no subscription | Medium |

**Read on pricing:** the crowded lane is **$30–$100/yr subscriptions**, and the
free tier (GameBook) still gives away core scoring and side games. A subscription
for Trunk's feature set alone would be a hard sell against that. A **one-time
unlock in the ~$5–$15 range** or **seasonal pricing** is the more honest fit for a
solo-maintained, single-purpose tool.

**Affiliate benchmarks** (verified via aggregators, Medium confidence):

- **Golf gear:** Callaway up to 9% · Vice 6% · FootJoy 5% · PXG 6% (or $25/fitting)
  · Club Champion $25/referral · The Indoor Golf Shop 5%+. 30-day windows typical.
- **Tee times (GolfNow):** commission reported inconsistently — "$1–$4 per round,"
  "$3.00 per round," and "up to 15% + $0.10/click" all appear across sources.
  **Unverified** — confirm directly with GolfNow's partnership program before
  banking on a number.

### Anti-patterns to avoid

- **Ads / bloat that kill the offline, no-login feel.** Trunk's whole pitch is
  "nothing to install, works with zero signal." Ads and forced accounts trade the
  differentiator for pennies. Skip ads unless traffic is genuinely large.
- **Charging a subscription for a client-only app.** Recurring price with no
  recurring server-side value invites chargebacks and churn. Don't gate behind a
  subscription until cloud sync makes the recurring value real.
- **Building the backend "to be safe" before anyone's paying.** The migration is a
  swap, not a rewrite (by design) — defer it until demand is proven.
- **A paywall shape that punishes the scorekeeper.** One person enters scores for
  the group; if Pro-locking a game breaks the shared round for four friends, it
  reads as hostile, not premium.

### Recommended sequencing

1. **Now (🟢, no architecture change):** add an **affiliate link or two** (tee-time
   booking near the course search; gear links) and a **"buy me a coffee" / tip**
   link. Zero lift, tests whether the audience will spend at all.
2. **On early traction (🟢–🟡):** ship a **one-time "Pro" unlock** (~$5–$15) via a
   hosted checkout (Gumroad / Lemon Squeezy / Stripe) or store IAP, gating
   nice-to-haves (advanced games, settlement export, unlimited saved courses) —
   **never the shared-round core.** Explore a **local-course / league sponsorship**
   for the Thursday-night League format, a natural fit.
3. **Only once retention/demand is proven (🔴, backend required):** do the scoped
   **accounts + cloud sync** work, and *then* — with real recurring value —
   introduce **seasonal or monthly pricing** for sync + cross-device history +
   live multi-phone scoring.

**Bottom line:** monetize the edges first (affiliate, tip jar, one-time unlock,
sponsorship) with zero backend. Save subscriptions for after cloud sync exists to
justify them.
