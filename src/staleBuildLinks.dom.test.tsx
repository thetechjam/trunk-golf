// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round, SavedCourse, SavedLeaguePreset } from './types';
import { encodeRound } from './shareLink';
import { encodeCourse } from './shareCourse';
import { encodeLeaguePreset } from './shareLeague';
import { preloadScreens } from './lazyScreens';
import { forgetReloadForTests } from './staleBuild';

/**
 * A link followed in a tab left on an old build, after another tab took the
 * update and the new worker deleted the old build's files.
 *
 * The round reader (shareLink) is in the bundle every page starts with; the
 * course and league readers are files of their own, loaded as the link
 * arrives. Either way the screen the link opens is a file of its own too, and
 * may be gone. It is loaded while the link is still in hand: where a reload is
 * free, the page reloads with the link in the address bar and the new build
 * opens it. Over New Round nothing reloads and nothing is lost; and a reload
 * this tab has just had says it cannot open the link.
 */

const files = vi.hoisted(() => {
  const fail = new Set<string>();
  /**
   * A module whose `name` export throws Chromium's error while `fail` has
   * it: what loading a deleted file rejects with. Thrown on reading the
   * export, as Vitest wraps an error thrown by a mock factory in a message
   * of its own, which no browser sends.
   */
  const gone = (name: string, real: Record<string, unknown>) =>
    Object.defineProperty({ ...real }, name, {
      enumerable: true,
      get() {
        if (fail.has(name)) {
          throw new TypeError(
            `Failed to fetch dynamically imported module: https://trunk.golf/assets/${name}-0ld0ld.js`
          );
        }
        return real[name];
      },
    });
  return { fail, gone };
});

vi.mock('./screens/EventBoard', async (orig) => files.gone('EventBoard', await orig()));
vi.mock('./screens/LiveViewer', async (orig) => files.gone('LiveViewer', await orig()));
vi.mock('./screens/Results', async (orig) => files.gone('Results', await orig()));
vi.mock('./screens/Arrival', async (orig) => files.gone('Arrival', await orig()));
vi.mock('./screens/ArrivingCourse', async (orig) => files.gone('ArrivingCourse', await orig()));
vi.mock('./screens/ArrivingLeague', async (orig) => files.gone('ArrivingLeague', await orig()));
vi.mock('./screens/Play', async (orig) => files.gone('Play', await orig()));
vi.mock('./screens/Setup', async (orig) => files.gone('Setup', await orig()));
vi.mock('./screens/LeagueSetup', async (orig) => files.gone('LeagueSetup', await orig()));

const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
/** A round somebody else sent. */
const sent: Round = {
  id: 'sent1234',
  course: 'Someone Else’s Club',
  date: '2026-09-11',
  createdAt: 1,
  updatedAt: 2,
  players: [
    { id: 'a1b2c3d4', name: 'Al' },
    { id: 'e5f6g7h8', name: 'Bo' },
  ],
  holes: hs,
  games: ['skins'],
  options: {
    useNet: false,
    stablefordMode: 'standard',
    loneWolfMultiplier: 2,
    blindWolfMultiplier: 3,
    stakes: { skins: 5 },
  },
  scores: { 1: { a1b2c3d4: 4, e5f6g7h8: 5 } },
  wolf: {},
  status: 'finished',
};
const course: SavedCourse = {
  id: 'local001',
  name: 'Torrey Pines South',
  holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
};
const league: SavedLeaguePreset = {
  id: 'lp1',
  name: 'Deerfield Thursday League',
  course: { name: 'Deerfield Golf Club', holes: hs },
  rules: { strokeBaseline: 'foursome', teamFormat: 'bestBall', maxStrokes: 9, maxScore: 9, autoOrderAB: true },
  updatedAt: 100,
};

const seed = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const heading = (name: string | RegExp) => screen.findByRole('heading', { name });

interface Kind {
  /** What the link is, and the file of the screen it opens. */
  name: string;
  file: string;
  link: () => Promise<string>;
  /** What this phone has before the link arrives. */
  before?: () => void;
  /** The link's screen is up. */
  opened: () => Promise<unknown>;
}

const kinds: Kind[] = [
  {
    name: 'an event link',
    file: 'EventBoard',
    link: async () => '#event=ABCD2345',
    opened: () => waitFor(() => expect(history.state).toMatchObject({ view: 'event' })),
  },
  {
    name: 'a live link for watching',
    file: 'LiveViewer',
    link: async () => '#live=ROOMAAAA',
    opened: () => heading('Live Round'),
  },
  {
    name: 'a round link for a round new here',
    file: 'Results',
    link: async () => `#r=${await encodeRound(sent)}`,
    opened: () => screen.findByText('Sent to you'),
  },
  {
    name: 'a round link for a round already here',
    file: 'Arrival',
    link: async () => `#r=${await encodeRound(sent)}`,
    before: () => seed([{ ...sent, scores: { 1: { a1b2c3d4: 3, e5f6g7h8: 5 } } }]),
    opened: () => heading(/this round/),
  },
  {
    name: 'a course link',
    file: 'ArrivingCourse',
    link: async () => `#c=${await encodeCourse(course)}`,
    opened: () => heading('A course was sent to you'),
  },
  {
    name: 'a league link',
    file: 'ArrivingLeague',
    link: async () => `#l=${await encodeLeaguePreset(league)}`,
    opened: () => heading('A league setup was sent to you'),
  },
];

