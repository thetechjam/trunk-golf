// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round, SavedCourse, SavedLeaguePreset } from './types';
import { SHARE_FORMAT, encodeRound, packRound, toPayload } from './shareLink';
import { encodeCourse } from './shareCourse';
import { encodeLeaguePreset } from './shareLeague';
import { reloading } from './components/reloadOwed';
import { checkScan } from './courses/scanGate';
import { setCovered, useCovered } from './cover';
import { Sheet } from './components/Sheet';
import { rawRowSet, rawScan } from './courses/scanFixtures';

// No canvas in happy-dom: the photo is "prepared" as the bytes it came in as.
vi.mock('./courses/scanImage', async (orig) => ({
  ...(await orig<typeof import('./courses/scanImage')>()),
  prepareScanImage: async (file: Blob) => new Blob([await file.arrayBuffer()], { type: 'image/jpeg' }),
}));

/**
 * A link arriving while New Round is half filled in.
 *
 * Every arrival screen used to replace the whole app, so New Round unmounted
 * under it and the players, handicaps and games typed there were gone — also
 * when the link failed, or the golfer turned down what it brought. New Round
 * now stays mounted, out of reach, under the arrival screen, and is there as
 * it was when the golfer goes back to it. Opening what the link brought still
 * leaves New Round, as before.
 */

const registration = {
  update: vi.fn(() => Promise.resolve()),
} as unknown as ServiceWorkerRegistration;
let registered: ((url: string, r?: ServiceWorkerRegistration) => void) | undefined;
let takeOver: (() => void) | undefined;
let newBuild: ((v: boolean) => void) | undefined;
const applyUpdate = vi.fn((_reload?: boolean) => Promise.resolve());
let reload: ReturnType<typeof vi.fn>;

// The real plugin needs a service worker, which happy-dom does not have. This
// one also hands the test the plugin's "a new build has taken over" signal and
// its "a new build is waiting" flag.
vi.mock('virtual:pwa-register/react', async () => {
  const { useState } = await import('react');
  return {
    useRegisterSW: (opts?: {
      onRegisteredSW?: (url: string, r?: ServiceWorkerRegistration) => void;
      onNeedReload?: () => void;
    }) => {
      const [needRefresh, setNeedRefresh] = useState(false);
      registered = opts?.onRegisteredSW;
      takeOver = opts?.onNeedReload;
      newBuild = setNeedRefresh;
      return {
        needRefresh: [needRefresh, setNeedRefresh],
        offlineReady: [false, vi.fn()],
        updateServiceWorker: applyUpdate,
      };
    },
  };
});

const holes9 = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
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
  holes: holes9,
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
  course: { name: 'Deerfield Golf Club', holes: holes9 },
  rules: { strokeBaseline: 'foursome', teamFormat: 'bestBall', maxStrokes: 9, maxScore: 9, autoOrderAB: true },
  updatedAt: 100,
};

const BUSY =
  'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.';

/**
 * A link followed with Trunk already open in this tab, as a browser does it:
 * a fragment navigation pushes an entry with no state, pops to it, and then
 * says the hash changed.
 */
const follow = (hash: string) =>
  act(() => {
    window.history.pushState(null, '', `/${hash}`);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });

const playerField = (n: number) => screen.getByPlaceholderText(`Player ${n}`) as HTMLInputElement;
const newRoundHeading = () => screen.queryByRole('heading', { name: 'New Round' });
const gamePicked = (name: string) =>
  screen.getByRole('button', { name, pressed: true, hidden: true }).getAttribute('aria-pressed') === 'true';

/**
 * New Round with two players named, a handicap and a game picked. Ends with
 * focus in the handicap field, where the golfer was typing.
 */
async function inNewRound() {
  const user = userEvent.setup();
  render(<App />);
  await act(async () => registered?.('/sw.js', registration));
  await user.click(screen.getByRole('button', { name: 'Start New Round' }));
  expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Nassau' }));
  await user.type(playerField(1), 'Al');
  await user.type(playerField(2), 'Bo');
  await user.type(screen.getByLabelText('Handicap for Al'), '12');
  return user;
}

/** Everything inNewRound typed, still there. */
function stillTyped() {
  expect(newRoundHeading()).not.toBeNull();
  expect(playerField(1).value).toBe('Al');
  expect(playerField(2).value).toBe('Bo');
  expect((screen.getByLabelText('Handicap for Al') as HTMLInputElement).value).toBe('12');
  expect(gamePicked('Nassau')).toBe(true);
}

