// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import { refuseStorageKey } from './testQuota';
import { setBackend, snapshotBackend } from './kv';
import { getSettings, saveSettings, skipKeepPromptIfRoundsExist } from './storage';
import { buildBackup } from './backup';
import * as platform from './platform';
import * as native from './native';
import { releaseHomeScreenCard } from './homeScreenHold';

/**
 * Navigation and the hardware back button.
 *
 * `App.tsx` keeps its own depth counter alongside the history stack so that
 * going Home from three screens deep collapses the entries it pushed instead
 * of leaving them behind for the back gesture to resurrect. It is the most
 * subtle code in the app — heavily commented precisely because it is — and
 * until now the only thing testing it was somebody holding a phone.
 *
 * happy-dom implements pushState, go() and popstate, so the back gesture can
 * be driven here rather than mocked — but it pops synchronously inside go(),
 * where a browser queues the traversal. Anything that turns on that timing
 * (a second tap arriving mid-flight) is tested in navigation.test.ts instead;
 * what these tests cover is that the screens are wired to it correctly.
 */

const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

const round = (over: Partial<Round> = {}): Round => ({
  id: 'r1',
  course: 'Test Links',
  date: '2026-09-11',
  createdAt: 1,
  updatedAt: 2,
  players: [
    { id: 'p1', name: 'Al' },
    { id: 'p2', name: 'Bo' },
  ],
  holes: hs,
  games: ['skins'],
  options: {
    useNet: false,
    stablefordMode: 'standard',
    loneWolfMultiplier: 2,
    blindWolfMultiplier: 3,
    stakes: {},
  },
  scores: { 1: { p1: 4, p2: 5 } },
  wolf: {},
  status: 'in_progress',
  ...over,
});

const seed = (rounds: Round[]) =>
  localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));

/** Drives the browser's back gesture and waits for React to settle. */
async function goBack() {
  history.back();
  // happy-dom dispatches popstate asynchronously, as a browser does.
  await waitFor(() => expect(true).toBe(true));
  await new Promise((r) => setTimeout(r, 10));
}

const onHome = () => screen.queryByRole('heading', { name: 'Trunk' }) !== null;

/**
 * Two clicks in one tick, the way a fast double-tap reaches the handler.
 *
 * Raw dispatch rather than `fireEvent`, deliberately: fireEvent wraps each
 * call in `act()`, which flushes React between the two — the first click then
 * unmounts the screen, the second lands on a detached node, and React never
 * sees it. That makes the repeat a no-op and any test built on it vacuous,
 * which is exactly what happened here before the guards were mutation-tested.
 */
function doubleTap(el: HTMLElement) {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

/** Runs `body` while counting the popstate events the browser fires. */
async function countingPops(body: () => Promise<void> | void): Promise<number> {
  let pops = 0;
  const count = () => (pops += 1);
  window.addEventListener('popstate', count);
  await body();
  await new Promise((r) => setTimeout(r, 30));
  window.removeEventListener('popstate', count);
  return pops;
}

const origAnchorClick = HTMLAnchorElement.prototype.click;
let anchorClickSpy: { mockRestore(): void } | null = null;

beforeEach(() => {
  localStorage.clear();
  // Each test starts from a clean entry so depth counting starts at zero.
  history.replaceState(null, '', '/');
  // Each test is a fresh app session: nothing held from the one before.
  releaseHomeScreenCard();
  // happy-dom ignores `download` on `<a href="blob:..." download>` and navigates
  // `window.location` to `blob:nodedata:...`, which falls back to `about:blank`
  // on `history.replaceState(null, '', '/')` and breaks relative hash URLs on Node 24.22+.
  anchorClickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      if (this.hasAttribute('download')) return;
      origAnchorClick.call(this);
    });
});

afterEach(() => {
  cleanup();
  anchorClickSpy?.mockRestore();
  anchorClickSpy = null;
});

