import { createContext, useContext } from 'react';

/**
 * Screen navigation over the browser history stack.
 *
 * Trunk is one page with no router, but it is installed as a PWA, so the
 * hardware back gesture has to mean "previous screen" and not "quit the app
 * mid-round". That takes a real history entry per screen, and a count of how
 * many entries the app has pushed so going Home can collapse exactly those and
 * no more.
 *
 * This lives outside the component because it is the most subtle code in the
 * app and a component cannot be asked the questions that matter: does a
 * double-tap issue one jump or two, while the first traversal is still in
 * flight? A DOM test environment answers that wrongly — happy-dom dispatches
 * popstate synchronously inside `go()`, so the race simply cannot occur there,
 * and a test written against it passes whether the guard exists or not. With
 * the logic here, `navigation.test.ts` drives a history double that models the
 * real thing: traversal is asynchronous, and a second tap can land first.
 *
 * What a browser does with a traversal still queued when the page navigates
 * (a link followed in the tab, a pushState) is not the same everywhere.
 * Chromium keeps it and lands where it was aimed, under the new entry; the
 * HTML standard's older wording, and other engines, may drop it. And a
 * traversal past the first entry, or one lost to the back/forward cache,
 * fires nothing at all. So no jump is trusted to land: each is aimed at a
 * depth, recognised by it if it does land, and given up on after a bounded
 * wait if it does not.
 */

export interface HistoryLike {
  go(delta: number): void;
  pushState(state: unknown, unused: string): void;
  replaceState(state: unknown, unused: string): void;
  /** The state of the entry the page is on now. */
  readonly state: unknown;
}

/** What each history entry carries, so a pop can restore the screen exactly. */
export interface NavEntry {
  view: string;
  depth: number;
  /**
   * An entry the browser pushed for a link followed in this tab, the nth such
   * above the screen's own entry (see `stay`). Absent on every other entry.
   */
  links?: number;
  /** Set on a synthetic entry pushed for an open modal `<Sheet>`. */
  sheet?: number;
}

export interface NavigatorOptions<V extends string> {
  history: HistoryLike;
  /** The view to fall back to for an entry this build doesn't recognise. */
  home: V;
  isView: (v: unknown) => v is V;
  /** Called whenever the visible screen should change. */
  onView: (view: V) => void;
  /**
   * Runs `fn` after `ms`, returning a cancel. The wait on a jump that may
   * never land; a test passes its own clock.
   */
  after?: (ms: number, fn: () => void) => () => void;
}

export interface Navigator<V extends string> {
  /** Seeds the bottom entry so it carries a view. Call once, on mount. */
  start(): void;
  goTo(view: V): void;
  /**
   * Shows `view` in place of the current entry rather than on top of it, so
   * Back from there goes where Back from the current screen would have gone.
   * For transitions that are a step along the same path, not a new place:
   * Setup becoming the round it started, a round becoming its results.
   */
  replace(view: V): void;
  /**
   * Feed it `event.state` from a popstate listener. True when the pop is the
   * user's own Back or Forward; false when it is a jump this navigator made.
   */
  handlePop(state: unknown): boolean;
  /**
   * The browser pushed an entry of its own and popped to it, with no state:
   * a fragment navigation. Not a Back, so the screen stays and the entry
   * becomes the screen's, one deeper. `link`: the fragment is a link Trunk
   * acts on, and the entry is marked as the link's, to go when the link does
   * (`dropLinks`, or a step to another screen, which takes its place). An
   * anchor is a plain entry, which Back undoes as a browser would — unless it
   * is above a link's, when it is the link's too.
   */
  stay(link: boolean): void;
  /**
   * The link is done with and left the screen as it was (turned down, or
   * failed): collapse the entries it pushed, in one jump, so the next Back
   * leaves the screen. Nothing on a cold launch, which pushed none.
   */
  dropLinks(): void;
  /**
   * A jump this navigator made is on its way and nothing has come between,
   * so the next popstate is its landing rather than the user's Back.
   */
  jumping(): boolean;
  /**
   * A jump may have been lost without a popstate: the page came back from the
   * back/forward cache. Gives it up now rather than after the wait.
   */
  resync(): void;
  /** Registers an open `<Sheet>` on top of the current entry; returns its sheet id. */
  pushSheet(onClose: () => void): number;
  /** Pops an open `<Sheet>` entry if it wasn't already dismissed by popstate. */
  popSheet(id: number): void;
  /** For tests: where the navigator thinks it is. */
  peek(): { view: V; depth: number; links: number; jump: boolean; held: number };
}