/**
 * New Round is under the arrival screen and out of reach: not in what a
 * screen reader is given, and not focusable. Still mounted, with what was
 * typed in it.
 */
function coveredNotLost() {
  expect(newRoundHeading()).toBeNull();
  expect(screen.queryByPlaceholderText('Player 1')).not.toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Name of player 1' })).toBeNull();
  const field = screen.getByPlaceholderText('Player 1') as HTMLInputElement;
  expect(field.value).toBe('Al');
  const before = document.activeElement;
  field.focus();
  expect(document.activeElement).not.toBe(field);
  expect(document.activeElement).toBe(before);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  registered = undefined;
  takeOver = undefined;
  applyUpdate.mockClear();
  // A reload owed is remembered for the page, which outlives a test here.
  reloading();
  reload = vi.fn();
  // UpdatePrompt reloads with window.location.reload; this makes it visible.
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
  Object.defineProperty(navigator, 'serviceWorker', { value: {}, configurable: true });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'serviceWorker');
  window.history.replaceState(null, '', '/');
});

describe('a course link arriving over New Round', () => {
  it('is turned down, and New Round is back as it was, focus where it was', async () => {
    const user = await inNewRound();
    const typing = document.activeElement;
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    coveredNotLost();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    stillTyped();
    expect(screen.queryByRole('heading', { name: 'A course was sent to you' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(typing));
  });

  it('is saved, and New Round is back as it was', async () => {
    const user = await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'Save this course' }));
    stillTyped();
    expect(localStorage.getItem('press.courses.v1')).toContain('Torrey Pines South');
    // The link's history entry is New Round's: its Back still goes Home.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Discard & leave' }));
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });
});

