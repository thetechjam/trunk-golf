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
 * A traversal past either end of the stack does nothing and fires nothing, as
 * in a browser. What a navigation (pushState, or a link followed in the tab)
 * does to a traversal still queued is the `model`: `cancel` drops it;
 * `chromium` keeps it, aimed at the entry it was aimed at when it was asked
 * for, which is what desktop Chromium was seen to do.
 */
type Model = 'cancel' | 'chromium';
type Fragment = 'link' | 'anchor' | null;

class FakeHistory implements HistoryLike {
  entries: unknown[] = [null];
  /** What fragment navigation pushed each entry, if one did. */
  fragments: Fragment[] = [null];
  index = 0;
  /** Every go() delta, in order — the record the guards are really about. */
  goCalls: number[] = [];
  /** True if a go() the navigator made aimed below the bottom of the stack. */
  overshot = false;
  private pending: { target: number; mine: boolean }[] = [];
  private onPop: (state: unknown, fragment: Fragment) => void = () => {};

  constructor(readonly model: Model = 'cancel') {}

  listen(fn: (state: unknown, fragment: Fragment) => void) {
    this.onPop = fn;
  }

  get state() {
    return this.entries[this.index];
  }

  get queued() {
    return this.pending.length;
  }

  private push(state: unknown, fragment: Fragment) {
    // A push truncates anything ahead of the pointer, as a browser does.
    this.entries = [...this.entries.slice(0, this.index + 1), state];
    this.fragments = [...this.fragments.slice(0, this.index + 1), fragment];
    this.index = this.entries.length - 1;
    if (this.model === 'cancel') this.pending = [];
  }

  pushState(state: unknown) {
    this.push(state, null);
  }

  replaceState(state: unknown) {
    this.entries[this.index] = state;
  }

  go(delta: number) {
    this.goCalls.push(delta);
    this.pending.push({ target: this.index + delta, mine: true });
  }

  /** The user's Back (-1) or Forward (1). */
  traverse(delta: number) {
    this.pending.push({ target: this.index + delta, mine: false });
  }

  /**
   * A fragment navigation: the browser pushes an entry with no state and
   * fires popstate for it at once, as it does for a link followed in the tab.
   */
  fragment(kind: 'link' | 'anchor' = 'link') {
    this.push(null, kind);
    this.onPop(null, kind);
  }

  /** Applies the traversals queued so far, firing one popstate per move. */
  settle() {
    const queued = this.pending;
    this.pending = [];
    for (const { target, mine } of queued) {
      if (target < 0 || target >= this.entries.length) {
        // Nothing happens, and no popstate says so. Past the bottom is what
        // would leave an installed PWA.
        if (mine && target < 0) this.overshot = true;
        continue;
      }
      if (target === this.index) continue;
      this.index = target;
      this.onPop(this.state, this.fragments[this.index]);
    }
  }

  /** Settles until nothing is queued, including jumps the pops themselves start. */
  settleAll() {
    for (let i = 0; i < 100 && this.pending.length > 0; i++) this.settle();
  }

}

/** A clock for the navigator's wait on a jump: runs only when told to. */
function fakeClock() {
  let waits: { fn: () => void; live: boolean }[] = [];
  return {
    after: (_ms: number, fn: () => void) => {
      const w = { fn, live: true };
      waits.push(w);
      return () => {
        w.live = false;
      };
    },
    /** Runs every wait still armed. */
    run() {
      const due = waits.filter((w) => w.live);
      waits = [];
      for (const w of due) {
        w.live = false;
        w.fn();
      }
      return due.length;
    },
    get armed() {
      return waits.some((w) => w.live);
    },
  };
}

/** What App's popstate listener does: a fragment with no state stays, anything else is a pop. */
function listen(history: FakeHistory, nav: ReturnType<typeof createNavigator<View>>) {
  history.listen((state, fragment) => {
    if (state === null && fragment) nav.stay(fragment === 'link');
    else nav.handlePop(state);
  });
}

