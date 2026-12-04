// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import App from './App';
import type { Round } from './types';
import { SHARE_FORMAT, encodeRound, packRound, toPayload } from './shareLink';

/**
 * A link that arrives on a copy of Trunk too old to read it.
 *
 * The app is precached and a release waits to be applied, so the first open
 * after one runs the copy before it. That copy used to drop a live or event
 * link on the floor and show Home, or refuse a round with a game it did not
 * have — while the build that could open it was already downloading. Now it
 * says it is updating, leaves the link in the address bar for the reload, and
 * says plainly what went wrong if no newer build comes.
 */

const registration = {
  update: vi.fn(() => Promise.resolve()),
} as unknown as ServiceWorkerRegistration;
let registered: ((url: string, r?: ServiceWorkerRegistration) => void) | undefined;
let newBuild: ((v: boolean) => void) | undefined;
const applyUpdate = vi.fn((_reload?: boolean) => Promise.resolve());

// The real plugin needs a service worker, which happy-dom does not have. This
// stands in with a server that has nothing newer to offer, unless a test says
// a new build is waiting.
vi.mock('virtual:pwa-register/react', async () => {
  const { useState } = await import('react');
  return {
    useRegisterSW: (opts?: {
      onRegisteredSW?: (url: string, r?: ServiceWorkerRegistration) => void;
    }) => {
      const [needRefresh, setNeedRefresh] = useState(false);
      registered = opts?.onRegisteredSW;
      newBuild = setNeedRefresh;
      return {
        needRefresh: [needRefresh, setNeedRefresh],
        offlineReady: [false, vi.fn()],
        updateServiceWorker: applyUpdate,
      };
    },
  };
});

const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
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

/** A round link as a later Trunk, with a newer share format, would write it. */
const fromNewerTrunk = async () =>
  `#r=${await toPayload({ ...packRound(sent), v: SHARE_FORMAT + 1 })}`;

const launchWith = (hash: string) => {
  window.history.replaceState(null, '', `/${hash}`);
  render(<App />);
};

/** The worker registers and the check for a newer build comes back empty. */
const noNewerBuild = () => act(async () => registered?.('/sw.js', registration));

const home = () => screen.queryByRole('button', { name: 'Start New Round' });
const updating = () => screen.queryByRole('heading', { name: 'Updating Trunk…' });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  registered = undefined;
  applyUpdate.mockClear();
  Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  window.history.replaceState(null, '', '/');
});

