import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { oweReload, reloadOwed, reloading } from './reloadOwed';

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

/** A tap on Update: when, and on which screen. */
interface Tap {
  at: number;
  view: string;
  suppressed: boolean;
  idle: boolean;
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

/** True, and remembered, when an automatic update may go ahead now. */
function mayUpdateUnasked(): boolean {
  try {
    const at = Number(sessionStorage.getItem(AUTO_KEY));
    const now = Date.now();
    if (at && now >= at && now - at < AUTO_GAP) return false;
    sessionStorage.setItem(AUTO_KEY, String(now));
    return true;
  } catch {
    // Storage that throws cannot remember the guard, and without the guard
    // nothing stops a loop. The banner is the safe answer.
    return false;
  }
}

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
  /** Reloads the page. A prop so tests can watch it; the default is the real one. */
  reload?: () => void;
}

/**
 * Offers the new build, and applies it by itself only when nothing can be lost.
 *
 * Who may reload, and when:
 * - A new build waiting: applied without a tap on an idle Home, or for a link
 *   waiting on it once the check has found it, at most once a minute (the
 *   loop guard). Anywhere else, and when the guard says no, the banner offers
 *   it.
 * - The new build taking over: this tab reloads if it is on an idle Home, if
 *   a link is waiting, or if the user tapped Update within TAP_STANDS and is
 *   still on that screen — not scoring, and, for a tap on an idle Home, with
 *   no sheet opened since. Otherwise the reload is owed: the banner offers
 *   it, and an idle Home or a waiting link takes it.
 * - A link and a reload owed: the link holds the reload back while a newer
 *   build is waiting or installing, or the registration has not answered,
 *   and applies the newer build instead. It is never left with neither: when
 *   the newer build fails or turns out not to be there, when there is no
 *   signal, or when the worker cannot be registered, it takes the owed
 *   reload. It gives up ("could not check", "damaged", "connect") only when
 *   it can have neither a newer build nor a reload owed.
 * - Later puts the banner away and withdraws a tap; it does not cancel what
 *   is owed or waiting, which a link that needs it still takes.
 * - A build that fails to install is offered no more and gives back a guard
 *   its own unasked apply spent. A build waiting behind it is tried at once;
 *   with none, and no reload owed, a waiting link ends as "could not check".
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
  reload = () => window.location.reload(),
}: Props) {
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  // The same registration again, as state, for the one effect that has to
  // wait for it: a link can be on screen before the worker has registered.
  const [known, setKnown] = useState<ServiceWorkerRegistration | null>(null);
  const [owed, setOwed] = useState(reloadOwed);
  /** The loop guard said no here, so the banner is the way to update. */
  const [refused, setRefused] = useState(false);
  /** `update()` settled with a newer worker on its way, for `linkWaiting`. */
  const [found, setFound] = useState(false);
  /**
   * Counts the moments the waiting or installing build changed without the
   * plugin saying so (an install failed, or the check found it gone), so the
   * effects that read them run again.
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
  /**
   * This takeover has been answered; a second signal for it does nothing.
   * One takeover only: a new build offered, or a new apply, is a new one.
   */
  const answered = useRef(false);
  /**
   * The worker this tab applied, the listener waiting on its state, and
   * whether the apply was unasked — one that spent the loop guard — or a tap.
   */
  const watched = useRef<{ worker: ServiceWorker; onState: () => void; unasked: boolean } | null>(
    null
  );
  /** Stop watching the applied worker: its takeover is answered, or it failed. */
  const unwatch = () => {
    const w = watched.current;
    w?.worker.removeEventListener('statechange', w.onState);
    watched.current = null;
  };

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW: (_swUrl, r) => {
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
   * must not bring the banner back for the same takeover.
   */
  const takeOver = () => {
    if (answered.current) return;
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
    ownApplyOwed.current = own;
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
  const apply = (unasked: boolean) => {
    answered.current = false;
    const r = registration.current;
    const waiting = r?.waiting;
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
        if (watched.current?.worker === waiting) watched.current = null;
      };
      waiting.addEventListener('statechange', onState);
      watched.current = { worker: waiting, onState, unasked };
    }
    void updateServiceWorker(true);
  };

  const latest = useRef({ idle, linkWaiting, reload, onNoUpdate, needRefresh, found, view, suppressed, tap });
  useLayoutEffect(() => {
    latest.current = { idle, linkWaiting, reload, onNoUpdate, needRefresh, found, view, suppressed, tap };
  });

  // The listener from apply() goes with the prompt, and comes back if the
  // prompt does: StrictMode unmounts and remounts once, after the apply has
  // already run and will not run again.
  useEffect(() => {
    mounted.current = true;
    const w = watched.current;
    w?.worker.addEventListener('statechange', w.onState);
    return () => {
      mounted.current = false;
      const left = watched.current;
      left?.worker.removeEventListener('statechange', left.onState);
    };
  }, []);

  const doReload = () => {
    started.current = true;
    reloaded.current = true;
    reloading();
    latest.current.reload();
  };

  // Once the page is reloading the fragment must stay where it is, so the
  // build that loads next can open it. Only a waiting link is given up on:
  // anywhere else there is nobody to tell, and the next link starts clean.
  const giveUp = (why: NoUpdate) => {
    if (gaveUp.current || reloaded.current || !latest.current.linkWaiting) return;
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
   * failed. A build already waiting behind it is tried at once.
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
    const r = registration.current;
    const next = live(r?.waiting, failed);
    if (!next) setNeedRefresh(false);
    setRefused(false);
    setRetry((n) => n + 1);
    // A link is given up on only when it can have nothing now: not a build
    // waiting behind the failed one (the retry applies it), not a reload
    // owed (the next render takes it, held no longer), and not another build
    // still installing (the link's own limit ends that wait).
    if (next || reloadOwed() || live(r?.installing, failed)) return;
    giveUp('failed');
  };

  // A new build offered is a new takeover to answer.
  useEffect(() => {
    if (needRefresh) answered.current = false;
  }, [needRefresh]);

  // The user moved on from the screen the tap was made on, started scoring,
  // opened a sheet over an idle Home, or another build is on offer: the tap
  // is gone, decided here while the screen is drawn (React's pattern for
  // state that follows a prop), so no effect has to run first.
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
      (!drawn.needRefresh && needRefresh);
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
   * A reload this page owes. Later dismisses the banner, not the debt: a link
   * that cannot open without the reload is a new reason to take it, and a
   * link waits only where nothing can be lost. But not while a newer build is
   * waiting or installing, or before the registration has said which: that
   * reload would bring up the build the debt is for, which may not read the
   * link either, and would spend the loop guard the newer one needs. The link
   * applies the newer build instead — one reload, into the newest — and the
   * link's own time limits still end a wait that learns nothing.
   */
  // With no signal, or no worker registered, nothing newer can arrive; the
  // owed reload needs neither, since its build is already active.
  const holdOwed =
    linkWaiting &&
    navigator.onLine !== false &&
    !regFailed &&
    (known ? !!(live(known.waiting) || live(known.installing)) : 'serviceWorker' in navigator);
  const owing = (owed || (linkWaiting && reloadOwed())) && !holdOwed;
  /** A waiting build this tab would apply without a tap, right now. */
  const unasked = needRefresh && !owing && (idle || (linkWaiting && found));
  /** A reload this tab owes and would take right now. */
  const reloadsNow = owing && (idle || linkWaiting);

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
   * A reload this page owes, taken the moment it costs nothing. Declared
   * before the apply below: with the new worker already in control there is
   * nothing left to apply, and doing so would spend the loop guard first.
   */
  useEffect(() => {
    if (!reloadsNow || started.current) return;
    if (ownApplyOwed.current || mayUpdateUnasked()) doReload();
    else if (linkWaiting) giveUp('none');
    else setRefused(true);
    // retry: a failed install changes nothing the flags see, yet may leave
    // the banner to be shown again or the reload to be taken.
  }, [reloadsNow, linkWaiting, retry]);

  /**
   * Apply a waiting build without a tap, when nothing can be lost: on an idle
   * Home, or for a link that needs it once `update()` has found it. When the
   * guard says no, an idle Home shows the banner as before, and a waiting link
   * is told there is nothing coming. Telling a worker this tab already applied
   * to go ahead again is the same apply, not a new one, and spends nothing.
   */
  useEffect(() => {
    if (!unasked || started.current) return;
    const waiting = registration.current?.waiting;
    const again = !!waiting && watched.current?.worker === waiting && watched.current.unasked;
    if (!again && !mayUpdateUnasked()) {
      if (linkWaiting) giveUp('none');
      else setRefused(true);
      return;
    }
    started.current = true;
    apply(true);
    // apply() reads only refs and the plugin's stable updateServiceWorker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unasked, linkWaiting, retry]);

  /**
   * A link waiting on a newer build: no hope offline or without service
   * workers, none if nothing newer has turned up by LINK_FIND, and no waiting
   * past LINK_WAIT whatever is happening. Each wait starts clean, so a second
   * unreadable link gets its own answer.
   *
   * Without service workers this page is the server's newest, so there is
   * nothing newer to ask for. The two limits are a check that never answered
   * and a build that never arrived: neither says anything about the link.
   */
  useEffect(() => {
    if (!linkWaiting) {
      gaveUp.current = false;
      return;
    }
    if (navigator.onLine === false) {
      giveUp('failed');
      return;
    }
    if (!('serviceWorker' in navigator)) {
      giveUp('none');
      return;
    }
    const findBy = window.setTimeout(() => {
      if (!latest.current.found && !latest.current.needRefresh) giveUp('failed');
    }, LINK_FIND);
    const endBy = window.setTimeout(() => giveUp('failed'), LINK_WAIT);
    return () => {
      window.clearTimeout(findBy);
      window.clearTimeout(endBy);
    };
  }, [linkWaiting]);

  /**
   * Ask for the newer build as soon as both the link and the registration are
   * here, in whichever order they arrive. A worker installing or already
   * waiting means one is coming, and the apply above takes it from there;
   * nothing means the link will not open on this phone today. A failed check
   * still finds a build that already arrived, but finding nothing after one
   * means only that nobody knows.
   *
   * A build waiting with no banner up is one the user put off with Later, or
   * one the plugin has not announced to this mount. Later was about the
   * banner; this link cannot open without the build, so it is offered again,
   * and the apply above takes it. A build still installing
   * is watched, so one that fails to install ends the wait at once.
   */
  useEffect(() => {
    if (!linkWaiting || !known || navigator.onLine === false) return;
    let current = true;
    let installing: ServiceWorker | null = null;
    const onInstalling = () => {
      if (installing?.state === 'redundant') applyFailed(installing);
    };
    const settled = (checked: boolean) => () => {
      if (!current) return;
      if (!(latest.current.needRefresh || live(known.waiting) || live(known.installing))) {
        // Nothing newer — but a reload owed may still open the link. It was
        // held for what was waiting or installing at the last render, which
        // has gone since without a render: draw again, and take it.
        if (reloadOwed()) setRetry((n) => n + 1);
        else giveUp(checked ? 'none' : 'failed');
        return;
      }
      if (known.waiting && !latest.current.needRefresh) setNeedRefresh(true);
      if (!known.waiting && known.installing) {
        installing = known.installing;
        installing.addEventListener('statechange', onInstalling);
      }
      setFound(true);
    };
    known.update().then(settled(true), settled(false));
    return () => {
      current = false;
      installing?.removeEventListener('statechange', onInstalling);
      setFound(false);
    };
    // applyFailed and setNeedRefresh read only refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkWaiting, known]);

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
              setTap({ at: Date.now(), view, suppressed, idle });
              if (owed && !registration.current?.waiting) doReload();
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
