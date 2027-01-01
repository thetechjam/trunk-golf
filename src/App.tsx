import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  Suspense,
  type ReactNode,
} from 'react';
import type { GameType, Round, RoundEvent, RoundTrip, SavedCourse, SavedLeaguePreset } from './types';
import type { SetupEvent } from './screens/Setup';
import { eventFromHash, eventShareUrl, eventTemplate, linkRoundToEvent } from './eventSync';
import { shareBase } from './oldHost';
import { sendLink } from './shareTarget';
import { sampleRound } from './sampleRound';
import { gameFromSearch, withoutGame } from './deepLink';
import { Home } from './screens/Home';
import {
  saveRound,
  getRound,
  listRounds,
  listCourses,
  saveCourse,
  listLeaguePresets,
  saveLeaguePreset,
  uid,
  ROUNDS_KEY,
  COURSES_KEY,
  LEAGUE_PRESETS_KEY,
} from './storage';
import { kv } from './kv';
import { isNative } from './native';
import {
  isMissingModuleError,
  reloadForNewBuild,
  reloadGivenUp,
  reloadIsSafe,
  setReloadSafety,
  setResumeProvider,
  takeResumeHint,
  type Resume,
} from './staleBuild';
import { requestPersistentStorage } from './persistence';
import { UpdatePrompt } from './components/UpdatePrompt';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useAnySheetOpen } from './components/Sheet';
import { setCovered } from './cover';
import { ourLinkKind, unreadableLink } from './arrivingLink';
import { dismissSplash } from './splash';
import { observePinnedHeaderHeight } from './pinnedHeaderHeight';
import { createNavigator, fragmentWatch, NavContext, type Navigator } from './navigation';
import {
  COURSE_KEY,
  LEAGUE_KEY,
  SHARE_KEY,
  sharedFromHash,
  type SharedThing,
} from './shareHash';
import { fetchLiveRoom, liveFromHash, pushLiveRoom, type LiveHashTarget } from './liveSync';
import type { CourseClash } from './shareCourse';
import type { LeaguePresetClash } from './shareLeague';
import type { CourseChoice } from './screens/ArrivingCourse';
import type { LeaguePresetChoice } from './screens/ArrivingLeague';
import { compareRounds, forkRound, type Arrival as ArrivalState } from './handover';
import type { Resolution } from './screens/Arrival';
import {
  Arrival,
  ArrivingCourse,
  EventBoard,
  EventSetup,
  ArrivingLeague,
  History,
  LeagueSetup,
  LeagueStandings,
  LiveViewer,
  Play,
  Results,
  ScrambleSetup,
  Setup,
  Stats,
  TripScreen,
  loadScreen,
  preloadScreens,
  type ScreenFile,
} from './lazyScreens';

const VIEWS = [
  'home',
  'setup',
  'leagueSetup',
  'scrambleSetup',
  'play',
  'results',
  'stats',
  'history',
  'standings',
  'trip',
  'live',
  'eventSetup',
  'event',
] as const;
type View = (typeof VIEWS)[number];
/** A screen as ArrivalLayer tells them apart: its view, and what it shows. */
interface ScreenShown {
  view: string;
  key: string;
}

const isView = (v: unknown): v is View =>
  typeof v === 'string' && (VIEWS as readonly string[]).includes(v);

const PENDING_FINISH_KEY = 'trunk.livePendingFinish';