describe('a kind of link this copy has never heard of', () => {
  it('says it is updating, not Home, and keeps the link for the reload', () => {
    launchWith('#zzz=ABC');
    expect(updating()).not.toBeNull();
    expect(screen.getByText('This link needs the newest version of Trunk. One moment.')).toBeTruthy();
    expect(home()).toBeNull();
    expect(window.location.hash).toBe('#zzz=ABC');
  });

  it('says the link is damaged when there is no newer build, and lets go of it', async () => {
    launchWith('#zzz=ABC');
    await noNewerBuild();
    expect(await screen.findByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    expect(screen.getByText('That link is damaged or incomplete.')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('asks for a connection when there is none', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    launchWith('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    expect(
      screen.getByText(
        'This link needs a newer version of Trunk than this phone has saved. Connect to the internet and open the link again.'
      )
    ).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('is noticed on an app that is already open', async () => {
    launchWith('');
    await noNewerBuild();
    expect(home()).not.toBeNull();
    act(() => {
      window.history.replaceState(null, '', '/#zzz=ABC');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(updating()).not.toBeNull();
  });

  it('leaves a fragment that is nobody’s link alone', () => {
    launchWith('#top');
    expect(updating()).toBeNull();
    expect(home()).not.toBeNull();
  });
});

describe('a round made by a newer Trunk', () => {
  it('puts the link back and waits on the newer build', async () => {
    const hash = await fromNewerTrunk();
    launchWith(hash);
    await waitFor(() => expect(updating()).not.toBeNull());
    expect(window.location.hash).toBe(hash);
  });

  it('says it was made by a newer version when no newer build comes', async () => {
    const hash = await fromNewerTrunk();
    launchWith(hash);
    await waitFor(() => expect(updating()).not.toBeNull());
    await noNewerBuild();
    expect(await screen.findByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    expect(
      screen.getByText('That link was made by a newer version of Trunk. Update the app and try again.')
    ).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('does the same under StrictMode, whose double effect run once lost a link', async () => {
    const hash = await fromNewerTrunk();
    window.history.replaceState(null, '', `/${hash}`);
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );
    await waitFor(() => expect(updating()).not.toBeNull());
    expect(window.location.hash).toBe(hash);
    await noNewerBuild();
    expect(await screen.findByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

describe('links this copy reads, as before', () => {
  it('opens a round link on its results', async () => {
    launchWith(`#r=${await encodeRound(sent)}`);
    expect(updating()).toBeNull();
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('opens a live link on the live board', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'ROOMAAAA',
              version: 1,
              updatedAt: 1,
              expiresAt: 9e15,
              round: { ...sent, status: 'in_progress' },
              scoreTs: {},
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
      )
    );
    launchWith('#live=ROOMAAAA');
    expect(updating()).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Someone Else’s Club' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

describe('a new build on Home', () => {
  it('is applied by itself, but not while a sheet is open over Home', async () => {
    const user = userEvent.setup();
    launchWith('');
    // A registration with the new build waiting in it, to be told to take over.
    const waiting = { ...registration, waiting: new EventTarget() };
    await act(async () => registered?.('/sw.js', waiting as unknown as ServiceWorkerRegistration));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    act(() => newBuild?.(true));
    // Settings can hold something half typed: offer the update, do not take it.
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(screen.getByText('A new version of Trunk is ready.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(applyUpdate).toHaveBeenCalledWith(true));
    expect(screen.queryByText('A new version of Trunk is ready.')).toBeNull();
  });
});

/**
 * The same links arriving on an app that is open on something a reload would
 * lose. Waiting on a newer build ends in a reload, so there the link is
 * refused with a way forward instead, and the user's screen is left alone.
 */
describe('a link this copy cannot read, arriving mid-task', () => {
  const BUSY =
    'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.';

  const follow = (hash: string) =>
    act(() => {
      window.history.replaceState(window.history.state, '', `/${hash}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

  /** On New Round, with a player's name typed in. */
  const inNewRound = async () => {
    const user = userEvent.setup();
    launchWith('');
    await noNewerBuild();
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');
    return user;
  };

  const refusedThenBack = async (user: ReturnType<typeof userEvent.setup>) => {
    expect(await screen.findByText(BUSY)).toBeTruthy();
    expect(updating()).toBeNull();
    expect(window.location.hash).toBe('');
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
  };

  it('shows a notice over New Round, which keeps what was typed', async () => {
    await inNewRound();
    follow('#zzz=ABC');
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    expect(updating()).toBeNull();
    expect(window.location.hash).toBe('');
    // Still New Round, still holding the name typed before the link came.
    expect(screen.getByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });

  it('lets the notice be dismissed', async () => {
    const user = await inNewRound();
    follow('#zzz=ABC');
    await user.click(screen.getByRole('button', { name: 'Dismiss link notice' }));
    expect(screen.queryByText(BUSY)).toBeNull();
    expect(screen.getByRole('heading', { name: 'New Round' })).toBeTruthy();
  });

  it('is refused the same way when it is a round from a newer Trunk', async () => {
    const user = await inNewRound();
    follow(await fromNewerTrunk());
    await refusedThenBack(user);
  });

  it('still waits on the newer build when it arrives on an idle Home', async () => {
    launchWith('');
    await noNewerBuild();
    follow('#zzz=ABC');
    expect(updating()).not.toBeNull();
    expect(window.location.hash).toBe('#zzz=ABC');
  });
});