describe('App navigation', () => {
  it('opens on Home', () => {
    render(<App />);
    expect(onHome()).toBe(true);
  });

  it('carries the tagline under the wordmark on Home', () => {
    render(<App />);
    expect(screen.getByText('Settle it at the trunk.')).toBeTruthy();
  });

  it('pushes an entry on the way in, and the back gesture returns Home', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect(history.state).toMatchObject({ view: 'setup', depth: 1 });

    await goBack();
    expect(onHome()).toBe(true);
  });

  it('opens each new screen at its top, and leaves the scroll alone for a sheet', async () => {
    // The screen heading is in the pinned header, so focusing it no longer
    // scrolls anything: a screen opened from halfway down the last one used to
    // open halfway down too.
    seed([round()]);
    const user = userEvent.setup();
    render(<App />);
    try {
      window.scrollTo(0, 400);
      expect(window.scrollY).toBe(400);
      await user.click(screen.getByText('Test Links'));
      await screen.findByRole('button', { name: 'Finish' });
      await waitFor(() => expect(window.scrollY).toBe(0));

      // A sheet opens over the screen where it is.
      window.scrollTo(0, 300);
      await user.click(screen.getByRole('button', { name: 'Share live link' }));
      expect(await screen.findByRole('dialog')).toBeTruthy();
      expect(window.scrollY).toBe(300);

      // And Back is a screen change like any other.
      await goBack();
      await goBack();
      await waitFor(() => expect(onHome()).toBe(true));
      expect(window.scrollY).toBe(0);
    } finally {
      window.scrollTo(0, 0);
    }
  });

  it('does not call window.scrollTo on a normal first paint', () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo');
    try {
      render(<App />);
      expect(onHome()).toBe(true);
      expect(scrollSpy).not.toHaveBeenCalled();
    } finally {
      scrollSpy.mockRestore();
    }
  });

  it('resets scroll to top when a cold-launch arrival screen is dismissed after scrolling', async () => {
    window.history.replaceState(null, '', '/#r=bad');
    const user = userEvent.setup();
    render(<App />);
    const goHome = await screen.findByRole('button', { name: 'Go to Trunk' });
    const scrollSpy = vi.spyOn(window, 'scrollTo');
    try {
      window.scrollTo(0, 350);
      expect(window.scrollY).toBe(350);
      scrollSpy.mockClear();

      await user.click(goHome);
      await waitFor(() => expect(onHome()).toBe(true));
      expect(scrollSpy).toHaveBeenCalledWith(0, 0);
      expect(window.scrollY).toBe(0);
    } finally {
      scrollSpy.mockRestore();
      window.scrollTo(0, 0);
    }
  });

  it('takes a saved round straight to Play, and back out again', async () => {
    seed([round()]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('Test Links'));
    expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();

    await goBack();
    expect(onHome()).toBe(true);
  });

  it('collapses in a single jump, not one pop per entry', async () => {
    // A finished round opens on Results, and Results can go back to Play.
    // That step replaces the Results entry rather than stacking on it (a
    // Finish/Back cycle used to add two entries each time), so the app is one
    // deep when the Home button is used.
    //
    // The depth counter is resynced from the state object each popstate rather
    // than decremented, because one history.go(-2) fires exactly one popstate
    // landing on the target entry. Counting the pops proves that is still what
    // happens: a blind decrement would undercount and leave the app convinced
    // it was shallower than it is.
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('Test Links'));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(history.state).toMatchObject({ view: 'results', depth: 1 });

    await user.click(screen.getByRole('button', { name: 'Back to the scorecard' }));
    // A finished round's header button reads "Results", not "Finish".
    expect(await screen.findByRole('button', { name: 'Results' })).toBeTruthy();
    expect(history.state).toMatchObject({ view: 'play', depth: 1 });

    const pops = await countingPops(async () => {
      await user.click(screen.getByRole('button', { name: 'Back to rounds' }));
      await waitFor(() => expect(onHome()).toBe(true));
    });

    expect(pops).toBe(1);
    expect(history.state).toMatchObject({ view: 'home', depth: 0 });

    // And the counter really is back at zero, not merely the history state:
    // the next screen pushed must be depth 1. Decrementing the counter by one
    // per pop instead of reading it back would leave it at 1 here, and every
    // later collapse would then jump one entry too far.
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    await screen.findByRole('heading', { name: 'New Round' });
    expect(history.state).toMatchObject({ view: 'setup', depth: 1 });
  });

  it('will not let the back gesture resurrect a screen already left', async () => {
    // The bug the depth counter exists for: painting Home without collapsing
    // the stack left the entries behind, and one press of back put the user
    // back inside a round they had deliberately exited.
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('Test Links'));
    await screen.findByRole('heading', { name: 'Results' });
    await user.click(screen.getByRole('button', { name: 'Back to the scorecard' }));
    await screen.findByRole('button', { name: 'Results' });
    await user.click(screen.getByRole('button', { name: 'Back to rounds' }));
    await waitFor(() => expect(onHome()).toBe(true));

    await goBack();
    expect(onHome()).toBe(true);
  });

  it('will not overshoot the app when an exit control is double-tapped', async () => {
    // Two go() calls for one collapse would jump past the bottom entry and out
    // of the app entirely — on a phone, straight out of the installed PWA.
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('Test Links'));
    await screen.findByRole('heading', { name: 'Results' });
    await user.click(screen.getByRole('button', { name: 'Back to the scorecard' }));
    const exit = await screen.findByRole('button', { name: 'Back to rounds' });

    // An end-to-end check that the wiring holds, not the guard itself: happy-dom
    // dispatches popstate synchronously inside go(), so the first tap has
    // already landed and unmounted this screen before the second is delivered,
    // and the race cannot occur here at all. The guard is covered properly in
    // navigation.test.ts, against a history double that traverses
    // asynchronously the way a browser does.
    const go = vi.spyOn(history, 'go');
    doubleTap(exit);
    await waitFor(() => expect(onHome()).toBe(true));

    expect(go).toHaveBeenCalledWith(-1);
    go.mockRestore();

    expect(history.state).toMatchObject({ view: 'home', depth: 0 });
  });

  it('ignores a double-tap, so one back press is enough to undo it', async () => {
    render(<App />);

    const start = screen.getByRole('button', { name: 'Start New Round' });
    // Both in one tick, before React unmounts Home — awaiting the first click
    // would flush the re-render and detach the node, and a detached node's
    // click never reaches React at all, which makes the repeat a no-op and the
    // test vacuous.
    doubleTap(start);
    await screen.findByRole('heading', { name: 'New Round' });

    // One entry, not two: a second push would need two back presses to undo.
    expect(history.state).toMatchObject({ view: 'setup', depth: 1 });
    await goBack();
    expect(onHome()).toBe(true);
  });
});

