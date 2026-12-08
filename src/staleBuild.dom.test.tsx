// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import { forgetReloadForTests } from './staleBuild';

/**
 * A screen whose file a newer build has deleted, opened in a tab still on the
 * old one: Finish at the end of a round, in the tab that did not take the
 * update. It used to end on "Trunk hit a snag" at the settle-up. Now the page
 * reloads into the new build with the round written down to reopen, and only
 * a failure the reload did not cure gets the error screen.
 *
 * Each lazy screen caches what its import came to for the life of the page,
 * as React.lazy does: a screen made to fail here stays failed (or waiting on
 * a reload that never comes) for the rest of this file, so each test breaks
 * a different one.
 */

const fail = vi.hoisted(() => new Set<string>());
const missing = (name: string) =>
  new TypeError(`Failed to fetch dynamically imported module: https://trunk.golf/assets/${name}-0ld0ld.js`);

// The real modules, unless a test says the file is gone. The failure surfaces
// where the screen is taken out of its module, in the same promise the
// import would have rejected: Vitest wraps an error thrown by a mock factory
// in its own message, which no browser would send.
vi.mock('./screens/Results', async (orig) => {
  const real = await orig<typeof import('./screens/Results')>();
  return {
    ...real,
    get Results() {
      if (fail.has('Results')) throw missing('Results');
      return real.Results;
    },
  };
});
vi.mock('./screens/Stats', async (orig) => {
  const real = await orig<typeof import('./screens/Stats')>();
  return {
    ...real,
    get Stats() {
      if (fail.has('Stats')) throw missing('Stats');
      return real.Stats;
    },
  };
});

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
  status: 'in_progress',
  ...over,
});
const seed = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const stored = (): Round[] => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]');

const snag = () => screen.queryByRole('heading', { name: 'Trunk hit a snag' });
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetReloadForTests();
  localStorage.clear();
  sessionStorage.clear();
  fail.clear();
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
});
afterEach(() => {
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.restoreAllMocks();
});

describe('a screen whose file a newer build deleted', () => {
  it('reloads into the new build at Finish, with the round to reopen, and no error screen', async () => {
    seed([round()]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    const finish = await screen.findByRole('button', { name: 'Finish' });

    // Finish is what opens Results, and its file is gone by now.
    fail.add('Results');
    await user.click(finish);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    // Waiting on the page to go, not on the error screen.
    await new Promise((r) => setTimeout(r, 20));
    expect(snag()).toBeNull();
    // The round was saved before Results was asked for, and is the one to reopen.
    expect(stored()[0].status).toBe('finished');
    expect(JSON.parse(sessionStorage.getItem('trunk.resumeAfterReload')!)).toEqual({
      view: 'results',
      roundId: 'r1',
    });
  });

  it('shows the error screen when this tab has just reloaded for it', async () => {
    seed([round({ status: 'finished' })]);
    // The reload a moment ago did not bring the file back.
    sessionStorage.setItem('trunk.missingModuleReloadAt', String(Date.now() - 1000));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fail.add('Stats');
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Stats/ }));
    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();
    expect(screen.getByText(/Failed to fetch dynamically imported module/)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});
