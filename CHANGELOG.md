# Changelog

All notable changes to Trunk (formerly Press) are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Event mode** (`netlify/functions/live-event.mts`, `netlify/lib/liveEvent/`,
  `src/event.ts`, `src/eventSync.ts`, `src/screens/EventSetup.tsx`,
  `src/screens/EventBoard.tsx`): a big game across up to sixteen groups. Each
  group scores its own round on its own phone; an event link (`#event=CODE`)
  opens one board for the field — leaderboard, skins across everyone, and what
  a skins pot and a low-score pot are paying. Groups join from the link with
  the course filled in. The event is a 24-hour record listing the groups' live
  rooms; scores stay in those rooms.
- **Wrapped** (`src/wrapped.ts`, `src/wrappedCard.ts`,
  `src/components/WrappedSheet.tsx`): the year as one shareable card — rounds,
  holes, money moved, The Bank, ATM of the Year, Round of the Year, Skin
  Collector and The Rivalry. On Stats for any year with three counted rounds,
  and on Home from mid-November to the end of January.
- **Sample round** (`src/sampleRound.ts`): "Try a sample round" on an empty
  Home opens nine holes with six already scored and skins riding. Never saved.
- **"Just keep score" quick pick**: Stroke Play and Stableford for points, no
  money, first in New Round's Quick picks.
- **"Start your own round"** (`src/components/StartOwnCard.tsx`) under a live
  round being watched, an ended live room, a round sent by link, and an event
  board.
- **Rules pages** (`src/site/`): `/games/` and a page for each of the twelve
  registry games and the scramble — `/games/wolf/`, `/games/nassau/` and so on
  — with the app's own rules text, how the money works, questions people ask,
  and a worked example scored by the real engines. Generated at build time by
  a plugin in `vite.config.ts`, script-free, kept out of the service worker's
  precache and its app-shell fallback. Each page's "Start a Wolf game" opens
  the app on that game.
- **Settle-up calculator** at `/calculator/` (`calculator/index.html`,
  `src/site/calculator.ts`): type each player's name and what they won or lost,
  get the fewest payments that settle it, copy them. Runs in the browser and
  stores and sends nothing. A second Vite page with a five-kilobyte script, not
  part of the app.
- **`/?game=<id>` links** (`src/deepLink.ts`): open New Round with that one
  game picked — keeping its stake and options if it was played last time — or
  the scramble setup for `?game=scramble`. Read once and cleared from the
  address bar; a round, live room or event arriving in the same address wins.
- **`sitemap.xml`**, named in `robots.txt`; "Rules for every game" in How to
  Play; the welcome page links each game to its page, adds Rules and Calculator
  to its nav and footer, and a card for events, Wrapped and the sample round.
- **The Wolf rules video** (`src/site/render.ts`, `video` in
  `src/site/content.ts`): the explainer from Trunk's YouTube channel under
  Wolf's rules. It is a picture from trunk.golf until somebody taps play, and
  the page still carries no script. The footers of the rules pages, the
  calculator and the welcome page link the channel, as "YouTube".