describe('back after a reload', () => {
  /**
   * The entries a previous page load left behind. A reload — "Reload Trunk"
   * from the error screen, or the phone discarding the tab — keeps them, and
   * start() reseeds only the one on top.
   */
  const leftBehind = (...views: string[]) => {
    history.replaceState({ view: 'home', depth: 0 }, '');
    views.forEach((view, i) => history.pushState({ view, depth: i + 1 }, ''));
  };

  it('goes Home from a Results entry whose round is gone, not to a blank app', async () => {
    seed([round({ status: 'finished' })]);
    leftBehind('results', 'play');
    render(<App />);
    expect(onHome()).toBe(true);

    await goBack();
    await waitFor(() => expect(onHome()).toBe(true));
    // Collapsed onto the real bottom entry, so the stale one is behind us.
    expect(history.state).toMatchObject({ view: 'home', depth: 0 });
  });

  it('goes Home from a Trip entry whose trip is gone', async () => {
    leftBehind('trip', 'stats');
    render(<App />);

    await goBack();
    await waitFor(() => expect(onHome()).toBe(true));
    expect(history.state).toMatchObject({ view: 'home', depth: 0 });
  });

  it('still opens a screen that needs nothing loaded', async () => {
    leftBehind('stats', 'history');
    render(<App />);

    await goBack();
    expect(await screen.findByRole('heading', { name: 'Stats' })).toBeTruthy();
  });
});

describe('back from the Trip screen', () => {
  it('does not write the old trip name back over a rename', async () => {
    // The Trip screen writes rounds itself. App used to go on holding the
    // round as Results had it, and the next edit saved that copy whole.
    seed([
      round({
        status: 'finished',
        trip: { id: 't1', name: 'Old Trip' },
        options: { ...round().options, stakes: { skins: 5 } },
      }),
    ]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: /Part of Old Trip/ }));
    await screen.findByRole('heading', { name: 'Old Trip' });
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('Trip name');
    await user.clear(input);
    await user.type(input, 'New Trip');
    await user.click(screen.getByRole('button', { name: 'Save name' }));

    await goBack();
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Part of New Trip/ })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Edit handicaps/ }));
    await user.type(screen.getAllByPlaceholderText('HCP')[0], '9');
    await user.click(screen.getByRole('button', { name: 'Save handicaps' }));

    const [saved] = JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[];
    expect(saved.players[0].handicap).toBe(9);
    expect(saved.trip?.name).toBe('New Trip');
  });
});

describe('App — Scramble route', () => {
  it('reaches Scramble setup from Home, and Back returns Home', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Scramble' }));
    expect(await screen.findByRole('heading', { name: 'Scramble' })).toBeTruthy();
    expect(history.state).toMatchObject({ view: 'scrambleSetup', depth: 1 });
    await goBack();
    expect(onHome()).toBe(true);
  });

  it('tees off onto Play, saved, in place of the setup screen', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Scramble' }));
    await screen.findByRole('heading', { name: 'Scramble' });
    await user.type(screen.getByRole('combobox', { name: 'Team 1, player 1' }), 'Jesse');
    await user.type(screen.getByRole('combobox', { name: 'Team 1, player 2' }), 'Sam');
    await user.click(screen.getByRole('button', { name: /Tee Off/ }));

    expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();
    const saved = JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[];
    expect(saved).toHaveLength(1);
    expect(saved[0].options.scramble?.teams[0].members).toEqual(['Jesse', 'Sam']);
    // Replaced, as New Round is: Back from the card goes Home, not to a blank setup.
    expect(history.state).toMatchObject({ view: 'play', depth: 1 });
    await goBack();
    expect(onHome()).toBe(true);
  });
});

describe('App — Stats route', () => {
  it('is offered once a round counts, and returns Home', async () => {
    seed([round({ status: 'finished', scores: Object.fromEntries(hs.map((h) => [h.number, { p1: 4, p2: 5 }])) })]);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Stats/ }));
    expect(await screen.findByRole('heading', { name: 'Stats' })).toBeTruthy();

    await goBack();
    expect(onHome()).toBe(true);
  });

  it('is not offered when no round has been finished', () => {
    seed([round()]); // in progress, one hole scored
    render(<App />);
    expect(screen.queryByRole('button', { name: /Stats/ })).toBeNull();
  });
});

/**
 * The Play screen's chrome, which is markup rather than pixels.
 *
 * Its foot was a bare block for as long as it existed, so the CTA sized to its
 * own label — 183px of a 358px row, left-aligned, on the screen whose button
 * gets pressed eighteen times a round — and the Board tab's money rows were
 * sliced through the middle by an opaque edge with text peeking out beside it.
 * Joining `.screen-foot` fixes both, and is why that class is what to assert.
 *
 * The toolbar's three icon toggles are grouped for the same kind of reason:
 * ungrouped, whichever fell off the line at 360px was stranded alone on a
 * second row, and the tabs then expanded into the space it left so it could
 * never wrap back.
 */