describe('a league link arriving over New Round', () => {
  it('is turned down, and New Round is back as it was', async () => {
    const user = await inNewRound();
    follow(`#l=${await encodeLeaguePreset(league)}`);
    await waitFor(() => expect(screen.getByText(/Deerfield Thursday League/)).toBeTruthy());
    coveredNotLost();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    stillTyped();
  });

  it('is opened, which leaves New Round for the league setup as before', async () => {
    const user = await inNewRound();
    follow(`#l=${await encodeLeaguePreset(league)}`);
    await waitFor(() => expect(screen.getByText(/Deerfield Thursday League/)).toBeTruthy());
    // Mounted under the league until it is opened.
    expect(screen.getByRole('heading', { name: 'New Round', hidden: true })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Save & open Golf League/ }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'New Round', hidden: true })).toBeNull());
    expect(screen.queryByPlaceholderText('Player 1')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a round link arriving over New Round', () => {
  it('that cannot be opened goes back to New Round as it was', async () => {
    const user = await inNewRound();
    const whole = await encodeRound(sent);
    follow(`#r=${whole.slice(0, 12)}`);
    expect(await screen.findByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    coveredNotLost();
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    stillTyped();
  });

  it('for a round this phone has opens it as before, New Round kept until then', async () => {
    const user = await inNewRound();
    localStorage.setItem('press.rounds.v1', JSON.stringify([sent]));
    follow(`#r=${await encodeRound(sent)}`);
    expect(await screen.findByRole('heading', { name: 'You already have this round' })).toBeTruthy();
    coveredNotLost();
    await user.click(screen.getByRole('button', { name: 'Open it' }));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(screen.getByText('Someone Else’s Club')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round', hidden: true })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('for a round this phone has never seen keeps New Round while opening, then opens it as before', async () => {
    await inNewRound();
    follow(`#r=${await encodeRound(sent)}`);
    expect(screen.getByRole('heading', { name: 'Opening round…' })).toBeTruthy();
    coveredNotLost();
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round', hidden: true })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/**
 * A link that needs a newer build than this one. Waiting on it ends in a
 * reload, which New Round must never get, under whatever is on top of it.
 */
describe('a link from a newer Trunk arriving over New Round', () => {
  it('is refused without waiting or reloading, and goes back to New Round as it was', async () => {
    const user = await inNewRound();
    // One no build reads is a notice on New Round itself, as before.
    follow('#zzz=ABC');
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    stillTyped();

    // A round from a newer Trunk is refused on a screen of its own.
    follow(`#r=${await toPayload({ ...packRound(sent), v: SHARE_FORMAT + 1 })}`);
    expect(await screen.findByText(BUSY)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    coveredNotLost();

    // A new build turns up and takes over while the refusal is on screen.
    // Nothing applies it unasked, and nothing reloads.
    const waiting = { ...registration, waiting: new EventTarget() };
    await act(async () => registered?.('/sw.js', waiting as unknown as ServiceWorkerRegistration));
    act(() => newBuild?.(true));
    act(() => takeOver?.());
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    stillTyped();
    // Back on New Round the reload is still owed, and still not taken.
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    expect(applyUpdate).not.toHaveBeenCalled();

    // It is taken on Home, where nothing is lost.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Discard & leave' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });
});

/**
 * "Updating Trunk…" over an open app: Go to Trunk after ten seconds goes
 * back to the screen under it. A link only waits on a newer build where a
 * reload loses nothing, so that screen is an idle Home.
 */
describe('Go to Trunk from a long wait on a newer build', () => {
  it('goes back to Home under it, which was never unmounted', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    const start = screen.getByRole('button', { name: 'Start New Round' });
    follow('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start New Round' })).toBeNull();
    act(() => vi.advanceTimersByTime(10_000));
    await act(async () => screen.getByRole('button', { name: 'Go to Trunk' }).click());
    // The same Home, not a new one.
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBe(start);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a sheet open on New Round when a link arrives', () => {
  it('is still open, over New Round as it was, after the link is turned down', async () => {
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
    stillTyped();
  });
});

/**
 * A tap on Update stands for ten seconds, for the screen it was made on. A
 * link laid over that screen inside the ten seconds is not that screen: a
 * build taking over then must not reload under the link or New Round.
 */
describe('a tap on Update just before a link arrives over New Round', () => {
  it('does not reload when the build takes over under the link', async () => {
    const user = await inNewRound();
    const waiting = { ...registration, waiting: new EventTarget() };
    await act(async () => registered?.('/sw.js', waiting as unknown as ServiceWorkerRegistration));
    act(() => newBuild?.(true));
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(applyUpdate).toHaveBeenCalled();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    act(() => takeOver?.());
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    coveredNotLost();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    stillTyped();
    expect(reload).not.toHaveBeenCalled();
  });
});

/** The browser's or the phone's Back. */
const back = () => act(() => window.history.back());
const layerUp = () => screen.queryByRole('dialog') !== null;

describe('Back with a link laid over New Round', () => {
  it('closes the link once, and leaves New Round as it was', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
    // The next Back leaves New Round, as it would have without the link.
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });

  it('closes the second of two links in a row in one Back too', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    follow(`#l=${await encodeLeaguePreset(league)}`);
    await waitFor(() => expect(screen.getByText(/Deerfield Thursday League/)).toBeTruthy());
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });

  it('closes "Updating Trunk…" over Home and lets the link go', async () => {
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    back();
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

describe('history after a link over New Round', () => {
  it('turned down, then the round started: Back from the card goes Home, as without the link', async () => {
    const user = await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    stillTyped();
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    expect(await screen.findByRole('button', { name: 'Back to rounds' })).toBeTruthy();
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(window.history.state).toEqual({ view: 'home', depth: 0 });
  });

  it('cold launch on a link, then a second link: each turned down leaves Home where it was', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/#c=${await encodeCourse(course)}`);
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    const length = window.history.length;
    expect(window.history.state).toEqual({ view: 'home', depth: 0 });
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(layerUp()).toBe(false);
    // Back at the bottom entry; the link's entry is behind it, to be dropped.
    expect(window.history.state).toEqual({ view: 'home', depth: 0 });
    expect(window.history.length).toBe(length + 1);
  });
});

describe('a fragment that is no link, followed over New Round', () => {
  it.each(['#top', '#r='])('%s leaves New Round as it was', async (hash) => {
    await inNewRound();
    follow(hash);
    expect(layerUp()).toBe(false);
    stillTyped();
  });
});

/**
 * Something on New Round that opens a sheet on its own, after a link is
 * already laid over it. A sheet is a modal dialog: opened then, it would sit
 * above the link and make it, and itself, unreachable. It waits for the link
 * to go. happy-dom has no top layer, so this watches showModal; the stacking
 * itself needs a real browser.
 */
describe('a sheet that opens on New Round while a link is over it', () => {
  it('opens only once the link is gone', async () => {
    const shown: string[] = [];
    const real = HTMLDialogElement.prototype.showModal;
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
      shown.push(this.getAttribute('aria-label') ?? this.className);
      real.call(this);
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-photo');
    let answer!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((res) => (answer = res))));
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: /^Course/ }));
    const input = document.querySelector<HTMLInputElement>('.scan-card input[type="file"]')!;
    await user.upload(input, new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'card.jpg', { type: 'image/jpeg' }));
    await waitFor(() => expect(answer).toBeTypeOf('function'));

    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    shown.length = 0;
    const g = checkScan(rawScan([rawRowSet()]));
    await act(async () =>
      answer(
        new Response(JSON.stringify({ ok: true, courseName: g.courseName, rowSets: g.rowSets, model: 'haiku' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    await waitFor(() => expect(document.querySelector('.sheet-backdrop')).not.toBeNull());
    expect(shown.filter((d) => d !== 'arrival-layer')).toEqual([]);
    expect(document.querySelector<HTMLDialogElement>('.sheet-backdrop')!.open).toBe(false);

    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    await waitFor(() => expect(document.querySelector<HTMLDialogElement>('.sheet-backdrop')!.open).toBe(true));
    expect(shown.length).toBe(1);
    stillTyped();
  });
});

describe('voice setup on New Round when a link arrives', () => {
  it('stops listening', async () => {
    const stop = vi.fn();
    class FakeSpeech {
      lang = '';
      continuous = false;
      interimResults = false;
      maxAlternatives = 1;
      onresult = null;
      onerror = null;
      onend = null;
      start() {}
      stop = stop;
      abort() {}
    }
    vi.stubGlobal('SpeechRecognition', FakeSpeech);
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: 'Voice round setup' }));
    expect(screen.getByRole('button', { name: 'Stop voice setup' })).toBeTruthy();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    expect(stop).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(screen.getByRole('button', { name: 'Voice round setup' })).toBeTruthy();
  });
});

/** What a link saved while a screen stayed mounted under it is on that screen. */
describe('a screen under a link takes in what the link saved', () => {
  const storedCourses = () =>
    (JSON.parse(localStorage.getItem('press.courses.v1') ?? '[]') as SavedCourse[]).filter(
      (c) => c.name === 'Torrey Pines South'
    );

  it('a course saved over New Round is in its saved courses, once', async () => {
    const user = await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'Save this course' }));
    stillTyped();
    await user.click(screen.getByRole('button', { name: /^Course/ }));
    expect(screen.getByRole('button', { name: 'Send Torrey Pines South to another phone' })).toBeTruthy();
    // Typed by hand and saved again: the one saved by the link is found,
    // not saved a second time beside it.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await user.type(screen.getByLabelText('Course (optional)'), 'Torrey Pines South');
    await user.click(screen.getByRole('button', { name: /Holes & pars/ }));
    await user.click(await screen.findByRole('button', { name: /Save this course for next time/ }));
    expect(storedCourses()).toHaveLength(1);
  });

  it('a league opened from a link while on Golf League is loaded there', async () => {
    const user = userEvent.setup();
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    await user.click(screen.getByRole('button', { name: /Golf League/ }));
    expect(await screen.findByRole('heading', { name: 'Golf League' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Load league preset Deerfield Thursday League' })).toBeNull();
    follow(`#l=${await encodeLeaguePreset(league)}`);
    await user.click(await screen.findByRole('button', { name: /Save & open Golf League/ }));
    expect(layerUp()).toBe(false);
    expect(screen.getByRole('heading', { name: 'Golf League' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Load league preset Deerfield Thursday League' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Deerfield Thursday League' })).toBeTruthy();
  });
});

describe('a round this phone has, arriving over New Round', () => {
  it('can be put off with Not now, changing nothing', async () => {
    const user = await inNewRound();
    const mine = { ...sent, updatedAt: 1 };
    localStorage.setItem('press.rounds.v1', JSON.stringify([mine]));
    follow(`#r=${await encodeRound({ ...sent, updatedAt: 5, scores: { 1: { a1b2c3d4: 3, e5f6g7h8: 5 } } })}`);
    await user.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(layerUp()).toBe(false);
    stillTyped();
    expect(JSON.parse(localStorage.getItem('press.rounds.v1')!)).toEqual([mine]);
    // Its history entry went with it: Back leaves New Round.
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });
});

describe('focus around a link laid over New Round', () => {
  it('goes back to the field it was in, under StrictMode too', async () => {
    // A browser takes focus out of a dialog it closes (here StrictMode's
    // trial unmount closes the layer once); happy-dom leaves it inside.
    const realClose = HTMLDialogElement.prototype.close;
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement, v?: string) {
      realClose.call(this, v);
      if (this.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    });
    const user = userEvent.setup();
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );
    await act(async () => registered?.('/sw.js', registration));
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    await user.type(await screen.findByPlaceholderText('Player 1'), 'Al');
    const field = playerField(1);
    expect(document.activeElement).toBe(field);
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it('goes to the heading when the control it was on cannot take it back', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-photo');
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: /^Course/ }));
    const scan = screen.getByRole('button', { name: /Scan the card/ });
    scan.focus();
    const input = document.querySelector<HTMLInputElement>('.scan-card input[type="file"]')!;
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'card.jpg', { type: 'image/jpeg' });
    await act(async () => {
      Object.defineProperty(input, 'files', { value: [photo], configurable: true });
      fireEvent.change(input);
    });
    // Reading the card: the button is disabled for as long as that takes.
    await waitFor(() => expect((scan as HTMLButtonElement).disabled).toBe(true));
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    await waitFor(() => expect(document.activeElement).toBe(newRoundHeading()));
  });

  it('goes to the sheet open on New Round when the control it was on is gone', async () => {
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    const sheet = document.querySelector<HTMLElement>('dialog.sheet-backdrop .sheet')!;
    (document.activeElement as HTMLElement).blur();
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'No thanks' }));
    await waitFor(() => expect(document.activeElement).toBe(sheet));
  });

  it('goes to the heading of the round a link opened over Results for another', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    const control = screen.getAllByRole('button').at(-1)!;
    control.focus();
    expect(document.activeElement).toBe(control);
    follow(`#r=${await encodeRound({ ...sent, id: 'other999', course: 'Another Club' })}`);
    expect(await screen.findByText('Another Club')).toBeTruthy();
    await act(async () => {});
    expect(layerUp()).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Results' })));
    void user;
  });

  it('is left to the new screen when the link opens one, which then scrolls to its top', async () => {
    const calls: { el: Element; preventScroll: boolean }[] = [];
    const real = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, o?: FocusOptions) {
      calls.push({ el: this, preventScroll: !!o?.preventScroll });
      real.call(this, o);
    });
    const user = await inNewRound();
    follow(`#l=${await encodeLeaguePreset(league)}`);
    await user.click(await screen.findByRole('button', { name: /Save & open Golf League/ }));
    const h1 = await screen.findByRole('heading', { name: 'Golf League' });
    await waitFor(() => expect(document.activeElement).toBe(h1));
    await act(async () => {});
    const onH1 = calls.filter((c) => c.el === h1);
    expect(onH1.length).toBeGreaterThan(0);
    expect(onH1.every((c) => !c.preventScroll)).toBe(true);
  });
});

