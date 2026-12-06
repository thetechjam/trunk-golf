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
  /**
   * An entry the browser pushed for a link followed in this tab, the nth such
   * above the screen's own entry (see `stay`). Absent on every other entry.
   */
  links?: number;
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
  /**
   * The browser pushed an entry of its own and popped to it, with no state:
   * a fragment navigation. Not a Back, so the screen stays and the entry
   * becomes the screen's, one deeper. `link`: the fragment is a link Trunk
   * acts on, and the entry is marked as the link's, to go when the link does
   * (`dropLinks`, or a step to another screen, which takes its place). An
   * anchor is a plain entry, which Back undoes as a browser would.
   */
  stay(link: boolean): void;
  /**
   * The link is done with and left the screen as it was (turned down, or
   * failed): collapse the entries it pushed, in one jump, so the next Back
   * leaves the screen. Nothing on a cold launch, which pushed none.
   */
  dropLinks(): void;
  /**
   * A jump this navigator made is still on its way, so the next popstate is
   * its landing rather than the user's Back. Read before `handlePop`.
   */
  jumping(): boolean;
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
  // Entries above the screen's own that the browser pushed for links followed
  // in this tab (see stay). Only ever on top of the stack.
  let links = 0;
  // True while the link entries are being collapsed (dropLinks, or a Back
  // that landed on one). A step asked for meanwhile is held in `then` and
  // taken once the jump lands: taken at once, it would write over the link's
  // entry, which the jump then leaves for the screen's own.
  let dropping = false;
  let then: (() => void) | null = null;
  const held = (step: () => void) => {
    if (!dropping) return false;
    then = step;
    return true;
  };

  const start = () => {
    history.replaceState({ view: home, depth: 0 } satisfies NavEntry, '');
    view = home;
    depth = 0;
    collapsePending = false;
    links = 0;
    dropping = false;
    then = null;
  };

  const handlePop = (state: unknown) => {
    const entry = state as Partial<NavEntry> | null;
    const next = isView(entry?.view) ? entry.view : home;
    view = next;
    depth = typeof entry?.depth === 'number' ? entry.depth : 0;
    collapsePending = false;
    links = 0;
    dropping = false;
    onView(next);
    // Landed on an entry a link left behind (Back from a second link, or
    // from the screen a link opened): on down to the screen's own.
    const under = typeof entry?.links === 'number' && entry.links > 0 ? entry.links : 0;
    if (under) {
      dropping = true;
      history.go(-under);
      return;
    }
    const step = then;
    then = null;
    step?.();
  };

  const stay = (link: boolean) => {
    depth += 1;
    // A collapse in flight may have been cancelled by this navigation, and
    // would otherwise swallow every later one.
    collapsePending = false;
    if (link) links += 1;
    history.replaceState(
      (link ? { view, depth, links } : { view, depth }) satisfies NavEntry,
      ''
    );
  };

  const dropLinks = () => {
    if (links === 0) return;
    const n = links;
    links = 0;
    dropping = true;
    history.go(-n);
  };

  const goTo = (next: V) => {
    if (held(() => goTo(next))) return;
    // Guard against a double-push (or double-pop) on a repeated transition to
    // the same view — a fast double-tap firing the handler twice. A link
    // accepted onto the screen already showing leaves it as it was.
    if (next === view) return dropLinks();

    // A link accepted onto another screen: that screen takes the link's
    // entry, rather than stacking on it, so Back from it goes where Back
    // from the screen under the link would have.
    if (links > 0 && next !== home) {
      links = 0;
      view = next;
      onView(next);
      history.replaceState({ view: next, depth } satisfies NavEntry, '');
      return;
    }

    if (next === home) {
      if (collapsePending) return;
      if (depth > 0) {
        collapsePending = true;
        links = 0;
        // Deliberately not setting the view here: let the pop handler land us
        // on the seeded bottom entry and change the screen from there. Setting
        // it directly leaves the view and history.state disagreeing, which is
        // exactly what let a stale entry be resurrected by the back button.
        history.go(-depth);
      } else {
        // Nothing pushed above us, or the state was corrupted — already home.
        // Resync directly so nothing is left stale.
        history.replaceState({ view: home, depth: 0 } satisfies NavEntry, '');
        view = home;
        onView(home);
      }
      return;
    }

    view = next;
    depth += 1;
    onView(next);
    history.pushState({ view: next, depth } satisfies NavEntry, '');
  };

  const replace = (next: V) => {
    if (held(() => replace(next))) return;
    if (next === view) return;
    // Home is the seeded bottom entry; replacing the current one with it
    // would leave the real bottom underneath. Collapse instead.
    if (next === home) return goTo(next);
    links = 0;
    view = next;
    onView(next);
    history.replaceState({ view: next, depth } satisfies NavEntry, '');
  };

  const jumping = () => dropping || collapsePending;

  return { start, goTo, replace, handlePop, stay, dropLinks, jumping };
}
