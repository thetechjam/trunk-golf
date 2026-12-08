import { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import type { GameType, Round, RoundTrip, SavedCourse, SavedLeaguePreset } from './types';
import type { SetupEvent } from './screens/Setup';
import { eventFromHash, eventTemplate, linkRoundToEvent } from './eventSync';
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
import { requestPersistentStorage } from './persistence';
import { UpdatePrompt } from './components/UpdatePrompt';
import { ErrorBoundary } from './components/ErrorBoundary';
import { dismissSplash } from './splash';
import { createNavigator, NavContext, type Navigator } from './navigation';
import { sharedFromHash, type SharedThing } from './shareHash';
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
  preloadScreens,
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
  | null;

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
  const [liveCode, setLiveCode] = useState<string | null>(null);
  /** Which event the Event board shows. */
  const [eventCode, setEventCode] = useState<string | null>(null);
  /**
   * The event New Round is setting a group up for: one just named on New
   * Event, or one being joined from its board. App state, never stored.
   */
  const [setupEvent, setSetupEvent] = useState<SetupEvent | null>(null);
  /** Why a round could not be put on its event's board, until it is. */
  const [eventError, setEventError] = useState<string | null>(null);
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
  // than the Home screen flashing up and being replaced a frame later.
  const [incoming, setIncoming] = useState<Incoming>(() =>
    sharedFromHash(window.location.hash) ||
    liveFromHash(window.location.hash) ||
    eventFromHash(window.location.hash)
      ? { state: 'opening' }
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

  // The history/back-gesture logic lives in navigation.ts, where it can be
  // tested against a history double that models asynchronous traversal — a DOM
  // test environment pops synchronously inside go() and so cannot reproduce
  // the double-tap race the collapse guard exists for. Built once and kept in
  // a ref: it owns mutable state that must not be rebuilt on a render.
  const navRef = useRef<ReturnType<typeof createNavigator<View>> | null>(null);
  if (navRef.current === null) {
    navRef.current = createNavigator<View>({
      history: window.history,
      home: 'home',
      isView,
      onView: setView,
    });
  }
  const nav = navRef.current;

  // Fade out index.html's splash now that there is an app painted under it.
  // It runs from here rather than main.tsx so it cannot outrun React's initial
  // commit — see splash.ts.
  useEffect(dismissSplash, []);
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
   * Deliberately NOT preventScroll, unlike the sheet's: focus() scrolling the
   * heading into view is what puts a new screen at its top, and a screen
   * change is the one moment where inheriting the previous screen's scroll
   * position is wrong.
   */
  const navigated = useRef(false);
  /** A shared payload taken out of the URL but not yet opened — see below. */
  const pendingShare = useRef<SharedThing | null>(null);
  const pendingLive = useRef<LiveHashTarget | null>(null);
  const shareCourseRef = useRef<typeof import('./shareCourse') | null>(null);
  const shareLeagueRef = useRef<typeof import('./shareLeague') | null>(null);
  const linkingEventRef = useRef<Promise<Round> | null>(null);
  const pendingFinishesRef = useRef<Set<string>>(new Set(readPendingFinishes()));
  useEffect(() => {
    // Not on first paint — nothing has been navigated away from yet, and
    // taking focus on load only fights whatever the user is already doing.
    if (!navigated.current) {
      navigated.current = true;
      return;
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
  }, [view, startTrip]);

  // Without this, the Android back gesture exits an installed PWA mid-round.
  useEffect(() => {
    nav.start();
    const onPop = (e: PopStateEvent) => nav.handlePop(e.state);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [nav]);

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
   * The payload is taken out of the URL before anything else happens: it is
   * hundreds of characters long, a refresh would re-open it over whatever the
   * user had moved on to, and it would otherwise be carried into the next link
   * shared from this page. Decoding is asynchronous, so the navigation below
   * lands after the effect above has seeded the history stack.
   */
  useEffect(() => {
    let live = true;
    let reqSeq = 0;

    const open = () => {
      const seq = ++reqSeq;
      const stale = () => !live || seq !== reqSeq;

      // An event's board (`#event=CODE`). Keep the hash until the board loads
      // so an offline reload preserves the invite link.
      const event = eventFromHash(window.location.hash);
      if (event) {
        setEventCode(event);
        setIncoming(null);
        nav.goTo('event');
        return;
      }

      // Live Link (`#live=CODE` for spectators, `#live=CODE&edit=TOKEN` for Cart 2).
      const liveTarget = liveFromHash(window.location.hash) ?? pendingLive.current;
      if (liveTarget) {
        pendingLive.current = liveTarget;
        if (!liveTarget.token) {
          pendingLive.current = null;
          setLiveCode(liveTarget.code);
          setIncoming(null);
          nav.goTo('live');
          return;
        }
        setIncoming({ state: 'opening' });
        void fetchLiveRoom(liveTarget.code).then((res) => {
          if (stale()) return;
          pendingLive.current = null;
          if (res.status === 'ok') {
            stripLocationHash();
            const joined: Round = {
              ...res.room.round,
              live: {
                code: liveTarget.code,
                token: liveTarget.token,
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
            return;
          }
          setIncoming({
            state: 'failed',
            message:
              res.status === 'expired'
                ? 'This live room has ended or expired (live links last 24 hours).'
                : 'Could not reach the live room. Check your connection and try the link again.',
          });
        });
        return;
      }

      // The payload is read from the URL once and then held here, because the
      // URL is stripped below. Under StrictMode the effect runs, is cleaned up
      // and runs again: the first run had already stripped the hash and its
      // result was discarded as stale, so the second found nothing to open
      // and a shared link sat on "Opening round…" for good. The second run
      // now picks the payload up from here and finishes the job.
      const shared = sharedFromHash(window.location.hash) ?? pendingShare.current;
      if (!shared) return;
      pendingShare.current = shared;
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search
      );
      setIncoming({ state: 'opening' });

      if (shared.kind === 'course') {
        void import('./shareCourse').then((mod) => {
          shareCourseRef.current = mod;
          return mod.decodeCourse(shared.payload).then((result) => {
            if (stale()) return;
            pendingShare.current = null;
            if (!result.ok) return setIncoming({ state: 'failed', message: result.error });
            setIncoming({
              state: 'course',
              course: result.course,
              clash: mod.courseClash(result.course, listCourses()),
            });
          });
        });
        return;
      }

      if (shared.kind === 'league') {
        void import('./shareLeague').then((mod) => {
          shareLeagueRef.current = mod;
          return mod.decodeLeaguePreset(shared.payload).then((result) => {
            if (stale()) return;
            pendingShare.current = null;
            if (!result.ok) return setIncoming({ state: 'failed', message: result.error });
            setIncoming({
              state: 'league',
              preset: result.preset,
              clash: mod.leaguePresetClash(result.preset, listLeaguePresets()),
            });
          });
        });
        return;
      }

      void import('./shareLink').then(({ decodeRound }) =>
        decodeRound(shared.payload).then((result) => {
          if (stale()) return;
          pendingShare.current = null;
          if (!result.ok) return setIncoming({ state: 'failed', message: result.error });

          // A round this device has never seen is simply shown, unkept. One it
          // already has is a question about the user's own data, and gets asked
          // before anything is written — see handover.ts.
          const arrival = compareRounds(result.round, getRound(result.round.id));
          if (arrival.kind !== 'new') {
            return setIncoming({ state: 'deciding', round: result.round, arrival });
          }
          setRound(result.round);
          setUnkept(true);
          setIncoming(null);
          setPlayBack('home');
          nav.goTo('results');
        })
      );
    };

    open();
    window.addEventListener('hashchange', open);
    return () => {
      live = false;
      window.removeEventListener('hashchange', open);
    };
  }, [nav]);

  // Strip #event= / #live= only once the board/viewer has successfully fetched
  // and mounted its live view, so an offline reload does not lose the link.
  useEffect(() => {
    if (view !== 'event' && view !== 'live') return;
    if (!eventFromHash(window.location.hash) && !liveFromHash(window.location.hash)) return;
    const loadedSelector = view === 'event' ? '.event-leaders' : '.live-viewer-banner';
    if (document.querySelector(loadedSelector)) {
      stripLocationHash();
      return;
    }
    const watch = new MutationObserver(() => {
      if (document.querySelector(loadedSelector)) {
        stripLocationHash();
        watch.disconnect();
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [view]);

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
        if (res.status === 'ok' || res.status === 'expired') {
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
        if (res.status === 'ok' || res.status === 'expired') {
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
    if (linkingEventRef.current) return linkingEventRef.current;
    const promise = (async () => {
      try {
        const res = await linkRoundToEvent(started);
        const latest = getRound(started.id) ?? started;
        const linked: Round = { ...latest, ...res.link };
        setUnsaved(!saveRound(linked));
        setRound((cur) => (cur && cur.id === linked.id ? { ...cur, ...res.link } : cur));
        setEventError(res.ok ? null : res.error);
        return linked;
      } finally {
        linkingEventRef.current = null;
      }
    })();
    linkingEventRef.current = promise;
    return promise;
  };

  const openEvent = (code: string) => {
    setEventCode(code);
    goTo('event');
  };

  /** The card's Event button: the board, or another go at getting onto it. */
  const eventFromCard = () => {
    if (!round?.event) return;
    if (round.event.code && round.live?.code) return openEvent(round.event.code);
    if (linkingEventRef.current) return;
    void linkEvent(round).then((linked) => {
      if (linked.event?.code && linked.live?.code) openEvent(linked.event.code);
    });
  };

  /** Applies what the user chose about a round that this device already had. */
  const resolve = (incomingRound: Round, resolution: Resolution) => {
    if (resolution.action === 'open-mine') {
      // Nothing is written: the copy here is already the one being opened.
      // A failed replace or fork before this choice is moot now, and its
      // banner would claim the stored round is not saved.
      const mine = getRound(incomingRound.id);
      setUnsaved(false);
      setIncoming(null);
      load(mine ?? incomingRound);
      nav.goTo('results');
      return;
    }
    // Replace and fork both write. A refusal leaves the decision on screen —
    // the arriving card is still in `incoming` — rather than dropping it and
    // pretending the phone now holds it.
    const next = resolution.action === 'replace' ? incomingRound : forkRound(incomingRound);
    if (!persistRound(next)) return;
    setIncoming(null);
    load(next);
    nav.goTo('results');
  };

  /** Applies what the user chose about a course that arrived by link. */
  const resolveCourse = (course: SavedCourse, choice: CourseChoice) => {
    if (choice === 'skip') {
      setCourseUnsaved(false);
      setIncoming(null);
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
    setIncoming(null);
  };

  // This phone's own round in the event on screen, so the board can offer the
  // way back to it rather than a second "Score my group".
  const myEventRound = useMemo(
    () =>
      view === 'event' && eventCode
        ? (listRounds().find((r) => r.event?.code === eventCode) ?? null)
        : null,
    [view, eventCode, round]
  );

  /** Applies what the user chose about a league preset that arrived by link. */
  const resolveLeaguePreset = (preset: SavedLeaguePreset, choice: LeaguePresetChoice) => {
    if (choice === 'skip') {
      setCourseUnsaved(false);
      setIncoming(null);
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
    load(null);
    nav.goTo('leagueSetup');
  };

  const resetToHome = () => {
    setIncoming(null);
    setEventError(null);
    stripLocationHash();
    setView('home');
    nav.goTo('home');
  };

  if (incoming?.state === 'league') {
    return (
      <NavContext.Provider value={nav as Navigator<string>}>
        <ErrorBoundary onResetHome={resetToHome}>
          <div className="app">
            {courseUnsaved && <NotSavedBanner what="league" />}
            <Suspense fallback={null}>
              <ArrivingLeague
                preset={incoming.preset}
                clash={incoming.clash}
                onChoose={(choice) => resolveLeaguePreset(incoming.preset, choice)}
              />
            </Suspense>
          </div>
        </ErrorBoundary>
      </NavContext.Provider>
    );
  }

  if (incoming?.state === 'course') {
    return (
      <NavContext.Provider value={nav as Navigator<string>}>
        <ErrorBoundary onResetHome={resetToHome}>
          <div className="app">
            {courseUnsaved && <NotSavedBanner what="course" />}
            <Suspense fallback={null}>
              <ArrivingCourse
                course={incoming.course}
                clash={incoming.clash}
                onChoose={(choice) => resolveCourse(incoming.course, choice)}
              />
            </Suspense>
          </div>
        </ErrorBoundary>
      </NavContext.Provider>
    );
  }

  if (incoming?.state === 'deciding') {
    return (
      <NavContext.Provider value={nav as Navigator<string>}>
        <ErrorBoundary onResetHome={resetToHome}>
          <div className="app">
            {unsaved && <NotSavedBanner />}
            <Suspense fallback={null}>
              <Arrival
                incoming={incoming.round}
                arrival={incoming.arrival}
                onResolve={(resolution) => resolve(incoming.round, resolution)}
              />
            </Suspense>
          </div>
        </ErrorBoundary>
      </NavContext.Provider>
    );
  }

  if (incoming) {
    return (
      <div className="app">
        <div className="screen arriving">
          <h1 tabIndex={-1}>{incoming.state === 'opening' ? 'Opening round…' : 'Can’t open that link'}</h1>
          {incoming.state === 'failed' && (
            <>
              <p className="arriving-note">{incoming.message}</p>
              <button
                className="btn-primary big"
                onClick={() => {
                  stripLocationHash();
                  setIncoming(null);
                }}
              >
                Go to Trunk
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const suppressUpdate =
    view === 'play' ||
    view === 'setup' ||
    view === 'leagueSetup' ||
    view === 'scrambleSetup' ||
    view === 'eventSetup';

  return (
    <NavContext.Provider value={nav as Navigator<string>}>
      <div className="app">
        {/* Mounted on web views so the service worker registers on every load;
            suppressed while scoring or setting up a round, and never mounted in native. */}
        {!isNative() && <UpdatePrompt suppressed={suppressUpdate} />}

        {unsaved && <NotSavedBanner />}

        {eventError && view === 'play' && round?.event && (
          <div className="unsaved event-unlinked" role="alert">
            <strong>Not on the event board yet.</strong> {eventError} Your scores are safe on this
            phone. Tap Event at the top to try again.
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
          onNewEvent={() => goTo('eventSetup')}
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
          onNewScramble={() => {
            setAgain(null);
            setStartTrip(false);
            setInitialTrip(null);
            load(null);
            goTo('scrambleSetup');
          }}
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
          onCancel={() => goTo('home')}
          onStart={(r) => {
            setPlayBack('home');
            load(r);
            persistRound(r);
            setSetupEvent(null);
            setSetupGame(null);
            setEventError(null);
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
          onCancel={() => goTo('home')}
          onStart={(r) => {
            setPlayBack('home');
            load(r);
            persistRound(r);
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
        />
      )}

      {view === 'eventSetup' && (
        <EventSetup
          onCancel={() => goTo('home')}
          onNext={(event) => startNew(event)}
          onOpenCode={openEvent}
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
          onJoin={(info) =>
            startNew({
              name: info.name,
              pots: info.pots,
              code: info.code,
              template: eventTemplate(info),
            })
          }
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
      </div>
    </NavContext.Provider>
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