/** Screens that go on working on their own, under a link nobody can see past. */
describe('screens under a link hold still', () => {
  const room = {
    code: 'ROOMAAAA',
    version: 1,
    updatedAt: 1,
    expiresAt: 9e15,
    round: { ...sent, status: 'in_progress' },
    scoreTs: {},
  };
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const settle = async () => {
    for (let i = 0; i < 10; i++) await act(async () => {});
  };

  it('a live board stops polling while covered, and starts again after', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('live') ? json(room) : new Response('{}', { status: 404 })
    );
    vi.stubGlobal('fetch', fetchMock);
    const polls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('live')).length;
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    window.history.replaceState(null, '', '/#live=ROOMAAAA');
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    expect(await screen.findByRole('heading', { name: 'Someone Else’s Club' })).toBeTruthy();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    await settle();
    const before = polls();
    act(() => vi.advanceTimersByTime(20_000));
    await settle();
    expect(polls()).toBe(before);
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    await settle();
    act(() => vi.advanceTimersByTime(4_000));
    await settle();
    expect(polls()).toBeGreaterThan(before);
  });

  it('an event board stops polling while covered, and starts again after', async () => {
    const event = {
      code: 'ABCD2345',
      version: 1,
      name: 'Saturday Game',
      holes: holes9,
      pots: {},
      groups: [],
      expiresAt: 9e15,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('event') ? json(event) : new Response('{}', { status: 404 })
    );
    vi.stubGlobal('fetch', fetchMock);
    const polls = () => fetchMock.mock.calls.filter(([u]) => String(u).includes('event')).length;
    window.history.replaceState(null, '', '/#event=ABCD2345');
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    await waitFor(() => expect(polls()).toBeGreaterThan(0));
    // From here on time is the test's: the board polls again (coming back
    // online), and its next poll is a timer the test runs.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await settle();
    const hash = `#c=${await encodeCourse(course)}`;
    follow(hash);
    for (let i = 0; i < 100 && !screen.queryByRole('heading', { name: 'A course was sent to you' }); i++) {
      act(() => vi.advanceTimersByTime(20));
      await settle();
    }
    expect(screen.getByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    const before = polls();
    act(() => vi.advanceTimersByTime(60_000));
    await settle();
    expect(polls()).toBe(before);
    act(() => screen.getByRole('button', { name: 'No thanks' }).click());
    await settle();
    act(() => vi.advanceTimersByTime(12_000));
    await settle();
    expect(polls()).toBeGreaterThan(before);
  });

  it('Escape answered under the link does not close the par picker on the card', async () => {
    const user = await inNewRound();
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    await user.click(await screen.findByRole('button', { name: /Change this hole's par/ }));
    expect(screen.getByRole('group', { name: 'Par for hole 1' })).toBeTruthy();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    fireEvent.keyDown(document.querySelector('dialog.arrival-layer')!, { key: 'Escape' });
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(screen.getByRole('group', { name: 'Par for hole 1' })).toBeTruthy();
  });
});

/**
 * Escape, and on Android the Back gesture, go to an open dialog before
 * history. With a link laid over the screen they are Back: the link closes,
 * as Back closes it, and the screen under it is as it was.
 */
describe('Escape or Android Back with a link laid over New Round', () => {
  const layer = () => document.querySelector<HTMLDialogElement>('dialog.arrival-layer')!;
  /** What a browser sends the dialog first: a cancel it may refuse. */
  const cancel = () => act(() => layer().dispatchEvent(new Event('cancel', { cancelable: true })));

  it('closes the link, and the next Back leaves New Round', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    cancel();
    expect(layerUp()).toBe(false);
    stillTyped();
    // The link's entry went with it, and only once.
    expect(window.history.state).toEqual({ view: 'setup', depth: 1 });
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });

  it('a close without a cancel (a second Escape) closes it too', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    act(() => layer().close());
    expect(layerUp()).toBe(false);
    stillTyped();
    expect(window.history.state).toEqual({ view: 'setup', depth: 1 });
  });

  it('closes "Updating Trunk…" and takes the link out of the address bar', async () => {
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    cancel();
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(window.history.state).toEqual({ view: 'home', depth: 0 });
  });
});

