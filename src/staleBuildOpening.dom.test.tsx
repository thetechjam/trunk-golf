// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import App from './App';
import type { Round } from './types';
import type { ScreenFile } from './lazyScreens';
import { forgetReloadForTests } from './staleBuild';

/**
 * An event or live link is held while the screen it opens loads, "Opening…"
 * on screen meanwhile. Back closes that as it closes any link: when the load
 * comes in after, it opens nothing, and a load that failed reloads nothing.
 */

const held = vi.hoisted(() => ({
  /** Files whose load waits on the test. */
  files: new Set<string>(),
  waiting: [] as { resolve: () => void; reject: (err: unknown) => void }[],
}));

vi.mock('./lazyScreens', async (orig) => {
  const real = await orig<typeof import('./lazyScreens')>();
  return {
    ...real,
    loadScreen: (name: ScreenFile) =>
      held.files.has(name)
        ? new Promise((resolve, reject) =>
            held.waiting.push({ resolve: () => resolve(real.loadScreen(name)), reject })
          )
        : real.loadScreen(name),
  };
});

const room: Round = {
  id: 'r-live',
  course: 'Someone Else’s Club',
  date: '2026-09-11',
  createdAt: 1,
  updatedAt: 2,
  players: [
    { id: 'a1b2c3d4', name: 'Al' },
    { id: 'e5f6g7h8', name: 'Bo' },
  ],
  holes: Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
  games: ['skins'],
  options: {
    useNet: false,
    stablefordMode: 'standard',
    loneWolfMultiplier: 2,
    blindWolfMultiplier: 3,
    stakes: { skins: 5 },
  },
  scores: {},
  wolf: {},
  status: 'in_progress',
};

const links = [
  { name: 'an event link', link: '#event=ABCD2345', file: 'EventBoard' },
  { name: 'a live link for watching', link: '#live=ROOMAAAA', file: 'LiveViewer' },
  { name: 'a live link for scoring', link: '#live=CART2222&edit=tok2', file: 'Play' },
];

const missing = () =>
  new TypeError('Failed to fetch dynamically imported module: https://trunk.golf/assets/x-0ld0ld.js');
const home = () => screen.queryByRole('button', { name: 'Start New Round' });
const stored = (): Round[] => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]');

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
  held.files.clear();
  held.waiting.length = 0;
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  // The live room answers for the join; the event board and the viewer's
  // own requests are never answered.
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) =>
      String(input) === '/api/live-room/CART2222'
        ? Promise.resolve(
            new Response(
              JSON.stringify({ code: 'CART2222', version: 1, updatedAt: 1000, expiresAt: 9e15, round: room, scoreTs: {} }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          )
        : new Promise(() => {})
    )
  );
});
afterEach(() => {
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe.each(links)('$name, Back while its screen loads', ({ link, file }) => {
  const backDuringLoad = async () => {
    render(<App />);
    held.files.add(file);
    follow(link);
    expect(screen.getByRole('heading', { name: 'Opening…' })).toBeTruthy();
    await waitFor(() => expect(held.waiting).toHaveLength(1));

    act(() => history.back());
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Opening…' })).toBeNull());
    expect(home()).toBeTruthy();
  };

  it('opens nothing when the load comes in after', async () => {
    await backDuringLoad();
    await act(async () => held.waiting[0].resolve());
    await new Promise((r) => setTimeout(r, 20));

    expect(home()).toBeTruthy();
    expect(history.state).toMatchObject({ view: 'home', depth: 0 });
    expect(stored()).toEqual([]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads nothing when the load fails after', async () => {
    await backDuringLoad();
    await act(async () => held.waiting[0].reject(missing()));
    await new Promise((r) => setTimeout(r, 20));

    expect(home()).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Can’t open that link' })).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    expect(window.location.hash).toBe('');
  });
});