describe('Play chrome', () => {
  const openPlay = async (user: ReturnType<typeof userEvent.setup>) => {
    seed([round()]);
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    await waitFor(() => expect(document.querySelector('.screen.play')).not.toBeNull());
  };

  it('puts the CTA in the app’s pinned bar, not loose in the screen', async () => {
    const user = userEvent.setup();
    await openPlay(user);
    const cta = [...document.querySelectorAll<HTMLElement>('.screen.play button')].find((b) =>
      /Next Hole|Finish Round/i.test(b.textContent ?? '')
    )!;
    expect(cta).toBeTruthy();
    const foot = cta.closest('.screen-foot');
    expect(foot).not.toBeNull();
    // And it is the screen's own last child, so it has a floor to reach.
    expect(document.querySelector('.screen.play > .screen-foot')).toBe(foot);
  });

  it('carries three tabs and Settings, and nothing else', async () => {
    // Glare and Keep screen awake used to sit here as well. Both are in the
    // sheet the gear opens, so the row was spending two icons to save a tap on
    // settings that get set once and left alone — on the screen with the least
    // width to spare in the app.
    const user = userEvent.setup();
    await openPlay(user);
    const row = document.querySelector('.view-toggle')!;
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Hole',
      'Board',
      'Card',
      '',
    ]);
    const gear = screen.getByRole('button', { name: 'Settings' });
    expect(gear.closest('.view-toggle')).toBe(row);
    // And wearing the class that makes it a 44px target rather than shrinking
    // to its glyph — it is the grid's `auto` column, so its own width is the
    // width the row is built around.
    expect(gear.classList.contains('view-tool')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Glare mode' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Keep screen awake' })).toBeNull();
  });
});

/**
 * The Play toolbar's two groups.
 *
 * Ungrouped, the three tabs were `flex: 1` — a flex-basis of 0 — and WebKit
 * decides where to break a flex line from that basis, so three tabs that could
 * not actually shrink below "BOARD" never forced a wrap and the Settings gear
 * hung off the right edge of an iPhone. Grouping them gives the line a real
 * width to break on; the CSS half of that is pinned in `overscroll.test.ts`.
 */
describe('Play toolbar groups', () => {
  it('keeps the view tabs in one group and the toggles in the other', async () => {
    const user = userEvent.setup();
    seed([round()]);
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    await waitFor(() => expect(document.querySelector('.screen.play')).not.toBeNull());

    const tabs = document.querySelector('.view-tabs')!;
    expect(tabs).not.toBeNull();
    for (const name of ['Hole', 'Board', 'Card']) {
      expect(screen.getByRole('button', { name }).closest('.view-tabs')).toBe(tabs);
    }
    // And no tab is loose in the row, which is what made the row unbreakable.
    expect(document.querySelectorAll('.view-toggle > .seg-btn')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Settings' }).closest('.view-tabs')).toBeNull();
  });
});

/**
 * Starting a round writes it. A full phone used to ignore the false return
 * and open the card as if the round were stored.
 */
describe('a round that cannot be saved', () => {
  /** Throws on the rounds key only, the way a full phone refuses one write. */
  function refuseRounds() {
    return refuseStorageKey('press.rounds.v1');
  }

  it('shows the banner when New Round cannot be stored, and keeps the card', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');

    const restore = refuseRounds();
    try {
      await user.click(screen.getByRole('button', { name: /Start Round/i }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/Not saved/);
      // The round is on screen, not discarded with the failed write.
      expect(screen.getByRole('button', { name: 'Finish' })).toBeTruthy();
      expect(screen.getByText('Al')).toBeTruthy();
      expect(localStorage.getItem('press.rounds.v1')).toBeNull();
    } finally {
      restore();
    }
  });

  it('gives the real reason when the rounds could not be read at startup', async () => {
    const user = userEvent.setup();
    const previous = setBackend(snapshotBackend({}, () => {}, () => {}, ['press.rounds.v1']));
    try {
      render(<App />);
      await user.click(screen.getByRole('button', { name: 'Start New Round' }));
      const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
      await user.type(names[0], 'Al');
      await user.type(names[1], 'Bo');
      await user.click(screen.getByRole('button', { name: /Start Round/i }));
      const banner = (await screen.findByRole('alert')).textContent ?? '';
      expect(banner).toMatch(/Not saved/);
      expect(banner).toMatch(/couldn’t read your saved rounds/);
      // Deleting rounds to make room would not help, so it is not suggested.
      expect(banner).not.toMatch(/storage is full|make room/);
    } finally {
      setBackend(previous);
    }
  });

  it('shows the banner when a league night cannot be stored, and keeps the card', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Golf League' }));
    await screen.findByRole('heading', { name: 'Golf League' });

    const names = ['Al', 'Bo', 'Cy', 'Di'];
    const fields = document.querySelectorAll<HTMLInputElement>('.player-name');
    for (const [i, field] of [...fields].entries()) await user.type(field, names[i]);
    for (const [i, field] of screen.getAllByPlaceholderText('HCP').entries()) {
      await user.type(field, String([4, 9, 6, 12][i]));
    }

    const restore = refuseRounds();
    try {
      await user.click(screen.getByRole('button', { name: /Start League Round/ }));
      expect((await screen.findByRole('alert')).textContent).toMatch(/Not saved/);
      expect(screen.getByRole('button', { name: 'Finish' })).toBeTruthy();
      expect(screen.getByText('Al')).toBeTruthy();
      expect(localStorage.getItem('press.rounds.v1')).toBeNull();
    } finally {
      restore();
    }
  });
});