/**
 * How long a jump is waited on before it is taken never to land. A
 * same-document traversal lands in a frame or two; this only bounds the
 * cases where it never does.
 */
const LANDING_WAIT = 1000;

const defaultAfter = (ms: number, fn: () => void) => {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
};

interface Jump {
  kind: 'home' | 'drop';
  /** The depth of the entry it is aimed at. */
  target: number;
  /**
   * False once the page has navigated meanwhile (a link followed in the tab):
   * whether the jump will still land is then up to the browser.
   */
  sure: boolean;
}

export function createNavigator<V extends string>({
  history,
  home,
  isView,
  onView,
  after = defaultAfter,
}: NavigatorOptions<V>): Navigator<V> {
  // Mirrors the visible view synchronously. React state is batched, so a rapid
  // repeat call in the same tick would still see the pre-update value if the
  // guard below read the component's state — this cannot lag.
  let view: V = home;
  // How many entries have been pushed above the seeded bottom entry (home,
  // depth 0). Every pushed entry carries its own depth, so a pop can resync
  // exactly — including when goTo(home) collapses several entries in a single
  // go() jump, which fires exactly one popstate landing directly on the target
  // rather than one per skipped entry. A blind decrement would undercount.
  let depth = 0;
  // Entries above the screen's own that the browser pushed for links followed
  // in this tab (see stay). Only ever on top of the stack.
  let links = 0;
  // A go() issued and its popstate not yet seen. While one is on its way,
  // steps are held in order and taken once it lands: taken at once, they
  // would be written over an entry the jump then leaves. And a second
  // collapse is not issued on top of the first: a rapid double-tap on an exit
  // control would otherwise overshoot the app's own stack and, in an
  // installed PWA, leave the app entirely.
  let jump: Jump | null = null;
  let cancelWait: (() => void) | null = null;
  let held: (() => void)[] = [];

  const read = (state: unknown) => {
    const entry = state as Partial<NavEntry> | null;
    return {
      view: isView(entry?.view) ? entry.view : home,
      depth: typeof entry?.depth === 'number' && entry.depth > 0 ? Math.floor(entry.depth) : 0,
      links: typeof entry?.links === 'number' && entry.links > 0 ? Math.floor(entry.links) : 0,
    };
  };

  const write = (push: boolean) => {
    const entry: NavEntry = links > 0 ? { view, depth, links } : { view, depth };
    if (push) emitPush(entry);
    else emitReplace(entry);
  };

  const endJump = () => {
    cancelWait?.();
    cancelWait = null;
    jump = null;
  };

  /** Takes the held steps in order, until one of them starts a jump. */
  const flush = () => {
    while (held.length > 0 && !jump) held.shift()!();
  };

  /** A jump that never landed: put things right where the page really is. */
  const giveUp = () => {
    const lost = jump;
    endJump();
    if (!lost) return;
    const here = read(history.state);
    view = here.view;
    depth = here.depth;
    links = here.links;
    if (lost.sure && lost.kind === 'home') {
      // Asked for Home and did not move: most likely the entries under this
      // one were never there to go back over. This is the bottom now.
      view = home;
      depth = 0;
      links = 0;
      write(false);
    } else if (lost.sure) {
      // The link's entries could not be left: they are the screen's now.
      links = 0;
      write(false);
    }
    // Not sure: the page navigated and the browser dropped the jump. The
    // entry is the one stay() wrote, and right as it is.
    onView(view);
    flush();
  };

  const leap = (kind: Jump['kind'], n: number, target = depth - n) => {
    endJump();
    jump = { kind, target, sure: true };
    cancelWait = after(LANDING_WAIT, giveUp);
    emitGo(-n);
  };

  const hold = (step: () => void) => {
    held.push(step);
  };

  type DeferredHistoryOp =
    | { kind: 'push'; entry: NavEntry }
    | { kind: 'replace'; entry: NavEntry }
    | { kind: 'go'; delta: number };

  let nextSheetId = 1;
  let activeSheet: { id: number; onClose: () => void } | null = null;
  let pendingSheetPop: number | null = null;
  // True while flushSheetPop()'s history.go(-1) is in flight and its popstate
  // has not landed yet. Navigation mutations arriving in that window (such as
  // tapping a button on the underlying screen during a sheet's 200ms exit
  // slide) are queued and flushed once the sheet pop settles so the stale
  // popstate can never bounce the user back or collide with pushState/replaceState.
  let sheetPopPending = false;
  let deferredHistoryOps: DeferredHistoryOp[] = [];

  const emitPush = (entry: NavEntry) => {
    if (sheetPopPending) {
      deferredHistoryOps.push({ kind: 'push', entry });
    } else {
      history.pushState(entry, '');
    }
  };

  const emitReplace = (entry: NavEntry) => {
    if (sheetPopPending) {
      const last = deferredHistoryOps[deferredHistoryOps.length - 1];
      if (last && (last.kind === 'push' || last.kind === 'replace')) {
        last.entry = entry;
      } else {
        deferredHistoryOps.push({ kind: 'replace', entry });
      }
    } else {
      history.replaceState(entry, '');
    }
  };

  const emitGo = (delta: number) => {
    if (sheetPopPending) {
      deferredHistoryOps.push({ kind: 'go', delta });
    } else {
      history.go(delta);
    }
  };

  const flushSheetPop = () => {
    if (pendingSheetPop === null) return;
    const id = pendingSheetPop;
    pendingSheetPop = null;
    if (activeSheet?.id === id) {
      activeSheet = null;
      if (sheetPopPending) {
        const last = deferredHistoryOps[deferredHistoryOps.length - 1];
        if (last?.kind === 'push' && last.entry.sheet === id) {
          deferredHistoryOps.pop();
        } else {
          deferredHistoryOps.push({ kind: 'go', delta: -1 });
        }
        return;
      }
      const st = history.state as Partial<NavEntry> | null;
      if (st?.sheet === id) {
        sheetPopPending = true;
        history.go(-1);
      }
    }
  };

  const start = () => {
    endJump();
    held = [];
    view = home;
    depth = 0;
    links = 0;
    activeSheet = null;
    pendingSheetPop = null;
    sheetPopPending = false;
    deferredHistoryOps = [];
    history.replaceState({ view: home, depth: 0 } satisfies NavEntry, '');
  };

  const handlePop = (state: unknown) => {
    if (sheetPopPending) {
      sheetPopPending = false;
      if (deferredHistoryOps.length > 0) {
        const ops = deferredHistoryOps;
        deferredHistoryOps = [];
        for (const op of ops) {
          if (op.kind === 'push') history.pushState(op.entry, '');
          else if (op.kind === 'replace') history.replaceState(op.entry, '');
          else history.go(op.delta);
        }
        return false;
      }
      const here = read(state);
      view = here.view;
      depth = here.depth;
      links = here.links;
      onView(view);
      flush();
      return false;
    }

    const rawEntry = state as Partial<NavEntry> | null;
    const entrySheet = typeof rawEntry?.sheet === 'number' ? rawEntry.sheet : undefined;
    const here = read(state);
    const ownJumpLanding = jump !== null && (jump.sure || here.depth === jump.target);
    if (activeSheet && !ownJumpLanding && entrySheet !== activeSheet.id) {
      const sheet = activeSheet;
      activeSheet = null;
      pendingSheetPop = null;
      sheet.onClose();
      if (here.view === view && here.depth === depth && !jump) {
        links = here.links;
        flush();
        return true;
      }
    }

    // A popstate onto the entry the navigator is on, as it wrote it: no move
    // at all (a browser firing a link's popstate after its hashchange,
    // which marked the entry already).
    // A jump on its way is aimed lower, so this is not its landing either —
    // even when the link's entry has been let go of since (`dropLinks` run
    // straight from the hashchange that marked it, before this popstate),
    // which leaves the entry marked as a link's and the navigator not.
    if (
      here.view === view &&
      here.depth === depth &&
      (here.links === links || (jump !== null && jump.target < depth)) &&
      state !== null
    )
      return false;
    let user = true;
    // The links followed while an unsure jump was on its way, to be put back
    // above where it lands.
    let keep = 0;
    if (jump) {
      if (jump.sure || here.depth === jump.target) {
        user = false;
        if (!jump.sure) keep = links;
      }
      // Otherwise the user's own traversal, which means the browser dropped
      // the jump when the page navigated.
      endJump();
    }
    // Steps asked for before the user went Back or Forward were for the
    // screen they have just left.
    if (user) held = [];
    view = here.view;
    depth = here.depth;
    links = 0;
    onView(view);
    if (keep > 0) {
      // Chromium's way: the jump landed under the link that came meanwhile,
      // which is still on screen. Its entry goes back on top, so the next
      // Back closes it and leaves this screen as it is.
      depth += 1;
      links = 1;
      write(true);
    } else {
      // Landed on an entry a link left behind (Back from a second link, or
      // from the screen a link opened): on down to the screen's own.
      const under = Math.min(here.links, here.depth);
      if (under > 0) {
        leap('drop', under);
        return user;
      }
    }
    flush();
    return user;
  };

  const stay = (link: boolean) => {
    if (jump) {
      // A jump on its way when the page navigated. It may still land, under
      // this entry, or the browser may have dropped it; either is recognised
      // when it happens (handlePop), or the wait runs out (giveUp). Until
      // then steps stay held. If it was dropped, the link entries it was
      // leaving are still under this one, marked, and Back onto them goes on
      // down as from any link's.
      jump.sure = false;
    }
    depth += 1;
    // Anything above a link's entry goes with it.
    if (link || links > 0) links += 1;
    write(false);
  };

  const dropLinks = () => {
    if (jump) return hold(dropLinks);
    if (links === 0) return;
    const n = Math.min(links, depth);
    links = 0;
    if (n === 0) return write(false);
    leap('drop', n);
  };

  const goTo = (next: V) => {
    if (jump) {
      // The repeat tap on an exit control: one collapse, not two.
      if (next === home && jump.kind === 'home' && jump.sure) return;
      return hold(() => goTo(next));
    }
    // Guard against a double-push (or double-pop) on a repeated transition to
    // the same view — a fast double-tap firing the handler twice. A link
    // accepted onto the screen already showing leaves it as it was.
    if (next === view && !(next === home && activeSheet)) return dropLinks();

    // A link accepted onto another screen: that screen takes the link's
    // entry, rather than stacking on it. The screen under the link keeps its
    // own entry, so Back from the new screen, or from what replaces it (a
    // round started from it), lands there — New Round, say, as it was left —
    // not where Back from that screen would have gone.
    if (links > 0 && next !== home) {
      activeSheet = null;
      pendingSheetPop = null;
      links = 0;
      view = next;
      onView(next);
      write(false);
      return;
    }

    if (next === home) {
      const total = depth + (activeSheet ? 1 : 0);
      activeSheet = null;
      pendingSheetPop = null;
      if (total > 0) {
        // Deliberately not setting the view here: let the pop handler land us
        // on the seeded bottom entry and change the screen from there. Setting
        // it directly leaves the view and history.state disagreeing, which is
        // exactly what let a stale entry be resurrected by the back button.
        links = 0;
        leap('home', total, 0);
      } else {
        // Nothing pushed above us, or the state was corrupted — already home.
        // Resync directly so nothing is left stale.
        view = home;
        links = 0;
        write(false);
        onView(home);
      }
      return;
    }

    if (activeSheet) {
      // Navigating away while a sheet is open (e.g. Walkthrough -> Setup):
      // replace the sheet's entry with the new screen rather than stacking or
      // issuing an async history.back() that would race with pushState.
      activeSheet = null;
      pendingSheetPop = null;
      links = 0;
      view = next;
      depth += 1;
      onView(next);
      write(false);
      return;
    }

    view = next;
    depth += 1;
    onView(next);
    write(true);
  };

  const replace = (next: V) => {
    if (jump) return hold(() => replace(next));
    if (next === view) return;
    // Home is the seeded bottom entry; replacing the current one with it
    // would leave the real bottom underneath. Collapse instead. And the
    // bottom entry is Home's: another screen goes on top of it.
    if (next === home || (depth === 0 && !activeSheet)) return goTo(next);
    if (activeSheet) {
      // Replacing while a sheet is open reuses the sheet's extra history entry
      // above `depth`, so advance depth to track all entries above home.
      depth += 1;
    }
    activeSheet = null;
    pendingSheetPop = null;
    links = 0;
    view = next;
    onView(next);
    write(false);
  };

  const pushSheet = (onClose: () => void): number => {
    const id = nextSheetId++;
    if (pendingSheetPop !== null && activeSheet?.id === pendingSheetPop) {
      // Sheet-to-sheet swap in the same commit (e.g. Walkthrough -> How to Play):
      // reuse the existing sheet history entry instead of popping and pushing.
      pendingSheetPop = null;
      activeSheet = { id, onClose };
      emitReplace({ view, depth, sheet: id } satisfies NavEntry);
      return id;
    }
    if (jump) {
      activeSheet = { id, onClose };
      hold(() => {
        if (activeSheet?.id === id) emitPush({ view, depth, sheet: id } satisfies NavEntry);
      });
      return id;
    }
    activeSheet = { id, onClose };
    emitPush({ view, depth, sheet: id } satisfies NavEntry);
    return id;
  };

  const popSheet = (id: number) => {
    if (activeSheet?.id !== id || pendingSheetPop === id) return;
    pendingSheetPop = id;
    queueMicrotask(flushSheetPop);
  };

  const jumping = () => jump !== null && jump.sure;

  const resync = () => {
    if (jump) giveUp();
  };

  const peek = () => ({ view, depth, links, jump: jump !== null, held: held.length });

  return { start, goTo, replace, handlePop, stay, dropLinks, jumping, resync, pushSheet, popSheet, peek };
}