/**
 * Traversals as a browser makes them: the navigator's own go() lands later.
 * `pushed`: entries pushed meanwhile, which Chromium's traversal goes under,
 * to the entry it was aimed at when it was asked for.
 */
function holdJumps() {
  const real = window.history.go.bind(window.history);
  const held: number[] = [];
  const spy = vi.spyOn(window.history, 'go').mockImplementation((d?: number) => {
    held.push(d ?? 0);
  });
  return (pushed = 0) => {
    spy.mockRestore();
    act(() => {
      for (const d of held.splice(0)) real(d - pushed);
    });
  };
}

describe('a link’s fragment left on its history entry', () => {
  it('does not open "Updating Trunk…" again on Forward after Back closed it', async () => {
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    back();
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    const land = holdJumps();
    // Forward onto the link's entry, which still has its fragment: the
    // navigator jumps back off it, and the browser says the hash changed.
    act(() => window.history.forward());
    expect(window.location.hash).toBe('#zzz=ABC');
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange', { newURL: window.location.href }));
    });
    land();
    // Before the check for a newer build answers, which would close it anyway.
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });
});

describe('a second link arriving while the first is still opening', () => {
  it('is the one opened', async () => {
    // The live room never answers: the first link is still opening.
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    await inNewRound();
    follow('#live=ROOMAAAA&edit=TOKEN123');
    expect(screen.getByRole('heading', { name: 'Opening round…' })).toBeTruthy();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
  });
});

