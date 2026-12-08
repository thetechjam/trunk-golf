import { describe, it, expect } from 'vitest';
import { createNavigator, type HistoryLike, type NavEntry } from './navigation';

type View = 'home' | 'setup' | 'play' | 'results' | 'stats';
const VIEWS: readonly string[] = ['home', 'setup', 'play', 'results', 'stats'];
const isView = (v: unknown): v is View => typeof v === 'string' && VIEWS.includes(v);

/**
 * A history stack that traverses **asynchronously**, the way a browser does.
 *
 * This is the whole reason the navigation logic was pulled out of the
 * component. A DOM test environment dispatches popstate synchronously inside
 * `go()`, so the first tap has already landed before the second is delivered
 * and the double-tap race cannot happen at all — a test written against it
 * passes whether the guard is there or not, which is worse than no test.
 *
 * Here `go()` only queues the traversal. Nothing moves until `settle()` is
 * called, so a second tap can arrive mid-flight exactly as it does on a phone.
 */
class FakeHistory implements HistoryLike {
  entries: unknown[] = [null];
  index = 0;
  /** Every go() delta, in order — the record the guards are really about. */
  goCalls: number[] = [];
  private pending: number[] = [];
  private onPop: (state: unknown) => void = () => {};

  listen(fn: (state: unknown) => void) {
    this.onPop = fn;
  }

  get state() {
    return this.entries[this.index];
  }

  pushState(state: unknown) {
    // A push truncates anything ahead of the pointer, as a browser does.
    this.entries = [...this.entries.slice(0, this.index + 1), state];
    this.index = this.entries.length - 1;
  }

  replaceState(state: unknown) {
    this.entries[this.index] = state;
  }

  go(delta: number) {
    this.goCalls.push(delta);
    this.pending.push(delta);
  }

  /** Applies every queued traversal, firing one popstate per go() that moved. */
  settle() {
    const queued = this.pending;
    this.pending = [];
    for (const delta of queued) {
      const target = this.index + delta;
      // A browser clamps at the ends of the session stack; going past the
      // bottom is what leaves an installed PWA.
      const clamped = Math.max(0, Math.min(this.entries.length - 1, target));
      this.overshot ||= target < 0;
      if (clamped === this.index) continue;
      this.index = clamped;
      this.onPop(this.state);
    }
  }

  /** True if any traversal tried to go below the bottom of the stack. */
  overshot = false;
}

/** A navigator wired to a fresh fake history, with the view it last painted. */
function setup() {
  const history = new FakeHistory();
  const painted: View[] = [];
  const nav = createNavigator<View>({
    history,
    home: 'home',
    isView,
    onView: (v) => painted.push(v),
  });
  history.listen(nav.handlePop);
  nav.start();
  return { history, nav, painted, view: () => painted[painted.length - 1] ?? 'home' };
}

describe('start', () => {
  it('seeds the bottom entry so it carries a view', () => {
    const { history } = setup();
    expect(history.state).toEqual({ view: 'home', depth: 0 });
  });
});