### Changed
- **A course's stroke index is used only when its card checks out**
  (`src/courses/cardCheck.ts`). Open course data sometimes files one course's
  card under another: Delcastle's holes add up to par 87 against its listed
  72, with a full stroke index that is somebody else's. Course search now
  leaves the index out when the card's pars do not add up to the course's (or
  a tee's) listed par, ranks the holes in order instead, and says so on New
  Round under the par total that gave it away. The offline course list gets
  the same check, and can say why it left an index out (rows gain an optional
  `notes` element; still `format: 1`, and older rows read as before). It is now
  built from a crawl of the live service (`npm run courses:crawl`, then
  `npm run courses:snapshot`, which writes a report of every card it flagged)
  instead of the April 2026 dump. The course-data credit reads "© OpenStreetMap
  contributors (ODbL 1.0) via OpenGolfAPI", with a link to each.
- A shared scoreboard, receipt, scorecard or Wrapped picture now goes out with
  one line of text beside it, "Scored with Trunk · https://trunk.golf", where
  the share target accepts text with a file. Previously the picture went alone.
- The Wolf rules text now says what a blind wolf is, the default multipliers,
  and that a losing wolf's opponents take one point each — which is what the
  engine has always scored. The scramble's rules moved into `rules.ts` so the
  Help sheet and its rules page share one text.
- The payments half of `settlement.ts` (`settleBalances`, `formatMoney`) moved
  to `src/games/payments.ts` so the calculator can load it without the game
  engines; `settlement.ts` re-exports it unchanged.
- The welcome page's privacy note counts four optional server features, not
  three: Events was missing.
- The promo now links its copy on Trunk's own YouTube channel
  (`src/videos.ts`). The CSP allows one framed host,
  `www.youtube-nocookie.com`, for the rules video's player, and the privacy
  page says what YouTube gets once play is tapped, and that nothing goes to it
  before.

### Fixed
- **A tab left on the old version no longer hits a snag at Finish after
  another tab updates.** Each release renames the files of the screens Trunk
  loads on demand, and the update deletes the old ones, so in a second tab
  still on the old version Finish (Results), Live and the other screens not
  yet opened failed with "Trunk hit a snag", though the round was saved. Now
  that tab reloads into the new version and reopens the round's card or
  Results. This covers Safari, which reports the missing file as "not a valid
  JavaScript MIME type" when the server answers with a web page. A round,
  course, league, event or live link (to watch or to score) followed in that
  tab loads the screen it opens before the link leaves the address bar, so
  when that screen is gone the tab reloads with the link kept and the new
  version opens it, where before it landed on an empty Home and the link was
  lost (over New Round or another busy screen it asks for the update instead,
  as a link from a newer Trunk does, and keeps what was typed).
  There is no reload when it would lose something only on screen: a round the
  phone could not save, a round sent by link and not kept while it is on
  screen or Back returns to it, a setup form being filled in, or a New Event
  step carried into New Round. There a screen gets the error screen as before,
  and a sheet (Share, Send, Live) says Trunk was updated and cannot open it
  here, over what is kept.
  At most one such reload per tab in thirty seconds, and none in the native
  app: a failure the reload did not cure still gets the error screen, or
  "Can’t open that link", never a reload loop. A reload stopped before it
  happens (Stop pressed, the network dropped) is waited on ten seconds, then
  fails the same way, and the round it would have reopened is forgotten. A
  link waiting to open now says "Opening…", not "Opening round…", whatever
  kind of link it is (`src/staleBuild.ts`, `src/lazyScreens.ts`).
- **A link from a newer Trunk no longer fails on the first open after a
  release.** The app is precached and a release waits for a tap, so that open
  ran the old copy: a live or event link landed on Home, and a round with a
  new game said "made by a newer version". Now a link this copy cannot read
  shows "Updating Trunk…", fetches the new build and reopens itself in it, or
  says why it cannot open: within ten seconds when there is no newer build,
  thirty at most otherwise (`src/arrivingLink.ts`,
  `src/components/UpdatePrompt.tsx`). Such a link arriving in the middle of
  something shows a notice over the screen and reloads nothing. A waiting
  build is also applied without a tap on Home with no sheet open, at most once
  a minute; every other screen
  keeps the banner, and a tab mid-round is no longer reloaded because another
  tab updated. Share payloads gain only an optional `newer` marker on the
  refusal; nothing stored changes.
  A check for a newer build that fails or times out, or a build that fails
  to install, now says Trunk could not check rather than that the link is
  damaged, and after ten seconds "Updating Trunk…" offers Go to Trunk. A
  fragment that is not one of Trunk's own links (`#ref=…`, `#r=1&tab=2`)
  lands on Home as before when nothing newer reads it. A round, course or
  league link with something added after an `&` (`&utm_source=…`) opens,
  and `#EVENT=`, `#Live=` and `&Edit=` read like their lower-case forms
  (`src/shareLink.ts`, `src/liveSync.ts`, `src/eventSync.ts`). Later on the
  banner no longer stops the next update or a link that needs the build put
  off, and it withdraws an earlier tap on Update: a build that takes over
  afterwards only owes the reload on a busy screen. A tap on Update stands
  for ten seconds and for the screen it was made on — the button reads
  "Updating…" meanwhile — so a build that takes over later, or after the
  user moved on or started scoring, reloads only an idle Home or a waiting
  link, and elsewhere waits for another tap; opening a sheet over Home after
  the tap also ends it, and the tap is judged against the screen at the
  moment the build takes over; a build announced just after the tap that
  applied it no longer cancels the tap, and a build taking over as a link's
  round, course or league screen replaces Home no longer reloads that
  screen. What a link does while it waits is decided in one place
  (`src/components/linkWait.ts`, checked against every input it can be
  given): it applies the newest build — waiting for one still installing
  rather than reloading into an older one waiting, and no longer letting a
  check that hangs past ten seconds hold up a build already on the phone,
  which it applies with no signal too — and holds the reload it is owed
  until the check for a newer build has answered, then takes it when that
  build fails, is replaced and fails, is gone, may not be applied, cannot be
  fetched with no signal, when the worker cannot be registered, or when the
  time limit passes (also after its own apply stalled). Losing the signal
  while it waits is heard at once, finding it again starts the check, and a
  build another tab brings in reloads it. Leaving "Updating Trunk…" while
  the build it applied is taking over no longer lets Home or a tap on
  Update reload into the old build first, nor into an older one owed; and
  a link given up on whose check answers late no longer answers for the
  next link. In Safari, a link followed into a tab opened on the very first
  visit, where the newer build takes over by itself without ever waiting,
  is waited for and reloaded into instead of ending as "could not check". It gives up only when it can have neither, and says the link
  is damaged only when there is truly nothing newer on the phone and the
  server said so; otherwise that Trunk could not check. A failed install
  does not use up the once-a-minute limit, is not offered again, and lets
  the next build through; and leaving "Updating Trunk…" while a build is
  still on its way no longer hides the banner on Home or holds up the next
  link. A link from a newer Trunk followed again after
  another link, or after it left the address bar, is no longer passed over;
  and nothing reloads by itself while a course or round that arrived by link
  awaits a choice, a course save failed, or a round is being put on an
  event's board.
- **A link no longer wipes New Round.** A round, course or league link that
  arrived while New Round was open (followed in the same tab, or with the
  browser reusing it) replaced the whole app: the players, handicaps, games
  and stakes typed there were gone, even when the link failed or the golfer
  said No thanks or Go to Trunk. Two things did it. The browser's popstate
  for the link was read as Back and went Home first; and every arrival
  screen — "Opening round…", the round, course and league questions,
  "Updating Trunk…", "Can’t open that link" — was rendered in place of the
  app. The arrival screen is now laid over the app's screens, which stay
  mounted, out of reach and out of the accessibility tree, underneath
  (`src/App.tsx`); turning the link down, leaving a failed one, or Back
  returns to the screen as it was, with focus where it was and at the same
  scroll position. The same holds for a sheet open at the time, a scramble,
  league or event form, and Results or the card. The question about a round
  this phone already has gains Not now. Back closes the link, and so do
  Escape and Android's Back gesture, which go to the link's screen first.
  A link's history entry goes with the link (`src/navigation.ts`), so Back
  after one turned down, and Back from a round started after that, go where
  they would have without it; a screen the link opened stands on the screen
  under the link, and Back from it, or from a round started from it, goes
  back there. No jump through history is waited on for good: one that never
  lands (past the first entry, or lost to the back/forward cache) is given up
  after a second, and the next tap is taken. A link opens in an open tab
  whichever order the browser fires popstate and hashchange in. A link this
  copy cannot read, arriving while another link is up over New Round, leaves
  that one up and puts its notice on New Round. A sheet that
  opens under a link waits for it, voice setup stops listening, the live
  and event boards stop polling, and a course or league setup the link
  saved is in the screen's lists when it goes (`src/cover.ts`). Opening
  what the link brought leaves the screen as before; a round never seen on
  this phone, a live link and an event link still open at once. Nothing
  reloads by itself under a link while New Round is open: the update waits
  until the golfer is back on Home.
- **A round played for points has no settle-up.** Its card on Home and in
  History said "3 unpaid" for good, since points are a tally and there is
  nothing to mark paid; and on a trip its points were added to the trip's
  money as dollars, making payments nobody owed and an unpaid tag on the trip.
  Points rounds now carry no paid tag and stay out of a trip's money
  (`settlesUp` in `src/games/settlement.ts`). Nothing stored changes: a round
  switched back to cash shows its paid marks again.
- **Drinks are no longer added to a trip's dollars.** A trip with a cash round
  where Al won $10 from Bo and a drinks round where he won two drinks said
  "Bo pays Al $12", with Venmo buttons. The trip's money now comes from its
  cash rounds alone (`isCashRound` in `src/games/settlement.ts`), and drinks
  are added up apart (`drinks` in `tripLedger`, `src/trips.ts`): on the trip
  screen in a "Drinks owed" block ("Bo owes Al 2 drinks", marked settled like
  a drinks round's, no payment apps or bar tab), on Home's trip card on a line
  of their own, and under their own heading in the shared text and picture. A
  trip played only for drinks shows no dollars at all: its card leads with the
  drinks leader, says "Drinks all square" when they are, and "No drinks on it
  yet" before a stake is set; with drinks on the trip, even money reads "Money
  all square". The shared picture draws a money settlement only when cash
  rounds put money on the trip, where it used to say "All square — everyone's
  even" on a trip played for points or with no stakes. When the cash came out
  even with drinks still owed, the picture and the trip screen's Settle up say
  "Money all square", not that everyone is even. "This season" on Stats
  and Wrapped took the same sum, so The Bank and ATM of the Year could be
  drinks counted as dollars while "Moved" was cash only; every dollar figure
  there is now cash only. Nothing stored changes. A trip payment marked paid
  while drinks were still in its total no longer matches the new, smaller
  amount and shows as unpaid again. A trip's drinks marks are saved in its
  paid list with `drinks|` in front of the usual key, so settling "Bo owes Al
  2 drinks" never ticks off "Bo pays Al $2", or the reverse; cash marks keep
  the key they always had, and a single drinks round's marks are unchanged.
- **A new round on a trip no longer wipes its paid marks and Ryder Cup.**
  Starting the next round from New Round, with the trip picked for you or from
  its chip, put the round on the trip by id and name alone; as the newest
  round it was the one the trip read its marks and cup from, so every payment
  marked paid and the cup's teams and points vanished. A round started on a
  trip now takes them as they are stored when Start Round is tapped
  (`tripMeta` in `src/trips.ts`), so a mark made or cleared meanwhile, in
  another tab or by a restore, is the one it carries.
- **Points rounds no longer talk about money.** A points round had no ATM
  award ("Bo funded the round") to give, and now gives none. A trip of only
  points rounds says "Played for points" on Home with "See the trip ›", not
  "No money on it yet · Trip settle-up ›". The trip screen's "1 of 2 had
  stakes", said of a cash round beside a staked points round, now reads "1 of
  2 for money", and This season on Stats says "played for money" where it
  said "with stakes". A points or drinks round still being played no longer hides
  the "2 unpaid" tag of the trip's finished cash rounds, on Home or in
  History. On the Board tab, the jump chip for the money card says "Points"
  or "Drinks" as the card does, not "Money".

## [2.0.0] - 2026-11-30

Trunk v2: a daylight-ready Clubhouse redesign, three new side games (**Nine Point**, **Sixes**, **Bingo Bango Bongo**), **Zero-App Live Links** for spectators and Cart 2 co-scoring, **First-Tee Intelligence** (GPS nearby courses, tee presets, quick-type and voice setup, smart spread recommendations), **Saved Crews**, **Running Tab** unpaid balances, **Ryder Cup** multi-round trips, **Thermal Trunk Receipt** share cards, **Money Swing** charts, **Cash / Points / Drinks** stake modes, **Bar Tab** splitting, and **Cash App / Venmo / Apple Cash / Zelle** settlement rails — all still local-first with zero accounts.

### Added
- **Clubhouse Daylight & Twilight Dark themes** (`src/styles/`): warm scorecard
  linen, Augusta pine and brushed brass for outdoor sunlight readability,
  paired with a refined deep-pine dark theme (following system appearance by
  default, with Glare mode preserved). Custom transparent 3D clubhouse art on
  Home, Walkthrough, and Awards.
- **Zero-App Live Link & Multi-Cart Sync** (`netlify/functions/live-room.mts`,
  `src/liveSync.ts`, `src/screens/LiveViewer.tsx`, `src/components/LiveRoomSheet.tsx`):
  one tap on Play opens an optional 24-hour ephemeral live room (`#live=CODE`)
  for read-only spectators and an optional Cart 2 co-scoring link
  (`#live=CODE&edit=TOKEN`) with conflict-free per-`(hole, player)` LWW
  merging, offline delta queueing, and an inline QR code. No login required.
- **First-Tee Intelligence** (`netlify/functions/nearby-courses.mts`,
  `src/courses/nearbyCourses.ts`, `src/courses/teePresets.ts`,
  `src/setupParser.ts`, `src/components/QuickSetupBar.tsx`): opt-in GPS nearby
  course auto-detect (multi-provider OSM + offline snapshot fallback), 1-tap
  par-scaled USGA Tee Box presets (`Black / Blue / White / Gold / Red`), and
  natural-language + continuous browser voice round setup (*"Me, Alex, Ben,
  Dan at Pebble, $5 skins, $10 Nassau"*).
- **Three new games**: **Nine Point** (`src/games/nines.ts`, 3-player 5-3-1),
  **Sixes (6-6-6)** (`src/games/sixes.ts`, rotating 2v2 partners every six
  holes), and **Bingo Bango Bongo** (`src/games/bbb.ts`, first on green,
  closest to pin, first in hole).
- **Smart game recommendations & Auto-Balance 2v2 Teams**
  (`src/games/recommendations.ts`, `src/games/teamBalance.ts`): 1-tap team
  balancing by handicap on 2v2 games, plus automatic format suggestions in
  Setup when a group has a 6+ stroke handicap spread.
- **Casual & majority-golfer usability**: **Quick picks** game packs, **Casual
  Handicap Estimator** (*"Usually shoots ~85 / ~95 / ~105"*), **Cash / Points /
  Drinks** stake modes, regular-round **`X` Pickup** (Net Double Bogey),
  pinned cumulative Money Strip with separate hole-swing pill, **`Strokes ⓘ`**
  per-game popover, and **Finish-Early** match settlement choice (*Settle as it
  stands* vs. *Push unfinished matches*).
- **Saved Crews, Running Tab & Ryder Cup Trips** (`src/storage.ts`,
  `src/screens/Stats.tsx`, `src/screens/TripScreen.tsx`): save named friend
  rosters for 1-tap Setup recall (included in backups), track carry-over unpaid
  balances across rounds in Stats, and run two-team Ryder Cup points across
  multi-round trips.
- **19th Hole Receipt, Money Swing Chart & Expanded Settlement Rails**
  (`src/shareCard.ts`, `src/components/MoneySwingChart.tsx`,
  `src/components/PaymentList.tsx`): interactive hole-by-hole Money Swing SVG
  chart, tabbed Results (`Settle`, `Boards`, `Swing`, `Awards`), 2-tab Share
  sheet with live preview of both **Augusta Leaderboard** and **Thermal
  Clubhouse Receipt** PNG cards, paid tracking, **Venmo** (`@handle`), **Cash
  App** (`$cashtag`), **Apple Cash / Text**, **Zelle / Copy**, and **Settle on
  the Bar Tab** split calculator.
- **A landing page**, at `/welcome/` on the site: what Trunk does, the games,
  how a round goes and what stays on the phone, for people who have not opened
  the app yet. It is a static page beside the app with no script; the app at
  `/` is unchanged, and an installed copy neither downloads the page nor
  answers its address with the app.
- **Scan the card.** On New Round, under course search: photograph a course's
  printed scorecard and Trunk reads the par and stroke index for each hole.
  What it read is shown beside the photo in a sheet you can edit — with more
  than one row on the card (men's and ladies', say) it asks which you are
  playing and picks nothing for you — and nothing reaches New Round until you
  tap "Use these pars". A par no hole has is marked and has to be fixed first;
  pars that do not add up to the card's printed Out, In or Total are named,
  and the button becomes "Use these anyway"; stroke indexes that are not a
  clean ranking are left out and said so. A photo of one nine sets up a
  nine-hole round, keeping 10–18 for a back nine. The numbers then sit under
  the same "Check these against the card" note search gets. The photo is
  shrunk and re-encoded on the phone (which drops its location and camera
  details) and read by Claude Haiku 5.5, with one retry on Claude Sonnet 5.5
  when the checks fail, through a Netlify Function — Trunk's first piece of
  server code, which stores and logs nothing of the photo or the reading. Off
  until the site has a key (see the README); not offered in the native shell.
  The privacy page says where the photo goes.
- **Scramble.** A new format with its own setup, next to League on Home: up
  to four teams of two to four playing one ball, a shotgun starting hole, a
  tee-shot minimum (None or 1–6 each) and, with two or more teams, a stake
  per team that the low team takes from each of the others. Each team is one
  row on the card, so the board, the money, Results, share links, backups and
  hand-over carry it unchanged. On the hole, a Tee shot row under each team's
  score says whose drive was used — tap again to clear — with the rest of the
  shots behind *All shots*. With a minimum, each name carries its count, Next
  asks when a scored hole has no tee shot picked, and Finish says who is still
  owed drives. The Board and Results add a Tee shots card per team, with a
  note once every drive left is spoken for or the minimum can no longer be
  met. Setup says when the minimum needs more holes than the round has
  ("Four players at 3 each needs 12 holes — this round has 9.") without
  stopping Tee Off. Round cards, the resume card and the share images count
  teams, not players; Rounds gains a Scramble filter; the plain-text share
  lists each team's tee shots. Team names are kept out of Stats, trips, the
  name suggestions and the recall chips — the people on the teams are offered
  instead.
- **A prompt after the first finished round** to save a backup: "Keep your
  rounds safe". It comes on the Results of the round you just finished,
  below who pays whom and above the awards (after the boards on a league
  night or a one-team scramble) — never above the result, and never on a
  round opened again from Home or the history — and waits on Home until it is
  answered. Its words follow where Trunk runs: in a Safari tab,
  that Safari can clear the rounds after a week away; in other browsers, that
  they live only in this browser; in an installed app, that a backup is the
  copy that survives a new phone. After a save it says "Backup saved", with
  a Done button, and in a Safari tab offers "Show me how to add to Home
  Screen" with the two taps drawn out and the restore step. "Not now", or a
  successful backup, puts it away; a phone that cannot store the choice still
  starts.
- **A reminder when rounds aren’t backed up** ("3 rounds aren’t backed up").
  Trunk now records when a backup was last saved, and the same card returns
  on Home when finished rounds have changed since: after a new round in a
  Safari tab, three rounds and a month in other browsers, ten rounds and three
  months in an installed app — and in every case no sooner than five days
  after the later of the last backup and the last "Not now". After "Not now"
  twice, a reminder offers "Don’t remind me"; Settings has a **Backup
  reminders** switch to turn them off or back on. Phones that already had a
  finished round when the first prompt arrived, and were never asked, get the
  reminder too — and so do people who tapped the old "Don’t ask again",
  because that choice was stored in the same flag as the phones that were
  dismissed automatically.
- **One message on Home.** Home shows at most one of the backup card, the
  Home Screen card and the grey tip, chosen when it opens, so answering one
  never uncovers another. In a Safari tab, the first open shows **Add Trunk
  to your Home Screen** (Dock on a Mac) under the empty state or the rounds:
  why, the two taps as numbered steps, and — with rounds saved — to back up
  first, or, once they are all in a backup, to restore it there. "Got it" puts
  it away for good. After answering the backup card on Results, Home leaves
  the Home Screen card until the next launch, so it is not a second ask in
  the same minute. Other browsers keep the one-line tip.
- **The last backup in Settings.** Under "Back up your rounds": "Never backed
  up", or "Last backup: Tuesday · 2 rounds since". It updates as soon as a
  backup or restore finishes. A full restore counts as a backup, so moving
  rounds to a new home does not set off the reminder.
- **Bringing rounds from Safari to the Home Screen app.** On iPhone, iPad and
  Mac, a Trunk added to the Home Screen or Dock has its own storage and opens
  empty. After a backup in a Safari tab, Trunk says the next steps: add it to
  the Home Screen (with how), open it, restore the backup. An empty Home
  Screen app asks "Played in Safari first?" and offers the restore there.
- **Erase everything**, at the bottom of Settings. The privacy page said
  there was no single wipe button in Trunk yet; now there is. Two taps, as
  deleting from Rounds → Select: the first says what goes —
  every round, saved course, player name, feedback waiting to send and
  setting — and the second removes all six things Trunk stores and relaunches
  the app as on first open. The browser's own clear-site-data route still
  works and the page still describes it.
- **A privacy page**, at `/privacy.html` on the site and as `PRIVACY.md` in the
  repo, linked from the About block in Settings and from the README. Plain
  English, checked against the code: no accounts, no analytics, no server-side
  storage; what leaves the phone and when (course search, feedback, share
  links, backups, links out); and how to delete what is stored.
- **Screenshots in the README** — the real production build at phone width,
  seeded with an invented four-ball, taken by `npm run screenshots:capture`.
- **The share sheets say what a link is.** Under "Send the link" on both the
  hand-over sheet and the results sheet, and in How to Play: the link is
  compressed, not encrypted, and anyone who has it can read the names, scores
  and stakes inside.
- `.mise.toml` and `.tool-versions`, so mise and asdf pick up Node 24 the way
  nvm already did.
- **The old pressgolf.netlify.app address says Trunk has moved.** A card on
  Home, shown only at that address, says Trunk now lives at trunk.golf, that
  rounds saved there stay in that browser at that address, and how to bring
  them along: Save a backup (the same backup as Settings), open trunk.golf, and
  restore it from Settings. "Not now" hides it until Trunk is next opened
  there. With nothing saved, it just links to trunk.golf. Share links and QR
  codes made at the old address now point at trunk.golf, and the privacy page
  says the old address is being retired. The old address still has no
  redirect and nothing saved there is moved or deleted; trunk.golf, local
  copies, deploy previews and the native shell are unchanged.
- **Course search works when OpenGolfAPI does not.** The service has been
  hanging and returning 522s since 19 November, and course search went with
  it. Trunk now gives the live search four seconds and, if it fails or finds
  nothing, searches an offline course list instead: about 15,700 US courses
  from OpenGolfAPI's open-data dump, slimmed to name, town, state and pars
  (about 280 KB over the wire), served from trunk.golf and searched on the
  phone. It is downloaded only when it is needed, never with the app, and the
  service worker keeps it after that, so it answers with no signal too. The
  status line says when results come from the offline list. Its scorecards
  are mostly incomplete, so a picked course arrives as a whole card with the
  missing holes at par 4, and New Round names those holes ("Holes 3, 6 and 10
  are missing from the offline course list…"), says when the card does not
  add up to the course's listed par, and drops a hole from the list once its
  par is set by hand; League says the same in its load note. Stroke indexes
  come through only as a complete set. Typing a name of your own still works
  either way. The list is published at `/courses/opengolfapi-us.json` under the
  ODbL, rebuilt by `npm run courses:snapshot` from a pinned, checksum-verified
  copy of the dump, and the course search, Help and privacy page now credit
  "Contains data from OpenGolfAPI (opengolfapi.org)" alongside OpenStreetMap.
- **trunkgolf.com redirects to trunk.golf.** `netlify.toml` sends
  `trunkgolf.com` and `www.trunkgolf.com`, over http or https, to the same
  path on `https://trunk.golf` with a permanent (301) redirect.
- **How Trunk works.** "New here? See how it works" on an empty Home now opens
  three short cards — add the group, tap the scores, settle up — moved by Back
  and Next or a sideways swipe, with the 80-second video and a link to the
  full rules. The last card's "Start a round" goes straight to New Round.
- **Start a trip from Home.** Under Start New Round, "Or start something
  else" lists Trip ("Several rounds this weekend. Keep score each day, settle
  the money once at the end."), Scramble ("Everyone hits, best shot") and
  League ("A weekly 2-on-2 night"). Trip opens New Round with the trip's name
  ready to type; if a trip is already going, it opens on that trip. Scramble
  and League open the screens they always did.
- **A note on New Round when handicaps are in play and the course has no
  stroke indexes**: the strokes would fall in hole order, and tapping the
  note opens the course, or Holes & pars, to set them.
- **Play again on Home.** Under Start New Round, once a round is finished and
  nothing is in play: the last regular round's course, crew and money
  ("Sunset Ridge · Mike, Dave, Chris & Tom", "$5 Nassau · $2 Skins"). It
  opens New Round already filled in from that round — the same players with
  their handicaps, the course with its pars, stroke indexes, slope and rating,
  the games, stakes and options, and the Nassau, Match Play and Vegas teams —
  with a line saying so; change anything, then Start Round. Nothing is saved
  until then. League nights and scrambles are not offered, and the card never
  shows beside the Resume card.
- **New Round remembers the course.** It opens on the course of the last
  regular round when that round had a name, with its holes, slope and rating,
  the way games and stakes already carry over. "Play somewhere else" in the
  Course row clears it; typing another name over it says the pars and ratings
  are still last time's until another course is loaded. A remembered nine
  keeps the saved eighteen of the same name behind it. With no rounds, or an
  unnamed last round, New Round opens as before.
- **This season on Stats.** With money played this calendar year (or the
  year picked, or the latest year played for money), a card above the players
  lists each player's net for the season, biggest winner first, and a head to
  head for the regular crew: who finished ahead in the rounds both played for
  money, and what each won or lost in them. League nights are not in it, and
  the card says so when the year had one. Hidden while searching, and absent
  for a group that never plays for money.

### Changed
- **Home screen re-architecture**: added a compact Season Pulse strip, 1-tap
  Play Again rematch card, compact 3-column mode grid (`Trip`, `Scramble`,
  `League`), and green paid settlement badges on recent round cards.
- **Play screen one-screen fit & zero-delay scoring**: tightened vertical
  spacing so all 4 players sit cleanly above the sticky footer, eliminated
  layout shift on the SwingTicker, and removed tap delay on `Next Hole →`.
- **Stakes go on the game tiles in New Round.** A picked game's tile shows
  its own `$` field and unit under the name ("$ 5 per skin"); last time's
  stakes still fill in. While a picked game
  has no stake, a line under the tiles says so ("No stakes yet — add a $
  amount to track who owes what.") — a nudge, not an error, and a round at $0
  starts as before.
- **Home's League and Scramble tiles are now rows in the "Or start something
  else" list**, each with a line saying what it is. Start New Round is still one tap, and Play again
  sits directly under it. While a round is in play the list is folded behind
  "Or start something else", so Resume stays the thing to press.
- **New Round no longer has a Money row.** Stakes are typed on the game
  tiles, and the closed Games row shows them ("Nassau, Skins · $5 / $2").
  With nothing staked the row shows the games alone and the line under the
  tiles still says so. Stakes can still be changed from the Board and
  Results.
- **Trip is no longer a row in New Round.** With no trip, a line above Start
  Round reads "Playing a few rounds this weekend? Add to a trip"; tapping it
  shows the same trip chips and name field. With a trip going, New Round says
  "On the Myrtle ’27 trip" with a Change button. A new round still joins the
  trip being played without being asked.
- **"Scoring" in New Round is now "Handicap options"**, folded closed under
  the game tiles with a one-line summary of what is in play ("Net · full
  allowance", "Net · 90% four-ball", "Gross" or "Custom"). The gross/net and
  allowance choices inside are the same.
- **Stake fields are 44px tall**, up from 40, in New Round, on the Board,
  in Results and in Scramble setup.
- **The Home Screen tip depends on where Trunk is running.** Hidden once
  Trunk is installed; in a Safari tab the Add Trunk to your Home Screen card
  takes its place (see Added); elsewhere it no longer mentions Safari.
- **The storage line in Settings no longer says "Storage protected" in a
  Safari tab.** Keeping storage does not lift Safari’s seven-day rule there,
  so the line reads "Storage: browser tab — cleared after 7 days unused".
  Trunk also waits until there is a round to keep before asking the browser
  to keep its storage, so a first visit in Firefox no longer opens with a
  permission prompt.
- **Erase everything has moved to the bottom of Settings**, under the version
  block and behind its own rule. It used to sit directly above Buy me a
  coffee, which is the wrong neighbour for a button that removes everything.
  Same two taps, same wipe.
- **Press is now Trunk.** The app has a new name, a new mark (an open car
  trunk with a gold pin flag) and a new tagline, "Settle it at the trunk.",
  and lives at https://trunk.golf. The page title, home-screen name, icons,
  splash, Home header, share-card sign-off (`SCORED WITH TRUNK · TRUNK.GOLF`),
  text-share sign-offs and backup and shared-image filenames (`trunk-…`) all
  say Trunk; the golf "press" bet keeps its name. Nothing you have saved is
  touched: storage keys are unchanged, so saved rounds, courses and settings
  stay where they are, older `press-backup-….json` files still restore, and
  share links already sent still open. pressgolf.netlify.app keeps serving the
  app, and data stays with the site address it was saved on.
- **Results leads with the money.** Who pays whom now sits straight under the
  winner, above the awards, so the settle-up is on screen without scrolling.
  The results image does the same — the winner and the settlement under the
  course header, then the game boards and awards — so a chat preview shows
  the money first.
- **Winnings carry a "+"** on the money line and the Board's money card, so a
  win is not told from a loss by colour alone. "Pays" lines, stakes and share
  text are unchanged.
- **The money line flips when a hole is finished**, or when you move to
  another hole — not on every point a Stableford or Skins tap scores.
- **Four-ball strokes are cut, then compared.** As Appendix C lays out, each
  player's handicap is cut to 90% and rounded before the difference from the
  low player is taken, so 5, 10, 12 and 20 get 0, 4, 6 and 13 shots, not 0, 5,
  6 and 14. Halves round up, so a plus 4.5 plays off plus 4. Singles is
  unchanged.
- **A blank hole on a finished round is halved** in Match Play and Nassau, and
  **a short card is out of the stroke-play money.** See Fixed.
- **Nassau and Match Play default to 2v2 with exactly four players**, where
  they used to open on 1v1 and leave two players out. A format you chose or
  played last time is kept.
- **A big scramble team is "Morgan, Sam & 2 more"**, not "Morgan, Sam +2",
  which read as two over par beside a score. Its avatar shows the first two
  members' initials. Saved rounds keep their names.
- **Glare mode draws the score chips.** Their border went from 1.74:1 to
  3.4:1 on white, and finished-hole dots now meet 3:1 in light and Glare.
- **How to Play's paragraphs are in ink**, with green kept for the terms they
  explain, so the prose no longer reads as links.
- **Rounds → Select says what it deletes**: "Delete 3 rounds", then "Delete 3
  rounds for good".
- **Share links are stricter about what a scorecard is.** A round or course
  link whose par on any hole is outside 2–7 is refused as damaged, where the
  reader used to accept any number — a 0 or a 72 reached every net score,
  Stableford point and Quota target in the round. A round link's date has to
  be the `yyyy-mm-dd` every `Round.date` is written as, since History shelves
  rounds by the year and month in it.
- **The Hole tab says less and explains more.** The "TAP" tag beside a player
  with no score is gone; the press panel says what a press is until the
  group's first one; a finished Nassau with no bet won reads "No bets won"
  rather than "All bets open" (in the share text and image too); and on a
  finished round the header button on the Play screen says "Results", not
  "Finish".
- **A round with no course name is called by its players' first names.**
  "Mike, Dave, Chris & Tom" rather than "Mike +3", and "Mike, Dave & 3 more"
  past four; two players still read "Mike v Dave". The Resume card's title
  can take two lines for it.

### Fixed
- **v2 audit & QA sweep**: fixed `All 18` sticky scorecard column overlap,
  incomplete-round Nassau settlement math, paid-status badge color on Home,
  course name `"tm"` suffix artifacts, desktop/tablet modal sheet widths,
  sticky footer gradient clearance, `Par 3/4/5/6` popover anchoring, 9
  undefined CSS custom property references, iOS Safari zoom on Ryder Cup and
  handle inputs, and updated `PRIVACY.md` / `public/privacy.html` for GPS,
  Live Links, and voice setup.
- **A phone turned sideways lays out the Hole tab's strips properly.** The
  Wolf, Nassau and Junk strips sit two to a row there, in a two-column grid
  that had no answer for an odd number of them — one game left its strip at
  half width beside a gap — or for one that opens: claiming junk grew its
  half of the row into a panel and left a hole beside it. The row is now
  a wrapping one, so a strip left alone takes the row and an open panel takes
  a row of its own.
- **A date in Stats stays on one line.** "Best: +9 over 9 at Thursday Night
  League · Thu, Jul 30" broke after the comma at phone width, leaving "Thu,"
  on one line and "Jul 30" on the next.
- **A finished match with a blank hole paid nobody.** After "Finish anyway",
  a blank hole was skipped but still counted as to play, so a match read "1 UP
  · 1 to play" and every Match Play and Nassau bet on it paid $0. On a
  finished round a blank hole now counts as halved and the match settles.
- **A card with a blank hole could win stroke play**, because fewer holes is
  fewer strokes. On a finished round a short card shows as "N holes missing",
  ranks last and cannot win; with no complete card nobody is paid.
- **Holes scored on a round that arrived by link were never saved** if you
  went back to the scorecard without tapping "Take it on". The first change
  on the card now keeps the round. Corrections on Results are still held back
  until you decide.
- **A round coming back to a phone that has it** now notices a renamed
  player, a changed par or stroke index, the course, league setup, finished
  status or trip, instead of calling it "exactly as it is here" or replacing
  the local copy whole.
- **"Keep both" counted the round's money twice in its trip.** The kept copy
  starts off the trip.
- **Renaming a trip, or taking a round off it, then pressing Back** was
  undone by the next edit on that round.
- **Back after Trunk reloads** no longer lands on an empty screen, and after
  "Take it on" and Finish one Back press goes Home.
- **Saving a course while playing nine of it replaced the saved 18.** The
  whole card is kept, with your par and stroke-index changes and its rating;
  saving a shorter card under a longer saved course's name is refused.
- **Rounds → Select could delete rounds hidden by the filter.** Changing the
  search or filter lets go of hidden ticks.
- **Net Vegas broke when a big handicap took a net score to 0 or below.**
  Each score counts as at least 1, so the number and the money stay sensible.
- **Stroke dots ignored the game's allowance.** With Stableford at 85%, a 20
  showed 20 dots while the game scored off 17; the dots and the Card's net
  total now use the strokes the game is scored off.
- **Wolf multipliers, stakes and stroke handicaps are checked as typed.**
  Multipliers are whole numbers from 1 to 10 (a cleared field used to store
  0), stakes cannot go negative, and a decimal stroke handicap rounds the way
  a course handicap does. A Handicap Index keeps its decimal.
- **Golf League would start a night with two players under one name**, and
  season standings merged them.
- **Scramble said "the minimum can't be met"** while scored holes still had
  no tee shot picked. Those holes count as drives still to give.
- **One birdie could win both Shot of the Day and Bounce Back.**
- **How to Play gave the wrong Stableford scale** (par 1, birdie 2). It now
  matches the scoring: bogey 1, par 2, birdie 3, eagle 4.
- **Accessibility.** Hole / Board / Card say which one is open, the hole
  strip is a named group, and the par button, the OpenStreetMap credit and
  the Scramble tee-shot count now pass `audit:a11y` and `audit:contrast`. At
  200% text the score chips grow to fit and the hole heading wraps instead of
  running under the arrows. The Rounds filters wrap at 320px instead of
  scrolling sideways. Two quick taps on a chip no longer zoom the page.
  Sheets size by the dynamic viewport, so mobile Safari's toolbar cannot
  cover their foot.
- **A shotgun start mid-nine no longer labels two half-nines OUT.** Off the
  7th, the Card and the scorecard image showed 7–9 as "OUT", 10–18 as "IN"
  and 1–6 as a second "OUT", each summing only part of a nine. A card whose
  front nine is split across both ends now shows TOT alone; a start off the
  1st or the 10th keeps its OUT and IN.
- **Course search gives up after 8 seconds.** A lookup that never answered
  used to sit on “Searching…” until the page was closed. It now stops and
  says to check the connection and try again; a name already typed still works.
  A service error still shows the usual “Search unavailable” line rather than
  a status code.
- **A Handicap Index with no slope or rating is called out on New Round.**
  Course search clears both figures, and a player who already has an Index
  was then scored gross with nothing on screen to say why. The screen now
  says handicaps won’t apply until slope and rating are entered, when a
  selected game would actually use them.
- **A native storage failure is no longer silent.** Native storage already
  caught a rejected write, but the app passed it no handler, so the failure
  was dropped; it is now logged. A key the phone’s store cannot read at
  startup is no longer overwritten by the next save, which used to replace
  every saved round with one. If Trunk fails before it can show anything,
  it shows an error screen with a reload button instead of a blank page.
  "Erase everything" still removes such a key, and every key after it, and
  says so if anything could not be removed. A restore that fails on such a
  key undoes every other change it made and says why, instead of blaming a
  lack of room. The note that
  said the Capacitor preferences package was installed was wrong; it is not a
  dependency of this repo.
- **A save that fails says so.** Starting a round, keeping a shared one, and
  replacing or forking one on handover used to ignore a full phone and carry
  on as if the round were stored. The “Not saved” banner now shows, and the
  round or course stays on screen so it can be tried again. Saving a course
  reports the same failure, in its own words, instead of throwing out of the
  button that asked. Renaming a trip or moving a round on or off one says so
  too, and a rename is all or nothing rather than leaving the trip's rounds
  under two names. Deleting rounds or a saved course, merging two names,
  "two people", a Settings toggle, and queueing or clearing feedback no
  longer throw out of the button either; each says it was not kept. When
  the cause is a key Trunk could not read at startup rather than a full
  phone, the message says that and to reopen Trunk.
- **Three loose ends after #111.** On a phone, "Erase everything" now waits
  for each delete to land before relaunching, so a delete the store refuses
  later shows "Trunk couldn’t erase everything" there as it already did on
  the web, and a key Trunk could not read stays protected until it is really
  gone. While those deletes are still running, the sheet cannot be closed —
  not with the X, Escape or a tap outside it — so a refusal that arrives
  late still has somewhere to be shown. A Settings change the phone refused is no longer undone by the next
  toggle that saves; it stays on screen and is stored with that save.
  Deleting several rounds that the phone refuses now says "Those rounds were
  not deleted".
- **Game names fit their cards.** The two-across menu under Games was meant to
  set each name on its own line under the tick and the ⓘ; the pick button
  that later took in the tick and the name undid that, and "Stableford" ran
  under its ⓘ. The button stacks the two again, and a card whose rules are
  open keeps the name beside the tick, where there is room.
- **Options under Games sits clear of the team picker.** Nested in the Games
  row, the sections lose their card frames and the gap that came with them,
  so the Options heading sat flush on "Add 4 players to enable 2 v 2".
- **"Hole 12" no longer touches its arrows** on a phone turned sideways or a
  wider screen, where the hole header is sized to its content.
- **Settling up finds the fewest payments.** The README and the help sheet
  promised it; the engine paired the biggest debtor with the biggest creditor
  and repeated, which is at most one payment per player but not always the
  fewest — Al +5, Bo +4, Cy +1, Di −6, Ed −4 took four payments where three
  do it (Ed pays Bo; Di pays Al and Cy). The settlement now searches for the
  most groups the balances split into that each sum to zero, which is exact
  for up to twelve people with money to move; past that the old pass stands
  in. Amounts are settled in whole cents and come out in a fixed order, so
  two phones reading the same round print the same payments.
- **A browser too old for links says so.** Safari before 16.4 has no
  `CompressionStream`. Building a link there rejected a promise nobody
  caught, so the share sheet read "Building the link…" for good, and
  opening one sat on "Opening round…". Both now say which browser to update,
  and the share sheets point at Backup as the way to move the round instead.
- **Modified Stableford no longer shows a player who hasn't teed off as the
  leader.** Modified points go below zero, so the 0 a player carried before
  their first hole topped the board once the field was under par pace — the
  same fault stroke play and Quota were cured of. They now rank after the
  players with a card, as there.

### Removed
- **The walkthrough video link.** The tutorial video was deleted from
  YouTube, so How to Play no longer opens with a *Watch the walkthrough* row
  and the README no longer links it; the privacy page stops listing it among
  the links out. It comes back when a new walkthrough exists.

## [0.2.0] - 2026-10-11

Everything since the first cut in July, in one release. **Golf League** grows
pick-ups, first-night handicaps, a player short, a Handicap Index and season
standings. A round can be **shared by link or QR** — the whole card in the
URL, no server — and **handed to another phone mid-round**, with the two
cards compared cell by cell when both have scored. **Trips** settle several
rounds at once; **Stats** read every round on the phone; **course search**
cards are checked once and shared; a finished round hands out **Awards**.
New games and rules: **Vegas**, **Quota**, **Junk**, **automatic Nassau
presses**, per-game gross/net and allowances, and the **match-play fix** —
Match Play and Nassau now play off the low handicap, as the Rules of
Handicapping lay out. Underneath: a snag screen with the backup on it, a
request to keep storage, security headers, a link-preview card, and a repo
tidied for contributors.

### Added
- Vitest unit-test suite covering every scoring engine in `src/games/`, with
  the money-settlement math (`settlement.ts`) exhaustively tested.
- Continuous integration (GitHub Actions): lint, typecheck, test, and build run
  on every push and pull request.
- `PolyForm Noncommercial 1.0.0` license.
- `.nvmrc` and a `node` engines constraint pinning the Node major version.
- Brand identity: the "P Flag" mark (pin flag forms the P of Press, with a
  poker-chip golf ball in the flag). New `app-icon.svg`, simplified
  `favicon.svg`, PNG manifest icons (192/512, maskable), a real 180px
  `apple-touch-icon.png` (iOS ignores SVG touch icons), the mark on the splash
  screen and Home header (`PressMark` in `src/icons.tsx`), and `BRAND.md`
  documenting the system. The old favicon was an unrelated placeholder
  graphic.
- Live money during the round: stakes are set at setup, a ticker shows each
  player's running net while scoring, a new **Board** tab carries the live
  standings plus a per-game money breakdown, and each completed hole shows what
  it was worth.
- **Settings sheet**: an Appearance picker (System / Light / Dark), the Glare
  mode toggle, and Keep screen awake now live in one place, reachable from a
  gear on Home, Setup, and League Setup, and as a third toolbar button in Play.
  Dark mode is an explicit choice now, not just a mirror of the phone's system
  setting — pick it directly, or leave Appearance on System to keep following
  the OS. A system-appearance change repaints live, with no reload.
- **Handicaps are visible everywhere they're used**: the hole steppers (every
  handicap round now, not just league), the scorecard (beside each player's
  name), and every leaderboard (Board tab and Results).
- **Per-match stroke chips** (`A` / `B` / `T`) on the Hole tab for league
  rounds. League strokes are computed per match off three different
  baselines, so a single dot count would be ambiguous about which match a
  player is actually getting a shot in — the chips name the match instead.
- **Edit handicaps**: a pencil in Play's Board tab and in Results opens a
  sheet that corrects a handicap mid-round. Saving recomputes net scoring for
  rounds that started gross (league rounds are exempt — they already score
  net regardless) and blocks leaving a league round's handicap blank.
  Corrections propagate to every leaderboard and money total on the next
  render.
- **Direct scorecard entry**: tap a scorecard cell and type the score (1–15,
  clamped; empty clears) instead of stepping through `+`/`−`.
- **About block and in-app feedback**: the Settings sheet now ends with an About
  block — `Press v<version>`, "Created by Jesse Morrison", and the PolyForm
  Noncommercial License 1.0.0 — the first attribution reachable from inside the
  app itself. The version is read from `package.json` at build time, so it
  can't drift out of sync with a release. A new "Send feedback" row opens a
  Bug/Idea form in the same sheet (not a stacked dialog): a message, an
  optional name that's remembered after the first submission, and a Send
  button. App version, screen, browser/OS, and viewport are attached
  automatically; the round in progress (player names and scores) is attached
  only behind an explicit opt-in checkbox that states exactly what it sends,
  and the checkbox only appears while a round is open — it's absent from Home.
  Reports are written to `localStorage` before they're sent, so one composed
  on a course with no signal isn't lost; delivery retries on reconnect and at
  app start. Transport is Netlify Forms — no backend was added.
- **Stroke index on the scorecard**: the Card tab now carries an SI row under
  Hole and Par, showing each hole's difficulty rank — the number that decides
  where handicap strokes fall. It shows in gross rounds too, since it's a fact
  about the course rather than about how you're scoring.
- **Landscape**: turning the phone sideways now expands the app across the
  screen instead of leaving it in a narrow column — the scorecard fits all 18
  holes without scrolling sideways. The installed app was previously locked to
  portrait by its manifest and wouldn't rotate at all.
- **Share the scorecard**: Results now has two share buttons. "Results" is the
  existing standings-and-settlement scoreboard; "Scorecard" is new — the full
  hole-by-hole grid as a landscape PNG in the same clubhouse livery,
  with pars, stroke indexes, every player's card, and circle/square marks. The
  board widens with the hole count, so a 9-hole league night doesn't come out
  half empty.
- **Round awards**: a finished round now hands out superlatives — Shot of the
  Day, Bounce Back, The Snowman, Sandbagger, The ATM, Highway Robbery, Skin
  Thief, Wolf's Gamble, and Shut Out. They appear as a card under the winner
  hero on Results and as an `AWARDS` block on the shared results PNG. Each is
  a pure function of the finished `Round` in `src/games/awards.ts`, unit-tested
  alongside the scoring engines, and every award cites the number behind it —
  "Cy found trouble on 4 · 7 on a par 4 · +3" — so the ribbing is backed by the
  card. A round only earns the awards it actually deserves: candidates that
  don't clear their threshold simply don't fire, so a quiet gross round shows
  nothing rather than filler. The top four are shown, ranked by notability,
  with no player taking more than two so the whole group gets ribbed. Money
  awards rank on their share of the round's biggest swing rather than on raw
  dollars, so a $2 game and a $50 game produce the same card. There is
  deliberately no "biggest winner" award — the hero above already says that.
  Highway Robbery reads money per hole from a running settlement (the round
  truncated hole by hole) rather than `money.holeSwing`, whose counterfactual
  is only exact for the most recent hole; that's what lets a carried skin be
  credited to the hole that actually won it.
- **The app answers a mouse.** Every pressable surface now has a hover state —
  a faint fairway tint at roughly half the strength of its press, so hover
  reads as "you can hit this" and the press still reads as more. The primary
  CTA darkens rather than tints, because its label is white and lightening it
  would have cost contrast. All of it sits behind `@media (hover: hover)`: a
  phone reports hover support for the emulated mouse behind a tap, so without
  that guard the last control you touched stays lit until you touch something
  else. Press had answered the finger and the keyboard for a while; this is the
  third input it gets used with, and the one it had been ignoring.
- **Sheets can be pushed back down.** Settings, How to Play, Send feedback and
  Edit handicaps now follow a downward drag and dismiss on release — either
  from distance (a quarter of the sheet's own height, so a short sheet and a
  tall one ask for the same proportion of a pull) or from a flick, measured
  over the last 100ms of the gesture so a drag you stopped and thought better
  of springs back instead. A drag that starts while a long sheet is scrolled
  still scrolls it. A grab handle appears wherever a finger is available to use
  it, and not on mouse-only machines, where the gesture does not exist.
- **Back up and restore your rounds.** Settings now writes every saved round
  and favorite course to a single `press-backup-YYYY-MM-DD.json` file, and
  reads one back. Press keeps everything in `localStorage` and nowhere else —
  that is what lets it work with no account and no signal, and it also meant
  clearing site data, switching phones, or reinstalling took every round with
  it, permanently and without warning. This is the way out, and incidentally
  the only way to move a round between two devices without a backend. On a
  phone the file goes through the share sheet (Files, iCloud, a message —
  somewhere that outlives the browser) and falls back to a download
  everywhere else. A restore **merges and never deletes**: rounds the device
  has never seen are added, a round in the file replaces the local copy only
  when it is genuinely newer, and a tie keeps what is already here. So
  restoring last week's backup onto a phone that has since played three more
  holes leaves those holes alone, and restoring the same file twice does
  nothing the second time. A saved course is never overwritten, since it
  carries no timestamp to judge by and the local copy may be the corrected
  one. A damaged entry is dropped and counted rather than costing the user
  the rest of the file, and a round naming a game this build has no engine
  for is dropped too — a backup from a newer Press would otherwise crash the
  Home screen. Both stores are written together and rolled back if either
  write fails, so a restore that runs out of room leaves the device exactly
  as it was.
- **Stats.** A new screen, reachable from the "Your rounds" header on Home,
  showing what the rounds already on the device add up to: scoring average
  against par, best round, the scoring mix (eagles through doubles-and-worse),
  skins won, and where each player stands on the money across every round with
  stakes. Nothing new is stored — every figure is derived from
  `press.rounds.v1` on demand, which is what keeps cross-round history on the
  free side of the accounts-and-sync question rather than behind it. Averages
  are quoted per 18 holes so a league nine and a full round compare honestly,
  and each card says how many holes it counted. Only a fully scored round can
  be somebody's best, so a card with three holes missing can't win on to-par
  for the wrong reason. Net is shown as a second figure only when handicaps
  actually moved the number. Players are matched across rounds by name — a
  `Player.id` is minted per round, so name is the only thing that follows
  somebody — using the same rule the setup screen already uses to recall
  players. A round counts once it's finished, or once every hole is scored:
  the round somebody forgot to tap Finish on is still a round they played, and
  one abandoned after four holes is excluded from every average rather than
  dragging it around.
- **Two more games: Vegas and Quota.** *Vegas* is the two-on-two game where a
  team's scores are not added but written side by side, lowest first — a 4 and
  a 5 is 45, not 9 — and the gap between the two sides' numbers is the points
  swing. One blow-up hole costs a hundred rather than one, which is the whole
  appeal. The number is built by running the digits together rather than by
  arithmetic, so a 5 and a 10 is 510, the number a group would actually write
  down, and not 105. The birdie flip — a birdie turning the other side's
  number around, 45 becoming 54 — is a setup toggle, because plenty of groups
  don't play it; left unset it is on, so a round saved before the option
  existed still scores the way it was played. Vegas needs 2 v 2 teams, picked
  at setup like Match Play's and Nassau's, with no 1 v 1 tab to wonder about.
  *Quota* gives every player a target — 2 points a hole, less their handicap,
  so 36 minus your handicap over 18 — and then plays for Stableford points
  against it. Beat your number and you are plus. Its one trap is that the
  handicap is spent entirely on the target, so the card is read **gross**;
  taking strokes off as well would hand every stroke out twice. The target is
  prorated to the holes actually scored, so mid-round the board asks whether
  you're keeping pace instead of showing the whole field deep in the red — and,
  more to the point, so money can't move between two different handicaps
  before a ball is struck. Both games settle through the existing engine:
  Vegas per point per player on each side, Quota on the difference in result.
- **Each game can be gross or net on its own.** Until now a single player
  entering a handicap flipped the whole round to net, so there was no way to
  play gross skins alongside a net match — a combination groups play all the
  time. A Scoring block on the New Round screen now lists every net-capable
  game with a Gross/Net choice, appearing only once somebody actually has a
  handicap, since until then the two are the same card. The round default is
  still derived exactly as before and `netByGame` records only what you
  changed, so a round saved before this scores the way it was played, and a
  handicap added mid-round still switches the games you never touched. Quota is
  deliberately absent from the list: it spends the handicap on your target and
  reads the card gross, so "net Quota" would hand every stroke out twice.
  Match Play and Nassau can now disagree, so the shared match evaluator takes
  the game it is scoring for rather than reading the round default — otherwise
  a net Nassau would have been scored off a gross Match Play's setting and the
  two boards would have contradicted each other. The whole-round displays
  follow suit: stroke dots and net figures appear when *any* game is net, while
  the handicap badges appear whenever handicaps matter at all — which is why
  those are two separate rules and not one, as a Quota round has handicaps
  everywhere and no net card anywhere.
- **Nassau auto-press.** A setup toggle: when a side goes 2 down, a press
  starts by itself from the next hole, on top of anything pressed by hand. A
  press is a bet like any other, so a press that goes 2 down presses again —
  the cascade the rule is notorious for, and the reason a quiet round turns
  into three bets at once. Each nine keeps its own presses, and nothing presses
  onto the last hole of a nine, where there would be nothing left to play for.
  The automatic presses are **derived from the card rather than stored**: a
  press is a fact about the state of a bet at a moment, so writing one down
  would leave it stranded the instant somebody corrected a score, with the
  money still following the stale bet. Correct the score and the press it
  earned simply isn't there any more. Evaluation stops at the first hole that
  isn't fully scored, because "2 down after the 4th" means nothing while the
  4th is blank. Automatic presses show on the Hole tab beside the called ones,
  marked `auto` and with no remove button, and a hole that was pressed both by
  hand and by the rule stays one bet rather than being paid twice.
- **Vegas on the Hole tab.** Wolf and Nassau have always had a presence where
  the scoring actually happens; Vegas did not, which left its whole point — the
  two scores written side by side — on the Board, one tab away from the person
  entering them. A strip above the steppers now shows this hole's two numbers
  with the lower one marked as the winner, and who is up overall. It reads out
  rather than asks: Vegas needs no decision from the scorekeeper the way Wolf's
  partner pick or Nassau's press do. A number turned round by the other side's
  birdie is underlined and the line says "birdie flip" on that hole — without
  it, writing down a 4 and a 5 and seeing 54 looks exactly like a bug. A hole
  with a ball still out shows the standing and no numbers, since a side's
  number does not exist until both its players are in.
- **Awards for Vegas and Quota.** *The Wrecking Ball* names the hole where a
  side's number blew up and the player who blew it up — the higher score on the
  losing side, since a partner who played their part should not wear it — and
  cites what it cost: "9 on a par 4 · 45 points". Twenty points is the bar,
  because ordinary holes swing single figures and reaching twenty takes a real
  wreck. *Short of the Mark* goes to whoever finished furthest below the target
  Quota set them, deliberately the miss rather than the beat: Sandbagger
  already rewards playing under your handicap, and a Quota round uses
  handicaps, so an award for clearing the number would land on the same player
  twice for the same reason.
- **An award never reports the same hole twice.** A blow-up that also wrecked a
  Vegas number is one hole, and naming it in two awards read as a bug rather
  than as two jokes. Awards that report a score now say which hole it was, and
  only the better-ranked telling survives — which frees the slot for somebody
  else on the card, the whole point of the per-player cap.
- **Course search data is flagged for checking.** Picking a course from search
  now opens the Holes & pars row instead of filling eighteen pars and stroke
  indexes in behind a collapsed section, and puts a note beside them: check
  these against the card, because course search is open community data and is
  sometimes wrong. It matters more than it looks — a par out by one is
  invisible on the Hole tab and silently shifts every net score, Stableford
  point and Quota target for the whole round. Loading a course you saved
  yourself opens the row too, since it rewrites the same eighteen numbers, but
  carries no warning: you entered those. The note clears once you overwrite the
  pars with a preset or change the hole count, at which point they are your
  numbers rather than the database's.
- **The par and stroke index fields say which is which.** With hole difficulty
  showing, a cell was a hole number above two unlabelled boxes — and because
  stroke indexes default to the hole order, the lower box repeated the number
  written above it, so hole 1 read "1" over "4" over "1". Each field now
  carries a caption and its own accessible name. The captions appear only when
  both boxes are on screen; with par alone there is nothing to tell apart.
  Fixes an accessibility defect at the same time: the cell was a single
  `<label>` wrapped around two controls, which can only name one of them.
- **The setup screens say when stroke indexes can't be used**, naming the
  problem: a rank used twice, a hole left blank, a number outside the range.
  The old league hint — "top box = par, bottom = stroke index" — is replaced by
  captions on the fields themselves, which survive the cells wrapping.
- **Imported scorecards are read before they're trusted.** Picking a course
  from search now lists what looks wrong with it: holes that came back short,
  a par that isn't golf, a stroke index used twice. Nothing is rejected or
  quietly corrected — plenty of odd scorecards are merely unusual, and you are
  the one holding the real card — but the holes worth a second look are named.
  Duplicated stroke indexes are judged on the raw data on purpose: slicing
  re-ranks a complete set to fit the round, which is right when a front nine is
  lifted out of an 18-hole card and would otherwise turn genuinely broken data
  into a tidy ranking that looks authoritative and is invented. A par outside
  3–6 is now offered in the dropdown for that hole too, so an imported 12 can
  be seen and corrected rather than displaying as something else entirely.
- **Send a round to another phone, by link or QR code.** The Results screen
  gains "Send the round to a phone": a sheet with a QR code the person beside
  you can point a camera at, and a link for everyone else. The whole round
  travels inside the link — nothing is uploaded, there is no account and no
  server, and it opens with no signal, which matters when the settling-up
  happens in a car park. Until now the only way to move a round between two
  devices was the backup file.

  The round is not written onto the receiving device until they ask for it.
  It opens on the Results with a banner and a "Keep it" button, and even
  correcting a score first does not save it: being shown a round is not the
  same as having played one, and there is no undo for a history full of other
  people's golf. A link that arrives damaged — the usual cause is a messaging
  app wrapping it and only the first line being copied — says so plainly
  instead of showing a blank screen, and a round naming a game the receiving
  copy of Press is too old to score is refused outright rather than settled
  for less money than it was played for.
- **Hand the card to another phone mid-round.** Settings during a round offers
  "Hand over scoring". The other phone gets the whole card and carries on from
  where you left off — the closest thing to everyone scoring on their own phone
  that works with no server and no signal.

  Both phones then hold the same round, so Press asks about it rather than
  guessing. If the copy coming back is simply further along, it offers to bring
  yours up to date. If both phones have scored — including the same hole
  entered differently on each — it says so and offers to keep both, because
  that is the only answer that loses nothing. Nothing is written either way
  until you pick. Left to the backup merge's newest-wins rule, one of the two
  back nines would have disappeared on a timestamp with nothing on screen to
  say so.
- **Send a course, not just a round.** Every saved course now has a QR button
  next to it. The other phone gets the pars, stroke indexes, slope and rating
  you already checked — so the person who verified the scorecard does it once,
  instead of everyone in the group re-typing it or, more often, not checking at
  all. A course is small enough that the code is noticeably chunkier than a
  round's, which is the one you hold up on the first tee.

  The card is laid out on screen before any save button is, in nines the way a
  scorecard is printed, and anything odd about it — two holes ranked the same,
  a par that looks wrong — is called out on arrival rather than discovered on
  the sixteenth tee. Nothing is saved until you ask. If you already have a
  course by that name, Press says exactly what differs ("par differs on hole
  4") and lets you keep both or replace yours.
- **A screen for your rounds.** Home used to list every round ever played,
  under the two buttons you came to press. It now shows the five most recent
  and hands over to a Rounds screen built for finding one: search by course,
  player or game — narrowing with each word, matching part of a word as you
  type — filter to what's still unfinished, and grouped under the month it was
  played. An empty result says which filter emptied it rather than claiming you
  have no rounds.
- **Clearing rounds out in bulk.** A select mode on the Rounds screen, with a
  two-step delete that names the number before it commits. "Select all" takes
  what the filter is showing, not everything behind it.
- **A screen for when Press breaks, with the backup on it.** A render error
  used to leave a blank page under a splash that never faded — on an
  installed app, a green rectangle with no way out and the rounds behind it.
  It now shows what went wrong in words a bug report can carry, a Reload
  button, and the Back up / Restore rows themselves, so the rounds on the
  phone can be saved to a file before anything else is tried.
- **Press asks the browser to keep its storage.** `navigator.storage.persist()`
  is requested once at launch, and the answer is a new line at the bottom of
  Settings — "Storage protected" or "Storage not protected — back up or
  install" — beside the build stamp. The home-screen tip now says why
  installing matters: Safari clears a site's data after seven days unused
  unless it is installed.
- **Repo files for people landing on GitHub:** `CONTRIBUTING.md` (Node 24, the
  scripts, the additive-only rule for rounds, links and backups), a bug-report
  template that asks for the build stamp and a round link, Dependabot
  (weekly, minor and patch grouped), and a sponsor button.
- **A shared link unfurls as a card.** A pressgolf link dropped into
  iMessage, WhatsApp or Slack used to show as a bare URL. It now carries a
  title, the description from the README and a 1200×630 card — the P Flag
  mark, the wordmark and "Settle it on 18." on the felt — through Open Graph
  and Twitter tags, with a canonical URL, a robots.txt that lets crawlers in,
  and a line for visitors with JavaScript off. The card is drawn by
  `npm run og:image` (`scripts/og-image.mjs`) from the brand art and the
  app's own Oswald, so it can be regenerated when the mark changes; it is not
  precached by the service worker.

### Changed
- Net scoring is now automatic: it turns on when any player has a handicap
  entered and stays off when none are. The "Use handicaps (net scoring)"
  checkbox is gone; a hint under the player list discloses the behavior.
- Course search and the course-name field are merged into a single input on
  Setup and League Setup: typing searches the course database (pick a match to
  auto-fill the scorecard), and the typed text doubles as a manually entered
  course name, with disclosure text under the field.
- **Sunlight mode is renamed Glare mode** and re-iconed — a contrast glyph
  replaces the sun icon it carried before. It was always a max-contrast
  override for direct sun, not a theme, and the sun icon implied otherwise.
  It still overrides Appearance while it's on, and the Settings sheet now
  says so explicitly instead of leaving the effect unexplained.
- **Scorecard cell tap now edits the score directly instead of jumping to
  that hole.** Tap a hole's number in the header row to jump — that's the
  new home for the jump gesture. This changes muscle memory established
  since 0.1.0; it was made because correcting a mistyped score is the more
  common need, and the old stepper-only path could cost up to fourteen taps.
- Light mode's topographic contours are now visibly green (were a
  near-invisible near-black at 5% opacity).
- **One-tap score entry**: the Hole tab's `−`/`+` stepper is now a row of
  score chips centred on par — `3 4 5 6 7` on a par 4 — so any score from
  birdie to triple bogey is a single tap. A typical hole costs four taps
  instead of eight. Tapping the selected chip clears that score, which also
  fixes a dead end: a score set on the Hole tab previously couldn't be unset
  without switching to the Card tab. Anything outside the range (an eagle, a
  snowman) opens a 1–15 grid from the `…` chip, in place, with no keyboard.
  Chips are 44px tall, capped at 72px wide in landscape so they don't stretch
  edge to edge on a rotated phone. The score readout no longer draws the
  circle/square scoring mark on this tab — that's a scorecard convention and
  stays on the Card tab, where it's the only over/under-par signal on the
  cell; on the Hole tab the tone-coloured left border and the selected chip's
  fill already say the same thing, so the ring was redundant weight that also
  grew every non-par row by 20px. The rows are still taller than the old
  single-line stepper. An earlier version of this note claimed "four players
  fit on screen without scrolling" — that was measured on a synthetic 812px
  viewport with no browser chrome and no safe-area inset, and it was wrong on
  every real device: a 390×750 installed PWA (iPhone 15) overflowed by ~60px
  and needed a scroll to see the fourth row. A follow-up padding/gap trim
  (tighter `.screen`/`.hole-view` gaps, slimmer `.hole-nav`/`.hole-dots`
  padding, a smaller `.hole-num`, and a 44px `.nav-arrow`) plus the safe-area
  double-count fix below closes that gap — four players now clear
  `.play-foot` with room to spare on a real 390×750 device, and a fivesome
  still scrolls to see everyone, with Next Hole staying pinned via
  `.play-foot`'s existing `position: sticky`.
- `computeWolf` now tallies its points from a new exported `wolfOutcomes`,
  which resolves each Wolf hole's sides, result, and multiplier. Same scoring,
  one copy of the rules — the awards engine reads the same outcomes to find
  the lone and blind gambles worth talking about.
- **The splash now hands over to the app instead of cutting to it.** The
  loading splash used to live inside `#root`, so React deleted it the instant
  it mounted: deep green felt became the app background in a single frame,
  and the app's own entrance animation then started independently of it. It
  now sits outside `#root` and fades over 260ms while that entrance plays, so
  the two read as one arrival. Reduced motion removes it outright.
- **Sheets are real modal dialogs.** Settings, How to Play, Send feedback and
  Edit handicaps are now `<dialog>` elements opened with `showModal()`. What
  changes for a keyboard or screen-reader user: Tab is genuinely trapped in
  the sheet (it previously walked out into the screen behind, which the
  sheet's own `aria-modal="true"` had been promising it would not), closing a
  sheet returns focus to the control that opened it rather than dropping it at
  the top of the page, and the page behind no longer scrolls under an open
  sheet. Escape, the scrim tap and the X are unchanged, exit animation and all.
- **The money line cross-fades between the running total and a hole's swing**
  rather than cutting between two different sets of text in the same box, the
  armed Delete button now grows into "Delete?" instead of shoving the row
  sideways in a single frame, and a share button fades into "Building…" rather
  than swapping its icon and label out in one. That last one only shows on a
  card big enough to take a moment to draw — a small round renders in under a
  frame, and the button rightly does nothing visible at all.
- **The browser's own chrome now follows the theme.** `theme-color` was one
  fixed brand green, so on Android the address bar stayed green while the app
  sat at near-black in dark mode. It is now repainted from the palette
  whenever the theme resolves — including an explicit Dark choice on a light
  phone, which a media-query variant could not have covered.
- **The foot of the Results screen is one button.** It had grown to five
  controls — two image buttons, a text fallback, the round's link, and Edit
  handicaps — stacked in a column that read as a list of equals. Now there is
  one **Share**, and the sheet behind it groups what the stack could not: the
  two pictures at the top, then a rule, then the round's own QR code. The rule
  is the point — above it you send a picture of the result, below it you send
  the round, which the other person can open, keep and settle from. Each
  picture button now says what it actually produces.
- **Edit handicaps sits next to Edit stakes**, in the Settlement card, since
  both are fixing a number that decides the money. On a league night it moves
  to the league board. It is offered even when nobody has a handicap yet —
  which is exactly when you would want the way to add one.
- **New Round fits on a phone again.** With every row collapsed — what you see
  from the second round on — the screen still scrolled, and most of the
  overflow was the Players card spending two rows to offer one thing.
  "+ Add player" and the recall chips both add a single player, so they share a
  line now, and the chips' "Recent" label is gone: it was 55px of the width
  that decides whether that line holds on a 360px phone, and a group label
  reads the same to a screen reader, which a loose word beside the chips never
  did. The handicap note says the same three things in fewer words, a trailing
  paragraph no longer adds a margin under itself inside a card, and the "+"
  starts on the same line as the heading above it. Together that is 83px at
  390px wide and 98px at 360px — enough that the whole screen, all four rows
  and the Start button, fits without scrolling on any phone taller than about
  640px of viewport.
- **The Hole tab fits four players on one screen.** It is the screen you use
  eighteen times a round, and with four players and both the Wolf and Nassau
  strips showing it wanted 57px more than a 360×780 phone had — so the fourth
  player's chips sat under the button on every hole. All of it came out of
  spacing: the two stacks inside the hole ran 10px and 16px apart on a screen
  whose own rhythm is 8; each player's row spent 22px on padding and a gap
  around 75px of content, when the rows are already separated by a hairline and
  a colour bar; "Hole 18" and "Par 4" made a 52px block beside 44px arrows
  instead of reading as one line; and the money ticker padded a line of
  untappable text by more than the text. Nothing that can be tapped moved: the
  score chips are still 44px and the hole dots still 24. Four players, both
  strips and the ticker now fit a 780px screen with nothing hidden, and a
  390×844 phone has 63px to spare.
- **Glare mode and Keep screen awake are set in Settings, not on the scoring
  toolbar.** Both were already in the sheet the gear opens, so the row was
  spending two of its six controls to save a tap on settings that get set once
  and left alone — on the screen with the least width to spare in the app, and
  after three attempts to make six of them fit a phone. Three tabs and one
  button now sit on one line at every width from 280px up, with the Settings
  button a full 44px and room to spare at any text size. Nothing moved out of
  reach: Appearance, Glare mode and Keep screen awake are where they have
  always been, two taps away, and the screen lock still follows the setting for
  as long as a round is open.
- **The Hole tab's money line fits a four-ball.** Full names pushed the fourth
  player's total behind the edge of a 390px screen, which is the one figure the
  line is there for. Each player is now the same monogram badge the score rows
  lead with, spread across the width, and a four-ball fits down to 360px; five
  or six players still scroll, with the edge fade as before.
- **Round cards say who won the money.** "Al won $10 · Bo & Cy paid $5"
  instead of the first game's status, and "up"/"down" mid-round. Home's cards
  no longer carry a delete; Round history, now always linked from Home, does.
  While a round is live, Start New Round steps down to a secondary button.
- **Handicap strokes are spelled out on the Hole tab.** A "+1 shot" badge
  beside the handicap replaces the gold dot, and the hole header shows the
  stroke index next to par.
- **New Round is shorter.** Games are a two-column grid of names, with each
  game's blurb moved behind its ⓘ; a hole's par is a tile that steps 3 → 4 →
  5 → 6 on a tap instead of a dropdown, on New Round and Golf League.
- **Money moves visibly.** A figure on the Hole tab's money line flips when it
  has changed since you last saw it, and a Nassau press pops in with two short
  vibrations (Android).
- **Saved courses take one compact row each.** On Golf League the delete
  button had dropped onto a line of its own under every course, and New Round
  stacked name, figures and buttons on three lines. Both now show the name and
  figures on the left with the actions at the end — about a third less height.
- **Golf League follows the 2025 league rules.** Every match — A, B and team
  — now plays off the lowest handicap of the foursome, capped at 9 shots,
  where the singles used to play off the lower of their own two players. No
  hole takes more than a 9. The lower handicap of each team is put in the A
  match whichever slot it was typed into, with a note before the round starts.
  The league screen no longer offers slope/rating and a Handicap Index: league
  handicaps are the league's own stroke counts, and converting them as an
  Index made every one wrong.
- **Money over $999 gets a comma.** A season on Stats easily runs past a
  thousand, and "$1648 changed hands" read as a code rather than a sum. Every
  amount now groups its thousands — "$1,648", "−$1,320" — the same way on
  every phone, whatever its number format.
- **A spacing and alignment pass.** On New Round, the handicap line sat flush
  against the recall chips (a `margin-top: auto` meant for Home, which comes
  out as nothing in a card), and "Load a saved course" ran straight into the
  course-data credit; both now have room, and the hints inside a card start
  where its controls do instead of centring under them. "Quick set" no longer
  crowds the slope/rating note. On the Board and Results, "Edit stakes" sits on
  the line of the heading beside it rather than a few pixels under it, and the
  money rows line up with the payments below. On League, the pars & stroke
  index row lines up with the Front 9 / Back 9 buttons. On Stats, the
  round-by-round chart gets a breath of space under the figures above it.
- **A cleanup pass across the screens.**
  - **Nassau reads bet first.** FRONT, BACK and TOTAL lead each row and the
    result reads as their answer; the sentence had outweighed the bet, and the
    1-2-3 beside them read as a ranking of bets.
  - **Status pills speak in the scoreboard face**, like the titles beside
    them, and long ones ("Jordan & Casey lead 3–0") fit without truncating.
  - **The scorecard's names line up.** A broader rule was centring the name
    column, so ALEX and JORDAN started at different places; Tot and +/− now
    match HOLE and PAR.
  - **Stats chart labels stay whole.** With a nine in the mix, "per 18" pushed
    both labels into breaking mid-phrase; the second now drops below instead.
  - **"Same person?" answers sit side by side**, the kept name moving into the
    sentence so the buttons can be short.
  - **The selected player in junk keeps their badge.** Alex's green vanished
    into the selected fill; a ring keeps every badge visible.
  - **Golf League's course field is in a card**, with the saved courses
    under it, as New Round's Course row has them.
  - **"Set hole difficulty" and "Save this course" start in one column.**
  - **Hovering a round or saved course tints the whole row** rather than
    stopping short of its delete button.
  - **Settings rows no longer squeeze.** A long sheet shrank every row to
    its minimum, so a two-line row overflowed into the gap below it.
- **Small phones read whole.** A pass at 360px wide, where several lines cut
  off or broke mid-phrase:
  - A round in progress showed "th…" instead of "thru 18" on its card, and
    Standings cut "plays to 8" — the handicap hint — to "pla…". Both lines now
    wrap, and only between their "·" parts, so nothing is lost and no "18" or
    "to 8" is left alone on a line. Saved courses' "stroke index set" too.
  - The Rounds filter's "All rounds" wrapped onto two lines and made its row
    taller than the one above; it is now "Both".
  - THE MAGPIE no longer splits beside its long haul; the haul moves below.
  - Standings opens with one line, "3 league nights in 2026, from this
    phone.", where the old sentence left the year on a line of its own.
  - Standings' nights show a › like every other row that opens something.
- **A whole nine on the scorecard.** Front 9 and Back 9 now fit a phone
  screen with no sideways swipe: each player shows as their coloured badge,
  Stroke Index shortens to SI, and +/− sits under Tot. All 18 is unchanged.
- **Each player has one colour everywhere.** Stats used to colour players by
  their rank, so a player could be green on the card and purple on Stats. It
  now uses the seat they had in their latest round, as the Trip screen does.
- **Stats trend line**: a player who shot the same score every round gets one
  line of text instead of a flat chart. Small swings are no longer stretched
  edge to edge, and the chart adds a dashed average line and a dot per round.
- **Home**: League is a compact tile beside Start New Round, round cards list
  their games as one quiet line instead of a row of pills, and the trip card
  shows the trip leader ringed in gold.
- **Hole tab**: the collapsed Nassau, Junk and Wolf strips group into one
  block, which moves the score rows up the screen.
- **Faster launch**: Stats, History, the league and trip screens, the arrival
  screens and the share sheets load on demand and are preloaded at idle.
  Startup JavaScript drops from 424 KB to 376 KB, and React sits in its own
  chunk that keeps its hash across releases, so an update downloads less.
  Everything still works offline.
- The stylesheet is split into ordered section files under `src/styles`. The
  shipped CSS is unchanged.
- **Resume opens where the group is.** A round reopened from Home landed on
  the first hole with a blank — which, after a "Skip anyway" on the 7th, was
  the 7th every time, eleven holes behind the group. It opens on the hole
  after the furthest one scored, or on that hole while it is part-scored. The
  Resume card says the same hole.
- **Next Hole works from the Board and Card tabs.** It moved the hole with
  nothing on screen to show it, and a second press skipped one. It now shows
  the new hole, on the Hole tab, from the top of the page — with six players
  or a strip open, the page was left scrolled to where the last chips were.
- **One greenie a hole.** Claiming the greenie for Bo takes it off Al: the
  usual way a greenie landed on the wrong player was a tap on the wrong name,
  and both holding one paid both. Every other junk can still be held by more
  than one player on a hole.
- **A finished round reopened from Results** says "Back to results" at its
  foot, not "Finish Round".
- **Shared text and the scoreboard image carry a readable date** — "Thu, Oct 8,
  2026" rather than "2026-10-08" — and "1 player" rather than "1 players". A
  round on a trip says under its settlement that it settles at the end of
  the trip, as the screen already did.
- **Two players under one name are stopped at Start.** Everything downstream
  treated them as one person: the settlement read "Mike pays Mike", Stats
  added both cards up, and a trip netted their money against each other.
- **New Round's game cards say whether they are selected** to a screen reader,
  and each player's remove button names the player it removes.
- **A wrong par can be fixed on the hole.** Course search data is sometimes
  a par out, which changes every net score, Stableford point and quota
  target for the rest of the round, and the only fix was a new round. "Par 4"
  in the hole header is now a button: a tap opens a Par 3 · 4 · 5 · 6 picker
  rather than stepping the par, so a brush of the thumb cannot move it. It
  changes this round's card only; the saved course is edited from New Round.
- **New Round starts from last time.** The games, the stakes, auto-press,
  the Stableford and Wolf settings, each game's gross/net and allowance, and
  the Nassau and Match Play 1v1/2v2 modes all start where the last regular
  round left them, the way the players already did — a weekly group was
  re-picking the games and retyping both stakes every week, with the Money
  row collapsed and a forgotten stake a round played for nothing. The row
  summaries say what is set. League nights are not used as a source, and a
  first-ever round still starts on skins alone.
- **A net total on the Card.** In a net round the scorecard showed the
  stroke dots and only a gross total, so players added the dots up by hand
  or went to the Board. The sum sits under the gross in the Tot column, on
  screen and on the shared scorecard image, which also gains a NET column.
- **A trip player's total opens out.** Tap a player on the trip's settle-up
  and each round they played is listed with what they won or lost on it —
  "why am I −$254?" used to mean opening every round.
- **A nine can be the back nine.** Loading an eighteen-hole course and
  choosing 9 holes now offers Front 9 / Back 9, as Golf League always has,
  and the nine's stroke indexes are re-ranked 1–9 from the eighteen's rather
  than kept as 7, 15, 3 … — which no ranking could use, so strokes fell in
  hole order. Switching back to 18 brings the whole card back, pars
  corrected on the way included; it used to come back as nine blank par 4s.
- **A remembered stroke count shows on a rated course.** A player recalled
  with strokes but no Index plays off those strokes, and the Index field
  being blank said otherwise. It is shown as what they play off, with a ×
  that clears it for anyone who would rather type an Index.
- **A handed-over round compares its settings too.** Two copies with the
  same scores and a corrected handicap, a changed stake, a press, a Wolf
  call or a game switched to gross read as "exactly the same round", with no
  way to take the change. They are now counted beside the card's entries —
  "1 setting — stakes, handicaps, presses or Wolf calls — set differently" —
  and the copy written more recently is offered as the one to bring in.
- **The game cards on New Round are two buttons side by side**, the pick and
  the ⓘ, rather than a button wrapping a button, which assistive tech
  exposes unreliably. Nothing moved.
- **Security headers on the site.** `netlify.toml` now sends a Content
  Security Policy (scripts, styles, fonts and the service worker from Press
  itself; network calls only to Press and the course-search API; images from
  Press, data: and blob: for the share cards), plus `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, a strict referrer policy and a minimal
  Permissions-Policy.
- **Course data is credited properly:** "© OpenStreetMap contributors (ODbL
  1.0) via OpenGolfAPI", with OpenStreetMap linked to its copyright page, under
  course search, in How to Play and in the README.
- **The test suite runs on Node 25 and later.** Node now ships its own
  `localStorage` global, which hid happy-dom's and failed every screen test on
  a developer machine running Node 26; a one-file test setup installs the
  DOM's own storage in its place. CI stays on Node 24 (`.nvmrc`).
- **The repo's public face is tidier.** The design plans and specs that a
  few larger features were built from have moved from `docs/superpowers/` to
  `docs/dev/`, with a README saying what they are; a per-machine editor launch
  file is no longer tracked; and a `.mailmap` folds the three author
  identities the history was written under into one, so `git shortlog` and
  GitHub's contributor graph read as the one person they are.
- **Each game carries its own money rule.** Internal, no visible change:
  the settlement engine kept its own tables of which games settle on a
  count, which on points, and a chain of special cases for the rest, beside
  the registry that already lists every game. Each game now declares how it
  settles next to how it scores (`src/games/index.ts`), and the engine reads
  that — so a new game is one entry, not four edits that have to agree.
- **New Round is in pieces.** Internal, no visible change: the screen was
  one 1,300-line file with three dozen pieces of state. The course and the
  holes now live in one reducer, and the Players card, the Course, Holes and
  Games rows are their own components; the saved-course list, the pars grid
  and the stroke-index warning are shared with Golf League rather than
  copied into it.

### Fixed
- Match-play standings showed a trailing side as `-2 DN` instead of `2 DN`
  (double-negative in the UP/DN detail formatting).
- The Play screen's primary button never pinned — its `position: sticky` had no
  room to move inside a containing block only as tall as itself, leaving the
  CTA below four leaderboards.
- Scoring sat below the fold with multiple games active; the Hole tab now fits
  one screen when you arrive at a hole. Rows hold at a flat ~99px no matter
  what's entered, so four players leave a constant ~22px of overflow instead
  of the up-to-95px the old score-mark rings used to add as scores went in.
- Handicap stroke dots were unreadable on the light theme (1.9:1 on white) —
  including the default light appearance, not only the opt-in glare mode.
- The 18-hole progress strip on the Play screen was shrinking below the 24px
  minimum touch-target size; it now keeps dots at 24px and scrolls the current
  hole into view.
- The back gesture exited the installed PWA mid-round instead of stepping back
  a screen.
- README and CHANGELOG described a one-stroke-per-hole handicap cap the engine
  has never had.
- The scorecard's hole-jump control was unreachable by keyboard.
- **League rounds showed no handicap strokes on the scorecard**: the Card tab
  decided whether to draw stroke markers from the `useNet` flag, which league
  rounds don't set even though they score net. The result was a card showing
  each player's handicap beside their name and not a single stroke marker in
  the grid. It now names the matches a stroke applies to — `A`, `B`, `T` — the
  same way the Hole view already did.
- **The Play screen double-counted the bottom safe-area inset**: `.screen`'s
  base padding already adds `env(safe-area-inset-bottom)`, and `.play-foot` —
  the last child on the Play screen — separately adds its own
  `env(safe-area-inset-bottom)` on top of that, so the home-indicator inset
  was applied twice: worth roughly 34px of extra page height, and extra
  scrolling, on any notched iPhone. `.screen.play` now uses a flat 12px
  bottom padding with no inset term, since `.play-foot`'s own padding already
  clears the home indicator. Home, Setup, League Setup, and Results have no
  `.play-foot` and keep the original inset-aware `.screen` padding.
- **Pinch-zoom works again on Android.** The viewport meta carried
  `maximum-scale=1.0`, which blocks zoom on Android (iOS has ignored it since
  iOS 10) and is a WCAG 1.4.4 failure. Nothing in the layout needed it.
- **Changing screens no longer drops keyboard focus on the floor.** A view swap
  unmounts the control that was just activated, so focus fell to the page
  body: a keyboard user started every screen over from the top of the
  document, and a screen reader was told nothing at all about the screen that
  had just arrived. Focus now moves to the new screen's heading, which also
  puts the screen at its top rather than inheriting the last one's scroll
  position. Home gained a real `<h1>` in the process — its outline used to
  open at `<h2>`, alone among the screens.
- **Course search now says "Searching…" out loud.** Its searching, error and
  no-matches lines were plain text, so a screen-reader user got silence while
  a lookup ran and silence when it failed. They are one live region now,
  mounted before it has anything to say — announcing from an element that is
  inserted with its text already in place is missed by many screen readers.
- **The Nassau stake says how many bets are actually running.** The Money board
  read "per bet (×3)", a fixed number that assumed front, back and total — so
  it was already wrong on a nine, which has exactly one bet, and wronger with
  every press on the card. It now counts the round's real bets, which on an
  auto-pressed nine where one side never wins a hole reaches five. The setup
  screen has no round to count yet and so says "per bet" without claiming a
  number, rather than claiming the wrong one.
- **Unusable stroke indexes no longer hand out the wrong number of shots.** A
  stroke index is a ranking — on 18 holes it has to be each of 1 to 18 exactly
  once — and handicap allocation reads it as one. Nothing checked that it was.
  Eighteen holes all indexed 5 gave a 4-handicap **no shots at all** and a
  6-handicap **one on every hole**, silently, and the round settled for the
  wrong amount. A set that cannot rank the holes is now treated the way an
  unset one already was, allocating in hole order: not a guess at the real
  course, but a guarantee that everyone gets the shots their handicap is owed.
  Both ways in are covered — a course from search and numbers typed by hand.
  A round already in progress on a broken set will allocate differently from
  here, which is the point.
- **Keeping a course you've checked is now the obvious next step.** The
  course-search call-out ends with a save button — "Looks right — save this
  course" — so verifying a scorecard and keeping it are one action instead of
  two screens apart. Saving is taken as vouching for it: the caveat goes, and
  from then on your copy is what loads, with search reduced to saving you the
  typing. The general save button at the foot of the card stands down while
  this one is showing, since two identical buttons only raise the question of
  which is real. What's reported is re-read from the holes as they stand, so
  correcting a par clears the line about that par and the button stops saying
  "anyway" and starts saying "looks right". A card that still looks off can be
  saved regardless — you're holding the real one — just not under a label
  claiming it's fine.
- **Handicap Index, slope and rating.** Give a course its slope and rating —
  once, on the Holes & pars row, saved with the course — and the players list
  asks for each person's Handicap Index instead of the strokes they worked out
  themselves, showing what that Index is worth here: `14 → 18`. An Index is
  the number that travels between courses, so it is also what the roster now
  recalls: bring somebody back at a course they have never played and their
  strokes come out right, rather than carrying over a figure computed
  somewhere else. Both figures are remembered and both keep working — a player
  who has only ever typed a stroke count still comes back with it, and any
  round without a rating is entered and scored exactly as before. Nothing
  stored changed meaning and nothing needed migrating: `handicap` is still the
  strokes a round is scored on, and the Index is an input to it. The screen
  refuses to convert unless both figures are plausible, so a slope on its own,
  or an 18-hole rating left on a nine, falls back to the typed number rather
  than producing a confident wrong answer.
- **Handicap allowances, per game.** Each game that uses handicaps can be cut
  to the percentage its format asks for — 90% for a singles match, 85% for a
  four-ball, 95% for Stableford — sitting beside the Gross/Net choice in the
  Scoring block. Per game rather than per round because the handbook's
  percentages are a property of the format, and a round playing several at
  once needs several. Offered only where there are handicap strokes to cut: a
  game set to gross has none, while Quota always asks, since it spends the
  handicap on the target whatever else is happening.
- A share link tapped while Press was already open did nothing. Following a
  link with the app open changes only the URL fragment, which reloads nothing;
  Press now notices.
- **New Round screen polish.** The Handicap Index field was narrower than the
  word "Index", so its own placeholder was cut off until you typed; slope and
  rating clipped "129" and "74.6" at every phone width. The "Loaded …" and
  "Saved …" confirmations rendered at the foot of the screen — over a thousand
  pixels below the fold on a phone — and now appear beside the control that
  produced them, and are announced to a screen reader. The player name fields
  had no accessible name, only a placeholder. Stroke-index inputs, the par
  presets and the send-course button were all smaller than the controls beside
  them and are now the same size.
- **Accessibility sweep across every screen.** Golf League's player name and
  handicap fields had no accessible name, only a placeholder. The scorecard's
  eighteen hole headers, and Golf League's starting-hole grid, were buttons
  that announced as their own number — "1, button" — with nothing to say what
  pressing one did; they now say "Go to hole 4" and "Start on hole 4". "Edit
  stakes" and "Edit handicaps" were 17px tall, under the 24×24 minimum, and are
  now 28. Header buttons went from 38px to 44px across every screen, and the
  roster chips from 36 to 40, so the app uses one set of sizes.
- **A long course name is no longer cut off.** In the saved-course list the name
  shared a line with the send and delete buttons and truncated on a narrow
  phone. It gets the full width now and wraps instead.
- **Golf League takes a Handicap Index too.** It was the one format still
  asking everyone to type a stroke count — which is backwards, since a league
  group plays the same nine every week and is the most likely to know its
  Indexes. Give the course its slope and rating and the four player rows ask
  for an Index, showing what it is worth over the nine. League's own rules are
  unchanged: each singles match is still played off the low man of the two, the
  team match off the low of all four, and still at most one stroke a hole.
- **A nine played off an eighteen-hole rating now converts instead of giving
  up.** A rating belongs to a set of holes, and that set is not always the set
  in front of you — a league night, or any nine-hole round loaded from a saved
  eighteen-hole card. Press now records how many holes a rating covers and
  halves it accordingly, where before it judged the eighteen-hole figure
  against nine holes, found it implausible, and quietly fell back to typed
  stroke counts.
- **Stats can be narrowed to the rounds you mean.** Every figure on the screen
  was an all-time figure, which answers a question nobody asks twice — the
  useful ones are "how do I score at Torrey", "how do we do when Sam is out",
  "was last season better". The same search Round history uses (course, player
  or game name) and a filter for each year actually played now sit above the
  numbers, and everything below recomputes from what is left: the summary
  tiles, each player's average and best round, the money, the skins. A line
  says how much of the history is showing whenever some of it is hidden, and
  emptying it with a search names the year still set rather than reporting no
  rounds at all. Only the rounds the stats are drawn from can be filtered, so
  the round you abandoned on the fourth tee is not in the denominator.
- **Two leftovers from resizing the header buttons.** Their invisible hit area
  was still drawn around the 38px pill they used to be, which put it 3px past
  the 48px it was meant to reach and further over the toolbar tabs directly
  beneath; and the spacer that balances the back arrow on Stats was still 38px
  wide, so the title sat a few pixels off centre.
- **The Start button no longer cuts the screen it is pinned to.** It stays put
  at the bottom of New Round and Golf League, which is the point of it — but a
  sticky button on its own is an opaque slab on the middle of a list. A course
  search dropped four results behind it with a row sliced in half and nothing
  to say there were more; tapping a field in the last open row left it 31px
  under it; and a full-width green block hovering over the cards competed with
  the selections it was waiting on. It sits in a pinned bar now, the way the
  Play screen's controls do: the list fades into the bar instead of ending
  mid-row, and anything the browser scrolls to — a field taking focus, most of
  all — clears it. The reason a round will not start ("Add at least one
  player") rides in the bar with the button, where before it could be scrolled
  out of sight while the button that wrote it stayed in reach, and it is
  announced now rather than only drawn.
- **The Play screen's button now fills the bar it sits in.** It was sizing
  itself to its own label — 183px of a 358px row, left-aligned — on the screen
  whose button gets pressed eighteen times a round, and because it left the
  rest of the row empty the Board tab's money rows were sliced through the
  middle by an opaque edge with text peeking out beside it. Play's foot is the
  same pinned bar Setup and Golf League use now, fade and all.
- **Play's toolbar fits one line on a 360px phone.** Three tabs and three icon
  toggles were tuned for 375px with a pixel to spare, so on the narrower
  phones — 360px is one of the commonest widths there is — the settings gear
  dropped to a second row on its own, and the tabs then expanded into the space
  it left so it could never come back. The icons wrap as a group now, and a
  tighter gap keeps all six on one line down to 360px.
- **The pinned bar reaches the bottom of the phone.** On a screen short enough
  not to scroll it stopped wherever the content did — "Next Hole" floating
  180px above the bottom of an otherwise empty screen, which reads as a page
  that failed to finish loading rather than as a footer.
- **A settlement line no longer pushes the page sideways.** "Bartholomew pays
  Christopher $55" is four pieces across a row, none of which could shrink, so
  on a 320px phone the amount was shoved past the right edge and took the whole
  page with it. The figure drops to its own line instead.
- **The awards name a hole the way golfers do.** "Jo birdied 1" reads as one
  birdie as easily as the first hole, and the line under it ("3 on a par 4")
  settles nothing. It is "the 1st" now, in all six awards that name a hole.
- **The Settings gear is no longer cut off the side of the Play screen.** On an
  iPhone the scoring toolbar ran off the right edge, taking the gear — the only
  way into Settings mid-round — partly with it, and the money ticker above it
  ran off the same edge. Those two are the only children of that screen whose
  content can be wider than the phone; the header and the scoring card, which
  cannot, sat correctly inside it. The screen had become a flex item when the
  pinned bar was given a floor to reach, and a flex item only stretches to its
  line when the container's cross size is definite — where it is not, it can
  size itself to its own content and grow past the phone. The screen states its
  width now. Three other things guard the same row from the other direction:
  the view tabs are one group, so the row breaks on the width of all three
  rather than on the zero a `flex: 1` basis reports; the row cannot exceed its
  parent; and Safari is told not to inflate text on its own, which moves every
  width the stylesheet reasons about and gives no sign it has on a phone with
  no browser chrome to notice it against.
- **The app looks for new versions instead of waiting to be reloaded.** It only
  ever checked on a page load — and an installed app is resumed far more often
  than it is loaded, because iOS suspends it rather than killing it. Tapping the
  icon returns to the screen that was open, with no navigation and no check, so
  a phone could sit on an old build indefinitely and say nothing about it. It
  now asks whenever the app comes back to the foreground, and hourly while it
  is left open. The check runs during a round too, even though the banner
  offering the update still waits for the round to end — finding an update is
  not the same as interrupting someone with it. Both are skipped with no
  signal, which is where this app is usually used.
- **Settings says which build you are running, and whether the layout fits.**
  Two lines under the version: the build's date and time, and a layout
  reading. The version alone cannot answer "did my phone take the update?" — it
  only moves when someone bumps it — and on an installed app that is the first
  question worth asking about any bug report. The layout line gives the
  viewport, the app and the screen widths, and, when some row on the screen
  behind Settings is wider than the screen itself, how far past it runs. A
  clipped toolbar was reported, fixed, and reported again from a screenshot
  byte-identical to the first, with no way to tell whether the fix had arrived
  or had arrived and not worked. Now one screenshot of this sheet answers both.
- **The scoring toolbar is laid out as grid tracks, so it cannot run off the
  side of a phone.** Three attempts at this row failed the same way, because
  flex decides where to break a line, and whether a control may shrink, from
  values that are not always the ones you mean: the tabs would not go under
  "BOARD", the line never broke, and the Settings gear ended up past the right
  edge of an iPhone. Clamping the row's width did not help either — it clamps
  the row's own box while the buttons inside carry on overflowing it, which is
  how a screenshot could show the gear 26pt past every other row while the new
  layout readout, which measures boxes, reported nothing wrong. Two grid
  columns always sum to the width of the element holding them, on any engine:
  the icons take their natural 44px each and the tabs take what is left, going
  under their own labels if they ever have to. Below 360px the six controls
  genuinely do not fit a line, and that is now a stated breakpoint rather than
  something inferred. The layout readout counts painted overflow now too, so it
  can no longer miss the failure it was added to catch.
- **Junk.** The side bets a scorecard cannot see: a par is just a 4 whether it
  came off the tee or out of a bunker. Six of them — greenie, sandie, barkie,
  arnie, chip-in and polie — claimed on the hole as they happen, because nobody
  can work them out from the numbers afterwards. More than one can land on the
  same hole: a tree, then up and down from sand, is a barkie and a sandie. Each
  is worth the stake from every other player, so one greenie at $2 among four is
  $6 to whoever got it. Turn it on with the other games, put a number on it in
  the Money row, and tap them from the Hole tab — the panel names who a tap will
  credit before you make it. They ride along on a shared round and on a mid-round
  handover, and a copy that has a claim yours does not is no longer mistaken for
  the same round.
- **The Magpie.** A round award for whoever picked up the most junk, alongside
  the Skin Thief and the ATM. It names the haul rather than totalling it — "2
  greenies · a sandie · a polie" is a round you can picture, where "4 junk" is a
  number already on the card above it. Two is the floor and a tie wins nothing,
  for the same reason the Skin Thief has both: collecting one greenie is not a
  story, and a group that all picked up a couple had a nice round rather than a
  winner.
- **Saving a course from the check note answers where the button is.** The
  "Looks right — save this course" button sits inside the caveat at the top of
  Holes & pars; the row's confirmation slot is under the eighteen-cell par
  grid, a screenful down. Pressing it retired the caveat and put "Saved" out of
  sight, so the only visible result was a warning disappearing under your
  finger — which reads as having dismissed it. The confirmation now takes the
  caveat's own slot: the gold note becomes a green one, same shape, no jump.
  Saving from the button at the foot of the row still answers at the foot.
- **A tip jar, in one row at the bottom of Settings.** Press is free, has no
  ads and no account, and none of that is changing — so the one thing it asks
  for sits below everything the app is actually for, above the version numbers,
  and asks once. It links out to Buy Me a Coffee. Two things can switch it off
  and both are deliberate: an empty handle produces no row rather than a link
  to `buymeacoffee.com/` with nothing after the slash, and it never appears in
  the native shell, where Apple reads a link out to a tip page as a purchase
  route around in-app purchase.
- **Searching Stats for a player narrows the cards to that player.** The search
  found their rounds and then put a card up for everybody who was on those
  cards with them, so typing a name in a regular foursome changed which rounds
  the numbers came from and nothing you could see — a search that read as
  broken. A word that names somebody now filters the player cards too, and the
  footnote says whose rounds the figures above them came from. A word that
  names a course or a game — "pebble", "skins" — leaves every player standing
  as before, and two names in one query mean two people whose rounds overlap,
  with a card each, not one person called both.
- **The Stats tiles count the rounds the cards came from.** Searching by course
  was never the broken half — every player at that course is what you want, and
  that is what it showed — but one word can be both answers: "alex" matches
  Alexandria Country Club as well as Alex. The rounds a search finds are now
  narrowed to the ones the people it named actually scored in, so the round and
  hole tiles, the "1 of 2 rounds" line and the footnote below the cards can no
  longer disagree about which rounds the numbers came from.
- **A Resume card on Home.** A round being played had looked the same as a
  finished one in Your Rounds — "thru 18" and "18 holes" are a squint apart,
  and the phone gets locked between every hole. The newest unfinished round
  touched in the last day now sits above Start New Round, in felt green, with
  who is up and the hole the card will open on. Older unfinished rounds stay in
  the list, where they now carry an "In progress" tag.
- **Charts on the Stats screen.** Each player's card has a line of score
  against par by round, which you can tap or arrow along to name a round, and
  a scoring-mix bar that runs out from par (greens under, reds over), with the
  count chips as its legend.
- **Jump chips on the Board tab.** With money and two or more games on the
  Board, a sticky row of chips jumps to each card and lights the one on screen.
- **Front 9 / Back 9 / All 18 on the scorecard.** The Card tab opens on the
  nine being played; a finished round opens on all eighteen.
- **The skins pot on the hole.** In a skins game, a hole that ties have
  carried onto says how many skins it is worth, under the scores.
- **League pick-ups ("X").** Behind "…" on a league night, a player who picks
  up (or missed the hole) takes an X: they lose the hole in their singles
  match, and their partner's ball still plays for the team. It is recorded as
  a 9, so totals and stats stay sane, and it travels with share links and the
  mid-round handover.
- **League: a team one player short.** "Playing a player short?" on each
  team marks the A or B slot absent. The missing player's match is forfeited
  to their opponent, the partner plays their own match and the team point on
  their own ball, and strokes come off the low of the players who are there.
- **League: end a match for darkness or weather.** Once all four have
  finished five holes, the Board offers "End match here". Every match is then
  final on the holes the whole group finished, and nothing after them counts;
  "Resume match" picks it back up on another day.
- **League handicaps worked out the league's way.** Under each player, a
  calculator for a sub or new player takes their average over par and how
  many league matches they have played and applies the rule sheet's 70% (under
  three matches) or 90%, rounded. A regular whose league nights are on the
  phone gets a hint of what their last five play to — shown, not filled in,
  since the league director's number is the official one.
- **League: a brand-new player's first night sets their handicap.** With no
  league score to average yet, a new player can be marked "set it from
  tonight's score" at setup instead of given a guessed number. They play off
  the low man meanwhile (no strokes either way) and the board says the results
  are provisional; once they finish, "Set Di to 13 (70% of +18)" applies the
  new-player allowance to the night and every match is re-scored. A night
  called for darkness is scaled up to the full nine.
- **League nights stand out in your rounds.** A league round had one more
  pill among the game tags — "League", which read like the name of a game. Its
  card now has a felt-green edge and a "League night" line with the trophy over
  the course name, on Home and in Rounds, and the Resume card says "League
  night" where it said "In progress". Once there are both kinds on the phone,
  Rounds adds an All rounds / League / Regular filter beside the status one,
  and searching "league" finds them — it found nothing before, because a
  league night lists no games.
- **League season standings.** "Season standings" at the top of Golf League
  opens the season so far: teams ranked on points with their won–lost–halved
  record night by night, each player's own A or B match record with their
  scoring average and what their last five league nights play to, and the
  nights themselves, each opening its results. Teams are matched by their two
  players whichever slot each was typed into, and a night a player missed
  counts for their usual team. A season switch appears once there is more than
  one. Each foursome scores on its own phone, so the screen says plainly that
  it only knows the nights scored on (or shared to) this phone, and that the
  league director's sheet is the official table.
- **Trip mode.** A buddies trip is four rounds in three days, and settling
  each one on the eighteenth green is a dozen payments where the trip needed
  three. New Round has a Trip row: no trip, the trip you are on, or "+ New
  trip" and a name. A round on a trip still shows its own settlement, with a
  line under it pointing to the trip's; the trip screen adds every round up by
  player and settles the sum once — "Alex pays Casey $254" — with a button
  that sends the settle-up to the group chat as text. While a trip is being
  played (a round in the last four days) it has a card on Home, and New Round
  starts on it, so the second round of a trip cannot quietly settle on its
  own. Rounds can be put on a trip or taken off afterwards, a trip can be
  renamed, its name shows on its rounds' cards and finds them in search, and
  it travels with share links and backups. League nights stay out: they
  settle on points.
- **One person, one name.** Press follows people from round to round by name,
  so "Al" and "Alex" were two people — on Stats, in league standings, and in a
  trip's settle-up, where it could have Alex owing himself. Now:
  - New Round's name fields suggest everyone the phone has scored.
  - At Start, a typed name that looks like somebody already known — "Al" and
    Alex, "Mike" and Michael, "Jordon" and Jordan — asks "Is “Al” Alex from
    your earlier rounds?". Yes plays them as Alex and remembers it; no starts
    the round as typed and does not ask again.
  - Stats and the trip screen offer to merge a likely pair ("Al and Alex might
    be the same person"), and any Stats card can be merged into another player
    by hand for the names nothing could guess. A merge rewrites past rounds to
    the one spelling and is remembered, so a round that arrives later with
    the old spelling — typed, shared or restored — is brought into line.
  - Nothing is ever merged without a yes, and two players who have shared a
    card are never offered as one.
  - Backups carry it: the merged names and the "two people" answers go in the
    file and come back on restore, in the same all-or-nothing write as the
    rounds, so a restored phone renames the old spelling just as before — and
    a merge made on the other phone renames this one's rounds too. Where the
    two phones disagree, this phone's answer stands. Older backup files, and
    older versions of Press reading new ones, work exactly as they did.
  - Every screen now compares names the same way, in one place.
- **How to Play explains trips**: putting rounds on a trip, where the trip
  settle-up lives, and that Press asks before counting two spellings of a
  name as one person.
- **Quota treated an Index as scratch.** A player who entered a Handicap
  Index on a rated course got strokes in every other net game but none in
  Quota, so their target was wrong by their whole handicap. Quota now plays
  off the same course handicap as everything else, with its allowance. The
  Hole tab's HCP badge and "+1 shot" chip, and the scorecard's stroke dots,
  had the same blind spot and are fixed the same way.
- **Net stroke play mid-round** took the whole round's strokes off a half-
  played card, so an 18-handicap through nine showed nine shots better than
  a scratch player level with them, and the live money followed. Only the
  strokes on holes already scored count now.
- **Handicaps over 36** (over 18 on a nine) lost strokes to a two-a-hole
  ceiling. A 40 now gets all 40: two everywhere and a third on the hardest
  four.
- **Plus handicaps** can be entered (down to +10) and give strokes back on
  the easiest holes, shown as a hollow dot on the card and "−1 shot" on the
  Hole tab. They used to be silently rounded to 0.
- **A press called by hand now presses again** when it goes two down, as the
  How to Play text already said. Auto-press only watched the presses it had
  spawned itself.
- **Round dates are written in local time.** A round started after 5pm on the
  US west coast was dated tomorrow — "Thu, Oct 9" instead of "Today" — and a
  New Year's Eve league night landed in next season's standings.
- **Scrolling the hole-dot strip no longer changes the hole.** On phones
  under ~375px the strip scrolls sideways, and the swipe handler read that
  scroll as a swipe the other way.
- **Back no longer piles up history.** "Back to the scorecard" on Results
  and Finish on the card each swapped in a new history entry; the Android
  back gesture had to walk through all of them to reach Home. Starting a
  round also replaces the Setup screen in history, so Back from a round just
  started goes Home instead of to a blank Setup that could start it twice.
- Round lists are ordered by the day played (then by last edit), so Jun 7
  no longer sits below Jun 4 because the earlier round was edited later.
- A blank row above a named player in New Round no longer gives that player
  a different colour once the round starts.
- "1 players", "1 holes" and "All 1 rounds" read correctly now.
- Nine or more players each get their own colour (the palette is 12 hues).
- The Hole tab hides a stroke index the strokes are not actually using (a
  card with duplicate or missing indexes falls back to hole order).
- On 320px phones: the hole header stays on one line, the HCP field gives
  the name field room for its placeholder, and a nine on the scorecard
  fits without clipping hole 18.
- A course of more than 18 holes (a 27-hole card can arrive by link) now
  loads as its first 18, and the note says so. Nassau's nines and the
  Front/Back split assumed a nine or an eighteen and treated holes 10–27 as
  one back nine.
- Plus handicaps can be typed on iPhones: the handicap and Index fields use
  the number keyboard that has a minus key, and a plus handicap displays as
  "+3" on the Hole tab, the card and the boards.
- In development (StrictMode), a shared link no longer sticks on "Opening
  round…".
- **Restoring a backup can no longer crash the Wolf board.** A round from an
  older or hand-edited file that lacked `wolf`, `presses` or `junk` passed
  validation and threw on the Hole tab. Missing or malformed fields are now
  filled with their empty value, and a hole with no number or par is dropped
  rather than the round.
- One bad entry in the saved rounds or courses (a null from a bad write, a
  course with no name) no longer empties the whole list.
- The New Round hint says how to enter a plus handicap.
- **The scorecard strip shows where the gaps are.** A hole with some scores in
  but not everyone's is a half-filled dot, between the hollow of a hole not
  reached and the solid of one finished — so a blank left with "Skip anyway"
  can be found from the strip rather than from the Finish warning.
- **A press on the tee.** Scoring runs a hole behind the golf: the 4th is
  entered, Next, and somebody presses on the 5th tee with the 5th on screen.
  The press used to start on the 6th, the only way to cover the 5th being to
  go back to the 4th. Now a hole nobody has a score on yet is one the press
  can still cover, and the Nassau panel has a Done button to close it — it
  could not be closed at all, and open it is a hundred pixels of the screen
  that has four players to fit. Its hint says "2 presses", not "2 press", and
  the × that removes a press has a 44px target behind its 22px face.
- **A missing Wolf call is called out.** A hole scored by everyone with no
  call made counts for nothing in Wolf, and went by without a word. Next Hole
  and Finish now ask about it the way they ask about a missing score.
- **"Not saved" when it isn't.** A write that storage refused — the phone full,
  or a browser mode that refuses writes — used to throw out of the score
  handler after the screen had updated, so scoring looked normal and nothing
  was kept. A banner now says so, and what to do about it.
- **How to Play says how net and money work now.** It described a net-scoring
  switch that no longer exists; net is automatic once anybody has a handicap
  or an Index, with gross or net set per game in the Scoring row. A short
  paragraph on stakes and settling up sits under it.
- **Edit handicaps on a course with a slope and rating.** Players there carry
  an Index, and the sheet showed a blank stroke count for every one of them,
  ignored a number typed into it, and — saving it unchanged — turned every
  untouched game gross, because it decided net scoring by a rule New Round
  had moved on from. It now edits the Index, shows what it plays off here,
  and uses the one net rule New Round uses, which also keeps net on for a
  round whose only handicap is a plus. The handicap badges on the Board and
  Results show what an Index player plays off rather than "0".
- **A share link keeps the nine-off-an-eighteen rating.** The number of holes
  a rating covers was not in the link, so on the other phone an eighteen-hole
  rating was judged against nine holes, thrown out, and every Index player
  was scratch. The two phones settled different money.
- **A share link keeps a back nine on holes 10–18.** Holes were renumbered
  1..N on arrival while pick-ups, junk, wolf calls and presses kept their
  original numbers, so a league night on the back nine arrived with its X on
  the 12th matching no hole at all. Links from rounds on holes 1..N are
  unchanged in size.
- **Thirty cents a point no longer loses a cent.** 0.30 × 3 × 100 is
  89.999999… in floating point, and truncating it to cents dropped a real
  cent with nothing left over to put back. Figures are snapped to a
  millionth of a cent before they are truncated.
- **A player with no scores does not lead stroke play, or win quota money.**
  Ranked on the 0 they would otherwise carry they led stroke play before
  teeing off, and in quota and Stableford at a stake they collected from
  everyone under pace. They rank last, and in the points games the others
  settle among themselves.
- **Junk belongs to the hole it was claimed on.** The money ticker's swing for
  the hole just finished left out the junk claimed on it — the whole swing,
  when junk was the only money that moved — and the Highway Robbery award
  put every junk dollar on the 1st.
- **Looking at a scorecard cell no longer changes it.** Tapping a cell and
  tapping away committed whatever it held, which on a league card turned a
  pick-up — stored as a 9 — into a real 9 that could halve the hole.
- **An old trip stays old.** Renaming June's trip in October, taking a round
  off it, or merging a name that appears in it put it back on Home as the
  trip being played and started the next round on it, because a trip was
  judged by when a round was last written rather than the day it was played.
- **Restoring a backup refreshes the screen behind it.** Home kept "No rounds
  yet" and New Round kept its old saved-course list until the next
  navigation.
- **Picking a course from search clears the last course's slope and rating.**
  Search data carries neither, and the previous course's figures converted
  every Index and went onto the round as the new course's.
- **A merged spelling never doubles a name on one card.** Once "Rob" had been
  merged into "Robert", a round with father and son on it was saved with two
  Roberts, whose money cancelled out in the trip's settlement.
- **Nassau on the back nine alone is one bet.** Holes 10–18 on their own were
  scored as an empty Front, a Back and a Total over the same nine, so the one
  bet paid twice. Reachable now that New Round can play the back nine.
- **The shared scorecard image** carries a readable date and "1 player"
  rather than "1 players", as the scoreboard image already did.
- **Match Play and Nassau take strokes off the low handicap.** A 10 playing a
  6 got a shot on stroke indexes 1–10 and the 6 a shot on 1–6, each off their
  own full handicap — six holes played level that read as handicapped, and the
  10's four real shots on the wrong holes. The Rules of Handicapping (Appendix
  C) have the lowest handicap in the match play off scratch and the rest take
  the difference: 4 shots, on indexes 1–4. A four-ball plays 90% of that
  difference — 10, 18, 27 and 39 play off 0, 7, 15 and 26, the handbook's own
  example — unless the Scoring row says otherwise, and that row now shows the
  90% it will use. Presses, called or automatic, are decided the same way. The
  shot markers on the Hole tab and the Card show the strokes the match is
  actually played off when a match is all the round scores net, and each
  match's board names who gets what.

### Removed
- **"Share as text instead."** Sharing as text still happens automatically
  whenever a picture cannot be built or shared; the button was a manual copy of
  a fallback that already fires on its own.

## [0.1.0] - 2026-07-01

First tagged release. A local-only, offline-first PWA for tracking golf
side-games — one scorekeeper enters scores for the whole group on one phone.

### Added
- **Games**: stroke play, match play, skins, Stableford, Wolf, and Nassau,
  each a pure-function engine in `src/games/`.
- **2v2 team play**: 2v2 Nassau and 2v2 Match Play (side-vs-side best-ball),
  with a shared team picker for 1v1/2v2 setup and team assignment.
- **Golf League** mode (Thursday-night format): A-vs-A and B-vs-B singles net
  off the low player, plus a combined team match, with league points and
  back-nine support.
- **Money / settlement view**: per-game stakes resolved to a zero-sum net and
  the fewest payments needed to settle up.
- **Manual Nassau press** button (presses add extra scored segments).
- **Live course search** via OpenGolfAPI — prefills pars and stroke indexes
  (keyless, CORS-open, offline-first design preserved).
- **Saved favorite courses**: store a course's pars and stroke indexes once and
  load them with one tap, surfaced as a prominent picker at the top of Setup and
  League Setup.
- Net/handicap scoring with per-hole stroke allocation down the stroke index,
  including a second stroke on the hardest holes when a handicap exceeds the
  hole count.
- Unentered-score guardrail that auto-jumps to the first blank score before
  advancing.
- PWA install prompt, animated scorecard grid, and a Web Share results summary.
- Netlify build configuration for auto-deploy.

### Fixed
- Content hidden under the iOS status bar / notch in standalone PWA mode
  (top and horizontal safe-area insets).
- Hole-navigation and progress overlap on the play screen.

[Unreleased]: https://github.com/thetechjam/trunk-golf/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/thetechjam/trunk-golf/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/thetechjam/trunk-golf/releases/tag/v0.1.0