/** A navigator wired to a fresh fake history, with the view it last painted. */
function setup(model: Model = 'cancel') {
  const history = new FakeHistory(model);
  const clock = fakeClock();
  const painted: View[] = [];
  const nav = createNavigator<View>({
    history,
    home: 'home',
    isView,
    onView: (v) => painted.push(v),
    after: clock.after,
  });
  listen(history, nav);
  nav.start();
  return { history, clock, nav, painted, view: () => painted[painted.length - 1] ?? 'home' };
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

/**
 * A link followed with Trunk open in the tab is a fragment navigation: the
 * browser pushes an entry with no state and pops to it. `stay(true)` keeps the
 * screen and marks that entry as the link's; the entries a link leaves behind
 * go when the link does, so Back and going Home stay as they are without one.
 */
describe('a link followed in this tab', () => {
  /** What a browser does for a link followed in this tab: push, then pop to it. */
  const followLink = (history: FakeHistory, _nav: ReturnType<typeof setup>['nav'], link = true) => {
    history.fragment(link ? 'link' : 'anchor');
  };

  it('keeps the screen and marks the entry the browser pushed as the link’s', () => {
    const { history, nav, painted } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    expect(painted).toEqual(['setup']);
    expect(history.state).toEqual({ view: 'setup', depth: 2, links: 1 });
  });

  it('turned down: the link’s entry is collapsed in one jump, Back then leaves the screen', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    nav.dropLinks();
    expect(history.goCalls).toEqual([-1]);
    history.settle();
    expect(history.index).toBe(1);
    expect(view()).toBe('setup');
    history.go(-1);
    history.settle();
    expect(view()).toBe('home');
  });

  it('turned down on a cold launch, where no entry was pushed: nothing moves', () => {
    const { history, nav } = setup();
    nav.dropLinks();
    expect(history.goCalls).toEqual([]);
  });

  it('two in a row, then Back once: lands on the screen’s own entry', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    followLink(history, nav);
    history.go(-1);
    history.settle();
    // Landing on the first link's entry collapses it too.
    expect(history.goCalls).toEqual([-1, -1]);
    history.settle();
    expect(history.index).toBe(1);
    expect(view()).toBe('setup');
    expect(history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('turned down, then the round started: Back from the card goes Home, as without the link', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    nav.dropLinks();
    history.settle();
    nav.replace('play');
    history.go(-1);
    history.settle();
    expect(view()).toBe('home');
    expect(history.index).toBe(0);
  });

  it('a step taken while the collapse is in flight is taken once it lands', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    nav.dropLinks();
    nav.replace('play');
    history.settle();
    expect(view()).toBe('play');
    expect(history.entries.slice(0, history.index + 1)).toEqual([
      { view: 'home', depth: 0 },
      { view: 'play', depth: 1 },
    ]);
  });

  it('accepted onto another screen: replaces the link’s entry rather than stacking on it', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    nav.goTo('results');
    expect(history.entries).toEqual([
      { view: 'home', depth: 0 },
      { view: 'setup', depth: 1 },
      { view: 'results', depth: 2 },
    ]);
    history.go(-1);
    history.settle();
    expect(view()).toBe('setup');
    nav.goTo('home');
    history.settle();
    expect(history.index).toBe(0);
    expect(history.overshot).toBe(false);
  });

  it('accepted onto the screen already showing: the link’s entry goes', () => {
    const { history, nav } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    nav.goTo('setup');
    expect(history.goCalls).toEqual([-1]);
  });

  it('arriving while a collapse to Home is in flight does not wedge the next one', () => {
    for (const model of ['cancel', 'chromium'] as const) {
      const { history, clock, nav, view } = setup(model);
      nav.goTo('setup');
      nav.goTo('home');
      followLink(history, nav);
      // Whether the browser still takes the jump or drops it, the next one goes.
      history.settleAll();
      clock.run();
      nav.goTo('home');
      history.settleAll();
      expect(view(), model).toBe('home');
      expect(history.index, model).toBe(0);
      expect(history.overshot, model).toBe(false);
    }
  });

  it('says its own jump is on the way, so its landing is not read as Back', () => {
    const { history, nav } = setup();
    nav.goTo('setup');
    followLink(history, nav);
    expect(nav.jumping()).toBe(false);
    nav.dropLinks();
    expect(nav.jumping()).toBe(true);
    history.settle();
    expect(nav.jumping()).toBe(false);
  });

  it('an anchor that is not a link keeps the screen and is no link’s entry', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    followLink(history, nav, false);
    expect(history.state).toEqual({ view: 'setup', depth: 2 });
    nav.dropLinks();
    expect(history.goCalls).toEqual([]);
    expect(view()).toBe('setup');
  });
});

/**
 * Jumps that do not land as asked: a link followed while one is on its way, a
 * traversal past the first entry, a page back from the back/forward cache.
 * None of them may leave the navigator waiting for good.
 */