function readPendingFinishes(): string[] {
  try {
    const raw = window.sessionStorage?.getItem(PENDING_FINISH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writePendingFinishes(ids: string[]): void {
  try {
    if (ids.length === 0) window.sessionStorage?.removeItem(PENDING_FINISH_KEY);
    else window.sessionStorage?.setItem(PENDING_FINISH_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota/unavailable errors; in-memory set still retries.
  }
}

function stripLocationHash(): void {
  if (window.location.hash) {
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + window.location.search
    );
  }
}

/** What is happening with a round arriving in the address bar, if one is. */
type Incoming =
  | { state: 'opening' }
  | { state: 'failed'; message: string }
  /** Decoded, but this device already has the round and someone has to choose. */
  | { state: 'deciding'; round: Round; arrival: ArrivalState }
  /** A course arrived; it is previewed and saved only when asked for. */
  | { state: 'course'; course: SavedCourse; clash: CourseClash }
  /** A league preset arrived; it is previewed and saved/opened when asked for. */
  | { state: 'league'; preset: SavedLeaguePreset; clash: LeaguePresetClash }
  /**
   * A link this copy cannot read, left in the address bar while a newer build
   * is fetched and applied: the reload opens it. `fallback` is what to say if
   * the server has nothing newer; null lands on Home without a word, for a
   * fragment that may be nobody's link.
   */
  | { state: 'updating'; fallback: string | null }
  | null;

/**
 * What one of Trunk's own kinds of link turns out to be when the server has
 * nothing newer to read it; what to say when there is no signal to ask; and
 * when the asking failed or took too long, which says nothing about the link.
 */
const DAMAGED_LINK = 'That link is damaged or incomplete.';
const OFFLINE_LINK =
  'This link needs a newer version of Trunk than this phone has saved. Connect to the internet and open the link again.';
const UNCHECKED_LINK =
  'Trunk could not check for an update this link may need. Open the link again where you have a better signal.';

/**
 * What waiting on a newer build for an unreadable fragment ends in when there
 * is none: one of Trunk's own kinds of link is damaged; anything else may be a
 * fragment some other site put there, and was ignored before links waited.
 */
const unreadableFallback = (hash: string) => (ourLinkKind(hash) ? DAMAGED_LINK : null);
/** A fragment the link effect in App acts on: a link this copy reads, or one shaped like one. */
const isLinkFragment = (hash: string) =>
  !!(sharedFromHash(hash) || liveFromHash(hash) || eventFromHash(hash)) || unreadableLink(hash);
/**
 * How long "Updating Trunk…" stands before it offers a way out to Home: as
 * long as the app gives a check for a newer build to answer. A build found
 * in that time may take longer to arrive, and that wait is the user's to cut.
 */
const SLOW_UPDATE = 10 * 1000;
/** The same link arriving while a reload would cost the user something. */
const BUSY_LINK =
  'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.';
/**
 * The screens whose input is only in their own state until they are done
 * with, and the file each comes in: a reload into a newer build would lose
 * what was typed (see App's reload safety).
 */
const FORM_FILES = {
  setup: 'Setup',
  leagueSetup: 'LeagueSetup',
  scrambleSetup: 'ScrambleSetup',
  eventSetup: 'EventSetup',
  // A trip's new name, while it is being typed.
  trip: 'TripScreen',
} satisfies Partial<Record<View, ScreenFile>>;
/** The part of Trunk that reads a link could not be loaded, and reloading did not help. */
const UNLOADED_LINK =
  'Trunk could not load what it needs to open this link. Check your connection, then open the link again.';

export default function App() {
  const [view, setView] = useState<View>('home');
  // Which trip the Trip screen shows. Held here rather than in the view name,
  // which the history stack keeps as a fixed set of screens.
  const [tripId, setTripId] = useState<string | null>(null);
  const [tripBack, setTripBack] = useState<'home' | 'history' | 'results'>('home');
  const [playBack, setPlayBack] = useState<'home' | 'history' | 'trip' | 'event' | 'standings'>('home');
  const [standingsBack, setStandingsBack] = useState<'leagueSetup' | 'results' | 'history'>('leagueSetup');
  /** League preset arriving from a `#l=` link to load straight into LeagueSetup. */
  const [initialLeaguePreset, setInitialLeaguePreset] = useState<SavedLeaguePreset | null>(null);
  /**
   * Counts league setups opened from a link. Golf League reads its preset on
   * mount, and it may already be the screen under the link: a new key mounts
   * it again on the one just opened.
   */
  const [leagueOpens, setLeagueOpens] = useState(0);
  const [liveCode, setLiveCode] = useState<string | null>(null);
  /** Which event the Event board shows. */
  const [eventCode, setEventCode] = useState<string | null>(null);
  /**
   * The event New Round is setting a group up for: one just named on New
   * Event, or one being joined from its board. App state, never stored.
   */
  const [setupEvent, setSetupEvent] = useState<SetupEvent | null>(null);
  /** Preserved New Event form values if the organizer taps Back from Step 2. */
  const [eventDraft, setEventDraft] = useState<RoundEvent | null>(null);
  /** Why a round could not be put on its event's board, until it is. */
  const [eventError, setEventError] = useState<string | null>(null);
  /** Newly created event waiting for the organizer to share its invite link. */
  const [eventReady, setEventReady] = useState<{ code: string; name: string } | null>(null);
  const [adminWarning, setAdminWarning] = useState<string | null>(null);
  const [eventReadyCopied, setEventReadyCopied] = useState(false);
  /** Round id currently linking to an event, so concurrent taps share one request. */
  const [linkingEventId, setLinkingEventId] = useState<string | null>(null);
  const linkingEventRef = useRef<Map<string, Promise<Round>>>(new Map());
  const [round, setRound] = useState<Round | null>(null);
  /**
   * The finished round New Round fills itself in from, after Home's "Play
   * again". App state, never stored: a reload, or Start New Round, gives the
   * ordinary New Round.
   */
  const [again, setAgain] = useState<Round | null>(null);
  /**
   * New Round was opened from Home's Trip row: it shows the trip block at the
   * top, ready to name one. App state, never stored, like `again`.
   */
  const [startTrip, setStartTrip] = useState(false);
  /** Opened from a Trip screen's "Start next round": locks New Round onto that trip. */
  const [initialTrip, setInitialTrip] = useState<RoundTrip | null>(null);
  // Read synchronously so the first paint is the shared round opening rather
  // than the Home screen flashing up and being replaced a frame later. The
  // same goes for a link this copy cannot read, which waits on a newer build.
  const [incoming, setIncoming] = useState<Incoming>(() =>
    sharedFromHash(window.location.hash) ||
    liveFromHash(window.location.hash) ||
    eventFromHash(window.location.hash)
      ? { state: 'opening' }
      : unreadableLink(window.location.hash)
        ? { state: 'updating', fallback: unreadableFallback(window.location.hash) }
        : null
  );
  /**
   * The format a `?game=` link asked for (deepLink.ts), read once at load.
   * A round, live room or event arriving in the fragment of the same address
   * wins outright — that is somebody's actual round — so with one present
   * the parameter is only cleared, never acted on.
   */
  const [linkedGame] = useState(() => (incoming ? null : gameFromSearch(window.location.search)));
  /**
   * The one game New Round opens on, from that link. App state, never stored,
   * like `again`: it stands in for last time's games on this visit only, and
   * every other way into New Round clears it.
   */
  const [setupGame, setSetupGame] = useState<GameType | null>(() =>
    linkedGame && linkedGame !== 'scramble' ? linkedGame : null
  );
  /**
   * True while the round on screen came from a link and has not been kept.
   *
   * Somebody else's round is not written to this device until it is asked for.
   * Saving it silently would put rounds the user never played into their
   * history and their stats, and there is no undo for that short of finding
   * the round and deleting it.
   */
  const [unkept, setUnkept] = useState(false);
  /**
   * The round finished on this visit, if any. Results asks about a backup
   * only right after Finish — not every time an old round is opened — so the
   * question comes once, below the settle-up, when it is relevant. Cleared by
   * load() and by Results' Home button, so opening any round from Home,
   * History or a trip — or coming Back to Results from Home — never shows it.
   */
  const [justFinishedId, setJustFinishedId] = useState<string | null>(null);
  /**
   * True from a save that failed until one succeeds. Storage full is the
   * realistic cause, and the one thing worse than losing the round on
   * reload is doing so after an hour of scoring that looked saved.
   */
  const [unsaved, setUnsaved] = useState(false);
  // A course that arrived by link and could not be stored. Separate from
  // `unsaved`, which is about the round: a course write succeeding says
  // nothing about whether the round on the card is kept.
  const [courseUnsaved, setCourseUnsaved] = useState(false);
  /**
   * A link this copy cannot read that arrived in the middle of something.
   * Shown as a notice on the current screen rather than as a screen of its
   * own: waiting on a newer build there would end in a reload that loses what
   * was typed — for a link that, before newer links were waited on, was
   * simply ignored.
   */
  const [linkNotice, setLinkNotice] = useState<string | null>(null);
  /**
   * Counts the links refused with BUSY_LINK. Each asks UpdatePrompt to look
   * for the newer build now, so the Update that notice promises is offered —
   * never applied while the golfer is busy, which only a tap or idle Home does.
   */
  const [checkNow, setCheckNow] = useState(0);
  /**
   * The wait on "Updating Trunk…" that has gone past SLOW_UPDATE, which then
   * offers a way out. Held as the wait itself, so the next one starts over.
   */
  const [slowUpdate, setSlowUpdate] = useState<Incoming>(null);
  useEffect(() => {
    if (incoming?.state !== 'updating') return;
    const t = window.setTimeout(() => setSlowUpdate(incoming), SLOW_UPDATE);
    return () => window.clearTimeout(t);
  }, [incoming]);
  const anySheetOpen = useAnySheetOpen();
  /**
   * Nothing would be lost by a reload: Home, with no sheet up (Settings,
   * How Trunk works, Wrapped — the only overlays Home has); no failed save
   * whose round or course exists only in memory; no round being put on an
   * event's board; and no arriving course, league or round on screen waiting
   * for a choice. A link still opening, one that failed, or one itself
   * waiting on a newer build holds nothing the user chose or typed. The
   * screens stay mounted under an arriving link, and `view` and the sheet
   * count are theirs, so New Round under one is never idle. Also read
   * through a ref by the link effect below, which depends on `nav` alone.
   */
  const idle =
    view === 'home' &&
    !anySheetOpen &&
    !unsaved &&
    !courseUnsaved &&
    !linkingEventId &&
    !(incoming?.state === 'deciding' || incoming?.state === 'course' || incoming?.state === 'league');
  const idleRef = useRef(idle);
  // A layout effect, so a link arriving in the moment after a commit that left
  // Home, or opened a sheet, never reads the Home that was.
  useLayoutEffect(() => {
    idleRef.current = idle;
  }, [idle]);

  /**
   * The app's own screens have been on screen. From then on they stay
   * mounted under an arriving link, which is laid over them rather than put
   * in their place: New Round half filled in, a sheet with something typed in
   * it, edits to a round not yet kept — all of it lives in those screens, and
   * a link that fails, or one the golfer turns down, now goes back to it as
   * it was. Before that, at launch on a link, there is nothing to keep, and
   * Home is not mounted under it only to run its first-open effects unseen.
   */
  const [screensShown, setScreensShown] = useState(incoming === null);
  if (incoming === null && !screensShown) setScreensShown(true);
  const covered = incoming !== null && screensShown;
  /**
   * The screen after each commit, for ArrivalLayer's focus on close: its view,
   * and which round, trip, room, event or league setup it shows, so another
   * of the same view (Results for the round a link opened) is a new screen.
   */
  const screenKey =
    view === 'play' || view === 'results'
      ? (round?.id ?? '')
      : view === 'trip'
        ? (tripId ?? '')
        : view === 'live'
          ? (liveCode ?? '')
          : view === 'event'
            ? (eventCode ?? '')
            : view === 'leagueSetup'
              ? String(leagueOpens)
              : '';
  const screenRef = useRef<ScreenShown>({ view, key: screenKey });
  useLayoutEffect(() => {
    screenRef.current = { view, key: screenKey };
  }, [view, screenKey]);
  const currentScreen = useCallback(() => screenRef.current, []);
  useLayoutEffect(() => setCovered(covered), [covered]);
  // Not left covered for whatever mounts next (a test, a remount after an error).
  useLayoutEffect(() => () => setCovered(false), []);

  // The history/back-gesture logic lives in navigation.ts, where it can be
  // tested against a history double that models asynchronous traversal — a DOM
  // test environment pops synchronously inside go() and so cannot reproduce
  // the double-tap race the collapse guard exists for. Keep one navigator per mount.
  const [nav] = useState(() => {
    // The view the navigator last showed. Home calls onView('home') again
    // when a sheet or link card over it closes; that is no way back to Home.
    let lastView: View = 'home';
    return createNavigator<View>({
      history: window.history,
      home: 'home',
      isView,
      // Every view change comes through here, so this is where the notice
      // above is let go of on the way back to Home — from another screen
      // only: one raised on Home over a sheet stays when the sheet closes.
      onView: (next) => {
        setView(next);
        if (next === 'home' && lastView !== 'home') setLinkNotice(null);
        lastView = next;
      },
    });
  });

  // Fade out index.html's splash now that there is an app painted under it.
  // It runs from here rather than main.tsx so it cannot outrun React's initial
  // commit — see splash.ts.
  useEffect(dismissSplash, []);
  const appRef = useRef<HTMLDivElement>(null);
  useEffect(() => observePinnedHeaderHeight(appRef.current ?? document.body), []);
  useEffect(() => preloadScreens(listRounds().some((r) => r.status === 'in_progress')), []);

  /**
   * Move focus to the new screen's heading on every view change.
   *
   * A view swap unmounts the control that was just activated, so focus falls
   * to <body>: the next Tab starts over from the top of the document, and a
   * screen reader is told nothing at all about the screen that just arrived —
   * the same defect Sheet.tsx fixes when its own contents are replaced around
   * it, one level up. Each screen's <h1> carries tabIndex={-1} to receive this.
   *
   * A screen change is the one moment where inheriting the previous screen's
   * scroll position is wrong, so the page is put back at its top first. That
   * used to be left to focus() scrolling the heading into view, but the
   * heading sits in the pinned header (04-layout.css .bar), which is always
   * in view: nothing scrolled, and a screen opened from halfway down History
   * opened halfway down too. The focus is still not preventScroll, so a
   * target further down the screen (the trip name field) is brought to.
   */
  const navigated = useRef(false);
  /** The view the effect below last put focus on, so only a real change scrolls. */
  const focusedView = useRef(view);
  /** Whether app screens were shown on the previous effect run (tracks cold-launch arrival dismissal). */
  const prevScreensShown = useRef(screensShown);
  /** A shared payload taken out of the URL but not yet opened — see below. */
  const pendingShare = useRef<SharedThing | null>(null);
  const pendingLive = useRef<LiveHashTarget | null>(null);
  const shareCourseRef = useRef<typeof import('./shareCourse') | null>(null);
  const shareLeagueRef = useRef<typeof import('./shareLeague') | null>(null);
  const pendingFinishesRef = useRef<Set<string>>(new Set(readPendingFinishes()));
  /** A fragment put back in the address bar to wait on a newer build — see below. */
  const heldLink = useRef<string | null>(null);
  /**
   * Counts links arriving, and Back closing one: a decode that finishes after
   * either is for a link no longer on screen, and is dropped.
   */
  const arrivals = useRef(0);
  /** `incoming`, for the popstate listener, which is registered once. */
  const incomingRef = useRef(incoming);
  useLayoutEffect(() => {
    incomingRef.current = incoming;
  }, [incoming]);
  /**
   * The link that has been closed, until the next one: set at once, so a
   * second close in the same moment (Escape's cancel and then close, a
   * double tap) does nothing before React has taken the first one in.
   */
  const closed = useRef<Incoming>(null);
  /**
   * Whether the round's "not saved" banner was up before an answer about a
   * round this phone has failed to write. Put back when that link is left.
   */
  const unsavedBefore = useRef<boolean | null>(null);
  /**
   * The link on screen is closed as Back closes it: a decode still under way
   * is let go of, a link waiting on a newer build no longer waits, and a
   * course or round the link could not save is no longer this screen's to
   * warn about. False if it was closed already.
   */
  const letLinkGo = useCallback(() => {
    const was = incomingRef.current;
    if (!was || closed.current === was) return false;
    closed.current = was;
    arrivals.current += 1;
    pendingShare.current = null;
    pendingLive.current = null;
    heldLink.current = null;
    setCourseUnsaved(false);
    if (unsavedBefore.current !== null) setUnsaved(unsavedBefore.current);
    unsavedBefore.current = null;
    setIncoming(null);
    return true;
  }, []);
  useEffect(() => {
    // Not on first paint — nothing has been navigated away from yet, and
    // taking focus on load only fights whatever the user is already doing.
    if (!navigated.current) {
      navigated.current = true;
      prevScreensShown.current = screensShown;
      return;
    }
    const becameShown = !prevScreensShown.current && screensShown;
    prevScreensShown.current = screensShown;
    if (focusedView.current !== view || becameShown) {
      focusedView.current = view;
      window.scrollTo(0, 0);
    }
    // A lazy screen may not have arrived yet (see lazyScreens.ts), so the
    // heading is waited for rather than assumed. Almost always it is already
    // there; the observer is the cold-cache case.
    // From Home's Trip row, New Round has already focused the trip's name
    // field (keyboard up); taking focus to the heading after it mounts would
    // steal it back. So that field is the target when it is there.
    const focusHeading = () => {
      const h =
        (view === 'setup' && startTrip
          ? document.querySelector<HTMLElement>('.screen .trip-name input')
          : null) ?? document.querySelector<HTMLElement>('.screen h1');
      h?.focus();
      return !!h;
    };
    if (focusHeading()) return;
    const watch = new MutationObserver(() => {
      if (focusHeading()) watch.disconnect();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    const stop = window.setTimeout(() => watch.disconnect(), 5000);
    return () => {
      watch.disconnect();
      window.clearTimeout(stop);
    };
    // startTrip only ever changes alongside a move to New Round or away from
    // Home, so listing it re-runs nothing that [view] alone would not.
  }, [view, startTrip, screensShown]);

  // Without this, the Android back gesture exits an installed PWA mid-round.
  useEffect(() => {
    nav.start();
    // A link followed with Trunk open in this tab changes only the fragment.
    // The browser pushes an entry for it, with no state, and pops to it
    // before the hashchange the link effect below answers. That is not Back:
    // read as one it went Home, and New Round, or whatever else was open, was
    // gone before the link was even read.
    // An anchor that is no link (`#top`, a cut-off `#r=`) is a fragment
    // navigation too, and keeps the screen just the same.
    const watch = fragmentWatch(nav, isLinkFragment);
    const onPop = (e: PopStateEvent) => {
      // A popstate with no state onto an entry that has one now was the
      // fragment navigation's, and its hashchange came first and marked it.
      if (e.state === null && (window.location.hash || window.history.state !== null)) {
        if (window.location.hash) watch.pop(window.location.hash, window.history.state);
        return;
      }
      // Back with a link on screen closes the link and nothing else (a jump
      // the navigator made itself, dropping a link's entry, is no Back): the pop
      // lands on the entry of the screen under it, or on a link's, which
      // goes on down to it. A link waiting on a newer build is out of the
      // address bar with its entry.
      if (nav.handlePop(e.state)) {
        if (incomingRef.current) letLinkGo();
      } else if (heldLink.current && window.location.hash !== heldLink.current) {
        // A jump of the navigator's landed under "Updating Trunk…" and put
        // the link's entry back on top without its fragment: back in the
        // address bar, for the reload it waits on.
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + heldLink.current);
      }
    };
    // Back from the back/forward cache: a jump on its way when the page was
    // put away may never land.
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) nav.resync();
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('pageshow', onShow);
    };
  }, [nav, letLinkGo]);

  /**
   * A screen whose round or trip is not in memory goes Home.
   *
   * History entries outlive the page. After a reload — "Reload Trunk" from
   * the error screen, or the phone discarding the tab — start() reseeds only
   * the current entry, and the ones beneath it still say Results, Play or
   * Trip while the round and trip they showed are gone. Back then landed on
   * an empty app with nothing to press. Replacing with Home collapses the
   * stale entry rather than stacking over it, so the next Back goes on down
   * instead of returning to the blank. Every in-app route sets the round or
   * trip in the same batch as the view, so this only ever meets a stale one.
   */
  const missing =
    (view === 'trip' && !tripId) ||
    (view === 'live' && !liveCode) ||
    (view === 'event' && !eventCode) ||
    ((view === 'play' || view === 'results') && !round);
  useEffect(() => {
    if (missing) nav.replace('home');
  }, [missing, nav]);

  /**
   * The round on screen, for a reload into a newer build (staleBuild.ts):
   * a round being scored or settled up, when it is on this phone to be
   * opened again. The sample round, and a round sent by link and not kept,
   * are never written, so storage has neither and there is nothing to
   * reopen; a round storage refused has an older copy there, which is not
   * the one on screen. A layout effect, so it is in place before a screen
   * just opened can ask for its file.
   */
  useLayoutEffect(() => {
    setResumeProvider(() =>
      (view === 'play' || view === 'results') && round && !round.sample && !unsaved && getRound(round.id)
        ? { view, roundId: round.id }
        : null
    );
    return () => setResumeProvider(null);
  }, [view, round, unsaved]);

  /**
   * Whether a reload into a newer build would lose something only in memory,
   * which the error screen, inside this component, would not: a round or a
   * course storage refused; a round sent by link and not kept, on screen or
   * under it for Back to return to (a link opened over its Results, say), but
   * not once Home is reached, which Back never leaves for it; a round's event
   * rooms still being made; a form being filled in, which is all in its
   * screen's state. The form's own file being the one gone is the exception —
   * nothing of it was on screen — unless the form was opened with something
   * from outside it that only App holds: the event named on New Event's first
   * step, or that step's own values on the way back to it. (A league setup
   * opened from a link is not: by then it is saved, or its link is gone, so
   * the error screen would keep nothing a reload loses.)
   */
  const unkeptUnder = useRef(false);
  useLayoutEffect(() => {
    if (view === 'home') unkeptUnder.current = false;
    else if (view === 'play' || view === 'results') unkeptUnder.current = unkept;
    const carried =
      ((view === 'setup' || view === 'scrambleSetup') && setupEvent !== null) ||
      (view === 'eventSetup' && eventDraft !== null);
    setReloadSafety(
      (file) =>
        !unsaved &&
        !courseUnsaved &&
        linkingEventId === null &&
        !(unkept && unkeptUnder.current) &&
        !carried &&
        (!(view in FORM_FILES) || FORM_FILES[view as keyof typeof FORM_FILES] === file)
    );
    return () => setReloadSafety(null);
  }, [view, unsaved, courseUnsaved, unkept, linkingEventId, setupEvent, eventDraft]);

  /**
   * Back on the round after a reload into a newer build: a screen whose file
   * the old build could no longer load reloaded the page (lazyScreens.ts),
   * and asked for the round it was on to be opened again — the way Home
   * opens one, so Back goes Home. A link in the address bar, `?game=`
   * included, is what was just opened and wins: the hint is dropped. Taken
   * once; acted on again when StrictMode runs this a second time after
   * `nav.start()` has reset the history, as the effect below does.
   */
  const resumeHint = useRef<Resume | null | undefined>(undefined);
  useEffect(() => {
    if (resumeHint.current === undefined) {
      const hint = takeResumeHint();
      resumeHint.current = linkedGame || isLinkFragment(window.location.hash) ? null : hint;
    }
    const hint = resumeHint.current;
    const saved = hint ? getRound(hint.roundId) : null;
    if (!hint || !saved) return;
    setPlayBack('home');
    setRound(saved);
    setUnkept(false);
    setJustFinishedId(null);
    nav.goTo(hint.view);
  }, [nav, linkedGame]);

  /**
   * A rules page's "Start a Wolf game": `?game=wolf` opens New Round with Wolf
   * picked, `?game=scramble` the scramble setup.
   *
   * The parameter comes out of the address bar first, so a reload, or Back to
   * this entry, opens Trunk as usual rather than starting another Wolf game
   * over whatever the user went on to do. Everything else in the address is
   * kept: the state the navigator has just seeded (so this entry stays Home),
   * any other parameter, and the fragment, which the effect below has yet to
   * read. That effect strips the fragment with `pathname + search`, and runs
   * after this one, so it keeps the search this one has already cleaned —
   * the other way round, the Home entry under an arriving round would keep
   * `?game=` and a later reload there would act on it.
   */
  useEffect(() => {
    const { pathname, search, hash } = window.location;
    const clean = withoutGame(search);
    if (clean !== search) window.history.replaceState(window.history.state, '', pathname + clean + hash);
    if (linkedGame) nav.goTo(linkedGame === 'scramble' ? 'scrambleSetup' : 'setup');
  }, [nav, linkedGame]);

  /**
   * The round on screen, read again from storage on leaving the Trip screen.
   *
   * The Trip screen writes rounds directly — a rename reaches every round on
   * the trip, and taking one off clears its `trip` — while App still holds
   * the round as it was when Results opened the trip. Back, by gesture or
   * button, returned to that stale copy, and the next edit of anything saved
   * it whole: the old trip name, or the trip it had just been taken off,
   * written back over the change. Reading it again here is cheaper than
   * routing every Trip write through App. A round storage no longer has is
   * left as it is rather than dropped from under the user.
   */
  const shownView = useRef(view);
  useEffect(() => {
    const from = shownView.current;
    shownView.current = view;
    if (from !== 'trip' || view === 'trip') return;
    setRound((r) => (r ? (getRound(r.id) ?? r) : r));
  }, [view]);

  /**
   * A round arriving in the address bar.
   *
   * Handled on mount and again on `hashchange`, because those are two
   * genuinely different arrivals. Following a link with Trunk closed loads the
   * page; following one with Trunk already open on the same origin changes
   * only the fragment, which is a same-document navigation — no reload, no
   * remount, and without the listener, tapping a mate's link while looking at
   * the app does nothing at all.
   *
   * A round, course or league payload is taken out of the URL as soon as it
   * is read: it is hundreds of characters long, a refresh would re-open it
   * over whatever the user had moved on to, and it would otherwise be carried
   * into the next link shared from this page. An event or live link, short,
   * stays until the screen it opens has loaded (see below). Decoding and
   * loading are asynchronous, so the navigation below lands after the effect
   * above has seeded the history stack. The entry keeps its state when the
   * fragment goes: it is the screen's (see the popstate listener above), and
   * Back to it lands there.
   */
  useEffect(() => {
    let live = true;
    // The first open() is the launch: nothing on screen yet, so nothing a
    // reload could take away.
    let launch = true;

    /**
     * `hash`: the fragment the link brought, as its hashchange carried it.
     * The address bar may have moved on since (a jump of the navigator's
     * landing in between), so it is read from there only at launch, and
     * cleaned only if the fragment is still in it.
     */
    const open = (hash: string) => {
      const strip = () => {
        if (window.location.hash !== hash) return;
        window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      };
      // The link this page has already decoded and put back for the reload.
      // Nothing here should arrive twice for it, but opening it again would
      // put it back again: a loop, if anything ever did. Any other link lets
      // the held one go: arriving again later, it is a new arrival.
      if (hash && hash === heldLink.current) return;
      // An anchor that is no link (`#top`) leaves everything as it is,
      // a link still opening included.
      if (hash && !isLinkFragment(hash)) return;
      // Shaped like one of ours, but not a kind this copy knows, while a
      // reload would cost something (New Round half filled in, a round that
      // did not save, another link waiting for an answer): refused with a
      // notice on the screen, leaving the update to the user's tap. Before
      // anything else, so a link still opening or waiting for an answer over
      // the screen is left as it is. Its entry goes now; with a link over
      // the screen it is that link's, and goes when that one does.
      if (
        hash &&
        !eventFromHash(hash) &&
        !liveFromHash(hash) &&
        !sharedFromHash(hash) &&
        unreadableLink(hash) &&
        !(launch || idleRef.current)
      ) {
        strip();
        setLinkNotice(BUSY_LINK);
        setCheckNow((n) => n + 1);
        if (!incomingRef.current) nav.dropLinks();
        return;
      }
      heldLink.current = null;
      if (hash) {
        // A new link: whatever the last one left is let go of. The payloads
        // held for a remount are the last link's, and only read with the
        // address bar empty (see below); its notice and its failed save are
        // its own.
        pendingShare.current = null;
        pendingLive.current = null;
        setLinkNotice(null);
        setCourseUnsaved(false);
        if (unsavedBefore.current !== null) setUnsaved(unsavedBefore.current);
        unsavedBefore.current = null;
      }
      const seq = ++arrivals.current;
      /** Whether a decode or load that has finished is for the link still on screen. */
      const stale = () => !live || seq !== arrivals.current;

      // Waiting on a newer build ends in a reload, which is only free at
      // launch or on an idle Home, and with nothing only in memory that it
      // would lose (see the reload safety above). Anywhere else — New Round
      // half filled in, a round that did not save — the link is refused with
      // a way forward that leaves the update to the user's tap. Read now, as
      // the link arrives, not when a decode finishes.
      const mayReload = (launch || idleRef.current) && reloadIsSafe();

      /**
       * `link` back in the address bar, held there for a reload to open. Put
       * back with replaceState, which fires no hashchange, and heldLink makes
       * open() pass over it — so nothing in this page opens it again.
       */
      const holdLink = (link: string) => {
        heldLink.current = link;
        window.history.replaceState(
          window.history.state,
          '',
          window.location.pathname + window.location.search + link
        );
      };
      /** A link that needs a newer build arriving where a reload would cost the user something. */
      const busy = () => {
        setCheckNow((n) => n + 1);
        setIncoming({ state: 'failed', message: BUSY_LINK });
      };
      /**
       * Something `link` needs did not load: the code that reads it, or the
       * screen it opens, which is loaded before the link leaves the address
       * bar or the screen changes. A file gone because a newer build took
       * over (see staleBuild.ts) reloads into that build with the link back
       * in the address bar, so the new build opens it — where a reload is
       * free; anywhere else the link is refused as one needing a newer build
       * is. A reload refused (once already, or the native shell), and any
       * other failure, says so rather than leaving "Opening…" up for
       * good, or the link in the address bar for a reload that is not coming.
       */
      const unloaded = (link: string) => (err: unknown) => {
        if (stale()) return;
        pendingShare.current = null;
        pendingLive.current = null;
        const missing = isMissingModuleError(err);
        /** The link is let go of, as one whose reload was refused. */
        const refuse = () => {
          heldLink.current = null;
          if (window.location.hash === link) stripLocationHash();
          setIncoming({ state: 'failed', message: UNLOADED_LINK });
        };
        if (missing && mayReload) {
          holdLink(link);
          // A reload stopped before it happened (see reloadGivenUp) leaves
          // this page here: then as if it had been refused.
          if (reloadForNewBuild()) {
            void reloadGivenUp().then(() => {
              if (!stale()) refuse();
            });
            return;
          }
          return refuse();
        }
        strip();
        if (missing) return busy();
        setIncoming({ state: 'failed', message: UNLOADED_LINK });
      };

      // An event's board (`#event=CODE`). The fragment is stripped so a
      // reload or shared link never re-opens it — once the board's file is
      // in, so a reload for a newer build still has it. "Opening…" is up
      // meanwhile, as for any link: Back closes it, and it is let go of.
      const event = eventFromHash(hash);
      if (event) {
        setIncoming({ state: 'opening' });
        void loadScreen('EventBoard')
          .then(() => {
            if (stale()) return;
            strip();
            setEventCode(event);
            setIncoming(null);
            nav.goTo('event');
          })
          .catch(unloaded(hash));
        return;
      }

      // Live Link (`#live=CODE` for spectators, `#live=CODE&edit=TOKEN` for Cart 2).
      const liveTarget = liveFromHash(hash) ?? pendingLive.current;
      if (liveTarget) {
        pendingLive.current = liveTarget;
        if (!liveTarget.token) {
          setIncoming({ state: 'opening' });
          void loadScreen('LiveViewer')
            .then(() => {
              if (stale()) return;
              strip();
              pendingLive.current = null;
              setLiveCode(liveTarget.code);
              setIncoming(null);
              nav.goTo('live');
            })
            .catch(unloaded(`#${new URLSearchParams({ live: liveTarget.code })}`));
          return;
        }
        // Joining: the room is fetched, and the card's file loaded, before
        // the link leaves the address bar and the join is saved. A card whose
        // file is gone is then a link to reload for, and the new build joins
        // again — nothing rests on a save that may have failed.
        setIncoming({ state: 'opening' });
        const { code, token } = liveTarget;
        void fetchLiveRoom(code)
          .then((res) => {
            if (stale()) return;
            if (res.status !== 'ok') {
              pendingLive.current = null;
              setIncoming({
                state: 'failed',
                message:
                  res.status === 'invalid'
                    ? "That live room data couldn't be read."
                    : res.status === 'expired' || res.status === 'unauthorized'
                    ? 'This live room has ended or expired (live links last 24 hours).'
                    : 'Could not reach the live room. Check your connection and try the link again.',
              });
              return;
            }
            return loadScreen('Play').then(() => {
              if (stale()) return;
              pendingLive.current = null;
              strip();
              const prior = listRounds().find((r) => r.live?.code === code);
              const remoteId = res.room.round.id;
              const joined: Round = {
                ...res.room.round,
                id: prior?.id ?? (getRound(remoteId) ? uid() : remoteId),
                live: {
                  code,
                  token,
                  scoreTs: res.room.scoreTs,
                  version: res.room.version,
                  ...(res.room.metaTs ? { metaTs: res.room.metaTs } : {}),
                },
              };
              const ok = saveRound(joined);
              setUnsaved(!ok);
              setRound(joined);
              setUnkept(false);
              setJustFinishedId(null);
              setIncoming(null);
              setPlayBack('home');
              nav.goTo('play');
            });
          })
          .catch(unloaded(`#${new URLSearchParams({ live: code, edit: token })}`));
        return;
      }

      // The payload is read from the URL once and then held here, because the
      // URL is stripped below. Under StrictMode the effect runs, is cleaned up
      // and runs again: the first run had already stripped the hash and its
      // result was discarded as stale, so the second found nothing to open
      // and a shared link sat on "Opening…" for good. The second run
      // now picks the payload up from here and finishes the job.
      const shared = sharedFromHash(hash) ?? pendingShare.current;
      if (!shared) {
        // Shaped like one of ours, but not a kind this copy knows: most likely
        // made by a newer Trunk than the one saved on this phone. It stays in
        // the address bar for the reload a newer build brings.
        if (unreadableLink(hash)) {
          // Waited on (a reload is free here, see above), held for the
          // reload: back in the address bar if a jump took it out.
          heldLink.current = hash;
          if (window.location.hash !== hash) {
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + hash);
          }
          setIncoming({ state: 'updating', fallback: unreadableFallback(hash) });
        }
        return;
      }
      pendingShare.current = shared;
      strip();
      setIncoming({ state: 'opening' });

      const key =
        shared.kind === 'course' ? COURSE_KEY : shared.kind === 'league' ? LEAGUE_KEY : SHARE_KEY;
      const link = `#${key}=${shared.payload}`;
      /**
       * A decoder's refusal. One that says the link was made by a newer Trunk
       * puts the fragment back in the address bar and waits on that newer
       * build, whose reload then opens it; every other refusal is final.
       */
      const refused = (result: { error: string; newer?: true }) => {
        pendingShare.current = null;
        if (!result.newer) return setIncoming({ state: 'failed', message: result.error });
        if (!mayReload) return busy();
        holdLink(link);
        setIncoming({ state: 'updating', fallback: result.error });
      };

      if (shared.kind === 'course') {
        void import('./shareCourse')
          .then((mod) => {
            shareCourseRef.current = mod;
            return mod.decodeCourse(shared.payload).then((result) => {
              if (stale()) return;
              if (!result.ok) return refused(result);
              return loadScreen('ArrivingCourse').then(() => {
                if (stale()) return;
                pendingShare.current = null;
                setIncoming({
                  state: 'course',
                  course: result.course,
                  clash: mod.courseClash(result.course, listCourses()),
                });
              });
            });
          })
          .catch(unloaded(link));
        return;
      }

      if (shared.kind === 'league') {
        void import('./shareLeague')
          .then((mod) => {
            shareLeagueRef.current = mod;
            return mod.decodeLeaguePreset(shared.payload).then((result) => {
              if (stale()) return;
              if (!result.ok) return refused(result);
              return loadScreen('ArrivingLeague').then(() => {
                if (stale()) return;
                pendingShare.current = null;
                setIncoming({
                  state: 'league',
                  preset: result.preset,
                  clash: mod.leaguePresetClash(result.preset, listLeaguePresets()),
                });
              });
            });
          })
          .catch(unloaded(link));
        return;
      }

      void import('./shareLink')
        .then(({ decodeRound }) =>
          decodeRound(shared.payload).then((result) => {
            if (stale()) return;
            if (!result.ok) return refused(result);

            // A round this device has never seen is simply shown, unkept. One it
            // already has is a question about the user's own data, and gets asked
            // before anything is written — see handover.ts.
            const arrival = compareRounds(result.round, getRound(result.round.id));
            return loadScreen(arrival.kind === 'new' ? 'Results' : 'Arrival').then(() => {
              if (stale()) return;
              pendingShare.current = null;
              if (arrival.kind !== 'new') {
                return setIncoming({ state: 'deciding', round: result.round, arrival });
              }
              setRound(result.round);
              setUnkept(true);
              setIncoming(null);
              setPlayBack('home');
              nav.goTo('results');
            });
          })
        )
        .catch(unloaded(link));
    };

    const watch = fragmentWatch(nav, isLinkFragment);
    // A link arriving, not a fragment a traversal brought back (see
    // createFragmentWatch). The fragment going lets a link held for a newer
    // build go: arriving again later, it is a new arrival.
    const onHash = (e: HashChangeEvent) => {
      const hash = e.newURL ? new URL(e.newURL).hash : window.location.hash;
      if (!window.location.hash) heldLink.current = null;
      if (watch.change(hash, { hash: window.location.hash, entry: window.history.state })) open(hash);
    };

    open(window.location.hash);
    launch = false;
    window.addEventListener('hashchange', onHash);
    return () => {
      live = false;
      window.removeEventListener('hashchange', onHash);
    };
  }, [nav, letLinkGo]);

  // Flush any finished live round whose final push missed due to unmount or
  // offline status, retrying on reconnect or foreground restore.
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const flushPending = async () => {
      const ids = [...pendingFinishesRef.current];
      if (ids.length === 0) return;
      let anyOffline = false;
      for (const id of ids) {
        const target = getRound(id);
        if (!target || target.status !== 'finished' || !target.live?.code || !target.live.token) {
          pendingFinishesRef.current.delete(id);
          continue;
        }
        const res = await pushLiveRoom(target, { status: target.updatedAt });
        if (!alive) return;
        if (res.status !== 'offline') {
          pendingFinishesRef.current.delete(id);
        } else {
          anyOffline = true;
        }
      }
      writePendingFinishes([...pendingFinishesRef.current]);
      if (anyOffline && pendingFinishesRef.current.size > 0) {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => void flushPending(), 4000);
      }
    };
    void flushPending();
    const onReconnect = () => void flushPending();
    window.addEventListener('online', onReconnect);
    document.addEventListener('visibilitychange', onReconnect);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener('online', onReconnect);
      document.removeEventListener('visibilitychange', onReconnect);
    };
  }, [round?.id, round?.status]);

  const goTo = (next: View) => nav.goTo(next);
  const openTrip = (id: string, from: 'home' | 'history' | 'results' = 'home') => {
    setTripBack(from);
    setTripId(id);
    goTo('trip');
  };

  /**
   * Puts a different round on screen.
   *
   * Clearing `unkept` here rather than at each call site is what stops the
   * flag outliving the round it describes — left set, it would go on
   * suppressing the save for the next round the user actually played.
   */
  const load = (next: Round | null) => {
    setRound(next);
    setUnkept(false);
    setJustFinishedId(null);
  };

  const update = (next: Round) => {
    setRound(next);
    // The sample round is never written: nobody played it.
    if (next.sample) return;
    // An unkept round is edited on Results but not written down — correcting a
    // score before deciding whether to keep it is reasonable; being given a
    // round in the history because you fixed somebody's typo is not. The card
    // is different; see updateFromCard.
    if (!unkept) setUnsaved(!saveRound(next));
  };

  /**
   * Writes a round the user has decided to keep.
   *
   * False leaves whatever is already on screen alone: a failed save used to
   * be ignored, so the round looked stored and was gone on the next launch.
   * The banner is the same one scoring uses; the round stays up so the write
   * can be tried again.
   */
  const persistRound = (next: Round): boolean => {
    const ok = saveRound(next);
    setUnsaved(!ok);
    return ok;
  };

  /**
   * Writes a round that arrived by link onto this device, once asked.
   *
   * A round still being played goes straight to the card, because taking one
   * on is not filing it away — it is agreeing to keep score, and the next
   * thing that happens is somebody hitting a shot. A refusal leaves the
   * "sent to you" row up, so keeping it can be tried again.
   */
  const keep = () => {
    if (!round) return;
    if (!persistRound(round)) return;
    setUnkept(false);
    // In place of Results, as "Back to the scorecard" and Finish both are.
    // Pushed on top, Finish then replaced the card with a second Results and
    // one Back press went from Results to the same Results.
    if (round.status !== 'finished') nav.replace('play');
  };

  /**
   * A change made on the card, where entering a score is keeping score.
   *
   * Results can hold a sent round back unsaved because Results says so: the
   * "Sent to you" banner is on screen beside every correction. The card has
   * no such banner, and "‹ Back to the scorecard" reaches it with the link
   * already gone from the address bar, so a hole scored there on an unkept
   * round was lost without a word. The first change on the card therefore
   * takes the round on exactly as "Take it on" does — keep()'s own reasoning,
   * that taking a round on is agreeing to keep score. Merely opening the card
   * writes nothing: looking at it is not scoring it, and it is a change made
   * there that would otherwise be lost. A refused write leaves the round
   * unkept, with the banner up, and the next change tries again.
   */
  const updateFromCard = (next: Round) => {
    if (!unkept) return update(next);
    setRound(next);
    if (persistRound(next)) setUnkept(false);
  };

  // Results stands in for the round that just finished rather than stacking
  // on top of it, and "back to the card" undoes that: each Finish/Back cycle
  // used to add two history entries, all of which the Android back gesture
  // then had to walk through to reach Home.
  const finish = () => {
    if (!round) return;
    // Finish is only offered on the card, so it keeps a sent round too.
    const finished: Round = {
      ...round,
      status: 'finished',
      updatedAt: Math.max(Date.now(), (round.updatedAt ?? 0) + 1),
    };
    updateFromCard(finished);
    if (finished.live?.code && finished.live.token) {
      pendingFinishesRef.current.add(finished.id);
      writePendingFinishes([...pendingFinishesRef.current]);
      void pushLiveRoom(finished, { status: finished.updatedAt }).then((res) => {
        if (res.status !== 'offline') {
          pendingFinishesRef.current.delete(finished.id);
          writePendingFinishes([...pendingFinishesRef.current]);
        }
      });
    }
    // A sample round has nothing to back up and no storage to ask for.
    if (finished.sample) return nav.replace('results');
    setJustFinishedId(round.id);
    if (!isNative()) void requestPersistentStorage();
    nav.replace('results');
  };

  /** New Round with nothing carried over, from any screen that offers it. */
  const startNew = (event: SetupEvent | null = null) => {
    setAgain(null);
    setStartTrip(false);
    setInitialTrip(null);
    setSetupGame(null);
    setSetupEvent(event);
    load(null);
    goTo('setup');
  };

  /** Scramble Setup with nothing carried over, optionally attached to a scramble event. */
  const startNewScramble = (event: SetupEvent | null = null) => {
    setAgain(null);
    setStartTrip(false);
    setInitialTrip(null);
    setSetupGame(null);
    setSetupEvent(event);
    load(null);
    goTo('scrambleSetup');
  };

  /**
   * Puts a round on its event's board: its live room, the event, and its
   * place in it. Run when the round starts and again from the card's Event
   * button while it is not linked.
   *
   * It takes a moment and the group is already scoring, so what comes back is
   * laid over the round as storage holds it then, not as it was when this
   * began — a score entered meanwhile must not be undone by the answer.
   */
  const linkEvent = (started: Round): Promise<Round> => {
    const inflight = linkingEventRef.current.get(started.id);
    if (inflight) return inflight;
    const creating = !started.event?.code;
    setLinkingEventId(started.id);
    const task = (async () => {
      try {
        const res = await linkRoundToEvent(started);
        const latest = getRound(started.id) ?? started;
        const linked: Round = { ...latest, ...res.link };
        setUnsaved(!saveRound(linked));
        setRound((cur) => (cur && cur.id === linked.id ? { ...cur, ...res.link } : cur));
        setEventError(res.ok ? null : res.error);
        if (res.adminTokenSaved === false) setAdminWarning(res.link.event?.code ?? null);
        if (creating && res.ok && res.link.event?.code) {
          setEventReady({ code: res.link.event.code, name: res.link.event.name });
          setEventReadyCopied(false);
        }
        return linked;
      } finally {
        linkingEventRef.current.delete(started.id);
        setLinkingEventId((cur) => (cur === started.id ? null : cur));
      }
    })();
    linkingEventRef.current.set(started.id, task);
    return task;
  };

  const openEvent = (code: string) => {
    setEventCode(code);
    goTo('event');
  };

  /** The card's Event button: the board, or another go at getting onto it. */
  const eventFromCard = () => {
    if (!round?.event) return;
    if (round.event.code && round.live?.code) return openEvent(round.event.code);
    const task = linkingEventRef.current.get(round.id) ?? linkEvent(round);
    void task.then((linked) => {
      if (linked.event?.code && linked.live?.code) openEvent(linked.event.code);
    });
  };

  /**
   * The link is done with and the screen under it stays as it was: turned
   * down, failed, or waited on for nothing. The history entry it pushed goes
   * with it, so the next Back leaves the screen.
   */
  const dismiss = () => {
    if (letLinkGo()) {
      const hadLinks = nav.peek().links > 0;
      nav.dropLinks();
      if (!hadLinks) stripLocationHash();
    }
  };

  /**
   * A close asked of the layer by the system rather than by an answer:
   * Escape, or Android's Back gesture, which goes to an open dialog before
   * history. It is Back, and does what Back does with a link on screen —
   * except that history has not moved, so the link's entry is dropped here,
   * and a fragment waiting on a newer build comes out of the address bar.
   */
  const backOut = () => {
    if (!letLinkGo()) return;
    dropLink();
    nav.dropLinks();
  };

  /** Applies what the user chose about a round that this device already had. */
  const resolve = (incomingRound: Round, resolution: Resolution) => {
    if (resolution.action === 'open-mine') {
      // Nothing is written: the copy here is already the one being opened.
      // A failed replace or fork before this choice is moot now, and its
      // banner would claim the stored round is not saved.
      const mine = getRound(incomingRound.id);
      setUnsaved(false);
      unsavedBefore.current = null;
      setIncoming(null);
      load(mine ?? incomingRound);
      nav.goTo('results');
      return;
    }
    // Replace and fork both write. A refusal leaves the decision on screen —
    // the arriving card is still in `incoming` — rather than dropping it and
    // pretending the phone now holds it.
    const next = resolution.action === 'replace' ? incomingRound : forkRound(incomingRound);
    if (unsavedBefore.current === null) unsavedBefore.current = unsaved;
    if (!persistRound(next)) return;
    unsavedBefore.current = null;
    setIncoming(null);
    load(next);
    nav.goTo('results');
  };

  /** Applies what the user chose about a course that arrived by link. */
  const resolveCourse = (course: SavedCourse, choice: CourseChoice) => {
    if (choice === 'skip') {
      setCourseUnsaved(false);
      dismiss();
      return;
    }
    // `saveCourse` upserts by id, so replacing means reusing the local record's
    // id and saving separately means taking a fresh one — which is exactly
    // what `asSeparateCourse` hands back.
    const mine = listCourses();
    const existing = mine.find(
      (c) => c.name.trim().toLowerCase() === course.name.trim().toLowerCase()
    );
    const toSave =
      choice === 'replace' && existing
        ? { ...course, id: existing.id }
        : choice === 'both'
          ? (shareCourseRef.current?.asSeparateCourse(course, mine) ?? course)
          : course;
    // Stay on the card when the write fails. The payload has already been
    // taken out of the address bar, so leaving this screen would drop the
    // only copy of the course still on the phone.
    if (!saveCourse(toSave)) {
      setCourseUnsaved(true);
      return;
    }
    setCourseUnsaved(false);
    dismiss();
  };

  // This phone's own round in the event on screen, so the board can offer the
  // way back to it rather than a second "Score my group".
  const myEventRound = view === 'event' && eventCode
    ? (listRounds().find((r) => r.event?.code === eventCode) ?? null)
    : null;

  /** Applies what the user chose about a league preset that arrived by link. */
  const resolveLeaguePreset = (preset: SavedLeaguePreset, choice: LeaguePresetChoice) => {
    if (choice === 'skip') {
      setCourseUnsaved(false);
      dismiss();
      return;
    }
    let active = preset;
    if (choice !== 'open') {
      const mine = listLeaguePresets();
      const existing = mine.find(
        (p) => p.name.trim().toLowerCase() === preset.name.trim().toLowerCase()
      );
      active =
        choice === 'replace' && existing
          ? { ...preset, id: existing.id }
          : choice === 'both'
            ? (shareLeagueRef.current?.asSeparateLeaguePreset(preset, mine) ?? preset)
            : preset;
      if (!saveLeaguePreset(active)) {
        setCourseUnsaved(true);
        return;
      }
      // Also store its bundled course in Favorite Courses if not already saved.
      if (active.course) {
        const savedCourses = listCourses();
        const hasCourse = savedCourses.some(
          (c) => c.name.trim().toLowerCase() === active.course!.name.trim().toLowerCase()
        );
        if (!hasCourse) {
          saveCourse({ id: uid(), ...active.course });
        }
      }
    }
    setCourseUnsaved(false);
    setIncoming(null);
    setInitialLeaguePreset(active);
    setLeagueOpens((n) => n + 1);
    load(null);
    nav.goTo('leagueSetup');
  };

  const resetToHome = () => {
    setIncoming(null);
    setEventError(null);
    stripLocationHash();
    nav.goTo('home');
  };

  // The link is let go of either way: out of the address bar, so a reload
  // does not wait on it again, and no longer held.
  const dropLink = () => {
    heldLink.current = null;
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  };

  /** What an arriving link puts on screen: over the app's screens, or at launch alone. */
  const arrivingScreen = () => {
    if (incoming?.state === 'league') {
      return (
        <>
          {courseUnsaved && <NotSavedBanner what="league" />}
          <Suspense fallback={null}>
            <ArrivingLeague
              preset={incoming.preset}
              clash={incoming.clash}
              onChoose={(choice) => resolveLeaguePreset(incoming.preset, choice)}
            />
          </Suspense>
        </>
      );
    }

    if (incoming?.state === 'course') {
      return (
        <>
          {courseUnsaved && <NotSavedBanner what="course" />}
          <Suspense fallback={null}>
            <ArrivingCourse
              course={incoming.course}
              clash={incoming.clash}
              onChoose={(choice) => resolveCourse(incoming.course, choice)}
            />
          </Suspense>
        </>
      );
    }

    if (incoming?.state === 'deciding') {
      return (
        <>
          {unsaved && <NotSavedBanner />}
          <Suspense fallback={null}>
            <Arrival
              incoming={incoming.round}
              arrival={incoming.arrival}
              onResolve={(resolution) => resolve(incoming.round, resolution)}
              onNotNow={dismiss}
            />
          </Suspense>
        </>
      );
    }

    if (incoming?.state === 'updating') {
      return (
        <div className="screen arriving">
          <h1 tabIndex={-1}>Updating Trunk…</h1>
          <p className="arriving-note">This link needs the newest version of Trunk. One moment.</p>
          {slowUpdate === incoming && (
            <button
              className="btn-primary big"
              onClick={() => {
                dropLink();
                dismiss();
              }}
            >
              Go to Trunk
            </button>
          )}
        </div>
      );
    }

    if (!incoming) return null;
    return (
      <div className="screen arriving">
        <h1 tabIndex={-1}>{incoming.state === 'opening' ? 'Opening…' : 'Can’t open that link'}</h1>
        {incoming.state === 'failed' && (
          <>
            <p className="arriving-note">{incoming.message}</p>
            <button className="btn-primary big" onClick={dismiss}>
              Go to Trunk
            </button>
          </>
        )}
      </div>
    );
  };

  /** The link "Updating Trunk…" is waiting on a newer build for, if it is up. */
  const waitingLink = incoming?.state === 'updating' ? incoming : null;

  const screens = (
    <>
      {unsaved && <NotSavedBanner />}

      {linkNotice && (
        <div className="sample-banner event-ready-banner" role="alert">
          <span>{linkNotice}</span>
          <button
            type="button"
            className="btn-ghost event-ready-dismiss"
            aria-label="Dismiss link notice"
            onClick={() => setLinkNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {eventError && view === 'play' && round?.event && (
        <div className="unsaved event-unlinked" role="alert">
          <strong>Not on the event board yet.</strong> {eventError} Your scores are safe on this
          phone. Tap Event at the top to try again.
        </div>
      )}

      {adminWarning && view === 'play' && round?.event?.code === adminWarning && (
        <div className="unsaved" role="alert">Organizer controls couldn’t be saved on this device. Your event code is {adminWarning}.</div>
      )}

      {eventReady && view === 'play' && round?.event?.code === eventReady.code && (
        <div className="sample-banner event-ready-banner" role="status">
          <span>
            <strong>{eventReady.name} is live.</strong> Code {eventReady.code} — send the link to
            the other {round.event.format === 'scramble' ? 'teams' : 'groups'}.
          </span>
          <div className="event-ready-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const shareUrl = eventShareUrl(shareBase(window.location.href), eventReady.code);
                void sendLink(shareUrl).then((copied) => {
                  if (copied) {
                    setEventReadyCopied(true);
                    setTimeout(() => setEventReadyCopied(false), 2000);
                  }
                });
              }}
            >
              {eventReadyCopied ? 'Copied!' : 'Share link'}
            </button>
            <button
              type="button"
              className="btn-ghost event-ready-dismiss"
              aria-label="Dismiss event invite banner"
              onClick={() => setEventReady(null)}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {round?.sample && (view === 'play' || view === 'results') && (
        <div className="sample-banner" role="status">
          <span>
            <strong>Sample round.</strong>{' '}
            {view === 'results'
              ? 'This is the settle-up every round ends on.'
              : 'Tap in the last three holes, then Finish.'}{' '}
            Nothing here is saved.
          </span>
          <button type="button" className="btn-secondary" onClick={() => startNew()}>
            Start a real round
          </button>
        </div>
      )}

        {/* No fallback: the chunks are preloaded at idle, so the wait is a frame
            or two at most, and a spinner flashing for that long is worse than
            nothing. */}
        <ErrorBoundary key={view} onResetHome={resetToHome}>
          <Suspense fallback={null}>

      {view === 'home' && (
        <Home
          onNew={() => startNew()}
          onNewEvent={() => {
            setEventDraft(null);
            goTo('eventSetup');
          }}
          onSample={() => {
            setPlayBack('home');
            load(sampleRound());
            goTo('play');
          }}
          onPlayAgain={(r) => {
            setAgain(r);
            setStartTrip(false);
            setInitialTrip(null);
            setSetupGame(null);
            setSetupEvent(null);
            load(null);
            goTo('setup');
          }}
          onNewTrip={() => {
            setAgain(null);
            setStartTrip(true);
            setInitialTrip(null);
            setSetupGame(null);
            setSetupEvent(null);
            load(null);
            goTo('setup');
          }}
          onNewLeague={() => {
            setAgain(null);
            setStartTrip(false);
            setInitialTrip(null);
            setInitialLeaguePreset(null);
            load(null);
            goTo('leagueSetup');
          }}
          onNewScramble={() => startNewScramble()}
          onResume={(r) => {
            setPlayBack('home');
            load(r);
            goTo('play');
          }}
          onViewResults={(r) => {
            setPlayBack('home');
            load(r);
            goTo('results');
          }}
          onStats={() => goTo('stats')}
          onHistory={() => goTo('history')}
          onTrip={(id) => openTrip(id, 'home')}
        />
      )}

      {view === 'stats' && <Stats onBack={() => goTo('home')} />}

      {view === 'history' && (
        <History
          onBack={() => goTo('home')}
          onResume={(r) => {
            setPlayBack('history');
            load(r);
            goTo('play');
          }}
          onViewResults={(r) => {
            setPlayBack('history');
            load(r);
            goTo('results');
          }}
          onTrip={(id) => openTrip(id, 'history')}
          onStandings={() => {
            setStandingsBack('history');
            goTo('standings');
          }}
        />
      )}

      {view === 'standings' && (
        <LeagueStandings
          onBack={() => goTo(standingsBack === 'results' && !round ? 'home' : standingsBack)}
          onViewResults={(r) => {
            setPlayBack('standings');
            load(r);
            goTo('results');
          }}
        />
      )}

      {view === 'trip' && tripId && (
        <TripScreen
          tripId={tripId}
          onBack={() => goTo(tripBack === 'results' && !round ? 'home' : tripBack)}
          onOpenRound={(r) => {
            setPlayBack('trip');
            load(r);
            goTo(r.status === 'finished' ? 'results' : 'play');
          }}
          onStartRound={(t, lastRound) => {
            setAgain(lastRound);
            setStartTrip(false);
            setInitialTrip(t);
            setSetupGame(null);
            setSetupEvent(null);
            load(null);
            goTo('setup');
          }}
        />
      )}

      {view === 'setup' && (
        <Setup
          again={again}
          startTrip={startTrip}
          initialTrip={initialTrip}
          event={setupEvent}
          game={setupGame}
          onCancel={() => {
            if (setupEvent?.code) {
              setEventCode(setupEvent.code);
              setSetupEvent(null);
              goTo('event');
            } else if (setupEvent) {
              setEventDraft({ name: setupEvent.name, pots: setupEvent.pots });
              setSetupEvent(null);
              goTo('eventSetup');
            } else {
              goTo('home');
            }
          }}
          onStart={(r) => {
            setPlayBack('home');
            load(r);
            persistRound(r);
            setSetupEvent(null);
            setEventDraft(null);
            setSetupGame(null);
            setEventError(null);
            setEventReady(null);
            // The card opens at once; the event's rooms are made behind it.
            if (r.event) void linkEvent(r);
            // In place of Setup: Back from a round just started goes Home.
            // Popping to a blank Setup over a saved round invited starting it
            // twice. A failed save still opens the card — the round is in
            // memory, and the banner says it is not on the phone yet.
            nav.replace('play');
          }}
        />
      )}

      {view === 'leagueSetup' && (
        <LeagueSetup
          key={leagueOpens}
          initialPreset={initialLeaguePreset}
          onCancel={() => {
            setInitialLeaguePreset(null);
            goTo('home');
          }}
          onStandings={() => {
            setStandingsBack('leagueSetup');
            goTo('standings');
          }}
          onStart={(r) => {
            setInitialLeaguePreset(null);
            setPlayBack('home');
            load(r);
            persistRound(r);
            nav.replace('play');
          }}
        />
      )}

      {view === 'scrambleSetup' && (
        <ScrambleSetup
          event={setupEvent}
          onCancel={() => {
            if (setupEvent?.code) {
              setEventCode(setupEvent.code);
              setSetupEvent(null);
              goTo('event');
            } else if (setupEvent) {
              setEventDraft({
                name: setupEvent.name,
                format: setupEvent.format,
                minDrives: setupEvent.minDrives,
                pots: setupEvent.pots,
              });
              setSetupEvent(null);
              goTo('eventSetup');
            } else {
              goTo('home');
            }
          }}
          onStart={(r) => {
            setPlayBack('home');
            load(r);
            persistRound(r);
            setSetupEvent(null);
            setEventDraft(null);
            setEventError(null);
            setEventReady(null);
            if (r.event) void linkEvent(r);
            nav.replace('play');
          }}
        />
      )}

      {view === 'play' && round && (
        <Play
          round={round}
          onChange={updateFromCard}
          onFinish={finish}
          onExit={() =>
            goTo(
              (playBack === 'trip' && !tripId) || (playBack === 'event' && !eventCode)
                ? 'home'
                : playBack
            )
          }
          onEvent={eventFromCard}
          linkingEvent={linkingEventId === round.id}
        />
      )}

      {view === 'eventSetup' && (
        <EventSetup
          initial={eventDraft}
          onCancel={() => {
            setEventDraft(null);
            goTo('home');
          }}
          onNext={(event) => {
            setEventDraft(event);
            if (event.format === 'scramble') startNewScramble(event);
            else startNew(event);
          }}
          onOpenCode={(code) => {
            setEventDraft(null);
            openEvent(code);
          }}
        />
      )}

      {view === 'event' && eventCode && (
        <EventBoard
          code={eventCode}
          onExit={() => {
            stripLocationHash();
            goTo('home');
          }}
          mine={myEventRound}
          onOpenMine={() => {
            if (!myEventRound) return;
            setPlayBack('event');
            load(myEventRound);
            goTo(myEventRound.status === 'finished' ? 'results' : 'play');
          }}
          onJoin={(info) => {
            const next: SetupEvent = {
              name: info.name,
              ...(info.format === 'scramble' ? { format: 'scramble' } : {}),
              ...(info.minDrives ? { minDrives: info.minDrives } : {}),
              pots: info.pots,
              code: info.code,
              template: eventTemplate(info),
            };
            if (info.format === 'scramble') startNewScramble(next);
            else startNew(next);
          }}
          onStartOwn={() => startNew()}
          onLinkMine={() => {
            if (myEventRound) void linkEvent(myEventRound);
          }}
        />
      )}

      {view === 'live' && liveCode && (
        <LiveViewer
          code={liveCode}
          onExit={() => {
            stripLocationHash();
            goTo('home');
          }}
          onStartOwn={() => startNew()}
          onKeepCopy={(r) => {
            const copy: Round = { ...r, updatedAt: Date.now() };
            persistRound(copy);
            setPlayBack('home');
            load(copy);
            nav.replace(copy.status === 'finished' ? 'results' : 'play');
          }}
        />
      )}

      {view === 'results' && round && (
        <Results
          round={round}
          onChange={update}
          onHome={() => {
            setJustFinishedId(null);
            goTo('home');
          }}
          onBackToPlay={() => nav.replace('play')}
          unkept={unkept}
          onKeep={keep}
          onTrip={(id) => openTrip(id, 'results')}
          onStandings={() => {
            setStandingsBack('results');
            goTo('standings');
          }}
          justFinished={round.id === justFinishedId}
          onStartOwn={() => startNew()}
          onEvent={() => round.event?.code && openEvent(round.event.code)}
        />
      )}
          </Suspense>
        </ErrorBoundary>
    </>
  );

  return (
    <NavContext.Provider value={nav as Navigator<string>}>
      {/* Under an arriving link the screens stay as they were, out of reach:
          inert takes them out of the tab order and, with aria-hidden, out of
          what a screen reader reads, while ArrivalLayer covers them. */}
      <div ref={appRef} className="app" inert={covered} aria-hidden={covered || undefined}>
        {/* Mounted on web views so the service worker registers on every load,
            and never mounted in native. */}
        {!isNative() && (
          <UpdatePrompt
            suppressed={view === 'play' || incoming !== null}
            idle={idle && incoming === null}
            view={view}
            linkWaiting={waitingLink !== null}
            checkNow={checkNow}
            onNoUpdate={(why) => {
              if (!waitingLink) return;
              dropLink();
              const message =
                navigator.onLine === false
                  ? OFFLINE_LINK
                  : why === 'failed'
                    ? UNCHECKED_LINK
                    : waitingLink.fallback;
              if (message) setIncoming({ state: 'failed', message });
              else dismiss();
            }}
          />
        )}
        {screensShown ? screens : <ErrorBoundary onResetHome={resetToHome}>{arrivingScreen()}</ErrorBoundary>}
      </div>
      {incoming && screensShown && (
        <ArrivalLayer step={incoming.state} currentScreen={currentScreen} onBack={backOut}>
          <div className="app">
            <ErrorBoundary onResetHome={resetToHome}>{arrivingScreen()}</ErrorBoundary>
          </div>
        </ArrivalLayer>
      )}
    </NavContext.Provider>
  );
}

/**
 * An arriving link laid over the app's screens, which stay mounted under it.
 *
 * A modal <dialog>, for the same reasons Sheet is one, and one more: a sheet
 * left open on the screen underneath is itself a modal dialog in the top
 * layer, which nothing with a z-index can cover and which would make anything
 * outside it inert. Opened after it, this one is on top, and the sheet waits
 * under it as it was. App also marks the screens inert, for browsers and
 * tools that do not take that from the dialog.
 *
 * Focus goes to the screen's heading, again whenever the link moves on to
 * another step ("Opening…" to the question about it), and on close back
 * to where it was on the screen underneath — or that screen's heading, if that
 * is gone — without scrolling: the page under the layer was never moved.
 */
function ArrivalLayer({
  step,
  currentScreen,
  onBack,
  children,
}: {
  step: string;
  /** The screen under the layer, as App has it after the latest commit. */
  currentScreen: () => ScreenShown;
  /** Escape, or Android's Back gesture: the layer is closed as Back closes it. */
  onBack: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** On screen, and not on its way out. */
  const up = useRef(false);
  /** Where focus was on the screen underneath when the link arrived. */
  const returnTo = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d) return;
    // Taken once. StrictMode runs this twice, and by the second time focus is
    // in the heading below, or (the trial close having taken it out of the
    // dialog) on <body>, which is nowhere to go back to.
    const active = document.activeElement;
    if (!returnTo.current && active instanceof HTMLElement && active !== document.body && !d.contains(active)) {
      returnTo.current = active;
    }
    const openedOn = currentScreen();
    up.current = true;
    if (!d.open) d.showModal();
    document.documentElement.classList.add('arrival-open');
    return () => {
      up.current = false;
      document.documentElement.classList.remove('arrival-open');
      if (d.open) d.close();
      // After the commit, once the screens underneath are no longer inert.
      // A choice that went to another screen (Open it, Save & open) leaves
      // focus to App, which scrolls that screen to its top and puts focus on
      // its heading.
      queueMicrotask(() => {
        if (up.current) return;
        const shown = currentScreen();
        if (shown.view !== openedOn.view) return;
        // The same view, showing something else (Results for the round the
        // link opened, Golf League set up again from one): a new screen all
        // the same, which App's focus on a view change does not see.
        // Scrolled explicitly, as App does: the heading is in the pinned
        // header, so focusing it no longer brings the screen to its top.
        if (shown.key !== openedOn.key) {
          window.scrollTo(0, 0);
          document.querySelector<HTMLElement>('.app .screen h1')?.focus();
          return;
        }
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        const back = returnTo.current;
        if (back?.isConnected) back.focus({ preventScroll: true });
        // A control that cannot take focus now (disabled while a scan runs,
        // say) leaves it on <body>: the screen's heading instead — or the
        // sheet open over it, which leaves the heading out of reach.
        if (!back || document.activeElement !== back) {
          const sheet = document.querySelector<HTMLElement>('.app dialog.sheet-backdrop[open] .sheet');
          (sheet ?? document.querySelector<HTMLElement>('.app .screen h1'))?.focus({ preventScroll: true });
        }
      });
    };
  }, [currentScreen]);

  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d) return;
    // The arrival screens are lazy, and on a cold cache the heading may be a
    // frame behind the layer.
    const focusHeading = () => {
      const h = d.querySelector<HTMLElement>('h1');
      h?.focus({ preventScroll: true });
      return !!h;
    };
    if (focusHeading()) return;
    const watch = new MutationObserver(() => {
      if (focusHeading()) watch.disconnect();
    });
    watch.observe(d, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [step]);

  return (
    <dialog
      ref={dialog}
      className="arrival-layer"
      // Escape, and on Android the Back gesture, which goes to an open
      // dialog before history: Back, closing the link. Not left to the dialog,
      // which would close itself and leave App none the wiser.
      onCancel={(e) => {
        e.preventDefault();
        if (up.current) onBack();
      }}
      // A browser may close a modal without a cancellable `cancel` (a second
      // Escape, Android's Back). Back all the same. `up` is down once App
      // has closed the layer itself, so a popstate and this cannot both act.
      onClose={(e) => {
        const d = e.currentTarget;
        if (up.current && d.isConnected && !d.open) onBack();
      }}
    >
      {children}
    </dialog>
  );
}