describe('a course that could not be saved from a link', () => {
  it('is not still "not saved" when the next link comes, after Back closed the first', async () => {
    const user = userEvent.setup();
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    follow(`#c=${await encodeCourse(course)}`);
    await user.click(await screen.findByRole('button', { name: 'Save this course' }));
    expect(screen.getByText(/could not be kept/)).toBeTruthy();
    full.mockRestore();
    back();
    expect(layerUp()).toBe(false);
    follow(`#c=${await encodeCourse({ ...course, id: 'local002', name: 'Pebble Beach' })}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    expect(screen.queryByText(/could not be kept/)).toBeNull();
  });
});

describe('the cover', () => {
  it('is lifted when the app goes with a link on screen', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    cleanup();
    let seen: boolean | undefined;
    function Probe() {
      seen = useCovered();
      return null;
    }
    render(<Probe />);
    expect(seen).toBe(false);
  });
});

describe('a sheet held open while a link is laid over its screen', () => {
  it('is not put back above the link when the browser closes it, but once the link goes', () => {
    const shown = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
    render(
      <Sheet title="Erasing" locked onClose={() => {}}>
        <p>Erasing…</p>
      </Sheet>
    );
    const d = document.querySelector<HTMLDialogElement>('dialog.sheet-backdrop')!;
    expect(d.open).toBe(true);
    act(() => setCovered(true));
    shown.mockClear();
    // A browser closing every modal on a repeated Escape.
    act(() => d.close());
    expect(shown).not.toHaveBeenCalled();
    expect(d.open).toBe(false);
    act(() => setCovered(false));
    expect(d.open).toBe(true);
  });
});

const otherCourse: SavedCourse = { ...course, id: 'local002', name: 'Pebble Beach Links' };
const courseCard = () => screen.queryByRole('heading', { name: 'A course was sent to you' });

/**
 * A link no build reads, arriving over New Round while another link is up:
 * a notice for New Round. The link that is up is left as it was, its entry
 * with it, and Back from it is one Back to New Round.
 */
describe('a link this copy cannot read, arriving over another link over New Round', () => {
  const thenBack = async () => {
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  };

  it('while the first is still opening', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    follow('#zzz=ABC');
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    expect(screen.getByText('Torrey Pines South')).toBeTruthy();
    await thenBack();
  });

  it('while the first waits for an answer', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    follow('#zzz=ABC');
    expect(courseCard()).toBeTruthy();
    await thenBack();
  });
});

/** A link followed in the tab, its popstate and hashchange in any order. */
describe('a link into the open tab, whatever order its events come in', () => {
  const orders: [string, (hash: string) => void][] = [
    ['popstate, then hashchange', follow],
    [
      'hashchange, then popstate',
      (hash) =>
        act(() => {
          window.history.pushState(null, '', `/${hash}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
          window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        }),
    ],
    [
      'hashchange alone',
      (hash) =>
        act(() => {
          window.history.pushState(null, '', `/${hash}`);
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }),
    ],
  ];
  it.each(orders)('%s: opens it, and one Back closes it', async (_, arrive) => {
    await inNewRound();
    arrive(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });
});