const UNLOADED =
  'Trunk could not load what it needs to open this link. Check your connection, then open the link again.';
const BUSY =
  'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.';

/** Followed in this tab, as a browser does it: push, pop, hashchange. */
const follow = (link: string) =>
  act(() => {
    window.history.pushState(null, '', `/${link}`);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetReloadForTests();
  localStorage.clear();
  sessionStorage.clear();
  files.fail.clear();
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  // The event board and the live viewer ask the server; nobody answers.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe.each(kinds)('$name whose screen’s file is gone', (kind) => {
  it('reloads at launch with the link in the address bar, and the new build opens it', async () => {
    kind.before?.();
    const link = await kind.link();
    history.replaceState(null, '', `/${link}`);
    files.fail.add(kind.file);
    render(<App />);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe(link);
    expect(screen.queryByRole('heading', { name: 'Trunk hit a snag' })).toBeNull();

    // The next load, on the new build: a new page, and the file is there.
    cleanup();
    forgetReloadForTests();
    files.fail.clear();
    render(<App />);
    await kind.opened();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads from an idle Home with the link in the address bar', async () => {
    kind.before?.();
    const link = await kind.link();
    render(<App />);
    files.fail.add(kind.file);
    follow(link);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe(link);
  });

  it('reloads nothing over New Round, says to update first, and keeps what was typed', async () => {
    kind.before?.();
    const link = await kind.link();
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await heading('New Round')).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');

    files.fail.add(kind.file);
    follow(link);

    expect(await screen.findByText(BUSY)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    expect(await heading('New Round')).toBeTruthy();
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });

  it('says it cannot open the link when this tab has just reloaded for a newer build', async () => {
    kind.before?.();
    sessionStorage.setItem('trunk.missingModuleReloadAt', String(Date.now() - 1000));
    history.replaceState(null, '', `/${await kind.link()}`);
    files.fail.add(kind.file);
    render(<App />);

    expect(await heading('Can’t open that link')).toBeTruthy();
    expect(screen.getByText(UNLOADED)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    // Not left for a reload that is not coming.
    expect(window.location.hash).toBe('');
  });
});

describe('a link whose reload never happens (Stop pressed)', () => {
  afterEach(() => {
    forgetReloadForTests();
    vi.useRealTimers();
  });

  it('says it cannot open the link after ten seconds, and lets the link go', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const link = `#c=${await encodeCourse(course)}`;
    history.replaceState(null, '', `/${link}`);
    files.fail.add('ArrivingCourse');
    render(<App />);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await act(() => vi.advanceTimersByTimeAsync(8_000));
    expect(screen.queryByRole('heading', { name: 'Can’t open that link' })).toBeNull();
    expect(window.location.hash).toBe(link);

    await act(() => vi.advanceTimersByTimeAsync(2_100));
    expect(await heading('Can’t open that link')).toBeTruthy();
    expect(screen.getByText(UNLOADED)).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves the address bar alone if something else is in it by then', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const link = `#c=${await encodeCourse(course)}`;
    history.replaceState(null, '', `/${link}`);
    files.fail.add('ArrivingCourse');
    render(<App />);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Put there meanwhile without a hashchange: not the link's to take.
    history.replaceState(history.state, '', '/#elsewhere');
    await act(() => vi.advanceTimersByTimeAsync(10_100));
    expect(await heading('Can’t open that link')).toBeTruthy();
    expect(window.location.hash).toBe('#elsewhere');
  });

  it('lets the link go under StrictMode too, which runs the link effect twice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const link = `#c=${await encodeCourse(course)}`;
    history.replaceState(null, '', `/${link}`);
    files.fail.add('ArrivingCourse');
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe(link);
    await act(() => vi.advanceTimersByTimeAsync(10_100));
    expect(await heading('Can’t open that link')).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe.each(kinds)('$name under StrictMode, which runs the link effect twice', (kind) => {
  const strict = () =>
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

  it('reloads once when its screen’s file is gone, with the link back', async () => {
    kind.before?.();
    const link = await kind.link();
    history.replaceState(null, '', `/${link}`);
    files.fail.add(kind.file);
    strict();

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe(link);
  });

  it('opens it once when the file is there', async () => {
    kind.before?.();
    history.replaceState(null, '', `/${await kind.link()}`);
    strict();

    await kind.opened();
    await new Promise((r) => setTimeout(r, 20));
    expect(reload).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
    // One entry over Home at most: the second run of the effect opened nothing.
    expect((history.state as { depth?: number } | null)?.depth ?? 0).toBeLessThanOrEqual(1);
  });
});

describe('a live link for scoring whose card’s file is gone', () => {
  const JOIN = '#live=CART2222&edit=tok2';
  const room = { ...sent, id: 'r-live', status: 'in_progress' as const };
  const roomServer = () =>
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input) === '/api/live-room/CART2222'
            ? new Response(
                JSON.stringify({
                  code: 'CART2222',
                  version: 1,
                  updatedAt: 1000,
                  expiresAt: 9e15,
                  round: room,
                  scoreTs: {},
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
              )
            : new Response(null, { status: 204 })
        )
      )
    );
  /** The joined round is saved on this phone. */
  const joined = () =>
    (JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[]).some((r) => r.id === 'r-live');

  it('reloads at launch with the link in the address bar, nothing saved, and the new build joins', async () => {
    roomServer();
    history.replaceState(null, '', `/${JOIN}`);
    files.fail.add('Play');
    render(<App />);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe(JOIN);
    // The join waits for the card: nothing saved, nothing to resume.
    expect(joined()).toBe(false);
    expect(sessionStorage.getItem('trunk.resumeAfterReload')).toBeNull();

    // The next load, on the new build: a new page, and the card's file is there.
    cleanup();
    forgetReloadForTests();
    files.fail.clear();
    render(<App />);
    await waitFor(() => expect(history.state).toMatchObject({ view: 'play', depth: 1 }));
    expect(joined()).toBe(true);
    expect(window.location.hash).toBe('');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads once under StrictMode, which runs the link effect twice, with the link back', async () => {
    roomServer();
    history.replaceState(null, '', `/${JOIN}`);
    files.fail.add('Play');
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe(JOIN);
    expect(joined()).toBe(false);
  });

  it('joins once under StrictMode when the card’s file is there, as without it', async () => {
    roomServer();
    history.replaceState(null, '', `/${JOIN}`);
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    await waitFor(() => expect(history.state).toMatchObject({ view: 'play', depth: 1 }));
    await new Promise((r) => setTimeout(r, 20));
    // One entry over Home, as the join without StrictMode leaves it.
    expect(history.state).toMatchObject({ view: 'play', depth: 1 });
    const saved = (JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[]).filter(
      (r) => r.id === 'r-live'
    );
    expect(saved).toHaveLength(1);
    expect(window.location.hash).toBe('');
    expect(reload).not.toHaveBeenCalled();
  });

  it('says it cannot open the link when this tab has just reloaded for a newer build', async () => {
    roomServer();
    sessionStorage.setItem('trunk.missingModuleReloadAt', String(Date.now() - 1000));
    history.replaceState(null, '', `/${JOIN}`);
    files.fail.add('Play');
    render(<App />);

    expect(await heading('Can’t open that link')).toBeTruthy();
    expect(screen.getByText(UNLOADED)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(joined()).toBe(false);
    expect(window.location.hash).toBe('');
  });

  it('reloads nothing over New Round, says to update first, and keeps what was typed', async () => {
    roomServer();
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await heading('New Round')).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');

    files.fail.add('Play');
    follow(JOIN);

    expect(await screen.findByText(BUSY)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(joined()).toBe(false);
    expect(window.location.hash).toBe('');
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    expect(await heading('New Round')).toBeTruthy();
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });
});

describe('a league link opened into Golf League, whose file is gone', () => {
  it('reloads: the setup is saved by then and its link gone, so the error screen would keep nothing', async () => {
    history.replaceState(null, '', `/#l=${await encodeLeaguePreset(league)}`);
    const user = userEvent.setup();
    render(<App />);
    await heading('A league setup was sent to you');

    files.fail.add('LeagueSetup');
    await user.click(screen.getByRole('button', { name: /Save & open Golf League/ }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('heading', { name: 'Trunk hit a snag' })).toBeNull();
  });
});

describe('warming the next screen', () => {
  it.each([
    [false, 'Setup'],
    [true, 'Play'],
  ])('reloads nothing when its file is gone (active round: %s)', async (active, file) => {
    // In memory first, so the warming's load settles within the wait below.
    await (file === 'Play' ? import('./screens/Play') : import('./screens/Setup'));
    files.fail.add(file);
    const ran = vi.fn();
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      cb();
      ran();
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', () => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      preloadScreens(active);
      expect(ran).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 20));
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('trunk.missingModuleReloadAt')).toBeNull();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});
