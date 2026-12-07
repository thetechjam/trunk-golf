import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { linkStep, type LinkInput } from './linkWait';
import { notePageWorker, oweReload, pageWorker, reloadOwed, reloading } from './reloadOwed';

/**
 * How often to ask whether there is a new build, on top of asking every time
 * the app comes back to the foreground.
 *
 * An hour, because a round is about four: long enough that a scorekeeper never
 * notices the check, short enough that somebody who leaves the app open all
 * afternoon is not a day behind by the evening.
 */
const CHECK_EVERY = 60 * 60 * 1000;

/**
 * How long a link waits on "Updating Trunk…" before the app gives up and says
 * it cannot open it, both counted from the moment the link started waiting.
 *
 * LINK_FIND is for finding a newer build at all: ten seconds is long enough
 * for the server to answer on a weak signal, and when there is nothing newer
 * the person should hear so quickly. LINK_WAIT is for everything after, a
 * build that downloads, installs and takes over: longer, because that is a
 * real download, but still an end, so a worker that never takes control
 * cannot leave the screen up for good. Only a reload ends the wait early.
 */
const LINK_FIND = 10 * 1000;
const LINK_WAIT = 30 * 1000;

/**
 * How long a tap on Update stands as the user asking for a reload. A build
 * normally takes over within a second or two of the tap, while the user is
 * still looking at the banner. One that stalls past this may take over once
 * they have gone on to New Round or a round and are typing, and a reload
 * then would lose what they typed: after the limit the takeover is treated
 * like any unasked one, and a further tap on Update reloads at once. The
 * same order as the ten seconds a link waits before it offers a way out.
 */
const TAP_STANDS = 10 * 1000;

/** A tap on Update: when, on which screen, and whether it applied a build. */
interface Tap {
  at: number;
  view: string;
  suppressed: boolean;
  idle: boolean;
  applying: boolean;
}

/**
 * True while a tap on Update still counts as asking for the reload: within
 * TAP_STANDS, on the screen it was made on, not scoring, and — for a tap
 * made on an idle screen — still idle (no sheet opened over Home since).
 */
const tapCounts = (
  tap: Tap | null,
  now: { view: string; suppressed: boolean; idle: boolean }
) =>
  !!tap &&
  Date.now() - tap.at <= TAP_STANDS &&
  !now.suppressed &&
  tap.view === now.view &&
  (!tap.idle || now.idle);

/** An applied worker being watched: see `watched` in UpdatePrompt. */
interface Watched {
  worker: ServiceWorker;
  onState: () => void;
  unasked: boolean;
  timer: number;
}

/** A worker that is still on its way: present and not failed (nor `failed`). */
const live = (w: ServiceWorker | null | undefined, failed?: ServiceWorker) =>
  w && w !== failed && w.state !== 'redundant' ? w : null;

/**
 * At most one update applied without a tap per minute, remembered across the
 * reload it causes (sessionStorage is per tab and survives a reload). This is
 * the loop guard: a build that comes back up and finds a worker still waiting
 * — or a link it still cannot read — must not reload again, and again.
 */
const AUTO_KEY = 'trunk.autoUpdateAt';
const AUTO_GAP = 60 * 1000;

/** True when an automatic update may go ahead now; nothing is spent. */
function guardOpen(): boolean {
  try {
    const at = Number(sessionStorage.getItem(AUTO_KEY));
    const now = Date.now();
    return !(at && now >= at && now - at < AUTO_GAP);
  } catch {
    // Storage that throws cannot remember the guard, and without the guard
    // nothing stops a loop. The banner is the safe answer.
    return false;
  }
}