/**
 * Browsers can drop a site's data (Safari after seven days away), so Trunk
 * asks for a backup — once a round is actually finished, below the settle-up
 * on the round just finished, and as the one message on Home.
 */
describe('the prompt after the first finished round', () => {
  const finished = () =>
    round({
      status: 'in_progress',
      options: { ...round().options, stakes: { skins: 5 } },
      scores: Object.fromEntries(hs.map((h) => [h.number, { p1: 4, p2: 5 }])),
    });
  const card = () => screen.queryByRole('heading', { name: 'Keep your rounds safe' });
  const tip = () => document.querySelector('p.hint');
  const follows = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('asks to back up after Finish, below the settle-up, and only once', async () => {
    seed([finished()]);
    const user = userEvent.setup();
    const view = render(<App />);

    // It waits until a round is finished.
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();

    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: 'Finish' }));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();

    const prompt = card()!.closest('.keep-rounds')!;
    expect(prompt.textContent).toMatch(/live only in this browser/);
    expect(screen.getByRole('button', { name: 'Save a backup' })).toBeTruthy();

    // The result comes first: nothing above it, and the card after who pays whom.
    const settlement = view.container.querySelector('.settlement')!;
    expect(settlement).toBeTruthy();
    expect(follows(settlement, prompt)).toBe(true);
    expect(view.container.querySelector('.results-meta')!.previousElementSibling).toBe(
      view.container.querySelector('.results header.bar')
    );

    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(card()).toBeNull();
    expect(getSettings().firstFinishPromptDismissed).toBe(true);
    expect(getSettings().backupNudgeSnoozedAt).toBeGreaterThan(0);
    expect(getSettings().backupNudgeSnoozeCount).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();

    view.unmount();
    render(<App />);
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
  });

  it('does not ask again when Forward returns to Results from Home', async () => {
    seed([finished()]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: 'Finish' }));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(card()).toBeTruthy();

    // Left unanswered: Home carries it from here…
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(onHome()).toBe(true);
    expect(card()).toBeTruthy();

    // …and the browser's Forward back to Results does not ask a second time.
    // (Home collapses the history it pushed, so Back leaves; Forward is the
    // way back to that Results entry.)
    history.forward();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Results' })).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(card()).toBeNull();
  });

  it('does not ask on Results when a finished round is opened from Home', async () => {
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    render(<App />);
    // Due, so Home carries it…
    expect(card()).toBeTruthy();

    await user.click(screen.getByText('Test Links'));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    // …but an old round on Results is not the moment.
    expect(card()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
  });

  it('saves a backup from the prompt, then stops asking', async () => {
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    const view = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Save a backup' }));
    expect(await screen.findByText('Backup saved')).toBeTruthy();
    // The backup was the answer: it is remembered, and the way out says so.
    expect(getSettings().firstFinishPromptDismissed).toBe(true);
    expect(getSettings().lastBackupAt).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done.classList.contains('btn-secondary')).toBe(true);
    await user.click(done);
    expect(screen.queryByText('Backup saved')).toBeNull();

    view.unmount();
    render(<App />);
    expect(card()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
  });

  it('still closes when the dismissal cannot be stored', async () => {
    seed([round({ status: 'finished' })]);
    const user = userEvent.setup();
    render(<App />);
    const restore = refuseStorageKey('press.settings.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Not now' }));
      expect(card()).toBeNull();
    } finally {
      restore();
    }
    expect(getSettings().firstFinishPromptDismissed).toBe(false);
  });

  it('is still due after relaunch for a new user who never saved a setting', async () => {
    // First launch on a fresh phone: no settings stored at all.
    skipKeepPromptIfRoundsExist();
    seed([finished()]);
    const user = userEvent.setup();
    const view = render(<App />);
    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: 'Finish' }));
    expect(await screen.findByRole('heading', { name: 'Keep your rounds safe' })).toBeTruthy();

    // Closed without answering, then opened again.
    view.unmount();
    skipKeepPromptIfRoundsExist();
    render(<App />);
    expect(card()).toBeTruthy();
    expect(getSettings().firstFinishPromptDismissed).toBe(false);
  });

  describe('the Home reminder, when Settings changes the backup', () => {
    /** A later reminder on Home: three finished rounds, first ask already answered. */
    const seedReminder = () => {
      seed(['a', 'b', 'c'].map((id) => round({ id, status: 'finished', updatedAt: 5 })));
      saveSettings({ firstFinishPromptDismissed: true });
    };
    const reminder = () => screen.queryByRole('heading', { name: '3 rounds aren’t backed up' });

    it('is the one message on Home: no tip under it, and none uncovered by answering it', async () => {
      seedReminder();
      const user = userEvent.setup();
      const view = render(<App />);
      expect(reminder()).toBeTruthy();
      expect(tip()).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Not now' }));
      expect(reminder()).toBeNull();
      // Closing the card does not reveal another in the same visit.
      expect(tip()).toBeNull();

      // Next visit nothing is due, so the browser tip has the slot.
      view.unmount();
      render(<App />);
      expect(reminder()).toBeNull();
      expect(tip()).toBeTruthy();
    });

    it('goes away after a backup from Settings, without leaving Home', async () => {
      seedReminder();
      const user = userEvent.setup();
      render(<App />);
      expect(reminder()).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Settings' }));
      await user.click(await screen.findByRole('button', { name: /Back up your rounds/i }));
      expect(await screen.findByText('Backed up 3 rounds and 0 courses.')).toBeTruthy();

      expect(getSettings().lastBackupAt).toBeGreaterThan(0);
      expect(reminder()).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
    });

    it('goes away after a full restore from Settings, without leaving Home', async () => {
      seedReminder();
      const user = userEvent.setup();
      const { container } = render(<App />);
      expect(reminder()).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Settings' }));
      await screen.findByRole('dialog', { name: 'Settings' });
      const file = buildBackup(
        ['a', 'b', 'c'].map((id) => round({ id, status: 'finished', updatedAt: 5 })),
        [],
        'test',
        new Date(),
        undefined
      );
      const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
      await user.upload(
        input,
        new File([JSON.stringify(file)], 'trunk-backup.json', { type: 'application/json' })
      );

      await waitFor(() => expect(getSettings().lastBackupAt).toBeGreaterThan(0));
      expect(reminder()).toBeNull();
    });
  });
});