/**
 * A write storage refused. Shown wherever a round or course is still on screen.
 *
 * Two reasons, and the advice differs. Usually storage is full. In the native
 * shell the key may instead be one Trunk could not read at startup, which it
 * refuses to write over — deleting rounds would not help that, reopening does.
 */
function NotSavedBanner({ what = 'round' }: { what?: 'round' | 'course' | 'league' }) {
  const key =
    what === 'course' ? COURSES_KEY : what === 'league' ? LEAGUE_PRESETS_KEY : ROUNDS_KEY;
  if (kv.isUnreadable(key)) {
    return what === 'course' || what === 'league' ? (
      <div className="unsaved" role="alert">
        <strong>Not saved.</strong> Trunk couldn’t read your saved{' '}
        {what === 'league' ? 'leagues' : 'courses'} when it opened, so it won’t write over them and
        this {what === 'league' ? 'league setup' : 'course'} could not be kept. Close Trunk
        completely, open it again, and open the link again.
      </div>
    ) : (
      <div className="unsaved" role="alert">
        <strong>Not saved.</strong> Trunk couldn’t read your saved rounds when it opened, so it
        won’t write over them and scores entered now are not being kept. Note the scores, then
        close Trunk completely and open it again.
      </div>
    );
  }
  if (what === 'course' || what === 'league') {
    return (
      <div className="unsaved" role="alert">
        <strong>Not saved.</strong> This phone’s storage is full, so this{' '}
        {what === 'league' ? 'league setup' : 'course'} could not be kept. Back up from Settings,
        then delete old rounds from Rounds to make room, and open the link again.
      </div>
    );
  }
  return (
    <div className="unsaved" role="alert">
      <strong>Not saved.</strong> This phone’s storage is full, so scores entered now will be
      lost if Trunk is closed. Back up from Settings, then delete old rounds from Rounds to
      make room.
    </div>
  );
}