describe('a link turned down, and another arriving before its entry has gone', () => {
  it('opens the second, from the fragment its hashchange carried', async () => {
    const user = await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    const no = await screen.findByRole('button', { name: 'No thanks' });
    const land = holdJumps();
    await user.click(no);
    // No thanks has asked for the first link's entry to go; before that
    // lands, the second link: popstate now, its hashchange after the jump.
    const hash = `#c=${await encodeCourse(otherCourse)}`;
    act(() => {
      window.history.pushState(null, '', `/${hash}`);
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    land(1);
    expect(window.location.hash).toBe('');
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange', { newURL: `${window.location.origin}/${hash}` }));
    });
    expect(await screen.findByText('Pebble Beach Links')).toBeTruthy();
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
  });
});

describe('Escape twice before the layer has gone', () => {
  it('closes the link once: a link arriving next is not dropped with it', async () => {
    await inNewRound();
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    const land = holdJumps();
    const layer = document.querySelector<HTMLDialogElement>('dialog.arrival-layer')!;
    act(() => {
      layer.dispatchEvent(new Event('cancel', { cancelable: true }));
      layer.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    const hash = `#c=${await encodeCourse(otherCourse)}`;
    act(() => {
      window.history.pushState(null, '', `/${hash}`);
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      window.dispatchEvent(new HashChangeEvent('hashchange', { newURL: window.location.href }));
    });
    land(1);
    expect(await screen.findByText('Pebble Beach Links')).toBeTruthy();
    back();
    expect(layerUp()).toBe(false);
    stillTyped();
    back();
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
  });
});

describe('a round this phone has, whose answer could not be saved', () => {
  it('leaves no "not saved" banner on New Round when put off', async () => {
    const user = await inNewRound();
    localStorage.setItem('press.rounds.v1', JSON.stringify([{ ...sent, updatedAt: 1 }]));
    follow(`#r=${await encodeRound({ ...sent, updatedAt: 5, scores: { 1: { a1b2c3d4: 3, e5f6g7h8: 5 } } })}`);
    await screen.findByRole('button', { name: 'Not now' });
    const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await user.click(screen.getByRole('button', { name: /Use theirs/ }));
    expect(screen.getAllByText(/scores entered now/).length).toBeGreaterThan(0);
    full.mockRestore();
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(layerUp()).toBe(false);
    stillTyped();
    expect(screen.queryByText(/scores entered now/)).toBeNull();
  });
});

describe('"Updating Trunk…" for a link that came while another’s entry was going', () => {
  it('keeps the link in the address bar for the reload', async () => {
    const user = userEvent.setup();
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow(`#c=${await encodeCourse(course)}`);
    const no = await screen.findByRole('button', { name: 'No thanks' });
    const land = holdJumps();
    await user.click(no);
    follow('#zzz=ABC');
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    // The first link's entry goes under the second's, which is put back on top.
    land(1);
    expect(screen.getByRole('heading', { name: 'Updating Trunk…' })).toBeTruthy();
    expect(window.location.hash).toBe('#zzz=ABC');
    expect(window.history.state).toEqual({ view: 'home', depth: 1, links: 1 });
  });
});

/**
 * The notice for a link this copy cannot read, raised on Home while it was
 * not idle (a sheet or a link's card over it). Home's onView('home') when
 * that closes is no way back to Home: the notice stays. Only coming back to
 * Home from another screen lets it go.
 */
describe('a link this copy cannot read, arriving on a busy Home', () => {
  it('over a link’s card: the notice stays once the card is turned down, and goes after New Round and back', async () => {
    const user = userEvent.setup();
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    follow('#zzz=ABC');
    expect(courseCard()).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(layerUp()).toBe(false);
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    expect(reload).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(screen.queryByText(BUSY)).toBeNull();
  });

  it('over a link’s card closed with Back: the notice stays on Home', async () => {
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    follow(`#c=${await encodeCourse(course)}`);
    expect(await screen.findByRole('heading', { name: 'A course was sent to you' })).toBeTruthy();
    follow('#zzz=ABC');
    back();
    await waitFor(() => expect(layerUp()).toBe(false));
    expect(screen.getByRole('button', { name: 'Start New Round' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
  });

  it('under a sheet: the notice is not wiped when the link’s entry goes, nor when the sheet closes', async () => {
    const user = userEvent.setup();
    render(<App />);
    await act(async () => registered?.('/sw.js', registration));
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy();
    follow('#zzz=ABC');
    expect(screen.queryByRole('heading', { name: 'Updating Trunk…' })).toBeNull();
    expect(screen.getByText(BUSY)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull());
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    expect(reload).not.toHaveBeenCalled();
  });
});

/**
 * The notice says "tap Update when Trunk offers it": both places that refuse
 * a link with it ask the browser for the newer build now, and offer one
 * already waiting even if put off with Later. Never a reload on New Round.
 */
describe('a link refused while New Round is half filled in asks for the update it promises', () => {
  it('both refusals ask, and a build put off with Later is offered again, New Round kept', async () => {
    const user = await inNewRound();
    const ask = vi.fn(() => Promise.resolve());
    const waiting = { update: ask, waiting: new EventTarget() } as unknown as ServiceWorkerRegistration;
    await act(async () => registered?.('/sw.js', waiting));
    act(() => newBuild?.(true));
    await user.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByText('A new version of Trunk is ready.')).toBeNull();

    // A link no build reads: a notice on New Round, and the banner back.
    follow('#zzz=ABC');
    expect(screen.getByRole('alert').textContent).toContain(BUSY);
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('A new version of Trunk is ready.')).toBeTruthy();
    stillTyped();
    await user.click(screen.getByRole('button', { name: 'Later' }));

    // A round from a newer Trunk: refused on a screen of its own, which
    // keeps the banner back until the golfer goes back to New Round.
    follow(`#r=${await toPayload({ ...packRound(sent), v: SHARE_FORMAT + 1 })}`);
    expect(await screen.findByText(BUSY)).toBeTruthy();
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('A new version of Trunk is ready.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    stillTyped();
    expect(await screen.findByText('A new version of Trunk is ready.')).toBeTruthy();
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a build the check turns up is offered on New Round, not applied', async () => {
    await inNewRound();
    const reg = { waiting: null as EventTarget | null, update: vi.fn() };
    reg.update.mockImplementation(() => {
      reg.waiting = new EventTarget();
      return Promise.resolve();
    });
    await act(async () => registered?.('/sw.js', reg as unknown as ServiceWorkerRegistration));
    expect(screen.queryByText('A new version of Trunk is ready.')).toBeNull();
    follow('#zzz=ABC');
    await waitFor(() => expect(reg.update).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('A new version of Trunk is ready.')).toBeTruthy();
    stillTyped();
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});