/** True, and remembered, when an automatic update may go ahead now. */
function mayUpdateUnasked(): boolean {
  if (!guardOpen()) return false;
  try {
    sessionStorage.setItem(AUTO_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

/** What a link has learned while it waits; see linkWait.ts. */
interface Wait {
  /** This wait, and no other: an answer is taken only into the wait it was asked for. */
  id: object;
  /** The value of `linkWaiting` this belongs to: a new wait starts clean. */
  on: boolean;
  check: LinkInput['check'];
  /** The registration `check` is the answer of: another one has not answered yet. */
  checkOf: ServiceWorkerRegistration | null;
  timeout: LinkInput['timeout'];
  /** An install went redundant during this wait. */
  failed: boolean;
}
const freshWait = (on: boolean): Wait => ({
  id: {},
  on,
  check: 'pending',
  checkOf: null,
  timeout: null,
  failed: false,
});

/**
 * Why a waiting link gets no newer build. `none`: the server was asked and
 * has nothing newer, so the link is as this copy reads it. `failed`: the
 * question was never answered — the check failed or timed out, or the build
 * it found failed to install or never took over — so nothing is known about
 * the link yet.
 */
export type NoUpdate = 'none' | 'failed';

interface Props {
  /**
   * Hold the prompt back while a round is being scored.
   *
   * This is about the *reload*, not about layout — the banner reserves its own
   * space and cannot overlap a control, so it never needs suppressing to avoid
   * covering something. Applying an update mid-round costs the scorekeeper
   * their place: App.tsx mounts at view 'home' with no round, so a reload
   * always lands on Home and the round has to be resumed by hand.
   *
   * Nothing is dropped by waiting — the worker stays in `waiting` and
   * `needRefresh` stays true, so the prompt reappears the moment scoring ends.
   */
  suppressed?: boolean;
  /**
   * A reload here would cost the user nothing: Home, with no sheet or question
   * open. A waiting build is then applied without asking, because the first
   * open after a release otherwise runs the old copy — and a link from the new
   * one fails on it.
   */
  idle?: boolean;
  /**
   * A link this copy cannot read is waiting on screen, still in the address
   * bar. Look for a newer build at once and apply it, so the reload opens the
   * link; call `onNoUpdate` when there is none to be had.
   */
  linkWaiting?: boolean;
  /**
   * The screen on show, as App names it. A tap on Update is for the screen it
   * was made on: moving to another lets it go.
   */
  view?: string;
  /** No newer build is coming for `linkWaiting`, and why. Called at most once per wait. */
  onNoUpdate?: (why: NoUpdate) => void;
  /**
   * Counts up each time a link was refused because the user is busy (App's
   * BUSY_LINK), which tells them to tap Update when Trunk offers it. Each new
   * value asks for a newer build now and offers again one put off with
   * Later. Only offers: on a busy screen nothing here reloads without a tap.
   */
  checkNow?: number;
  /** Reloads the page. A prop so tests can watch it; the default is the real one. */
  reload?: () => void;
}

/**
 * Offers the new build, and applies it by itself only when nothing can be lost.
 *
 * Who may reload, and when:
 * - A new build waiting: applied without a tap on an idle Home, at most once
 *   a minute (the loop guard). Anywhere else, and when the guard says no,
 *   the banner offers it.
 * - The new build taking over: this tab reloads if it is on an idle Home, if
 *   a link is waiting, or if the user tapped Update within TAP_STANDS and is
 *   still on that screen — not scoring, and, for a tap on an idle Home, with
 *   no sheet opened since. Otherwise the reload is owed: the banner offers
 *   it, and an idle Home takes it.
 * - A link waiting on a newer build: what it does next — wait, apply the
 *   newer build, take a reload owed, or give up and why — is `linkStep` in
 *   linkWait.ts, which has the rules. This component gathers its inputs and
 *   asks again whenever one changes.
 * - Later puts the banner away and withdraws a tap; it does not cancel what
 *   is owed or waiting, which a link that needs it still takes.
 * - A build that fails to install is offered no more and gives back a guard
 *   its own unasked apply spent.
 *
 * Registration lives here (see `injectRegister: null` in vite.config.ts): this
 * component is mounted unconditionally by App, so the worker is registered on
 * every load even while the banner itself is hidden.
 */
export function UpdatePrompt({
  suppressed = false,
  idle = false,
  linkWaiting = false,
  view = '',
  onNoUpdate,
  checkNow = 0,
  reload = () => window.location.reload(),
}: Props) {
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  // The same registration again, as state, for the one effect that has to
  // wait for it: a link can be on screen before the worker has registered.
  const [known, setKnown] = useState<ServiceWorkerRegistration | null>(null);
  const [owed, setOwed] = useState(reloadOwed);
  /** The loop guard said no here, so the banner is the way to update. */
  const [refused, setRefused] = useState(false);
  /** What the link waiting now has learned; reset when a wait starts or ends. */
  const [wait, setWait] = useState(() => freshWait(linkWaiting));
  if (wait.on !== linkWaiting) setWait(freshWait(linkWaiting));
  /**
   * Counts the moments the waiting or installing build changed without the
   * plugin saying so (an install failed or was replaced), so the effects
   * that read them run again.
   */
  const [retry, setRetry] = useState(0);
  /** Registering the worker failed: nothing newer can be had on this load. */
  const [regFailed, setRegFailed] = useState(false);
  /**
   * The user tapped Update in this tab, for the build on offer, with the
   * time and the screen it was made on. One value, which the button shows
   * ("Updating…", not tappable again) and `takeOver()` judges, so the two
   * cannot disagree.
   *
   * It stands for TAP_STANDS, and only on its own screen: it is let go of
   * when that build fails, when the user taps Later, when another build is
   * offered, when the screen changes, when scoring starts and when a sheet
   * opens over an idle Home — while the screen is being drawn, before any
   * effect. `takeOver()` also checks the screen as it is at that moment, so
   * a takeover arriving between the two still finds the tap for another
   * screen and does not reload what the user has gone on to.
   */
  const [tap, setTap] = useState<Tap | null>(null);
  /** The screen as last drawn, to see it change while the screen is drawn. */
  const [drawn, setDrawn] = useState({ view, suppressed, idle, needRefresh: false });
  /**
   * The one check out now: the wait and the registration it was asked for.
   * Its answer is taken only while it is still this one, for the wait on now.
   */
  const checking = useRef<{ wait: object; of: ServiceWorkerRegistration } | null>(null);
  /** A reload, or the apply that leads to one, has been started here. */
  const started = useRef(false);
  /** `reload` has been called: the page is going, and the link with it. */
  const reloaded = useRef(false);
  /**
   * An apply this tab made without a tap finished while the user was busy,
   * so its reload is owed. The loop guard was spent on that apply; taking the
   * reload it led to is the same update, not a second one.
   */
  const ownApplyOwed = useRef(false);
  const gaveUp = useRef(false);
  const mounted = useRef(false);
  /** The last `checkNow` acted on: each value asks once. */
  const lastCheck = useRef(0);
  /**
   * This takeover has been answered; a second signal for it does nothing.
   * One takeover only: a new build offered, or a new apply, is a new one.
   */
  const answered = useRef(false);
  /**
   * The worker this tab applied, the listener waiting on its state, whether
   * the apply was unasked — one that spent the loop guard — or a tap, and the
   * timer that gives it LINK_WAIT to take over or fail.
   */
  const watched = useRef<Watched | null>(null);
  /**
   * Listen to the applied worker, and give it LINK_WAIT. A worker that stalls
   * — never `activated`, never `redundant` — must not hold everything that
   * waits on it for good: Home with a reload owed, a tap on Update, the next
   * link. The same limit a link gives a build that never takes over.
   */
  const arm = (w: Watched) => {
    w.worker.addEventListener('statechange', w.onState);
    w.timer = window.setTimeout(() => stalled(w.worker), LINK_WAIT);
  };
  const disarm = (w: Watched) => {
    w.worker.removeEventListener('statechange', w.onState);
    window.clearTimeout(w.timer);
  };
  /** Stop watching the applied worker: its takeover is answered, it failed, or it stalled. */
  const unwatch = () => {
    const w = watched.current;
    if (w) disarm(w);
    watched.current = null;
  };
  /**
   * The applied worker has had LINK_WAIT and neither took over nor failed:
   * the apply is over, and what waited on it goes ahead — a reload owed, the
   * banner, a tap. Nothing reloaded, but the guard an unasked apply spent is
   * not given back: a worker that stalls once may stall on the next load
   * too, and the guard is what stops that becoming a loop. What it paid for
   * stays this page's, as when its build takes over while the user is busy
   * (see `takeOver`): the reload owed, taken instead, is the same update.
   * That credit dies with the page, so it pays for one reload at most.
   */
  const stalled = (worker: ServiceWorker) => {
    if (!mounted.current || watched.current?.worker !== worker) return;
    const { unasked } = watched.current;
    unwatch();
    ownApplyOwed.current = ownApplyOwed.current || unasked;
    started.current = false;
    setTap(null);
    setRetry((n) => n + 1);
  };

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_swUrl, r) => {
      // Once per page load (see reloadOwed.ts): a second registration, or a
      // mount after an arrival screen, may find a newer worker here.
      notePageWorker(navigator.serviceWorker?.controller ?? r?.active ?? r?.waiting ?? r?.installing ?? null);
      registration.current = r ?? null;
      setKnown(r ?? null);
    },
    // The plugin keeps the first callback it is given, so everything that
    // answers it is read through refs.
    onNeedReload: () => takeOver(),
    onRegisterError: () => setRegFailed(true),
  });

  /**
   * The new build has taken over. The plugin's default is to reload every
   * tab that saw it waiting — so a second tab opened on Home, applying by
   * itself, would reload a first tab in the middle of a round. Each tab
   * decides for itself instead: reload if the user asked for this here, or a
   * reload costs nothing here now. Otherwise remember that one is owed.
   *
   * An apply this tab made without a tap does not count as asking: if the
   * user has left Home in the moment it took, the reload waits for them to
   * come back, like any other.
   *
   * Two signals can lead here for one takeover — the plugin's, and the
   * applied worker reaching `activated` (see `apply`) — so only the first is
   * answered, and the worker is watched no longer: Later between the two
   * must not bring the banner back for the same takeover. A link waiting is
   * the exception: any takeover reloads it (once — see `doReload`), so one
   * answered before the link came cannot hide one from another tab now.
   */
  const takeOver = () => {
    if (answered.current && !(mounted.current && latest.current.linkWaiting)) return;
    answered.current = true;
    // An unasked apply still watched counts as this tab's own, even one a
    // link stopped waiting for. A tap's never does: it spent no guard.
    const own = started.current || !!watched.current?.unasked;
    unwatch();
    const now = latest.current;
    if (mounted.current && (tapCounts(now.tap, now) || now.idle || now.linkWaiting)) {
      doReload();
      return;
    }
    // Whatever this tab applied is finished now: what is left is the reload.
    if (mounted.current) setTap(null);
    // Once earned, the credit stays until the reload: a further takeover
    // while busy does not take it back.
    ownApplyOwed.current = ownApplyOwed.current || own;
    started.current = false;
    oweReload();
    if (mounted.current) setOwed(true);
  };

  /**
   * Tells the waiting worker to take over, and watches it do so.
   *
   * The plugin only hears of a takeover through the page's controller
   * changing, and a page no worker controls — the very first visit, before
   * one was installed — never has one to change: the new build activated and
   * the page sat there, on "Updating Trunk…" until the limit, or on Home with
   * nothing said. The worker's own state reaching `activated` is the signal
   * that reaches every page.
   *
   * No waiting worker at all, while one was announced, means it is already
   * active — another tab applied it, and this page was told nothing. There is
   * nothing left to apply; the reload is all that is left of the update.
   *
   * A worker that fails to install turns `redundant` and will never take
   * over: the apply is over, and a link waiting on it is told so now rather
   * than at the limit. Either way the worker is watched no longer, so a later
   * build replacing it is not read as this apply failing.
   */
  /**
   * An apply this tab made is under way and its worker has left the waiting
   * slot to take over. Nothing is waiting, so applying again would reload at
   * once, into the old build: that worker's activation, or its failure,
   * decides instead (see `apply`).
   */
  const activating = () => !!watched.current && !live(registration.current?.waiting);

  /**
   * A worker newer than this page, in the active slot, that this tab did not
   * apply: it is taking over, or has taken over, by itself (linkWait.ts rule
   * 7). In Safari a tab opened on the very first visit is held by no worker,
   * so a newer one has nobody to wait for: it never waits, and no
   * controllerchange tells this page when it has taken over.
   *
   * Newer than the page means another worker than `pageWorker`, the one it
   * came with — noted when it registered, even if it was still installing
   * then. When the page had no worker at all to note, the first worker seen
   * active is taken for the page's own: a reload into it would be no newer.
   */
  const takingOverAlone = (r: ServiceWorkerRegistration | null) => {
    const w = r?.active;
    if (!w || w.state === 'redundant' || w === watched.current?.worker) return null;
    if (!pageWorker()) {
      notePageWorker(w);
      return null;
    }
    return w === pageWorker() ? null : w;
  };
  /**
   * A newer build installing. On the very first visit the worker installing
   * may be the page's own build, still precaching: that one is no newer.
   */
  const newerInstalling = (r: ServiceWorkerRegistration | null) => {
    const w = live(r?.installing);
    return w && w !== pageWorker() ? w : null;
  };
  /** A newer worker took over by itself: the reload into it is owed. */
  const tookOverAlone = (r: ServiceWorkerRegistration) => {
    if (takingOverAlone(r)?.state !== 'activated') return false;
    oweReload();
    return true;
  };

  /**
   * Offers again what `r` already has for this page, though put off with
   * Later: a build waiting, or a reload owed. Offers only (see `checkNow`).
   */
  const offerAgain = (r: ServiceWorkerRegistration) => {
    if (live(r.waiting)) setNeedRefresh(true);
    if (reloadOwed() || tookOverAlone(r)) setOwed(true);
  };

  const apply = (unasked: boolean) => {
    answered.current = false;
    const r = registration.current;
    // One already failed is not waiting: nothing would ever answer for it.
    const waiting = live(r?.waiting);
    if (r && !waiting) {
      doReload();
      return;
    }
    if (waiting) {
      unwatch();
      const onState = () => {
        if (waiting.state === 'activated') takeOver();
        else if (waiting.state === 'redundant') applyFailed(waiting);
        else return;
        waiting.removeEventListener('statechange', onState);
        if (watched.current?.worker === waiting) unwatch();
      };
      const w: Watched = { worker: waiting, onState, unasked, timer: 0 };
      arm(w);
      watched.current = w;
    }
    void updateServiceWorker(true);
  };

  const latest = useRef({ idle, linkWaiting, reload, onNoUpdate, view, suppressed, tap, wait: wait.id });
  useLayoutEffect(() => {
    latest.current = { idle, linkWaiting, reload, onNoUpdate, view, suppressed, tap, wait: wait.id };
  });

  // The listener and the time limit from apply() go with the prompt, and come
  // back if the prompt does: StrictMode unmounts and remounts once, after the
  // apply has already run and will not run again. A layout effect, so a
  // takeover in the commit that replaces the prompt (App swaps it for an
  // arrival screen) already finds it gone, and does not reload that screen.
  useLayoutEffect(() => {
    mounted.current = true;
    const w = watched.current;
    if (w) arm(w);
    return () => {
      mounted.current = false;
      const left = watched.current;
      if (left) disarm(left);
    };
    // arm and disarm read only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once only: the page is going, and whatever was watched with it.
  const doReload = () => {
    if (reloaded.current) return;
    unwatch();
    started.current = true;
    reloaded.current = true;
    reloading();
    latest.current.reload();
  };

  // Once per wait. Its one caller, the link effect, runs only for a waiting
  // link and never after a reload, which needs the fragment left in place.
  const giveUp = (why: NoUpdate) => {
    if (gaveUp.current) return;
    gaveUp.current = true;
    latest.current.onNoUpdate?.(why);
  };

  /**
   * The worker being waited for failed to install: nothing is coming from it.
   *
   * Nothing reloaded either, so a guard this apply spent was not used up: a
   * retry a moment later, with a better signal, may apply the next build. A
   * guard spent by an earlier reload stays: a tap spent none.
   *
   * The failed build is not offered any more (it is gone), and the next one
   * starts afresh: offered, or applied on an idle Home, as if none had
   * failed. A link waiting is asked again (see linkWait.ts).
   */
  const applyFailed = (failed?: ServiceWorker) => {
    const spent = started.current || !!watched.current?.unasked;
    started.current = false;
    setTap(null);
    if (spent) {
      try {
        sessionStorage.removeItem(AUTO_KEY);
      } catch {
        // Storage that throws never held the guard.
      }
    }
    if (!live(registration.current?.waiting, failed)) setNeedRefresh(false);
    setRefused(false);
    setWait((w) => (w.on ? { ...w, failed: true } : w));
    setRetry((n) => n + 1);
  };

  // A new build offered is a new takeover to answer.
  useEffect(() => {
    if (needRefresh) answered.current = false;
  }, [needRefresh]);

  // The user moved on from the screen the tap was made on, started scoring,
  // opened a sheet over an idle Home, or another build is on offer: the tap
  // is gone, decided here while the screen is drawn (React's pattern for
  // state that follows a prop), so no effect has to run first. A build
  // offered while the tap's own apply is under way is most likely that very
  // build, announced late: the tap stands.
  if (
    drawn.view !== view ||
    drawn.suppressed !== suppressed ||
    drawn.idle !== idle ||
    drawn.needRefresh !== needRefresh
  ) {
    const movedOn =
      drawn.view !== view ||
      drawn.suppressed !== suppressed ||
      (drawn.idle && !idle) ||
      (!drawn.needRefresh && needRefresh && !tap?.applying);
    setDrawn({ view, suppressed, idle, needRefresh });
    if (movedOn && tap) setTap(null);
  }

  // The banner says "Updating…" for as long as the tap stands.
  useEffect(() => {
    if (!tap) return;
    const t = window.setTimeout(() => setTap(null), TAP_STANDS);
    return () => window.clearTimeout(t);
  }, [tap]);

  /**
   * Ask the browser whether there is a newer build — on a timer, and whenever
   * the app comes back to the foreground.
   *
   * Without this the only moment a new version can be discovered is a page
   * load, and an installed app is resumed far more often than it is loaded:
   * iOS keeps it suspended rather than killing it, so tapping the icon returns
   * to exactly the screen that was open, with no navigation and no check. A
   * phone could sit on a build for days and be told nothing — which is exactly
   * what happened: two screenshots an hour apart, byte-identical but for the
   * clock in the status bar, on a device that had a fix waiting it never went
   * looking for.
   *
   * Visibility is the important half; the interval is for the app left open on
   * a cart all afternoon. Both are skipped offline, because a golf course is
   * where this app is used and a failed fetch there is noise, not news.
   */
  useEffect(() => {
    const check = () => {
      const r = registration.current;
      if (!r || document.visibilityState !== 'visible' || navigator.onLine === false) return;
      // A rejection here means no network or no worker yet. Neither is worth
      // saying anything about: the next check is a foreground away.
      void r.update().catch(() => {});
    };
    const timer = window.setInterval(check, CHECK_EVERY);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  /**
   * A link refused while the user is busy, with a notice telling them to tap
   * Update when Trunk offers it (`checkNow`). Make that true: a build already
   * waiting, or a reload owed, is offered again even if put off with Later,
   * and the browser is asked for a newer one now rather than at the next
   * foreground. The banner stays hidden while a round is scored and shows
   * when scoring ends. Nothing here applies or reloads: the screen is not
   * idle and no link waits, so only a tap does. Asked again when the
   * registration arrives, if the link came first.
   */
  useEffect(() => {
    if (checkNow <= lastCheck.current || !known) return;
    lastCheck.current = checkNow;
    offerAgain(known);
    if (navigator.onLine === false) return;
    known.update().then(
      () => {
        if (mounted.current && registration.current === known) offerAgain(known);
      },
      () => {}
    );
    // offerAgain reads only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkNow, known]);

  // A link waiting decides for itself, below: on its screen there is no
  // banner, no idle Home, and nothing here acts for it.
  /** A waiting build this tab would apply without a tap, right now. */
  const unasked = needRefresh && !owed && idle && !linkWaiting;
  /** A reload this tab owes and would take right now. */
  const reloadsNow = owed && idle && !linkWaiting;

  /**
   * The link was let go of (Go to Trunk) while its apply was still under way.
   * The apply is no longer that screen's to finish: let it go, so Home can
   * offer the build or apply it, and the next link is not held up behind it.
   * Its worker is still watched: if it takes over now, an idle Home reloads
   * and any other screen owes the reload. Declared before the effects below,
   * which read `started` on the same change.
   */
  useEffect(() => {
    if (!linkWaiting && !reloaded.current) started.current = false;
  }, [linkWaiting]);

  /**
   * A reload this page owes, taken on an idle Home the moment it costs
   * nothing. Later dismisses the banner, not the debt. Declared before the
   * apply below: with the new worker already in control there is nothing
   * left to apply, and doing so would spend the loop guard first.
   */
  useEffect(() => {
    // Not while a newer build this tab applied is on its way — still waiting
    // or already taking over: reloading now would land on the older one. Its
    // activation reloads Home; its failure, or its stalling past LINK_WAIT,
    // comes back here (retry).
    if (!reloadsNow || started.current || watched.current) return;
    if (ownApplyOwed.current || mayUpdateUnasked()) doReload();
    else setRefused(true);
    // retry: a failed install changes nothing the flags see, yet may leave
    // the banner to be shown again or the reload to be taken.
  }, [reloadsNow, retry]);

  /**
   * Apply a waiting build without a tap on an idle Home, where nothing can be
   * lost. When the guard says no, the banner offers it as before. Telling a
   * worker this tab already applied to go ahead again is the same apply, not
   * a new one, and spends nothing.
   */
  useEffect(() => {
    if (!unasked || started.current || activating()) return;
    const waiting = live(registration.current?.waiting);
    const again = !!waiting && watched.current?.worker === waiting && watched.current.unasked;
    if (!again && !mayUpdateUnasked()) {
      setRefused(true);
      return;
    }
    started.current = true;
    apply(true);
    // apply() reads only refs and the plugin's stable updateServiceWorker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unasked, retry]);

  /**
   * The two time limits of a link's wait (see LINK_FIND and LINK_WAIT). They
   * only say that time is up: `linkStep` decides what that means, so a
   * reload owed is still taken. Losing or finding the signal is asked about
   * at once too, as `navigator.onLine` changes without a render.
   */
  useEffect(() => {
    if (!linkWaiting) {
      gaveUp.current = false;
      return;
    }
    const passed = (timeout: 'find' | 'wait') => () =>
      setWait((w) => (w.on ? { ...w, timeout: w.timeout === 'wait' ? 'wait' : timeout } : w));
    const findBy = window.setTimeout(passed('find'), LINK_FIND);
    const endBy = window.setTimeout(passed('wait'), LINK_WAIT);
    const signal = () => setRetry((n) => n + 1);
    window.addEventListener('online', signal);
    window.addEventListener('offline', signal);
    return () => {
      window.clearTimeout(findBy);
      window.clearTimeout(endBy);
      window.removeEventListener('online', signal);
      window.removeEventListener('offline', signal);
    };
  }, [linkWaiting]);

  /**
   * Ask for the newer build as soon as the link, the registration and a
   * signal are all here, in whichever order they arrive — once per wait, so
   * losing and finding the signal again does not ask twice or forget an
   * answer — and remember the answer: a newer build on its way, nothing, or
   * no answer at all.
   *
   * A build waiting with no banner up is one the user put off with Later, or
   * one the plugin has not announced to this mount. Later was about the
   * banner; this link cannot open without the build, so it is offered again,
   * and stays offered if the user leaves the link for Home.
   */
  useEffect(() => {
    if (!linkWaiting || !known || navigator.onLine === false) return;
    const out = checking.current;
    if (out && out.wait === wait.id && out.of === known) return;
    const call = { wait: wait.id, of: known };
    checking.current = call;
    const settled = (answered: boolean) => () => {
      // Only the latest call, for the wait on now, while a link still waits
      // here (read from `latest`, current from the commit that ended it).
      const now = latest.current;
      // Nor for a registration since replaced, which may happen offline,
      // where no new check takes this one's place.
      if (
        checking.current !== call ||
        !mounted.current ||
        !now.linkWaiting ||
        now.wait !== call.wait ||
        registration.current !== call.of
      )
        return;
      const newer = live(known.waiting) || newerInstalling(known) || takingOverAlone(known);
      const check = !answered ? 'failed' : newer ? 'found' : 'none';
      if (live(known.waiting)) setNeedRefresh(true);
      if (tookOverAlone(known)) setOwed(true);
      setWait((w) => (w.id === call.wait ? { ...w, check, checkOf: known } : w));
    };
    known.update().then(settled(true), settled(false));
    // setNeedRefresh is the plugin's stable setter. retry: the signal coming
    // back (see the time limits above) is a moment to ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkWaiting, known, wait.id, retry]);

  /**
   * Watch every newer build a link could still get — the one waiting, the
   * one installing, and one taking over by itself (`takingOverAlone`),
   * whichever is there now — for the whole wait, and ask
   * `linkStep` again whenever one changes: it installs, fails, or another
   * takes its place (the effect then runs again and watches that one). A
   * worker `apply` is watching is its to answer; after the reload, nothing
   * here matters any more.
   */
  useEffect(() => {
    if (!linkWaiting || !known) return;
    const workers = [live(known.waiting), newerInstalling(known), takingOverAlone(known)].filter(
      (w) => w !== null
    );
    const onState = (e: Event) => {
      if (reloaded.current) return;
      const w = e.target as ServiceWorker;
      if (w.state === 'redundant' && watched.current?.worker !== w) {
        if (!live(known.waiting)) setNeedRefresh(false);
        setWait((s) => (s.on ? { ...s, failed: true } : s));
      }
      if (tookOverAlone(known)) setOwed(true);
      setRetry((n) => n + 1);
    };
    const onFound = () => setRetry((n) => n + 1);
    workers.forEach((w) => w.addEventListener('statechange', onState));
    // A plain object in tests; a real registration always has it.
    known.addEventListener?.('updatefound', onFound);
    return () => {
      workers.forEach((w) => w.removeEventListener('statechange', onState));
      known.removeEventListener?.('updatefound', onFound);
    };
    // setNeedRefresh is the plugin's stable setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkWaiting, known, retry, wait.check]);

  /**
   * A link waiting: ask `linkStep` what to do, and do it. Runs again on
   * anything it reads changing: the registration, the check, a time limit,
   * a build installing, failing or being offered, a failed registration.
   */
  useEffect(() => {
    if (!linkWaiting || reloaded.current) return;
    // An apply this tab has under way — this link's, or one an earlier link
    // or Home started — counts as a build waiting, though its worker may have
    // left the waiting slot to activate. It is waited for, not made again:
    // `apply` would find nothing waiting and reload at once, and would make
    // a tap's apply an unasked one.
    const applying = !!watched.current;
    // An unasked apply under way spent the guard for its reload; the reload
    // owed, taken instead when it stalls, is the same one.
    const paid = ownApplyOwed.current || !!watched.current?.unasked;
    const alone = takingOverAlone(known);
    const input: LinkInput = {
      online: navigator.onLine !== false,
      serviceWorkers: 'serviceWorker' in navigator,
      registration: regFailed ? 'failed' : known ? 'known' : 'pending',
      // An answer from a registration since replaced does not count.
      check: wait.checkOf === known ? wait.check : 'pending',
      waiting: applying || !!live(known?.waiting),
      installing: !!newerInstalling(known),
      activating: !!alone && alone.state !== 'activated',
      owed: reloadOwed() || (!!known && tookOverAlone(known)),
      timeout: wait.timeout,
      failed: wait.failed,
      mayApply: applying || guardOpen(),
      mayReload: paid || guardOpen(),
    };
    // Spend the guard the step was allowed; storage that will not keep it
    // is a refusal after all, and stays one when linkStep is asked again.
    let asked = input;
    let step = linkStep(asked);
    if (step === 'applyNewer' && !applying && !mayUpdateUnasked()) {
      asked = { ...asked, mayApply: false };
      step = linkStep(asked);
    }
    if (step === 'reloadOwed' && !paid && !mayUpdateUnasked()) {
      asked = { ...asked, mayReload: false };
      step = linkStep(asked);
    }
    if (step === 'wait') return;
    if (step === 'applyNewer') {
      if (applying) return;
      started.current = true;
      apply(true);
    } else if (step === 'reloadOwed') {
      doReload();
    } else {
      giveUp(step.giveUp);
    }
    // apply, doReload and giveUp read only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkWaiting, known, regFailed, wait, needRefresh, owed, retry]);

  // Hidden while the app is about to update by itself, so it does not flash up
  // on Home for the moment that takes; back if the loop guard stops it.
  const offered =
    (needRefresh || owed) && !suppressed && !linkWaiting && !((unasked || reloadsNow) && !refused);

  // The live region is mounted from the first render and only its *contents*
  // are toggled. A region inserted into the DOM in the same mutation as its
  // text is frequently missed by screen readers. role="status" already implies
  // aria-live="polite", so that attribute is not repeated here.
  return (
    <div className="update-live" role="status">
      {offered && (
        <div className="update-banner">
          <span className="update-msg">A new version of Trunk is ready.</span>
          <button
            type="button"
            className="update-btn"
            // Tells the waiting worker to take over; onNeedReload above then
            // reloads, because this tab asked. When the new worker is already
            // in control there is no waiting worker left to tell, so reload —
            // unless a newer build is waiting behind the reload owed: that
            // one is applied, so the reload lands on the newest.
            onClick={() => {
              // A click's update is drawn before the event ends, so the tap
              // reaches `latest` before any takeover can come.
              // An apply already taking over: the tap waits for it.
              const under = activating();
              const reloads = owed && !live(registration.current?.waiting) && !under;
              setTap({ at: Date.now(), view, suppressed, idle, applying: !reloads });
              if (under) return;
              if (reloads) doReload();
              else apply(false);
            }}
            disabled={!!tap}
          >
            {tap ? 'Updating…' : 'Update'}
          </button>
          <button
            type="button"
            className="update-later"
            // Dismisses this prompt only. The worker stays waiting, so the next
            // load offers it again — declining can't strand anyone on an old build.
            // A tap on Update before this is withdrawn, and the next takeover
            // is a new one to answer.
            onClick={() => {
              setTap(null);
              answered.current = false;
              setNeedRefresh(false);
              setOwed(false);
            }}
          >
            Later
          </button>
        </div>
      )}
    </div>
  );
}
