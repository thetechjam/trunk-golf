// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import { encodeRound } from './shareLink';
import { forgetReloadForTests, reloadForNewBuild } from './staleBuild';

/**
 * A screen's file a newer build deleted, asked for from Home and from the
 * forms: where the reload is free and where it is not, and a reload that
 * never happens.
 *
 * React.lazy keeps what each import came to for the life of the page, so
 * each test here breaks a different file.
 */

const files = vi.hoisted(() => {
  const fail = new Set<string>();
  /** The file's export throws Chromium's error for a deleted file while `fail` has it. */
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

vi.mock('./screens/Setup', async (orig) => files.gone('Setup', await orig()));
vi.mock('./screens/ScrambleSetup', async (orig) => files.gone('ScrambleSetup', await orig()));
vi.mock('./screens/Stats', async (orig) => files.gone('Stats', await orig()));
vi.mock('./screens/LeagueSetup', async (orig) => files.gone('LeagueSetup', await orig()));
vi.mock('./screens/History', async (orig) => files.gone('History', await orig()));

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
    stakes: { skins: 5 },
  },
  scores: Object.fromEntries(hs.map((h) => [h.number, { p1: 4, p2: 5 }])),
  wolf: {},
  status: 'finished',
  ...over,
});
/** A round somebody else sent, which this phone has never seen. */
const sent = round({
  id: 'sent1234',
  course: 'Someone Else’s Club',
  players: [
    { id: 'a1b2c3d4', name: 'Al' },
    { id: 'e5f6g7h8', name: 'Bo' },
  ],
  scores: { 1: { a1b2c3d4: 4, e5f6g7h8: 5 } },
});
const seed = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const snag = () => screen.queryByRole('heading', { name: 'Trunk hit a snag' });
const storedHint = () => sessionStorage.getItem('trunk.resumeAfterReload');

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetReloadForTests();
  localStorage.clear();
  sessionStorage.clear();
  files.fail.clear();
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
});
afterEach(() => {
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe('a screen’s file a newer build deleted', () => {
  it('reloads for New Round’s own file, opened from Home: nothing was typed yet', async () => {
    const user = userEvent.setup();
    render(<App />);
    files.fail.add('Setup');
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(snag()).toBeNull();
    expect(storedHint()).toBeNull();
  });

  it('reloads nothing for a scramble’s own file when an event draft is carried into it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Event' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Scramble' }));
    await user.type(screen.getByPlaceholderText('Charity Scramble'), 'Club Cup');

    files.fail.add('ScrambleSetup');
    await user.click(screen.getByRole('button', { name: /Next: your team/ }));

    // The draft is only in this page: the error screen, which keeps the page.
    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('trunk.missingModuleReloadAt')).toBeNull();
  });

  it('reloads from Home after a round sent by link and not kept: Home has nothing to lose', async () => {
    seed([round()]);
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Sent to you')).toBeTruthy();

    // Back to Home; the round sent stays in memory, unkept, for Forward.
    act(() => history.back());
    const stats = await screen.findByRole('button', { name: /Stats/ });
    files.fail.add('Stats');
    await user.click(stats);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(snag()).toBeNull();
    // Nothing to reopen: the round sent was never kept, and Stats is no round.
    expect(storedHint()).toBeNull();
    expect(localStorage.getItem('press.rounds.v1')).not.toContain('sent1234');
  });

  it('reloads nothing on a screen opened over a round sent by link and not kept, which Back returns to', async () => {
    // The board asks the server; nobody answers.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    render(<App />);
    expect(await screen.findByText('Sent to you')).toBeTruthy();

    // An event link followed over it, in this tab.
    act(() => {
      window.history.pushState(null, '', '/#event=ABCD2345');
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await waitFor(() => expect(history.state).toMatchObject({ view: 'event' }));

    // A file gone here would reload the round sent away from under it.
    expect(reloadForNewBuild({ reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    act(() => history.back());
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(screen.getByText('Someone Else’s Club')).toBeTruthy();
  });

  it('shows the error after ten seconds when the reload never happens, and the guard refuses another', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Enough rounds that Home offers them all.
    seed(Array.from({ length: 7 }, (_, i) => round({ id: `r${i}`, createdAt: i, updatedAt: i })));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<App />);

    files.fail.add('LeagueSetup');
    await user.click(screen.getByRole('button', { name: 'Golf League' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Stop pressed: the page stays. Until the wait is up, still the reload's.
    await act(() => vi.advanceTimersByTimeAsync(8_000));
    expect(snag()).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2_100));
    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();

    // Another file gone, well inside the thirty seconds: no second reload.
    await user.click(screen.getByRole('button', { name: 'Return to Home' }));
    files.fail.add('History');
    await user.click(await screen.findByRole('button', { name: /All 7 rounds/ }));
    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