describe('a jump that does not land', () => {
  const both = ['cancel', 'chromium'] as const;

  it('a link arriving while a turned-down one is still being dropped: nothing is swallowed after', () => {
    for (const model of both) {
      const { history, clock, nav, view } = setup(model);
      nav.goTo('setup');
      history.fragment('link');
      nav.dropLinks();
      history.fragment('link'); // the second link, before the drop has landed
      expect(nav.jumping(), model).toBe(false);
      history.settleAll();
      clock.run();
      // The second link is still up, over New Round: Back closes it.
      expect(view(), model).toBe('setup');
      history.traverse(-1);
      history.settleAll();
      expect(view(), model).toBe('setup');
      // And every step after is taken.
      nav.replace('play');
      expect(view(), model).toBe('play');
      history.traverse(-1);
      history.settleAll();
      expect(view(), model).toBe('home');
      expect(history.index, model).toBe(0);
    }
  });

  it('a step asked for meanwhile is taken, not lost', () => {
    for (const model of both) {
      const { history, clock, nav, view } = setup(model);
      nav.goTo('setup');
      history.fragment('link');
      nav.dropLinks();
      nav.replace('play'); // held: the drop is on its way
      history.fragment('link');
      history.settleAll();
      clock.run();
      history.settleAll();
      expect(view(), model).toBe('play');
      expect(nav.peek().held, model).toBe(0);
    }
  });

  it('a screen asked for while a collapse to Home is on its way opens once it lands', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    nav.goTo('home');
    nav.goTo('stats');
    expect(view()).toBe('setup');
    history.settleAll();
    expect(view()).toBe('stats');
    expect(history.entries).toEqual([
      { view: 'home', depth: 0 },
      { view: 'stats', depth: 1 },
    ]);
  });

  it('a round started while a collapse to Home is on its way goes on top of Home, not over it', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    nav.goTo('home');
    nav.replace('play');
    history.settleAll();
    expect(view()).toBe('play');
    expect(history.entries[0]).toEqual({ view: 'home', depth: 0 });
    expect(history.state).toEqual({ view: 'play', depth: 1 });
  });

  /** A tab whose first entry is a link from before this page: Back onto it reads as a link arriving. */
  const onFirstEntryLink = () => {
    const s = setup();
    s.history.entries = [null, { view: 'home', depth: 0 }];
    s.history.fragments = ['link', null];
    s.history.index = 1;
    s.history.traverse(-1);
    s.history.settleAll();
    return s;
  };

  it('turned down on the first entry, where there is nothing under it to go back to', () => {
    const { history, clock, nav, view } = onFirstEntryLink();
    nav.dropLinks();
    history.settleAll();
    expect(nav.jumping()).toBe(true);
    clock.run();
    expect(nav.jumping()).toBe(false);
    expect(history.state).toEqual({ view: 'home', depth: 1 });
    nav.goTo('setup');
    expect(view()).toBe('setup');
  });

  it('Home asked for from the first entry, which cannot be gone back from: Home all the same', () => {
    const { history, clock, nav, view } = onFirstEntryLink();
    nav.goTo('setup'); // accepted onto another screen: takes the link's entry
    nav.goTo('home');
    history.settleAll();
    clock.run();
    expect(view()).toBe('home');
    expect(history.state).toEqual({ view: 'home', depth: 0 });
    // And the next Home is no wedge either.
    nav.goTo('stats');
    nav.goTo('home');
    history.settleAll();
    expect(view()).toBe('home');
    expect(nav.jumping()).toBe(false);
  });

  it('a page back from the back/forward cache gives up a jump it lost', () => {
    const { history, nav, view } = setup();
    nav.goTo('setup');
    nav.goTo('home');
    // Frozen before the traversal ran; it never will.
    history.go(0);
    (history as unknown as { pending: unknown[] }).pending = [];
    nav.resync();
    expect(nav.jumping()).toBe(false);
    expect(view()).toBe('home');
    nav.goTo('stats');
    expect(view()).toBe('stats');
  });
});

/** Mulberry32: a small seeded generator, so a failing sequence can be run again. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Many random sequences of everything that moves history: the app's steps,
 * links and anchors followed in the tab, the user's Back and Forward, history
 * settling between any two of them or not, the wait running out early, a page
 * back from the back/forward cache, and a tab whose first entry is a link from
 * before. After each, once history has settled and every wait has run out,
 * the navigator must agree with the entry it is on and take the next step.
 */