/**
 * In a Safari tab, Home's one message on first open is how to add Trunk to the
 * Home Screen — unless a backup is due, which comes first.
 */
describe('Home in a Safari tab', () => {
  const homeCard = () => screen.queryByRole('heading', { name: 'Add Trunk to your Home Screen' });
  const backupCard = () => screen.queryByRole('heading', { name: 'Keep your rounds safe' });
  const tip = () => document.querySelector('p.hint');

  beforeEach(() => {
    vi.spyOn(platform, 'storageRisk').mockReturnValue('evicting');
    vi.spyOn(platform, 'isIOS').mockReturnValue(true);
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the Home Screen card on an empty Home, and no grey tip', () => {
    const { container } = render(<App />);
    expect(homeCard()).toBeTruthy();
    expect(tip()).toBeNull();
    // In the flow under the empty state, not a banner above it.
    const card = homeCard()!.closest('section')!;
    const empty = container.querySelector('.empty-state')!;
    expect(empty.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows only the backup card when a backup is due', () => {
    seed([round({ status: 'finished' })]);
    render(<App />);
    expect(backupCard()).toBeTruthy();
    expect(homeCard()).toBeNull();
    expect(tip()).toBeNull();
  });

  /** Plays the seeded round to Finish and waits for Results with its card. */
  const finishRound = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: 'Finish' }));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(backupCard()).toBeTruthy();
  };
  const playable = () =>
    round({ scores: Object.fromEntries(hs.map((h) => [h.number, { p1: 4, p2: 5 }])) });

  it('after “Not now” on Results, Home holds the Home Screen card until the next launch', async () => {
    seed([playable()]);
    const user = userEvent.setup();
    const view = render(<App />);
    await finishRound(user);
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    // Focus goes to the screen heading, not <body>.
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Results' }));

    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(onHome()).toBe(true);
    expect(homeCard()).toBeNull();
    expect(backupCard()).toBeNull();
    expect(tip()).toBeNull();
    // Held in memory only: nothing stored.
    expect(getSettings().installTipDismissed).toBe(false);

    // The next launch is a new session, and the card is back.
    view.unmount();
    releaseHomeScreenCard();
    render(<App />);
    expect(homeCard()).toBeTruthy();
  });

  it('after a backup and Done on Results, Home holds it too; next launch says restore it there', async () => {
    seed([playable()]);
    const user = userEvent.setup();
    const view = render(<App />);
    await finishRound(user);
    await user.click(screen.getByRole('button', { name: 'Save a backup' }));
    const saved = await screen.findByText('Backup saved');
    await user.click(within(saved.closest('.keep-rounds') as HTMLElement).getByRole('button', { name: 'Done' }));

    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(homeCard()).toBeNull();

    view.unmount();
    releaseHomeScreenCard();
    render(<App />);
    expect(homeCard()).toBeTruthy();
    expect(
      screen.getByText('Your backup is saved. The Home Screen app starts empty, so restore it there.')
    ).toBeTruthy();
    expect(screen.queryByText(/Save a backup first/)).toBeNull();
  });

  it('a Results card left unanswered holds nothing back', async () => {
    seed([playable()]);
    const user = userEvent.setup();
    const view = render(<App />);
    await finishRound(user);
    await user.click(screen.getByRole('button', { name: 'Home' }));
    // Still due, so the backup card has Home's one slot…
    expect(backupCard()).toBeTruthy();
    // …and answered there, the Home Screen card is not held for the next visit.
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    view.unmount();
    render(<App />);
    expect(homeCard()).toBeTruthy();
  });

  it('shows neither after Got it, on the next visit too', async () => {
    const user = userEvent.setup();
    const view = render(<App />);
    await user.click(screen.getByRole('button', { name: 'Got it' }));
    expect(homeCard()).toBeNull();
    expect(getSettings().installTipDismissed).toBe(true);

    view.unmount();
    render(<App />);
    expect(homeCard()).toBeNull();
    expect(backupCard()).toBeNull();
    expect(tip()).toBeNull();
  });
});

