// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import App from './App';
import type { Round } from './types';
import { SHARE_FORMAT, encodeRound, packRound, toPayload } from './shareLink';
import { encodeCourse } from './shareCourse';
import { encodeLeaguePreset } from './shareLeague';
import { refuseStorageKey } from './testQuota';
import { reloading } from './components/reloadOwed';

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
let takesOver: (() => void) | undefined;
const applyUpdate = vi.fn((_reload?: boolean) => Promise.resolve());

// The real plugin needs a service worker, which happy-dom does not have. This
// stands in with a server that has nothing newer to offer, unless a test says
// a new build is waiting.
vi.mock('virtual:pwa-register/react', async () => {
  const { useState } = await import('react');
  return {
    useRegisterSW: (opts?: {
      onRegisteredSW?: (url: string, r?: ServiceWorkerRegistration) => void;
      onNeedReload?: () => void;
    }) => {
      // Like the real hook, the options are read once, on the first render.
      const [first] = useState(() => opts);
      const [needRefresh, setNeedRefresh] = useState(false);
      registered = opts?.onRegisteredSW;
      takesOver = first?.onNeedReload;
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
const DAMAGED = 'That link is damaged or incomplete.';
const UNCHECKED =
  'Trunk could not check for an update this link may need. Open the link again where you have a better signal.';

/**
 * A link followed with the app already open in this tab, as a browser does
 * it: a fragment navigation pushes an entry with no state, pops to it, and
 * then says the hash changed.
 */
const follow = (hash: string) =>
  act(() => {
    window.history.pushState(null, '', `/${hash}`);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

/** The fragment goes from the address bar, with nothing pushed. */
const fragmentGoes = () =>
  act(() => {
    window.history.replaceState(window.history.state, '', '/');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // A reload owed outlives a mount on purpose; each test is a fresh page.
  reloading();
  registered = undefined;
  applyUpdate.mockClear();
  vi.mocked(registration.update).mockReset();
  vi.mocked(registration.update).mockImplementation(() => Promise.resolve());
  Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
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

  it('lands on Home without a word when there is no newer build, and lets go of it', async () => {
    // It may be a fragment some other site put there, which was ignored
    // before links waited on a newer build: no "damaged" for it.
    launchWith('#zzz=ABC');
    await noNewerBuild();
    await waitFor(() => expect(home()).not.toBeNull());
    expect(screen.queryByText('That link is damaged or incomplete.')).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('asks for a connection when there is none', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    launchWith('#zzz=ABC');
    // The saved worker answers from the phone, with nothing waiting in it.
    act(() => registered?.('/sw.js', registration));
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
    follow('#zzz=ABC');
    expect(updating()).not.toBeNull();
  });

  it('says Trunk could not check, not that the link is damaged, when the check fails', async () => {
    // A captive or weak network: online, but the server never answers.
    vi.mocked(registration.update).mockImplementation(() => Promise.reject(new Error('no route')));
    launchWith('#zzz=ABC');
    await noNewerBuild();
    expect(await screen.findByText(UNCHECKED)).toBeTruthy();
    expect(screen.queryByText(DAMAGED)).toBeNull();
    expect(window.location.hash).toBe('');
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

/**
 * A fragment shaped like a link is still waited on, in case it is one from a
 * newer Trunk; what it ends in when there is nothing newer depends on whether
 * it is wholly one of Trunk's own kinds of link.
 */
describe('a fragment no build reads', () => {
  it('opens one of ours with something added by another site', async () => {
    // The payload never holds an `&`: what follows one is not the round's.
    launchWith(`#r=${await encodeRound(sent)}&utm_source=chat`);
    expect(updating()).toBeNull();
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('lands on Home for a key Trunk has never used, with nothing newer', async () => {
    launchWith('#ref=x');
    expect(updating()).not.toBeNull();
    await noNewerBuild();
    await waitFor(() => expect(home()).not.toBeNull());
    expect(screen.queryByText(DAMAGED)).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('says one of ours with its keys the other way round is damaged', async () => {
    launchWith('#edit=tok&live=AB');
    await noNewerBuild();
    expect(await screen.findByText(DAMAGED)).toBeTruthy();
  });

  it('says one of our own kinds of link is damaged', async () => {
    // A live code too short for any build so far.
    launchWith('#live=AB');
    await noNewerBuild();
    expect(await screen.findByText(DAMAGED)).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('says Trunk could not check when the check fails for one of ours', async () => {
    vi.mocked(registration.update).mockImplementation(() => Promise.reject(new Error('no route')));
    launchWith('#live=AB');
    await noNewerBuild();
    expect(await screen.findByText(UNCHECKED)).toBeTruthy();
  });

  it('opens an event link written in capitals, without waiting on an update', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    launchWith('#EVENT=ABCD2345');
    expect(updating()).toBeNull();
    // Out of the address bar once the board's file is in.
    await waitFor(() => expect(window.location.hash).toBe(''));
    expect(updating()).toBeNull();
  });
});

/**
 * "Updating Trunk…" can wait on a build that is downloading for up to thirty
 * seconds. Past the first ten the user may leave, the link with it.
 */
describe('a long wait on a newer build', () => {
  it('offers Go to Trunk after ten seconds, which lands on Home and lets the link go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    launchWith('#zzz=ABC');
    // A newer build is there, and is applied, but never takes over.
    const waiting = { ...registration, waiting: new EventTarget() };
    await act(async () => registered?.('/sw.js', waiting as unknown as ServiceWorkerRegistration));
    act(() => newBuild?.(true));
    expect(applyUpdate).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('button', { name: 'Go to Trunk' })).toBeNull();
    act(() => vi.advanceTimersByTime(9_999));
    expect(screen.queryByRole('button', { name: 'Go to Trunk' })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(updating()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    expect(updating()).toBeNull();
    expect(home()).not.toBeNull();
    expect(window.location.hash).toBe('');
  });
});

/**
 * A link arriving while another is on screen waiting for a choice. Waiting on
 * a newer build ends in a reload, which would lose that choice.
 */
describe('a link this copy cannot read, arriving over another', () => {
  it('leaves a course being looked at where it is', async () => {
    const course = {
      id: 'local001',
      name: 'Torrey Pines South',
      holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
    };
    launchWith(`#c=${await encodeCourse(course)}`);
    await noNewerBuild();
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    follow('#zzz=ABC');
    expect(updating()).toBeNull();
    expect(screen.getByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
  });

  /** The arrival screen's heading, before and after the second link. */
  const staysPut = async () => {
    const heading = () => document.querySelector('.screen h1')?.textContent;
    const before = heading();
    expect(before).toBeTruthy();
    follow('#zzz=ABC');
    expect(updating()).toBeNull();
    expect(heading()).toBe(before);
  };

  it('leaves a round this phone already has, and the question about it, where they are', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([{ ...sent, updatedAt: 1 }]));
    launchWith(`#r=${await encodeRound({ ...sent, updatedAt: 5 })}`);
    await noNewerBuild();
    await waitFor(() => expect(document.querySelector('.screen h1')?.textContent).not.toBe('Opening round…'));
    await waitFor(() => expect(document.querySelector('.screen h1')).not.toBeNull());
    expect(home()).toBeNull();
    await staysPut();
  });

  it('leaves a league being looked at where it is', async () => {
    const holes = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    launchWith(
      `#l=${await encodeLeaguePreset({
        id: 'lp1',
        name: 'Deerfield Thursday League',
        course: { name: 'Deerfield Golf Club', holes },
        rules: { strokeBaseline: 'foursome', teamFormat: 'bestBall', maxStrokes: 9, maxScore: 9, autoOrderAB: true },
        updatedAt: 100,
      })}`
    );
    await noNewerBuild();
    await waitFor(() => expect(screen.getByText(/Deerfield Thursday League/)).toBeTruthy());
    await staysPut();
  });

  it('leaves a course whose save failed where it is', async () => {
    const restore = refuseStorageKey('press.courses.v1');
    try {
      const course = {
        id: 'local001',
        name: 'Torrey Pines South',
        holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
      };
      launchWith(`#c=${await encodeCourse(course)}`);
      await noNewerBuild();
      await userEvent.click(await screen.findByRole('button', { name: 'Save this course' }));
      expect(await screen.findByRole('alert')).toBeTruthy();
      await staysPut();
    } finally {
      restore();
    }
  });

  it('does not reload over a round still being put on its event’s board', async () => {
    // The event's rooms are being made and never answer: the round is on
    // its way to the board when the user steps back to Home.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const user = userEvent.setup();
    launchWith('');
    await noNewerBuild();
    await user.click(screen.getByRole('button', { name: 'Event' }));
    await user.type(await screen.findByPlaceholderText('Saturday Game'), 'Saturday Game');
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    await user.click(await screen.findByRole('button', { name: 'Back to rounds' }));
    expect(home()).not.toBeNull();
    follow('#zzz=ABC');
    expect(updating()).toBeNull();
    expect(home()).not.toBeNull();
  });
});

describe('a link from a newer Trunk, gone from the address bar and followed again', () => {
  it('starts its wait over', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const newer = await fromNewerTrunk();
    launchWith(newer);
    for (let i = 0; i < 500 && !updating(); i++) await act(async () => {});
    expect(updating()).not.toBeNull();
    act(() => vi.advanceTimersByTime(6_000));
    // The link leaves the address bar, then the same link again.
    fragmentGoes();
    follow(newer);
    // Decoded and put back in the address bar to wait: however long the
    // decode takes on a busy machine.
    for (let i = 0; i < 500 && window.location.hash !== newer; i++) await act(async () => {});
    expect(window.location.hash).toBe(newer);
    expect(updating()).not.toBeNull();
    act(() => vi.advanceTimersByTime(6_000));
    // Twelve seconds since the first arrival, six since this one.
    expect(screen.queryByRole('button', { name: 'Go to Trunk' })).toBeNull();
    act(() => vi.advanceTimersByTime(4_000));
    expect(screen.getByRole('button', { name: 'Go to Trunk' })).toBeTruthy();
  });
});

describe('a link from a newer Trunk followed again', () => {
  it('is handled again after another link came in between', async () => {
    const newer = await fromNewerTrunk();
    launchWith(newer);
    await waitFor(() => expect(updating()).not.toBeNull());
    // Another link, before any newer build came: a round this copy reads.
    follow(`#r=${await encodeRound(sent)}`);
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    // The first link again. On Results a reload would cost something, so it
    // is refused with a way forward — but it is not passed over.
    follow(newer);
    expect(
      await screen.findByText(
        'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.'
      )
    ).toBeTruthy();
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

describe('a fragment of someone else’s that starts like a round link', () => {
  it('lands on Home without a word', async () => {
    launchWith('#r=1&x=y');
    await noNewerBuild();
    await waitFor(() => expect(home()).not.toBeNull());
    expect(screen.queryByText(DAMAGED)).toBeNull();
    expect(screen.queryByText('Opening round…')).toBeNull();
  });
});

/**
 * A tap on Update, then New Round before the build has taken over. The tap
 * was for the screen it was made on; what is typed on the next must stay.
 */
describe('a tap on Update, then New Round', () => {
  it('does not reload what is being typed when the build takes over', async () => {
    const reload = vi.fn();
    const spy = vi.spyOn(window.location, 'reload').mockImplementation(reload);
    onTestFinished(() => spy.mockRestore());
    const user = userEvent.setup();
    launchWith('');
    const waiting = { ...registration, waiting: new EventTarget() };
    await act(async () => registered?.('/sw.js', waiting as unknown as ServiceWorkerRegistration));
    // A sheet over Home: the build is offered, not applied.
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    act(() => newBuild?.(true));
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(applyUpdate).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');
    act(() => takesOver?.());
    expect(reload).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });
});

describe('a live link written another way', () => {
  it('opens with its keys in capitals', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    launchWith('#Live=ROOMAAAA');
    expect(updating()).toBeNull();
    expect(await screen.findByRole('heading', { name: 'Live Round' })).toBeTruthy();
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

  it('does the same when followed in this tab, which pops a new entry first', async () => {
    // A browser's fragment navigation: push an entry with no state, pop to
    // it, then the hashchange. The pop is not Back and must not go Home.
    await inNewRound();
    follow('#zzz=ABC');
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    expect(updating()).toBeNull();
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