export const NavContext = createContext<Navigator<string> | null>(null);

export function useNav(): Navigator<string> | null {
  return useContext(NavContext);
}

/**
 * Tells a link followed in this tab from a fragment a traversal brings back.
 *
 * A link followed with Trunk open is a fragment navigation: the browser
 * pushes an entry with no state, fires popstate for it, and then hashchange
 * — in that order where it has been seen, but nothing here depends on it.
 * The entry is marked as the link's (`stay`) by whichever of the two comes
 * first, and only once: an entry the navigator has not marked has no state.
 * A Back or Forward onto an entry that still carries a fragment (a link put
 * back to wait on a newer build, one this copy could not read) fires
 * hashchange too, onto an entry that has a state; that one is not a link
 * arriving.
 */
export interface FragmentWatch {
  /**
   * A popstate with no state while the address bar has a fragment. `entry`:
   * `history.state` now, which is no longer null if hashchange came first.
   */
  pop(hash: string, entry: unknown): void;
  /**
   * A hashchange to `hash` (from the event, not the address bar, which a
   * jump may have moved on since). True: a link arrived, open it.
   */
  change(hash: string, now: { hash: string; entry: unknown }): boolean;
}

export function createFragmentWatch(
  nav: Pick<Navigator<string>, 'stay' | 'jumping'>,
  isLink: (hash: string) => boolean
): FragmentWatch {
  // Fragments whose entry the popstate marked, waiting on their hashchange.
  let marked: string[] = [];
  return {
    pop(hash, entry) {
      if (entry !== null) return;
      nav.stay(isLink(hash));
      marked = [...marked.slice(-15), hash];
    },
    change(hash, now) {
      if (!hash) return false;
      if (now.entry === null && now.hash === hash) {
        // Before its popstate, or with none: marked here.
        nav.stay(isLink(hash));
        return true;
      }
      const at = marked.indexOf(hash);
      if (at < 0) return false;
      marked.splice(at, 1);
      return !nav.jumping();
    },
  };
}

const watches = new WeakMap<object, FragmentWatch>();

/** The one fragment watch for `nav`, so the popstate and hashchange listeners share it. */
export function fragmentWatch(
  nav: Pick<Navigator<string>, 'stay' | 'jumping'>,
  isLink: (hash: string) => boolean
): FragmentWatch {
  let watch = watches.get(nav);
  if (!watch) {
    watch = createFragmentWatch(nav, isLink);
    watches.set(nav, watch);
  }
  return watch;
}