describe('App backTo tracking, Sheet Back dismissal, hash reliability, and platform guards', () => {
  it('returns from TripScreen to Results when opened from Results, and from Play to History when opened from History', async () => {
    seed([
      round({
        id: 'r-trip',
        status: 'finished',
        trip: { id: 't1', name: 'Bandon' },
        options: { ...round().options, stakes: { skins: 5 } },
      }),
    ]);
    const user = userEvent.setup();
    render(<App />);

    // Open finished round -> Results -> TripScreen -> UI Back returns to Results.
    await user.click(screen.getByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: /Part of Bandon/ }));
    expect(await screen.findByRole('heading', { name: 'Bandon' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();

    // Go Home -> History -> open round -> View scorecard (Play) -> Back to rounds returns to History.
    await user.click(screen.getByRole('button', { name: 'Home' }));
    await user.click(await screen.findByRole('button', { name: /All 1 round/i }));
    await user.click(await screen.findByText('Test Links'));
    await user.click(await screen.findByRole('button', { name: 'View scorecard' }));
    await user.click(await screen.findByRole('button', { name: 'Back to rounds' }));
    expect(await screen.findByRole('heading', { name: 'Rounds' })).toBeTruthy();
  });

  it('closes an open Sheet on hardware Back without exiting the underlying screen, with no double-back on X close', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();

    // Open SettingsSheet on Setup, then press hardware Back -> closes sheet, stays on Setup.
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy();
    await goBack();
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: 'New Round' })).toBeTruthy();

    // Open SettingsSheet again, close via X button -> one hardware Back exits Setup to Home (no double-back).
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    await goBack();
    expect(onHome()).toBe(true);
  });

  it('keeps #live=CODE&edit=TOKEN in URL when offline so reload can retry, and guards overlapping hashchange', async () => {
    let resolveFirst!: (res: Response) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((r) => (resolveFirst = r)))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'offline' }), { status: 503 })
      );
    vi.stubGlobal('fetch', fetchMock);
    try {
      window.history.replaceState(null, '', '/#live=ROOM1111&edit=tok1');
      expect(window.location.hash).toBe('#live=ROOM1111&edit=tok1');
      render(<App />);
      expect(screen.getByRole('heading', { name: 'Opening…' })).toBeTruthy();

      // Overlapping hashchange supersedes the first request.
      window.history.replaceState(null, '', '/#live=ROOM2222&edit=tok2');
      window.dispatchEvent(new HashChangeEvent('hashchange'));

      // Offline failure keeps the hash intact so reload doesn't lose the link.
      await screen.findByRole('heading', { name: 'Can’t open that link' });
      expect(window.location.hash).toBe('#live=ROOM2222&edit=tok2');

      // Resolving the stale first request does nothing.
      resolveFirst(
        new Response(
          JSON.stringify({
            code: 'ROOM1111',
            version: 1,
            updatedAt: 1,
            expiresAt: 9e15,
            round: round(),
            scoreTs: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(screen.getByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('guards eventFromCard against double-tap duplicate room/event creation', async () => {
    seed([
      round({
        status: 'in_progress',
        event: { name: 'Club Champ', pots: { skins: 5 } },
      }),
    ]);
    let resolveRoom!: (res: Response) => void;
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if (url === '/api/live-room') {
          return new Promise<Response>((r) => (resolveRoom = r));
        }
        return Promise.resolve(new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 }));
      })
    );
    try {
      const user = userEvent.setup();
      render(<App />);
      await user.click(screen.getByText('Test Links'));
      const eventBtn = await screen.findByRole('button', { name: /Club Champ/ });
      doubleTap(eventBtn);
      await new Promise((r) => setTimeout(r, 20));
      expect(calls).toEqual(['POST /api/live-room']);
      resolveRoom(new Response(JSON.stringify({ error: 'offline' }), { status: 503 }));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('omits UpdatePrompt when isNative() is true', () => {
    const spy = vi.spyOn(native, 'isNative').mockReturnValue(true);
    try {
      const { container } = render(<App />);
      expect(container.querySelector('.update-live')).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it('seeds joined.live.version and metaTs when Cart 2 joins via #live=CODE&edit=TOKEN', async () => {
    const roomRound = round({ id: 'r-live', status: 'in_progress' });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/live-room/CART2222') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              code: 'CART2222',
              version: 7,
              updatedAt: 1000,
              expiresAt: 9e15,
              round: roomRound,
              scoreTs: { 1: { p1: 1000 } },
              metaTs: { presses: 1200, wolf: { 1: 1100 } },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      window.history.replaceState(null, '', '/#live=CART2222&edit=tok-cart2');
      expect(window.location.hash).toBe('#live=CART2222&edit=tok-cart2');
      render(<App />);
      expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();
      const saved = JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[];
      expect(saved).toHaveLength(1);
      expect(saved[0].live).toEqual({
        code: 'CART2222',
        token: 'tok-cart2',
        scoreTs: { 1: { p1: 1000 } },
        version: 7,
        metaTs: { presses: 1200, wolf: { 1: 1100 } },
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('passes metaTs.status when flushing a pending finished live round', async () => {
    const finishedLive = round({
      id: 'r-pending-fin',
      status: 'finished',
      updatedAt: 54321,
      live: { code: 'FIN12345', token: 'tok-fin', scoreTs: {} },
    });
    seed([finishedLive]);
    window.sessionStorage.setItem('trunk.livePendingFinish', JSON.stringify([finishedLive.id]));
    const bodies: unknown[] = [];
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/live-room/FIN12345' && init?.method === 'PUT') {
        bodies.push(JSON.parse(String(init.body)));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              code: 'FIN12345',
              version: 2,
              updatedAt: 54321,
              expiresAt: 9e15,
              round: finishedLive,
              scoreTs: {},
              metaTs: { status: 54321 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      render(<App />);
      await waitFor(() => expect(bodies).toHaveLength(1));
      expect(bodies[0]).toMatchObject({ metaTs: { status: 54321 } });
      await waitFor(() =>
        expect(window.sessionStorage.getItem('trunk.livePendingFinish')).toBeNull()
      );
    } finally {
      window.sessionStorage.removeItem('trunk.livePendingFinish');
      vi.unstubAllGlobals();
    }
  });
});

describe('incoming live identity', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.removeItem('trunk.livePendingFinish');
  });
  const read = () => JSON.parse(localStorage.getItem('press.rounds.v1')!) as Round[];
  const local = round({ course: 'Local', status: 'finished' });
  const response = (over: Partial<Round> = {}) => Response.json({
    code: 'ROOM1234', version: 3, updatedAt: 10, expiresAt: 9e15,
    round: round({ course: 'Remote', ...over }), scoreTs: {},
  });

  it('reuses the Cart 2 identity on reload and preserves the unrelated round through GET and PUT', async () => {
    const { applyRemoteRoom, fetchLiveRoom, pushLiveRoom } = await import('./liveSync');
    const { saveRound } = await import('./storage');
    seed([local]);
    vi.stubGlobal('fetch', async () => response({ updatedAt: 99 }));
    let joinedId: string | undefined;
    for (let i = 0; i < 2; i++) {
      history.replaceState(null, '', '/#live=ROOM1234&edit=token');
      const app = render(<App />);
      await screen.findByRole('button', { name: 'Finish' });
      app.unmount();
      const joined = read().find((r) => r.live?.code === 'ROOM1234')!;
      expect(joined.id).not.toBe(local.id);
      joinedId ??= joined.id;
      expect(joined.id).toBe(joinedId);
      for (const res of [await fetchLiveRoom('ROOM1234'), await pushLiveRoom(joined)]) {
        if (res.status !== 'ok') throw Error('Unexpected sync failure');
        const merged = applyRemoteRoom({ ...joined, updatedAt: 0 }, res.room, false);
        expect(merged.id).toBe(joinedId);
        saveRound(merged);
      }
      expect(read()).toHaveLength(2);
      expect(read().find((r) => r.id === local.id)).toEqual(local);
    }
  });

  it('never saves an invalid Cart 2 response', async () => {
    seed([local]);
    vi.stubGlobal('fetch', async () => response({ players: [] }));
    history.replaceState(null, '', '/#live=ROOM1234&edit=token');
    render(<App />);
    await screen.findByText("That live room data couldn't be read.");
    expect(read()).toEqual([local]);
  });

  it('saves spectator snapshots under a fresh id without credentials', async () => {
    seed([local]);
    vi.stubGlobal('fetch', async () => response({ live: { code: 'ROOM1234', token: 'secret' } }));
    history.replaceState(null, '', '/#live=ROOM1234');
    render(<App />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Save copy' }));
    expect(read()).toHaveLength(2);
    expect(read().find((r) => r.id === local.id)).toEqual(local);
    expect(read().find((r) => r.course === 'Remote')?.live).toBeUndefined();
  });

  it.each([403, 413])('drops pending finishes after %i', async (status) => {
    seed([{ ...local, live: { code: 'ROOM1234', token: 't' } }]);
    sessionStorage.setItem('trunk.livePendingFinish', JSON.stringify([local.id]));
    const send = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', send);
    render(<App />);
    await waitFor(() => expect(sessionStorage.getItem('trunk.livePendingFinish')).toBeNull());
    expect(send).toHaveBeenCalledOnce();
  });
});