describe('random sequences', () => {
  const SEQUENCES = 4000;
  const others: View[] = ['setup', 'play', 'results', 'stats'];

  const run = (seed: number) => {
    const rnd = seeded(seed);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const model: Model = rnd() < 0.5 ? 'cancel' : 'chromium';
    const firstIsLink = rnd() < 0.15;
    // Harsh: the wait may run out, or the page come back from the cache,
    // while a traversal is still queued — a page frozen mid-jump. The
    // navigator then has to guess, and may guess its depth wrong, so only
    // the checks that do not count entries apply.
    const harsh = rnd() < 0.25;
    const { history, clock, nav, painted } = setup(model);
    if (firstIsLink) {
      history.entries = [null, { view: 'home', depth: 0 }];
      history.fragments = ['link', null];
      history.index = 1;
    }
    const steps: string[] = [
      `model ${model}${firstIsLink ? ', first entry a link' : ''}${harsh ? ', harsh' : ''}`,
    ];
    const fail = (why: string) => {
      throw new Error(`seed ${seed}: ${why}\n  ${steps.join('\n  ')}`);
    };
    const sane = () => {
      const { depth, links } = nav.peek();
      if (depth < 0 || links < 0 || links > depth) fail(`depth ${depth}, links ${links}`);
    };

    const length = 10 + Math.floor(rnd() * 40);
    for (let i = 0; i < length; i++) {
      const r = rnd();
      let step: string;
      if (r < 0.16) {
        const v = pick(VIEWS) as View;
        step = `goTo(${v})`;
        nav.goTo(v);
      } else if (r < 0.24) {
        const v = pick(VIEWS) as View;
        step = `replace(${v})`;
        nav.replace(v);
      } else if (r < 0.36) {
        step = 'link followed';
        history.fragment('link');
      } else if (r < 0.4) {
        step = 'anchor followed';
        history.fragment('anchor');
      } else if (r < 0.5) {
        step = 'dropLinks()';
        nav.dropLinks();
      } else if (r < 0.6) {
        step = 'Back';
        history.traverse(-1);
      } else if (r < 0.64) {
        step = 'Forward';
        history.traverse(1);
      } else if (r < 0.82) {
        step = 'settle';
        history.settle();
      } else if (r < 0.9) {
        step = 'settle all';
        history.settleAll();
      } else if (!harsh && history.queued > 0) {
        // A wait of a second does not run out before a traversal lands.
        step = 'settle all';
        history.settleAll();
      } else if (r < 0.97) {
        step = 'wait runs out';
        clock.run();
      } else {
        step = 'back from the back/forward cache';
        nav.resync();
      }
      steps.push(step);
      sane();
    }

    // Everything settles: traversals land, every wait runs out.
    for (let i = 0; i < 50 && (history.queued > 0 || clock.armed); i++) {
      history.settleAll();
      clock.run();
    }
    steps.push('-- settled');
    sane();
    const here = nav.peek();
    const entry = history.state as Partial<NavEntry> | null;
    if (nav.jumping() || here.jump) fail('still jumping');
    if (here.held > 0) fail(`${here.held} steps still held`);
    if (painted.length > 0 && painted[painted.length - 1] !== here.view) {
      fail(`painted ${painted[painted.length - 1]}, navigator says ${here.view}`);
    }
    if ((entry && isView(entry.view) ? entry.view : 'home') !== here.view) {
      fail(`entry says ${JSON.stringify(entry)}, navigator says ${here.view}`);
    }
    if ((entry?.depth ?? 0) !== here.depth) fail(`entry depth ${entry?.depth}, navigator ${here.depth}`);
    if ((entry?.links ?? 0) !== here.links) fail(`entry links ${entry?.links}, navigator ${here.links}`);
    if (!firstIsLink && !harsh) {
      if (here.depth !== history.index) fail(`depth ${here.depth} on entry ${history.index}`);
      if (history.overshot) fail('a jump went past the first entry');
    }

    // A link turned down, and a second one arriving before the first's entry
    // has gone: Back from the second leaves the screen under both as it was.
    const settleAll = () => {
      for (let i = 0; i < 50 && (history.queued > 0 || clock.armed); i++) {
        history.settleAll();
        clock.run();
      }
    };
    steps.push('link followed', 'dropLinks()', 'link followed', '-- settled', 'Back');
    history.fragment('link');
    nav.dropLinks();
    history.fragment('link');
    settleAll();
    if (nav.peek().view !== here.view) fail(`the second link moved ${here.view} to ${nav.peek().view}`);
    history.traverse(-1);
    settleAll();
    if (nav.peek().view !== here.view) fail(`Back from the second link went to ${nav.peek().view}`);

    // The next step to another screen is taken, and Home after it.
    const next = others.find((v) => v !== here.view)!;
    nav.goTo(next);
    steps.push(`goTo(${next})`);
    if (painted[painted.length - 1] !== next || (history.state as NavEntry).view !== next) {
      fail(`goTo(${next}) not taken`);
    }
    nav.goTo('home');
    steps.push('goTo(home)');
    settleAll();
    if (painted[painted.length - 1] !== 'home') fail('goTo(home) not taken');
    if (!firstIsLink && !harsh && history.index !== 0) fail(`Home on entry ${history.index}`);
    sane();
  };

  it(`${SEQUENCES} sequences keep the navigator and history in step`, () => {
    for (let seed = 1; seed <= SEQUENCES; seed++) run(seed);
  });
});
