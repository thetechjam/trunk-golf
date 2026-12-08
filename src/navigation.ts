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
 */

export interface HistoryLike {
  go(delta: number): void;
  pushState(state: unknown, unused: string): void;
  replaceState(state: unknown, unused: string): void;
}

/** What each history entry carries, so a pop can restore the screen exactly. */
export interface NavEntry {
  view: string;
  depth: number;
  /** Set on a synthetic entry pushed for an open modal <Sheet>. */
  sheet?: number;
}

export interface NavigatorOptions<V extends string> {
  history: HistoryLike;
  /** The view to fall back to for an entry this build doesn't recognise. */
  home: V;
  isView: (v: unknown) => v is V;
  /** Called whenever the visible screen should change. */
  onView: (view: V) => void;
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
  /** Feed it `event.state` from a popstate listener. */
  handlePop(state: unknown): void;
  /** Registers an open <Sheet> on top of the current entry; returns its sheet id. */
  pushSheet(onClose: () => void): number;
  /** Pops an open <Sheet> entry if it wasn't already dismissed by popstate. */
  popSheet(id: number): void;
}

export function createNavigator<V extends string>({
  history,
  home,
  isView,
  onView,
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
  // True while a collapse is in flight: the go() call is issued, its popstate
  // not yet observed. Without this, a rapid double-tap on an exit or cancel
  // control issues a second, overshooting go() before the first one lands —
  // carrying the user off the bottom of the app's own stack and, in an
  // installed PWA, out of the app entirely.
  let collapsePending = false;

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
      sheetPopPending = true;
      history.go(-1);
    }
  };

  const start = () => {
    history.replaceState({ view: home, depth: 0 } satisfies NavEntry, '');
    view = home;
    depth = 0;
    collapsePending = false;
    activeSheet = null;
    pendingSheetPop = null;
    sheetPopPending = false;
    deferredHistoryOps = [];
  };

  const handlePop = (state: unknown) => {
    const entry = state as Partial<NavEntry> | null;
    const next = isView(entry?.view) ? entry.view : home;
    const entrySheet = typeof entry?.sheet === 'number' ? entry.sheet : undefined;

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
        return;
      }
      depth = typeof entry?.depth === 'number' ? entry.depth : 0;
      collapsePending = false;
      if (next !== view) {
        view = next;
        onView(next);
      }
      return;
    }

    if (activeSheet && entrySheet !== activeSheet.id) {
      const sheet = activeSheet;
      activeSheet = null;
      pendingSheetPop = null;
      if (next === view) {
        depth = typeof entry?.depth === 'number' ? entry.depth : depth;
        collapsePending = false;
        sheet.onClose();
        return;
      }
      sheet.onClose();
    }

    view = next;
    depth = typeof entry?.depth === 'number' ? entry.depth : 0;
    collapsePending = false;
    onView(next);
  };

  const goTo = (next: V) => {
    // Guard against a double-push (or double-pop) on a repeated transition to
    // the same view — a fast double-tap firing the handler twice.
    if (next === view && !(next === home && activeSheet)) return;

    if (next === home) {
      if (collapsePending) return;
      const total = depth + (activeSheet ? 1 : 0);
      activeSheet = null;
      pendingSheetPop = null;
      if (total > 0) {
        collapsePending = true;
        // Deliberately not setting the view here: let the pop handler land us
        // on the seeded bottom entry and change the screen from there. Setting
        // it directly leaves the view and history.state disagreeing, which is
        // exactly what let a stale entry be resurrected by the back button.
        emitGo(-total);
      } else {
        // Nothing pushed above us, or the state was corrupted — already home.
        // Resync directly so nothing is left stale.
        emitReplace({ view: home, depth: 0 } satisfies NavEntry);
        view = home;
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
      view = next;
      depth += 1;
      onView(next);
      emitReplace({ view: next, depth } satisfies NavEntry);
      return;
    }

    view = next;
    depth += 1;
    onView(next);
    emitPush({ view: next, depth } satisfies NavEntry);
  };

  const replace = (next: V) => {
    if (next === view) return;
    // Home is the seeded bottom entry; replacing the current one with it
    // would leave the real bottom underneath. Collapse instead.
    if (next === home) return goTo(next);
    if (activeSheet) {
      // Replacing while a sheet is open reuses the sheet's extra history entry
      // above `depth`, so advance depth to track all entries above home.
      depth += 1;
    }
    activeSheet = null;
    pendingSheetPop = null;
    view = next;
    onView(next);
    emitReplace({ view: next, depth } satisfies NavEntry);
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
    activeSheet = { id, onClose };
    emitPush({ view, depth, sheet: id } satisfies NavEntry);
    return id;
  };

  const popSheet = (id: number) => {
    if (activeSheet?.id !== id || pendingSheetPop === id) return;
    pendingSheetPop = id;
    queueMicrotask(flushSheetPop);
  };

  return { start, goTo, replace, handlePop, pushSheet, popSheet };
}

export const NavContext = createContext<Navigator<string> | null>(null);

export function useNav(): Navigator<string> | null {
  return useContext(NavContext);
}