describe('goTo', () => {
  it('pushes an entry carrying the view and its depth', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('deepens with each screen', () => {
    const { history, nav } = setup();
    nav.goTo('results');
    nav.goTo('play');
    expect(history.state).toEqual({ view: 'play', depth: 2 });
  });

  it('ignores a repeat of the view already showing', () => {
    const { history, nav, painted } = setup();
    nav.goTo('setup');
    nav.goTo('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
    expect(painted).toEqual(['setup']);
  });

  it('collapses every pushed entry in one jump when going home', () => {
    const { history, nav, view } = setup();
    nav.goTo('results');
    nav.goTo('play');

    nav.goTo('home');
    expect(history.goCalls).toEqual([-2]);
    // Nothing is painted until the traversal lands: changing the view while
    // history.state still says 'play' is the desync that let the back button
    // resurrect a screen already left.
    expect(view()).toBe('play');

    history.settle();
    expect(view()).toBe('home');
    expect(history.state).toEqual({ view: 'home', depth: 0 });
  });

  it('leaves nothing above the bottom entry to go back into', () => {
    const { history, nav, view } = setup();
    nav.goTo('results');
    nav.goTo('play');
    nav.goTo('home');
    history.settle();

    // The back gesture from here must not re-enter the round.
    history.go(-1);
    history.settle();
    expect(view()).toBe('home');
  });

  it('resyncs the depth from the entry rather than counting pops', () => {
    const { history, nav } = setup();
    nav.goTo('results');
    nav.goTo('play');
    nav.goTo('home');
    history.settle();

    // One popstate landed after a two-entry jump. Had the depth been
    // decremented once per pop it would sit at 1 now, and the next screen
    // would claim depth 2 — making every later collapse overshoot by one.
    nav.goTo('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('just resyncs when home is requested with nothing pushed', () => {
    const { history, nav, view } = setup();
    nav.goTo('home');
    expect(history.goCalls).toEqual([]);
    expect(view()).toBe('home');
    expect(history.state).toEqual({ view: 'home', depth: 0 });
  });
});

describe('the double-tap on an exit control', () => {
  // The race the DOM cannot stage: on a phone, go() only queues the traversal,
  // so a second tap lands while the first is still in flight.
  it('issues one jump, not two', () => {
    const { history, nav } = setup();
    nav.goTo('results');
    nav.goTo('play');

    nav.goTo('home');
    nav.goTo('home'); // the repeat tap, before anything has moved

    expect(history.goCalls).toEqual([-2]);
  });

  it('does not carry the user off the bottom of the stack', () => {
    const { history, nav, view } = setup();
    nav.goTo('results');
    nav.goTo('play');

    nav.goTo('home');
    nav.goTo('home');
    history.settle();

    expect(history.overshot).toBe(false);
    expect(view()).toBe('home');
    expect(history.state).toEqual({ view: 'home', depth: 0 });
  });

  it('accepts a fresh collapse once the first one has landed', () => {
    const { history, nav } = setup();
    nav.goTo('results');
    nav.goTo('home');
    history.settle();

    nav.goTo('setup');
    nav.goTo('home');
    expect(history.goCalls).toEqual([-1, -1]);
  });
});

describe('handlePop', () => {
  it('restores the view and depth the entry carries', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    nav.goTo('play');

    history.go(-1);
    history.settle();
    expect(view()).toBe('setup');

    // Only what the navigator does from here is of interest — the back gesture
    // above went through the same recorder.
    history.goCalls.length = 0;

    // Depth came back as 1, so going home from here is a single-entry jump.
    nav.goTo('home');
    expect(history.goCalls).toEqual([-1]);
  });

  it('falls back to home for an entry this build does not recognise', () => {
    const { nav, view } = setup();
    nav.goTo('setup');
    // A build that has since dropped a screen, or an entry from another page.
    nav.handlePop({ view: 'seance', depth: 4 } satisfies NavEntry);
    expect(view()).toBe('home');
  });

  it('falls back to home for an entry with no state at all', () => {
    const { nav, view } = setup();
    nav.goTo('setup');
    nav.handlePop(null);
    expect(view()).toBe('home');
  });

  it('treats a recognised view with a missing depth as the bottom entry', () => {
    const { history, nav } = setup();
    nav.goTo('setup');
    nav.handlePop({ view: 'play' });
    // Depth read as 0, so home needs no jump — better than trusting a stale
    // count and jumping somewhere arbitrary.
    nav.goTo('home');
    expect(history.goCalls).toEqual([]);
  });
});

describe('replace', () => {
  const make = () => {
    const history = new FakeHistory();
    const views: string[] = [];
    const nav = createNavigator<View>({ history, home: 'home', isView, onView: (v) => views.push(v) });
    history.listen((state) => nav.handlePop(state));
    nav.start();
    return { history, views, nav };
  };

  it('swaps the current entry rather than adding one', () => {
    const { history, nav } = make();
    nav.goTo('setup');
    nav.replace('play');
    expect(history.entries.length).toBe(2);
    expect((history.state as NavEntry).view).toBe('play');
    expect((history.state as NavEntry).depth).toBe(1);
  });

  it('so Back from the replacement goes where Back would have gone', () => {
    const { history, views, nav } = make();
    nav.goTo('play');
    nav.replace('results');
    nav.replace('play');
    nav.replace('results');
    history.go(-1);
    history.settle();
    expect(views[views.length - 1]).toBe('home');
    expect(history.index).toBe(0);
  });

  it('collapses to the bottom entry when asked to replace with home', () => {
    const { history, nav } = make();
    nav.goTo('setup');
    nav.goTo('play');
    nav.replace('home');
    expect(history.goCalls).toEqual([-2]);
  });
});

describe('sheet history integration', () => {
  it('closes the open sheet on hardware Back without leaving the underlying screen', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    let closed = 0;
    const id = nav.pushSheet(() => {
      closed += 1;
    });
    expect(history.state).toEqual({ view: 'setup', depth: 1, sheet: id });

    history.go(-1);
    history.settle();
    expect(closed).toBe(1);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });

    // Cleanup popSheet after hardware Back must not trigger an extra back traversal.
    history.goCalls.length = 0;
    nav.popSheet(id);
    expect(history.goCalls).toEqual([]);
  });

  it('pops the sheet entry once when dismissed via button/backdrop/Esc (no double-back)', async () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id = nav.pushSheet(() => {});

    nav.popSheet(id);
    await Promise.resolve();
    expect(history.goCalls).toEqual([-1]);
    history.settle();
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('reuses the sheet entry with replaceState on a sheet-to-sheet swap in the same tick', async () => {
    const { history, nav } = setup();
    nav.goTo('setup');
    const id1 = nav.pushSheet(() => {});
    const depthBefore = history.entries.length;

    nav.popSheet(id1);
    const id2 = nav.pushSheet(() => {});
    await Promise.resolve();

    expect(history.goCalls).toEqual([]);
    expect(history.entries.length).toBe(depthBefore);
    expect(history.state).toEqual({ view: 'setup', depth: 1, sheet: id2 });
  });

  it('replaces the sheet entry when navigating forward while a sheet is open', async () => {
    const { history, nav, view } = setup();
    const id = nav.pushSheet(() => {});
    nav.goTo('setup');
    nav.popSheet(id);
    await Promise.resolve();

    expect(history.goCalls).toEqual([]);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('collapses both view and sheet entries when going home', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    nav.pushSheet(() => {});

    nav.goTo('home');
    expect(history.goCalls).toEqual([-2]);
    history.settle();
    expect(view()).toBe('home');
    expect(history.state).toEqual({ view: 'home', depth: 0 });
  });

  it('advances depth when replace() runs while a sheet is open so going home collapses all entries', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id = nav.pushSheet(() => {});
    // Stack: [home(0), setup(1), setup(1, sheet)]
    nav.replace('play');
    nav.popSheet(id);
    expect(view()).toBe('play');
    expect(history.state).toEqual({ view: 'play', depth: 2 });
    expect(history.entries).toHaveLength(3);

    nav.goTo('home');
    expect(history.goCalls).toEqual([-2]);
    history.settle();
    expect(view()).toBe('home');
    expect(history.index).toBe(0);
    expect(history.state).toEqual({ view: 'home', depth: 0 });
    expect(history.overshot).toBe(false);
  });

  it('does not bounce back when goTo() is called while popSheet history.go(-1) is still in flight', async () => {
    const { history, nav, view } = setup();
    const id = nav.pushSheet(() => {});
    nav.popSheet(id);
    await Promise.resolve();
    // Sheet close issued history.go(-1), but popstate has not landed yet.
    expect(history.goCalls).toEqual([-1]);

    // User taps a button behind the sheet during its 200ms exit slide.
    nav.goTo('setup');
    expect(view()).toBe('setup');

    // Now the stale sheet pop settles asynchronously.
    history.settle();
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
    expect(history.index).toBe(1);
    expect(history.entries).toHaveLength(2);

    // Hardware Back from setup returns cleanly to home.
    history.go(-1);
    history.settle();
    expect(view()).toBe('home');
    expect(history.index).toBe(0);
    expect(history.overshot).toBe(false);
  });

  it('reconciles replace() cleanly while popSheet history.go(-1) is still in flight', async () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id = nav.pushSheet(() => {});
    nav.popSheet(id);
    await Promise.resolve();
    expect(history.goCalls).toEqual([-1]);

    nav.replace('play');
    expect(view()).toBe('play');

    history.settle();
    expect(view()).toBe('play');
    expect(history.state).toEqual({ view: 'play', depth: 1 });
    expect(history.index).toBe(1);

    // Back from replacement goes straight to home.
    history.go(-1);
    history.settle();
    expect(view()).toBe('home');
    expect(history.index).toBe(0);
    expect(history.overshot).toBe(false);
  });

  it('reconciles opening a new sheet while the previous sheet pop is still in flight', async () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id1 = nav.pushSheet(() => {});
    nav.popSheet(id1);
    await Promise.resolve();
    expect(history.goCalls).toEqual([-1]);

    let closed2 = 0;
    const id2 = nav.pushSheet(() => {
      closed2 += 1;
    });

    // Previous sheet's popstate lands; second sheet is flushed on top.
    history.settle();
    expect(closed2).toBe(0);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1, sheet: id2 });
    expect(history.index).toBe(2);

    // Hardware Back now closes the second sheet and stays on setup.
    history.go(-1);
    history.settle();
    expect(closed2).toBe(1);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('cancels a second sheet opened and closed before the first sheet pop settles', async () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id1 = nav.pushSheet(() => {});
    nav.popSheet(id1);
    await Promise.resolve();

    const id2 = nav.pushSheet(() => {});
    nav.popSheet(id2);
    await Promise.resolve();

    history.settle();
    expect(history.goCalls).toEqual([-1]);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
    expect(history.index).toBe(1);
    expect(history.overshot).toBe(false);
  });

  it('collapses cleanly to home without overshoot when goTo(home) lands during sheet pop', async () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    const id = nav.pushSheet(() => {});
    nav.popSheet(id);
    await Promise.resolve();
    expect(history.goCalls).toEqual([-1]);

    nav.goTo('home');
    // Settle sheet pop -> flushes go(-1) for setup; settle again -> lands on home.
    history.settle();
    expect(history.goCalls).toEqual([-1, -1]);
    history.settle();

    expect(view()).toBe('home');
    expect(history.index).toBe(0);
    expect(history.state).toEqual({ view: 'home', depth: 0 });
    expect(history.overshot).toBe(false);
  });
});
