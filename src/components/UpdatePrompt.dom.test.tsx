// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useLayoutEffect } from 'react';

/**
 * Whether the app ever finds out there is a new build.
 *
 * The banner itself was never the problem: it appears the moment `needRefresh`
 * turns true. What was missing is anything that turns it true. Registration
 * checks once, on page load — and an installed app is resumed far more often
 * than it is loaded, because iOS suspends it rather than killing it. Tapping
 * the icon returns to the screen that was open, with no navigation and no
 * check, so a fix can sit on the server indefinitely while the phone shows the
 * old build and says nothing about it.
 *
 * That is not hypothetical: it is how a fix for a clipped toolbar came back
 * reported as "still clipped", from a screenshot that turned out to be
 * byte-identical to the one before it apart from the clock.
 */

const update = vi.fn(() => Promise.resolve());
/** A service worker the tests move through its states. */
type FakeWorker = ServiceWorker & { state: ServiceWorkerState };
const fakeWorker = () =>
  Object.assign(new EventTarget(), { state: 'installed' }) as unknown as FakeWorker;
/** The waiting worker reaches `activated`, which every page hears. */
const activate = (w: FakeWorker) =>
  act(() => {
    w.state = 'activated';
    w.dispatchEvent(new Event('statechange'));
  });
/** The worker fails to install, and will never take over. */
const failInstall = (w: FakeWorker) =>
  act(() => {
    w.state = 'redundant';
    w.dispatchEvent(new Event('statechange'));
  });
/** A registration with a new build waiting in it. */
const withWaiting = () => {
  const worker = fakeWorker();
  return { worker, r: { update, waiting: worker } as unknown as ServiceWorkerRegistration };
};
/** A registration with nothing waiting: nothing newer, or already active. */
const bare = { update } as unknown as ServiceWorkerRegistration;
let waitingWorker: FakeWorker;
let registration: ServiceWorkerRegistration;
let captured: ((url: string, r?: ServiceWorkerRegistration) => void) | undefined;

/**
 * The parts of the plugin a test drives: a new build arriving (`needRefresh`),
 * what the prompt asks of the waiting worker (`updateServiceWorker`), and the
 * new worker taking control (`onNeedReload`). Like the real hook, the options
 * are read once, on the first render.
 */
const sw = {
  setNeedRefresh: undefined as ((v: boolean) => void) | undefined,
  onNeedReload: undefined as (() => void) | undefined,
  onRegisterError: undefined as ((e: unknown) => void) | undefined,
  updateServiceWorker: vi.fn((_reload?: boolean) => Promise.resolve()),
};

vi.mock('virtual:pwa-register/react', async () => {
  const { useState } = await import('react');
  return {
    useRegisterSW: (opts?: {
      onRegisteredSW?: (url: string, r?: ServiceWorkerRegistration) => void;
      onNeedReload?: () => void;
      onRegisterError?: (e: unknown) => void;
    }) => {
      const [first] = useState(() => opts);
      const [needRefresh, setNeedRefresh] = useState(false);
      captured = first?.onRegisteredSW;
      sw.onNeedReload = first?.onNeedReload;
      sw.onRegisterError = first?.onRegisterError;
      sw.setNeedRefresh = setNeedRefresh;
      return {
        needRefresh: [needRefresh, setNeedRefresh],
        offlineReady: [false, vi.fn()],
        updateServiceWorker: sw.updateServiceWorker,
      };
    },
  };
});

const { UpdatePrompt } = await import('./UpdatePrompt');
const { reloading, oweReload, reloadOwed } = await import('./reloadOwed');

type Props = Parameters<typeof UpdatePrompt>[0];
const reload = vi.fn();

/** Renders, then hands over the registration the way the plugin would. */
const mount = (props: Props = {}, r: ServiceWorkerRegistration = registration) => {
  const out = render(<UpdatePrompt reload={reload} {...props} />);
  act(() => captured?.('/sw.js', r));
  return out;
};

/** A new build has downloaded and is waiting. */
const newBuildWaits = () => act(() => sw.setNeedRefresh?.(true));
/** The new worker takes control — applied here, or from another tab. */
const newWorkerTakesOver = () => act(() => sw.onNeedReload?.());
const banner = () => document.querySelector('.update-banner');

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  ({ worker: waitingWorker, r: registration } = withWaiting());
  update.mockReset();
  update.mockImplementation(() => Promise.resolve());
  sw.updateServiceWorker.mockClear();
  reload.mockClear();
  sessionStorage.clear();
  // A reload owed outlives a mount on purpose; each test is a fresh page.
  reloading();
  // An installed app: the page is held by the saved copy's worker, so one
  // installing is newer. The first-visit tests below say otherwise.
  Object.defineProperty(navigator, 'serviceWorker', { value: { controller: fakeWorker() }, configurable: true });
  captured = undefined;
  setVisibility('visible');
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('finding out there is a new build', () => {
  it('asks again whenever the app comes back to the foreground', () => {
    mount();
    expect(update).not.toHaveBeenCalled();
    setVisibility('visible');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('asks on a timer, for the app left open all afternoon', () => {
    vi.useFakeTimers();
    mount();
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('does not ask while the app is in the background', () => {
    mount();
    update.mockClear();
    setVisibility('hidden');
    expect(update).not.toHaveBeenCalled();
  });

  it('does not ask with no signal, which is where this app is used', () => {
    mount();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    setVisibility('visible');
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps checking while a round is being scored, even though the banner waits', () => {
    // The prompt is held back mid-round so a reload never costs somebody their
    // place. Finding the update is not the same as offering it: skip the check
    // too and the round ends with nothing found.
    mount({ suppressed: true });
    setVisibility('visible');
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.update-banner')).toBeNull();
  });

  it('stops asking once it is gone', () => {
    vi.useFakeTimers();
    const { unmount } = mount();
    unmount();
    vi.advanceTimersByTime(3 * 60 * 60 * 1000);
    setVisibility('visible');
    expect(update).not.toHaveBeenCalled();
  });

  it('survives a registration that never arrives', () => {
    render(<UpdatePrompt />);
    // No onRegisteredSW callback fired — nothing to ask, and nothing thrown.
    expect(() => setVisibility('visible')).not.toThrow();
    expect(screen.getByRole('status')).toBeTruthy();
  });
});

/**
 * Applying a new build without a tap, when nothing can be lost.
 *
 * A release waits for the user's tap so a round is never reloaded from under
 * them — but that meant the first open after a release ran the old copy, and
 * a link from the new one failed on it. Home with nothing open is the one
 * place a reload costs nothing, so there it just happens.
 */
describe('updating by itself on an idle Home', () => {
  it('applies a waiting build on its own, with no banner', () => {
    mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(banner()).toBeNull();
  });

  it('offers it instead, anywhere a reload could cost something', () => {
    mount({ idle: false });
    newBuildWaits();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });

  it('applies it once the user comes back to Home', () => {
    const { rerender } = mount({ idle: false });
    newBuildWaits();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(banner()).toBeNull();
  });

  it('does it at most once a minute, and offers the banner otherwise', () => {
    // The guard against a loop: a build that comes back up still finding a
    // worker waiting must not reload again, and again.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    cleanup();

    // The page reloaded, ten seconds later, and a worker is still waiting.
    vi.setSystemTime(new Date('2026-12-03T10:00:10Z'));
    mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(banner()).not.toBeNull();
    cleanup();

    vi.setSystemTime(new Date('2026-12-03T10:01:30Z'));
    mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(2);
  });
});

/**
 * The new worker taking over, which reaches every open tab at once. A second
 * tab updating itself on Home must not reload a first one mid-round.
 */
describe('when the new build takes over', () => {
  it('reloads a tab sitting idle on Home', () => {
    mount({ idle: true });
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves a busy tab alone, and its Update button then reloads', async () => {
    // The build that took over is no longer waiting.
    mount({ idle: false }, bare);
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    // No waiting worker is left to message: the button has to reload itself.
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
  });

  it('keeps the banner back while scoring, then reloads once the tab is idle', () => {
    const { rerender } = mount({ suppressed: true });
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
    rerender(<UpdatePrompt reload={reload} />);
    expect(banner()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('takes the reload its own apply led to once the user is back on Home', () => {
    // The apply went out on Home; the user opened New Round before the new
    // worker took over. Nothing reloads there — but back on Home it must.
    const { rerender } = mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads the tab where the user tapped Update', async () => {
    mount({ idle: false });
    newBuildWaits();
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * A link this copy cannot read: fetch the newer build and let its reload open
 * the link, or say quickly that none is coming.
 */
describe('a link waiting on a newer build', () => {
  const settle = () => act(async () => {});

  it('gives up at once with no signal, once the saved worker shows nothing waiting', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, bare);
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
    expect(update).not.toHaveBeenCalled();
  });

  it('applies a build already waiting on the phone with no signal', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate });
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('gives up with no signal at the find limit when the worker never registers', () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    act(() => vi.advanceTimersByTime(9_999));
    expect(onNoUpdate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  it('gives up at once where there are no service workers', () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
  });

  it('gives up when the server has nothing newer', async () => {
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, bare);
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    // The server answered: the link is as this copy reads it.
    expect(onNoUpdate).toHaveBeenCalledWith('none');
    expect(reload).not.toHaveBeenCalled();
  });

  it('gives up when the check itself fails', async () => {
    update.mockImplementation(() => Promise.reject(new Error('offline')));
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, bare);
    await settle();
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    // Nobody knows whether there is a newer build: not the link's fault.
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  it('applies a newer build it finds, and reloads into it', async () => {
    // Found still installing: nothing to apply until it is waiting.
    const found = { update, installing: fakeWorker() } as { installing?: ServiceWorker; waiting?: ServiceWorker };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, found as unknown as ServiceWorkerRegistration);
    await settle();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    found.waiting = found.installing;
    found.installing = undefined;
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
    expect(banner()).toBeNull();
  });

  it('applies a build already on its way even when the check itself fails', async () => {
    update.mockImplementation(() => Promise.reject(new Error('offline')));
    const waiting = withWaiting().r;
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, waiting);
    await settle();
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('waits for a registration that arrives after the link', async () => {
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await settle();
    expect(update).not.toHaveBeenCalled();
    const late = { update, installing: fakeWorker() } as { installing?: ServiceWorker; waiting?: ServiceWorker };
    act(() => captured?.('/sw.js', late as unknown as ServiceWorkerRegistration));
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
    // Installed: it moves from installing to waiting, and the plugin says so.
    late.waiting = late.installing;
    late.installing = undefined;
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('gives up when the newer build it found was applied a moment ago', async () => {
    // The build the last reload brought could not read the link either.
    sessionStorage.setItem('trunk.autoUpdateAt', String(Date.now()));
    const waiting = withWaiting().r;
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, waiting);
    await settle();
    newBuildWaits();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
  });

  it('gives up after ten seconds with nothing to reload into', async () => {
    vi.useFakeTimers();
    update.mockImplementation(() => new Promise(() => {}));
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, bare);
    act(() => vi.advanceTimersByTime(9_999));
    expect(onNoUpdate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    // The check never answered: a timeout, not "nothing newer".
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  it('gives a build that was found but never gets ready thirty seconds, not ten', async () => {
    vi.useFakeTimers();
    const installing = { update, installing: fakeWorker() } as unknown as ServiceWorkerRegistration;
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, installing);
    await act(async () => {});
    act(() => vi.advanceTimersByTime(10_000));
    expect(onNoUpdate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(19_999));
    expect(onNoUpdate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
  });

  it('gives up at thirty seconds when the applied build never takes over', async () => {
    vi.useFakeTimers();
    const waiting = withWaiting().r;
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, waiting);
    await act(async () => {});
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    act(() => vi.advanceTimersByTime(29_999));
    expect(onNoUpdate).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not give up once the reload is under way', () => {
    vi.useFakeTimers();
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate });
    // A build applied from another tab takes over: this tab reloads into it,
    // and the link has to still be in the address bar when it does.
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('gives up at once when the build it applied fails to install', async () => {
    vi.useFakeTimers();
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate });
    await act(async () => {});
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    failInstall(waitingWorker);
    // Now, not at the thirty-second limit.
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('gives up at once when the build it found installing fails to install', async () => {
    vi.useFakeTimers();
    const installing = fakeWorker();
    installing.state = 'installing';
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, { update, installing } as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    expect(onNoUpdate).not.toHaveBeenCalled();
    failInstall(installing);
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  it('applies the next build for a link retried a moment after one failed to install', async () => {
    const first = vi.fn();
    const { rerender } = mount({ linkWaiting: true, onNoUpdate: first });
    await settle();
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    failInstall(waitingWorker);
    expect(first).toHaveBeenCalledWith('failed');

    // The failure screen, then another link; a fresh build is waiting by now.
    rerender(<UpdatePrompt reload={reload} />);
    const next = fakeWorker();
    (registration as { waiting?: ServiceWorker }).waiting = next;
    // Seconds later, inside the loop guard's minute: nothing reloaded, so
    // the failed install did not use it up.
    const second = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={second} />);
    await settle();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(2);
    activate(next);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('says so only once', async () => {
    vi.useFakeTimers();
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, bare);
    await act(async () => {});
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
  });
});

/**
 * A page no service worker controls: the very first visit, loaded before the
 * worker existed. Its controller never changes, so the plugin never says the
 * new build took over — found in Safari, where "Updating Trunk…" sat until
 * the limit. The applied worker's own state is what every page can hear.
 */
describe('a page no worker controls', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'serviceWorker', { value: { controller: null }, configurable: true });
  });

  it('reloads an idle Home once the applied worker is active', () => {
    mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(reload).not.toHaveBeenCalled();
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('still hears it under StrictMode, which mounts the prompt twice', () => {
    render(
      <StrictMode>
        <UpdatePrompt reload={reload} idle />
      </StrictMode>
    );
    act(() => captured?.('/sw.js', registration));
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  /**
   * Safari, a tab opened on the very first visit: the page is not held by
   * the saved copy (no controller), so a newer worker has nobody to wait for.
   * It installs, then takes over by itself within a few dozen milliseconds:
   * never in the waiting slot, no controllerchange. This test used to give
   * the new build a waiting slot and have the link apply it, which is not
   * what happens on such a page.
   */
  describe('a link, and a newer build that takes over by itself (Safari, first visit)', () => {
    type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker; active?: ServiceWorker };
    const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;
    const step = (w: FakeWorker, state: ServiceWorkerState) =>
      act(() => {
        w.state = state;
        w.dispatchEvent(new Event('statechange'));
      });
    let v1: FakeWorker;
    let v2: FakeWorker;
    let r: Reg;
    beforeEach(() => {
      Object.defineProperty(navigator, 'serviceWorker', { value: { controller: null }, configurable: true });
      v1 = fakeWorker();
      v1.state = 'activated';
      v2 = fakeWorker();
      v2.state = 'installing';
      r = { update, active: v1 };
    });
    /** update() finds v2, which is installing when it resolves. */
    const findsV2Installing = () =>
      update.mockImplementation(() => {
        r.installing = v2;
        return Promise.resolve();
      });
    /** v2 installs and goes straight on to activating: never waiting. */
    const installsAndActivates = () => {
      act(() => {
        r.installing = undefined;
        r.active = v2;
        v2.state = 'installed';
        v2.dispatchEvent(new Event('statechange'));
        v1.state = 'redundant';
        v1.dispatchEvent(new Event('statechange'));
      });
      step(v2, 'activating');
    };

    it('reloads once into it when it has taken over', async () => {
      findsV2Installing();
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      installsAndActivates();
      expect(onNoUpdate).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      step(v2, 'activated');
      expect(reload).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).not.toHaveBeenCalled();
      expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    });

    it('gives up "could not check" when it fails instead', async () => {
      findsV2Installing();
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      installsAndActivates();
      step(v2, 'redundant');
      expect(onNoUpdate).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).toHaveBeenCalledWith('failed');
      expect(reload).not.toHaveBeenCalled();
    });

    it('takes a reload owed when it fails instead', async () => {
      oweReload();
      findsV2Installing();
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      installsAndActivates();
      expect(reload).not.toHaveBeenCalled();
      step(v2, 'redundant');
      expect(reload).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).not.toHaveBeenCalled();
    });

    it('reloads into it when it has already taken over by the time the check answers', async () => {
      update.mockImplementation(() => {
        r.active = v2;
        v2.state = 'activated';
        v1.state = 'redundant';
        return Promise.resolve();
      });
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      expect(reload).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).not.toHaveBeenCalled();
    });

    it('does not take the build the page itself came with for a newer one', async () => {
      // No newer build: v1, active when the worker registered, is this page's.
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      expect(reload).not.toHaveBeenCalled();
      expect(onNoUpdate).toHaveBeenCalledWith('none');
    });
  });

  it('owes the reload when the user has left Home, and takes it back there', () => {
    const { rerender } = mount({ idle: true });
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads once when a controlled page hears both signals', () => {
    mount({ idle: true });
    newBuildWaits();
    newWorkerTakesOver();
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads on a tap when the announced build is already active', async () => {
    // Another tab applied it; this page was told nothing, and there is no
    // waiting worker left to tell.
    mount({ idle: false }, bare);
    newBuildWaits();
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
  });

  it('reloads an idle Home into an already active build, once a minute at most', () => {
    mount({ idle: true }, bare);
    newBuildWaits();
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();

    // The reload brought up a page that still hears of a build: the guard
    // holds, and the banner offers it instead.
    mount({ idle: true }, bare);
    newBuildWaits();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(banner()).not.toBeNull();
  });
});

/**
 * Later puts the banner away, and nothing else. A build that arrives after it
 * is a new offer, and a link that cannot open without the build put off is a
 * new reason to take it.
 */
describe('after Later', () => {
  const later = () => userEvent.click(screen.getByRole('button', { name: 'Later' }));

  it('a later build is updated on the first tap', async () => {
    // Another tab applied a build while this one was busy; Later on that.
    mount({ idle: false });
    newWorkerTakesOver();
    await later();
    expect(banner()).toBeNull();
    // A further build arrives.
    newBuildWaits();
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a later build is applied on an idle Home, and reloads', async () => {
    const { rerender } = mount({ idle: false });
    newWorkerTakesOver();
    await later();
    rerender(<UpdatePrompt reload={reload} idle />);
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a link that needs the build put off applies it and reloads', async () => {
    const { rerender } = mount({ idle: false });
    newBuildWaits();
    await later();
    expect(banner()).toBeNull();
    const onNoUpdate = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('a link that needs the reload put off takes it', async () => {
    const { rerender } = mount({ idle: false }, bare);
    newWorkerTakesOver();
    await later();
    const onNoUpdate = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });
});

/**
 * A tap on Update is for one build, once. After that build fails, after
 * Later, or once another build is offered, a takeover was not asked for, and
 * a screen the user went on to type on must not reload under them.
 */
describe('a tap on Update that is over', () => {
  const later = () => userEvent.click(screen.getByRole('button', { name: 'Later' }));
  const update_ = () => userEvent.click(screen.getByRole('button', { name: 'Update' }));

  it('does not reload a busy screen when a later build takes over after a failed install', async () => {
    mount({ idle: false });
    newBuildWaits();
    await update_();
    failInstall(waitingWorker);
    // The failed build is gone, and is not offered any more.
    expect(banner()).toBeNull();
    // New Round, typing. Another tab applies a further build.
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    // Owed: offered on the busy screen, taken back on Home.
    expect(banner()).not.toBeNull();
  });

  it('does not reload a busy screen when the build tapped for activates after Later', async () => {
    const { rerender } = mount({ idle: false });
    newBuildWaits();
    await update_();
    await later();
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('hears a further takeover after Later on a reload owed: banner on a busy screen', async () => {
    mount({ idle: false }, bare);
    newWorkerTakesOver();
    await later();
    expect(banner()).toBeNull();
    // Another tab applies one more build; this tab hears only the takeover.
    newWorkerTakesOver();
    expect(banner()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('hears a further takeover after Later on a reload owed: reload on an idle Home', async () => {
    const { rerender } = mount({ idle: false }, bare);
    newWorkerTakesOver();
    await later();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).not.toHaveBeenCalled();
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * A reload owed for one build, put off with Later, while a newer build has
 * arrived and is waiting: that reload would bring up the older build, which
 * may not read the link either. The newer one is applied instead.
 */
describe('a reload owed behind a newer build', () => {
  const later = () => userEvent.click(screen.getByRole('button', { name: 'Later' }));
  const owedThenNewer = async () => {
    const r = { update } as { update: typeof update; waiting?: ServiceWorker };
    const out = mount({ idle: false }, r as unknown as ServiceWorkerRegistration);
    newWorkerTakesOver();
    await later();
    const newer = fakeWorker();
    r.waiting = newer;
    newBuildWaits();
    return { ...out, newer };
  };

  it('a link applies the newer build, and reloads once', async () => {
    const { rerender, newer } = await owedThenNewer();
    await later();
    const onNoUpdate = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(newer);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('Update applies the newer build rather than reloading into the older', async () => {
    // Owed, and the banner still up for it, when the newer build arrives.
    const r = { update } as { update: typeof update; waiting?: ServiceWorker };
    mount({ idle: false }, r as unknown as ServiceWorkerRegistration);
    newWorkerTakesOver();
    const newer = fakeWorker();
    r.waiting = newer;
    newBuildWaits();
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(reload).not.toHaveBeenCalled();
    activate(newer);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * The link stopped waiting ("Go to Trunk") while the build it applied was
 * still on its way. That apply must not hold up Home or the next link, and
 * must not reload a screen the user has since gone on to.
 */
describe('an apply a link stopped waiting for', () => {
  const leftMidApply = async () => {
    const out = mount({ linkWaiting: true, onNoUpdate: vi.fn() });
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    return out;
  };

  it('lets an idle Home go on with it', async () => {
    const { rerender } = await leftMidApply();
    rerender(<UpdatePrompt reload={reload} idle />);
    // Home tells the same worker again rather than sitting on nothing.
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(2);
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers it on a busy screen, and only owes the reload when it takes over there', async () => {
    const { rerender } = await leftMidApply();
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    expect(banner()).not.toBeNull();
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not hold up the next link', async () => {
    const { rerender } = await leftMidApply();
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    const second = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={second} />);
    await act(async () => {});
    // Waited for, not made again: the apply under way is the same one, and
    // spends no guard a second time.
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('a build that took over and is later replaced', () => {
  it('is not taken for a failed install', async () => {
    const { rerender } = mount({ idle: true });
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    // A further build takes over from it: the one this tab applied goes.
    failInstall(waitingWorker);
    // The guard spent on the apply stands, and the reload owed is still taken.
    expect(sessionStorage.getItem('trunk.autoUpdateAt')).not.toBeNull();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * A tap on Update stands for a few seconds only. A build that stalls and
 * takes over later may find the user on New Round or a round, typing.
 */
describe('a tap on Update that has gone stale', () => {
  // userEvent waits on real timers; a plain click does not.
  const tapUpdate = () => act(() => screen.getByRole('button', { name: 'Update' }).click());
  /** Update tapped on a busy screen, then the build takes `ms` to take over. */
  const tappedThenTakesOver = (ms: number, idle = false) => {
    vi.useFakeTimers();
    const r = { update, waiting: waitingWorker } as { update: typeof update; waiting?: ServiceWorker };
    const out = mount({ idle: false }, r as unknown as ServiceWorkerRegistration);
    newBuildWaits();
    tapUpdate();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    act(() => vi.advanceTimersByTime(ms));
    if (idle) out.rerender(<UpdatePrompt reload={reload} idle />);
    // The build is active now, no longer waiting.
    r.waiting = undefined;
    newWorkerTakesOver();
    return out;
  };

  it('reloads for a takeover a moment after the tap', () => {
    tappedThenTakesOver(2_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('only owes the reload on a busy screen long after the tap, and the next tap takes it', () => {
    tappedThenTakesOver(30_000);
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
    tapUpdate();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('still reloads an idle Home long after the tap', () => {
    tappedThenTakesOver(30_000, true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * Round 4 of the review of PR #161. Each block is one finding.
 */
describe('a reload owed, for a link on a prompt that has just mounted', () => {
  // The prompt is unmounted while a round link decodes ("Opening round…"),
  // so the one that waits for the link starts with no registration yet.
  it('waits to see what is waiting before taking the reload', async () => {
    oweReload();
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    // A newer build than the one the reload is owed for is waiting.
    act(() => captured?.('/sw.js', registration));
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    activate(waitingWorker);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('waits on a newer build still installing', async () => {
    oweReload();
    const r = { update, installing: fakeWorker() } as { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
    mount({ linkWaiting: true, onNoUpdate: vi.fn() }, r as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    r.waiting = r.installing;
    r.installing = undefined;
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('takes the reload once it is known nothing newer is coming', async () => {
    oweReload();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={vi.fn()} />);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    act(() => captured?.('/sw.js', bare));
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('takes the reload at the time limit when the registration never comes', () => {
    vi.useFakeTimers();
    oweReload();
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    act(() => vi.advanceTimersByTime(9_999));
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    // The limit ends the hold, not the link: the reload owed is taken.
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });
});

describe('an apply the user tapped for is not an unasked one', () => {
  const tap = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  const guardSpentJustNow = () => sessionStorage.setItem('trunk.autoUpdateAt', String(Date.now() - 5_000));

  it('does not let its takeover skip the once-a-minute limit on Home', async () => {
    guardSpentJustNow();
    const { rerender } = mount({ idle: false });
    newBuildWaits();
    await tap('Update');
    await tap('Later');
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} idle />);
    // The limit holds: offered, not taken.
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });

  it('is not told to go ahead again by an idle Home without the limit', async () => {
    guardSpentJustNow();
    const { rerender } = mount({ idle: false });
    newBuildWaits();
    await tap('Update');
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    await tap('Later');
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(banner()).not.toBeNull();
  });

  it('leaves the limit an earlier reload set when it fails', async () => {
    guardSpentJustNow();
    const at = sessionStorage.getItem('trunk.autoUpdateAt');
    mount({ idle: false });
    newBuildWaits();
    await tap('Update');
    failInstall(waitingWorker);
    expect(sessionStorage.getItem('trunk.autoUpdateAt')).toBe(at);
  });
});

describe('a tap on Update, and the user moving on', () => {
  const tapUpdate = () => act(() => screen.getByRole('button', { name: 'Update' }).click());

  it('says the tap was taken, and cannot be tapped twice', () => {
    mount({ idle: false });
    newBuildWaits();
    tapUpdate();
    const button = screen.getByRole('button', { name: 'Updating…' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it('does not reload a screen the user went on to within the ten seconds', () => {
    vi.useFakeTimers();
    const { rerender } = mount({ idle: false, view: 'results' });
    newBuildWaits();
    tapUpdate();
    act(() => vi.advanceTimersByTime(3_000));
    rerender(<UpdatePrompt reload={reload} view="setup" />);
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });

  it('does not reload the scorecard the user went back to within the ten seconds', () => {
    vi.useFakeTimers();
    const { rerender } = mount({ idle: false, view: 'results' });
    newBuildWaits();
    tapUpdate();
    act(() => vi.advanceTimersByTime(3_000));
    rerender(<UpdatePrompt reload={reload} view="results" suppressed />);
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('Later between the two signals of one takeover', () => {
  it('stays dismissed when the second signal comes', async () => {
    const { rerender } = mount({ idle: true });
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    newWorkerTakesOver();
    expect(banner()).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Later' }));
    activate(waitingWorker);
    expect(banner()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('a failed install on an idle Home', () => {
  it('is not tried again by itself, and a later build is applied', () => {
    const r = { update, waiting: waitingWorker } as { update: typeof update; waiting?: ServiceWorker };
    mount({ idle: true }, r as unknown as ServiceWorkerRegistration);
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    r.waiting = undefined;
    failInstall(waitingWorker);
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(banner()).toBeNull();
    // A later build arrives.
    const next = fakeWorker();
    r.waiting = next;
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(2);
    activate(next);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * Round 5. A reload owed while a link waits is held back for a newer build;
 * held, it must always have a way back. The link gets the newer build or the
 * owed reload, and gives up only when it can have neither.
 */
describe('a reload owed and held for a link', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
  const installingWorker = () => {
    const w = fakeWorker();
    w.state = 'installing';
    return w;
  };
  /** The worker in the registration's slot fails, as the browser does it. */
  const fails = (r: Reg, w: FakeWorker) =>
    act(() => {
      if (r.installing === w) r.installing = undefined;
      if (r.waiting === w) r.waiting = undefined;
      w.state = 'redundant';
      w.dispatchEvent(new Event('statechange'));
    });

  it('A: takes the reload when the newer build fails to install after the check', async () => {
    oweReload();
    const w3 = installingWorker();
    const r: Reg = { update, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, r as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    fails(r, w3);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('B: takes the reload when the newer build fails before the check answers', async () => {
    oweReload();
    let answer: () => void = () => {};
    update.mockImplementation(() => new Promise<void>((done) => (answer = done)));
    const w3 = installingWorker();
    const r: Reg = { update, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, r as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    fails(r, w3);
    expect(reload).not.toHaveBeenCalled();
    await act(async () => answer());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('C: applies a build waiting behind one that failed, without giving the link up', async () => {
    const w2 = fakeWorker();
    const r: Reg = { update, waiting: w2 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, r as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    // A newer build takes the waiting slot, and the one applied goes.
    const w3 = fakeWorker();
    r.waiting = w3;
    fails(r, w2);
    await act(async () => {});
    expect(onNoUpdate).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(2);
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('D: takes the reload with no signal, though a newer build is installing', async () => {
    oweReload();
    const r: Reg = { update, installing: installingWorker() };
    const onNoUpdate = vi.fn();
    const { rerender } = mount({ idle: false }, r as unknown as ServiceWorkerRegistration);
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('E: takes the reload when the worker cannot be registered', async () => {
    oweReload();
    const onNoUpdate = vi.fn();
    render(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    act(() => sw.onRegisterError?.(new Error('blocked')));
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('still gives up when no reload is owed and the newer build fails', async () => {
    const w3 = installingWorker();
    const r: Reg = { update, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, r as unknown as ServiceWorkerRegistration);
    await act(async () => {});
    fails(r, w3);
    await act(async () => {});
    expect(onNoUpdate).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
    expect(reload).not.toHaveBeenCalled();
  });
});

/**
 * The tap is judged when the takeover comes, against the screen as it is
 * then — not by an effect that runs after the screen has been painted.
 */
describe('a tap on Update, judged at the takeover', () => {
  /** Fires the takeover from a later sibling's layout effect: after this
   *  render's layout effects, before its passive ones. */
  function TakeOverNow({ when }: { when: boolean }) {
    useLayoutEffect(() => {
      if (when) sw.onNeedReload?.();
    }, [when]);
    return null;
  }
  const tree = (props: Props, fire: boolean) => (
    <>
      <UpdatePrompt reload={reload} {...props} />
      <TakeOverNow when={fire} />
    </>
  );
  const tapUpdate = () => act(() => screen.getByRole('button', { name: 'Update' }).click());

  it('does not reload New Round when the takeover lands before the effects of moving there', () => {
    const { rerender } = render(tree({ view: 'results' }, false));
    act(() => captured?.('/sw.js', registration));
    newBuildWaits();
    tapUpdate();
    rerender(tree({ view: 'setup' }, true));
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload the scorecard when the takeover lands before the effects of going back to it', () => {
    const { rerender } = render(tree({ view: 'results' }, false));
    act(() => captured?.('/sw.js', registration));
    newBuildWaits();
    tapUpdate();
    rerender(tree({ view: 'play', suppressed: true }, true));
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload over a sheet opened on Home after the tap', () => {
    // The once-a-minute limit was spent, so Home offers the build.
    sessionStorage.setItem('trunk.autoUpdateAt', String(Date.now() - 5_000));
    const { rerender } = render(tree({ view: 'home', idle: true }, false));
    act(() => captured?.('/sw.js', registration));
    newBuildWaits();
    tapUpdate();
    rerender(tree({ view: 'home', idle: false }, true));
    expect(reload).not.toHaveBeenCalled();
  });

  it('still reloads the screen the tap was made on', () => {
    const { rerender } = render(tree({ view: 'results' }, false));
    act(() => captured?.('/sw.js', registration));
    newBuildWaits();
    tapUpdate();
    rerender(tree({ view: 'results' }, true));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('the "Updating…" button', () => {
  it('reads Update again, and works, back on the screen the tap was made on', async () => {
    vi.useFakeTimers();
    const r = { update } as { update: typeof update; waiting?: ServiceWorker };
    r.waiting = waitingWorker;
    const { rerender } = mount({ view: 'results' }, r as unknown as ServiceWorkerRegistration);
    newBuildWaits();
    act(() => screen.getByRole('button', { name: 'Update' }).click());
    expect(screen.getByRole('button', { name: 'Updating…' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1_000));
    rerender(<UpdatePrompt reload={reload} view="setup" />);
    // The build takes over while the user is on New Round: owed, not taken.
    r.waiting = undefined;
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1_000));
    rerender(<UpdatePrompt reload={reload} view="results" />);
    const button = screen.getByRole('button', { name: 'Update' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    act(() => button.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('a reload owed, refused, then a build that fails', () => {
  it('leaves the banner up or takes the reload, never neither', async () => {
    sessionStorage.setItem('trunk.autoUpdateAt', String(Date.now() - 5_000));
    const r = { update } as { update: typeof update; waiting?: ServiceWorker };
    const { rerender } = mount({ idle: false }, r as unknown as ServiceWorkerRegistration);
    newWorkerTakesOver();
    const v3 = fakeWorker();
    r.waiting = v3;
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} idle />);
    // The limit says no on Home: the banner offers it.
    expect(banner()).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    act(() => {
      r.waiting = undefined;
      v3.state = 'redundant';
      v3.dispatchEvent(new Event('statechange'));
    });
    expect(banner() !== null || reload.mock.calls.length === 1).toBe(true);
  });
});

/**
 * The link rules live in linkWait.ts; these are the sequences that depend on
 * the prompt hearing every change in time.
 */
describe('a link wait, wired', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
  const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;
  const installingWorker = () => {
    const w = fakeWorker();
    w.state = 'installing';
    return w;
  };
  const fails = (r: Reg, w: FakeWorker) =>
    act(() => {
      if (r.installing === w) r.installing = undefined;
      if (r.waiting === w) r.waiting = undefined;
      w.state = 'redundant';
      w.dispatchEvent(new Event('statechange'));
    });

  it('holds a reload owed on an open tab until the check answers, and applies what it finds', async () => {
    let answer: () => void = () => {};
    update.mockImplementation(() => new Promise<void>((done) => (answer = done)));
    const r: Reg = { update };
    const onNoUpdate = vi.fn();
    const { rerender } = mount({ view: 'results' }, asReg(r));
    // A build took over while the user was busy: the reload is owed.
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    expect(update).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    // The check finds a build newer than the one owed.
    const w3 = fakeWorker();
    r.waiting = w3;
    await act(async () => answer());
    expect(sw.updateServiceWorker).toHaveBeenCalledWith(true);
    expect(reload).not.toHaveBeenCalled();
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('2a: does not apply a build waiting while a newer one installs; applies the newest once it is ready', async () => {
    const w2 = fakeWorker();
    const w3 = installingWorker();
    const r: Reg = { update, waiting: w2, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg(r));
    await act(async () => {});
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    // w3 installs and takes the waiting slot; w2 goes.
    act(() => {
      r.installing = undefined;
      r.waiting = w3;
      w3.state = 'installed';
      w3.dispatchEvent(new Event('statechange'));
      w2.state = 'redundant';
      w2.dispatchEvent(new Event('statechange'));
    });
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('2a: applies the build waiting when the newer one fails, and takes the reload owed when that fails too', async () => {
    oweReload();
    const w2 = fakeWorker();
    const w3 = installingWorker();
    const r: Reg = { update, waiting: w2, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg(r));
    await act(async () => {});
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    fails(r, w3);
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    fails(r, w2);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('2b: follows the installing build when a newer one replaces it, and takes the reload owed', async () => {
    oweReload();
    const w3 = installingWorker();
    const r: Reg = { update, installing: w3 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg(r));
    await act(async () => {});
    const w4 = installingWorker();
    r.installing = w4;
    act(() => {
      w3.state = 'redundant';
      w3.dispatchEvent(new Event('statechange'));
    });
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    fails(r, w4);
    await act(async () => {});
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('takes the reload owed at the time limit, rather than giving up', async () => {
    vi.useFakeTimers();
    oweReload();
    const r: Reg = { update, installing: installingWorker() };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg(r));
    await act(async () => {});
    act(() => vi.advanceTimersByTime(29_999));
    expect(reload).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('does not reload an arrival screen for a takeover in the commit that replaces the prompt', () => {
    function TakeOverNow() {
      useLayoutEffect(() => {
        sw.onNeedReload?.();
      }, []);
      return null;
    }
    const tree = (prompt: boolean) =>
      prompt ? <UpdatePrompt reload={reload} idle view="home" /> : <TakeOverNow />;
    const { rerender } = render(tree(true));
    act(() => captured?.('/sw.js', bare));
    rerender(tree(false));
    expect(reload).not.toHaveBeenCalled();
  });

  it('keeps a tap on Update when the build it applied is announced just after', async () => {
    const r: Reg = { update };
    mount({ view: 'results' }, asReg(r));
    newWorkerTakesOver();
    expect(banner()).not.toBeNull();
    // A newer build is waiting, not yet announced, when the user taps.
    const w3 = fakeWorker();
    r.waiting = w3;
    act(() => screen.getByRole('button', { name: 'Update' }).click());
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    newBuildWaits();
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('a link wait, wired (round 7)', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
  const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;

  it('C1: takes the reload owed at the last limit after its own apply stalled, without the guard', async () => {
    vi.useFakeTimers();
    oweReload();
    const w3 = fakeWorker();
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg({ update, waiting: w3 }));
    await act(async () => {});
    // The link applied w3, spending the guard; w3 never takes over.
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    const spent = sessionStorage.getItem('trunk.autoUpdateAt');
    act(() => vi.advanceTimersByTime(30_000));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
    // Not spent a second time.
    expect(sessionStorage.getItem('trunk.autoUpdateAt')).toBe(spent);
  });

  it('C2: a second link waits for the build the first applied while it activates', async () => {
    const w2 = fakeWorker();
    const r: Reg = { update, waiting: w2 };
    const { rerender } = mount({ linkWaiting: true, onNoUpdate: vi.fn() }, asReg(r));
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    // w2 leaves the waiting slot to activate; the user goes to Trunk.
    act(() => {
      r.waiting = undefined;
      w2.state = 'activating';
      w2.dispatchEvent(new Event('statechange'));
    });
    rerender(<UpdatePrompt reload={reload} />);
    const second = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={second} />);
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(w2);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('C3: losing the signal mid-wait is heard at once', async () => {
    oweReload();
    update.mockImplementation(() => new Promise<void>(() => {}));
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg({ update }));
    await act(async () => {});
    expect(reload).not.toHaveBeenCalled();
    act(() => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      window.dispatchEvent(new Event('offline'));
    });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });

  it('C5: a takeover from another tab during a link is heard, though an earlier one was answered', async () => {
    // The guard was spent a moment ago, so the reload owed may not be taken.
    sessionStorage.setItem('trunk.autoUpdateAt', String(Date.now() - 5_000));
    const r: Reg = { update, installing: fakeWorker() };
    const onNoUpdate = vi.fn();
    const { rerender } = mount({ view: 'results' }, asReg(r));
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    await act(async () => {});
    // Another tab applies the build installing here, and it takes over.
    newWorkerTakesOver();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(onNoUpdate).not.toHaveBeenCalled();
  });
});

describe('round 8', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
  const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;
  const goOnline = (on: boolean) =>
    act(() => {
      Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });
      window.dispatchEvent(new Event(on ? 'online' : 'offline'));
    });
  /** A link applied w2, which has left the waiting slot to activate. */
  const linkAppliedAndActivating = async () => {
    const w2 = fakeWorker();
    const r: Reg = { update, waiting: w2 };
    const out = mount({ linkWaiting: true, onNoUpdate: vi.fn() }, asReg(r));
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    act(() => {
      r.waiting = undefined;
      w2.state = 'activating';
      w2.dispatchEvent(new Event('statechange'));
    });
    return { ...out, w2 };
  };

  it('1: storage that will not keep the guard refuses both the apply and the reload owed', async () => {
    // Reads work; writes throw, as with storage full.
    const real = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {},
      clear: () => {},
    };
    Object.defineProperty(globalThis, 'sessionStorage', { value: full, configurable: true });
    try {
      oweReload();
      const onNoUpdate = vi.fn();
      mount({ linkWaiting: true, onNoUpdate }, asReg({ update, waiting: fakeWorker() }));
      await act(async () => {});
      expect(sw.updateServiceWorker).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(onNoUpdate).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).toHaveBeenCalledWith('failed');
    } finally {
      if (real) Object.defineProperty(globalThis, 'sessionStorage', real);
    }
  });

  it('2: asks the server once the signal comes back mid-wait, and only once', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const w2 = fakeWorker();
    const r: Reg = { update, waiting: w2 };
    const onNoUpdate = vi.fn();
    mount({ linkWaiting: true, onNoUpdate }, asReg(r));
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    goOnline(true);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    goOnline(false);
    goOnline(true);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    // The applied build fails: the check has answered, so the link ends now.
    act(() => {
      r.waiting = undefined;
      w2.state = 'redundant';
      w2.dispatchEvent(new Event('statechange'));
    });
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  it('3: idle Home does not reload into the old build while the apply a link made activates', async () => {
    const { rerender, w2 } = await linkAppliedAndActivating();
    // A minute on: the guard would allow another apply.
    sessionStorage.removeItem('trunk.autoUpdateAt');
    rerender(<UpdatePrompt reload={reload} idle view="home" />);
    expect(reload).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(w2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('3: a tap on Update does not reload into the old build while the apply a link made activates', async () => {
    const { rerender, w2 } = await linkAppliedAndActivating();
    rerender(<UpdatePrompt reload={reload} view="results" />);
    act(() => screen.getByRole('button', { name: 'Update' }).click());
    expect(reload).not.toHaveBeenCalled();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    activate(w2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('4: a second takeover while busy keeps the credit of the apply this tab made', () => {
    const { rerender } = mount({ idle: true });
    newBuildWaits();
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    rerender(<UpdatePrompt reload={reload} idle={false} />);
    activate(waitingWorker);
    expect(reload).not.toHaveBeenCalled();
    // Another tab brings in a further build while the user is still busy.
    act(() => sw.setNeedRefresh?.(false));
    newBuildWaits();
    newWorkerTakesOver();
    expect(reload).not.toHaveBeenCalled();
    // Back on Home within the minute: the guard spent on the apply covers it.
    rerender(<UpdatePrompt reload={reload} idle />);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('round 9', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker };
  const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;
  /** update() answers only when the test says. */
  const held = () => {
    let answer: (ok: boolean) => void = () => {};
    update.mockImplementationOnce(
      () => new Promise<void>((done, fail) => (answer = (ok) => (ok ? done() : fail(new Error('no route')))))
    );
    return (ok: boolean) => act(async () => answer(ok));
  };

  it.each([
    ['fails', false],
    ['finds nothing', true],
  ])('1a: the check of a link given up on that %s later is not the next link’s answer', async (_name, ok) => {
    const r: Reg = { update };
    const answerFirst = held();
    const { rerender } = mount({ linkWaiting: true, onNoUpdate: vi.fn() }, asReg(r));
    await act(async () => {});
    // Go to Trunk, then another link: it asks for itself.
    rerender(<UpdatePrompt reload={reload} />);
    const answerSecond = held();
    const second = vi.fn();
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={second} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(2);
    await answerFirst(ok);
    expect(second).not.toHaveBeenCalled();
    await answerSecond(true);
    expect(second).toHaveBeenCalledWith('none');
  });

  it('1b: a registration replaced mid-wait is asked again, and its answer awaited', async () => {
    const w2 = fakeWorker();
    const r1: Reg = { update, waiting: w2 };
    const onNoUpdate = vi.fn();
    const { rerender } = mount({ view: 'results' }, asReg(r1));
    newBuildWaits();
    // A tap applies w2, which leaves the waiting slot to take over.
    act(() => screen.getByRole('button', { name: 'Update' }).click());
    act(() => {
      r1.waiting = undefined;
      w2.state = 'activating';
      w2.dispatchEvent(new Event('statechange'));
    });
    rerender(<UpdatePrompt reload={reload} linkWaiting onNoUpdate={onNoUpdate} />);
    // r1's check answers: nothing newer. The link waits on w2.
    await act(async () => {});
    expect(onNoUpdate).not.toHaveBeenCalled();
    const answerR2 = held();
    const r2: Reg = { update };
    act(() => captured?.('/sw.js', asReg(r2)));
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(2);
    // w2 fails: with r2's check still out, the link still waits.
    act(() => {
      w2.state = 'redundant';
      w2.dispatchEvent(new Event('statechange'));
    });
    await act(async () => {});
    expect(onNoUpdate).not.toHaveBeenCalled();
    await answerR2(true);
    expect(onNoUpdate).toHaveBeenCalledWith('failed');
  });

  /** A reload owed; a link applied w3, which is taking over; Home with the guard open again. */
  const owedAndActivatingOnHome = async () => {
    oweReload();
    const w3 = fakeWorker();
    const r: Reg = { update, waiting: w3 };
    const { rerender } = mount({ linkWaiting: true, onNoUpdate: vi.fn() }, asReg(r));
    await act(async () => {});
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    act(() => {
      r.waiting = undefined;
      w3.state = 'activating';
      w3.dispatchEvent(new Event('statechange'));
    });
    sessionStorage.removeItem('trunk.autoUpdateAt');
    rerender(<UpdatePrompt reload={reload} idle view="home" />);
    expect(reload).not.toHaveBeenCalled();
    return w3;
  };

  it('2: idle Home waits for the newer build taking over rather than reloading into the older, then reloads once', async () => {
    const w3 = await owedAndActivatingOnHome();
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('2: idle Home takes the reload owed once the newer build fails', async () => {
    const w3 = await owedAndActivatingOnHome();
    failInstall(w3);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('round 11', () => {
  type Reg = { update: typeof update; installing?: ServiceWorker; waiting?: ServiceWorker; active?: ServiceWorker };
  const asReg = (r: Reg) => r as unknown as ServiceWorkerRegistration;
  const worker = (state: ServiceWorkerState) => Object.assign(fakeWorker(), { state }) as FakeWorker;
  /** The worker moves to `state`, and says so. */
  const step = (w: FakeWorker, state: ServiceWorkerState) =>
    act(() => {
      w.state = state;
      w.dispatchEvent(new Event('statechange'));
    });
  /** A newer worker takes over by itself on a page no worker holds: active, the old one gone. */
  const takesOverAlone = (r: Reg, next: FakeWorker, old?: FakeWorker) => {
    r.active = next;
    next.state = 'activated';
    if (old) old.state = 'redundant';
  };
  const goOnline = (on: boolean) =>
    act(() => {
      Object.defineProperty(navigator, 'onLine', { value: on, configurable: true });
      window.dispatchEvent(new Event(on ? 'online' : 'offline'));
    });
  beforeEach(() => {
    // Safari, a tab opened on the very first visit: no worker holds the page.
    Object.defineProperty(navigator, 'serviceWorker', { value: { controller: null }, configurable: true });
  });

  describe('the build the page came with (findings 2, 3 and 4)', () => {
    it('2: knows its own build was still installing when it registered, so a newer one that takes over alone reloads the link, once a minute at most', async () => {
      const v1 = worker('installing');
      const r: Reg = { update, installing: v1 };
      const { rerender } = mount({ view: 'home' }, asReg(r));
      // v1 finishes installing and takes over: nothing is listening yet.
      act(() => {
        r.installing = undefined;
        r.active = v1;
        v1.state = 'activated';
      });
      // A release later, a foreground check brings v2, which takes over by itself.
      takesOverAlone(r, worker('installing'), v1);
      const onNoUpdate = vi.fn();
      rerender(<UpdatePrompt reload={reload} view="home" linkWaiting onNoUpdate={onNoUpdate} />);
      await act(async () => {});
      expect(onNoUpdate).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(1);
      // The reload spent the loop guard.
      expect(sessionStorage.getItem('trunk.autoUpdateAt')).not.toBeNull();
      cleanup();

      // The page that comes up on v2 cannot read the link either, and v3 takes
      // over by itself within the minute: the guard refuses a second reload.
      const v2 = r.active as FakeWorker;
      const next: Reg = { update, active: v2 };
      const page = mount({ view: 'home' }, asReg(next));
      takesOverAlone(next, worker('installing'), v2);
      const second = vi.fn();
      page.rerender(<UpdatePrompt reload={reload} view="home" linkWaiting onNoUpdate={second} />);
      await act(async () => {});
      expect(reload).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledWith('failed');
    });

    it('3: keeps its own build across the prompt leaving for an arrival screen and coming back', async () => {
      const v1 = worker('activated');
      const r: Reg = { update, active: v1 };
      const { unmount } = mount({ view: 'home' }, asReg(r));
      // An arrival screen replaces the prompt; meanwhile v2 takes over by itself.
      unmount();
      takesOverAlone(r, worker('installing'), v1);
      const onNoUpdate = vi.fn();
      const { rerender } = mount({ view: 'home' }, asReg(r));
      // The plugin may say it registered again: still not the page's build.
      act(() => captured?.('/sw.js', asReg(r)));
      rerender(<UpdatePrompt reload={reload} view="home" linkWaiting onNoUpdate={onNoUpdate} />);
      await act(async () => {});
      expect(onNoUpdate).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('4: a damaged link on the very first visit, while its own build still installs, is damaged', async () => {
      const v1 = worker('installing');
      const r: Reg = { update, installing: v1 };
      const onNoUpdate = vi.fn();
      // The check answers while v1 is still installing: nothing newer.
      mount({ linkWaiting: true, onNoUpdate }, asReg(r));
      await act(async () => {});
      act(() => {
        r.installing = undefined;
        r.active = v1;
      });
      step(v1, 'activated');
      await act(async () => {});
      expect(reload).not.toHaveBeenCalled();
      expect(onNoUpdate).toHaveBeenCalledTimes(1);
      expect(onNoUpdate).toHaveBeenCalledWith('none');
    });
  });

  describe('an applied build that stalls (finding 5)', () => {
    /** A reload owed; a link applied w3, which left the waiting slot and never gets further. */
    const owedAndStalled = async () => {
      vi.useFakeTimers();
      oweReload();
      const w3 = fakeWorker();
      const r: Reg = { update, waiting: w3 };
      const out = mount({ linkWaiting: true, onNoUpdate: vi.fn() }, asReg(r));
      await act(async () => {});
      expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
      act(() => {
        r.waiting = undefined;
        w3.state = 'activating';
        w3.dispatchEvent(new Event('statechange'));
      });
      return out;
    };

    it('idle Home takes the reload owed once the applied build has had thirty seconds, on the guard the apply spent', async () => {
      const { rerender } = await owedAndStalled();
      const spent = sessionStorage.getItem('trunk.autoUpdateAt');
      expect(spent).not.toBeNull();
      rerender(<UpdatePrompt reload={reload} idle view="home" />);
      act(() => vi.advanceTimersByTime(29_999));
      expect(reload).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(1));
      expect(reload).toHaveBeenCalledTimes(1);
      // Neither given back nor spent again.
      expect(sessionStorage.getItem('trunk.autoUpdateAt')).toBe(spent);
    });

    it('offers the reload on idle Home when a tapped apply stalls and the guard refuses, rather than nothing', async () => {
      vi.useFakeTimers();
      // An update happened by itself a moment ago.
      const spent = String(Date.now() - 5_000);
      sessionStorage.setItem('trunk.autoUpdateAt', spent);
      oweReload();
      const w3 = fakeWorker();
      const r: Reg = { update, waiting: w3 };
      const { rerender } = mount({ view: 'results' }, asReg(r));
      act(() => screen.getByRole('button', { name: 'Update' }).click());
      expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
      act(() => {
        r.waiting = undefined;
        w3.state = 'activating';
        w3.dispatchEvent(new Event('statechange'));
      });
      rerender(<UpdatePrompt reload={reload} idle view="home" />);
      expect(banner()).toBeNull();
      act(() => vi.advanceTimersByTime(30_000));
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('trunk.autoUpdateAt')).toBe(spent);
      expect(banner()).not.toBeNull();
      act(() => screen.getByRole('button', { name: 'Update' }).click());
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('a tap on Update waits for the applied build, and is not stuck once it has stalled', async () => {
      const { rerender } = await owedAndStalled();
      rerender(<UpdatePrompt reload={reload} view="results" />);
      act(() => screen.getByRole('button', { name: 'Update' }).click());
      expect(reload).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(30_000));
      act(() => screen.getByRole('button', { name: 'Update' }).click());
      expect(reload).toHaveBeenCalledTimes(1);
      expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    });

    it('lets no timer outlive the prompt that goes while it waits', async () => {
      const { rerender, unmount } = await owedAndStalled();
      rerender(<UpdatePrompt reload={reload} view="results" />);
      act(() => vi.advanceTimersByTime(10_000));
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('bounds the wait under StrictMode, which mounts the prompt twice', async () => {
      vi.useFakeTimers();
      oweReload();
      const w3 = fakeWorker();
      const r: Reg = { update, waiting: w3 };
      const { rerender, unmount } = render(
        <StrictMode>
          <UpdatePrompt reload={reload} linkWaiting onNoUpdate={vi.fn()} />
        </StrictMode>
      );
      act(() => captured?.('/sw.js', asReg(r)));
      await act(async () => {});
      expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
      act(() => {
        r.waiting = undefined;
        w3.state = 'activating';
        w3.dispatchEvent(new Event('statechange'));
      });
      sessionStorage.removeItem('trunk.autoUpdateAt');
      rerender(
        <StrictMode>
          <UpdatePrompt reload={reload} idle view="home" />
        </StrictMode>
      );
      expect(reload).not.toHaveBeenCalled();
      act(() => vi.advanceTimersByTime(30_000));
      expect(reload).toHaveBeenCalledTimes(1);
      unmount();
    });

    it('reloads, rather than watching it, when the waiting build has already failed', async () => {
      const dead = worker('redundant');
      mount({ view: 'results' }, asReg({ update, waiting: dead }));
      newBuildWaits();
      await userEvent.click(screen.getByRole('button', { name: 'Update' }));
      expect(reload).toHaveBeenCalledTimes(1);
      expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    });
  });

  it('1: the late answer of a registration replaced while offline marks nothing', async () => {
    let answer: () => void = () => {};
    const v1 = worker('activated');
    const v2 = worker('activating');
    const r1: Reg = {
      update: vi.fn(
        () =>
          new Promise<void>((done) => {
            answer = done;
          })
      ),
      active: v1,
    };
    const onNoUpdate = vi.fn();
    const { rerender } = mount({ linkWaiting: true, onNoUpdate }, asReg(r1));
    await act(async () => {});
    expect(r1.update).toHaveBeenCalledTimes(1);
    // v2 is taking over by itself, which keeps the link waiting, offline too.
    r1.active = v2;
    goOnline(false);
    // A new registration, while offline: nothing is asked of it yet.
    act(() => captured?.('/sw.js', asReg({ update, active: v2 })));
    await act(async () => {});
    // r1's answer arrives late, with a build waiting and another active in it.
    r1.waiting = worker('installed');
    r1.active = worker('activated');
    await act(async () => answer());
    expect(reloadOwed()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    rerender(<UpdatePrompt reload={reload} view="results" />);
    expect(banner()).toBeNull();
  });

  it('6: idle Home waits for the build a tap applied, before it leaves the waiting slot, rather than reloading into the older one', async () => {
    oweReload();
    const w3 = fakeWorker();
    const r: Reg = { update, waiting: w3 };
    const { rerender } = mount({ view: 'results' }, asReg(r));
    act(() => screen.getByRole('button', { name: 'Update' }).click());
    expect(sw.updateServiceWorker).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    // Back on Home while w3 is still in the waiting slot.
    rerender(<UpdatePrompt reload={reload} idle view="home" />);
    expect(reload).not.toHaveBeenCalled();
    activate(w3);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

/**
 * A link refused while the user is busy says "tap Update when Trunk offers
 * it". `checkNow` makes that true: each new value asks for a newer build at
 * once and offers again one put off with Later — and never applies or
 * reloads on a busy screen.
 */
describe('checkNow, from a link refused while busy', () => {
  it('asks for a newer build once per new value, and offers what it finds', async () => {
    const r = { update } as unknown as ServiceWorkerRegistration & { waiting: ServiceWorker | null };
    const { rerender } = mount({ view: 'setup' }, r);
    expect(update).not.toHaveBeenCalled();
    const found = fakeWorker();
    update.mockImplementation(() => {
      r.waiting = found;
      return Promise.resolve();
    });
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    expect(banner()).not.toBeNull();
    // The same value again asks nothing; a new one asks again.
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={2} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(2);
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('offers again a build put off with Later, and a reload owed, without taking either', async () => {
    const { rerender } = mount({ view: 'setup' });
    newBuildWaits();
    act(() => screen.getByRole('button', { name: 'Later' }).click());
    expect(banner()).toBeNull();
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(banner()).not.toBeNull();
    expect(update).toHaveBeenCalledTimes(1);

    // A reload owed, put off with Later, comes back the same way.
    cleanup();
    oweReload();
    const again = mount({ view: 'setup' }, bare);
    act(() => screen.getByRole('button', { name: 'Later' }).click());
    expect(banner()).toBeNull();
    again.rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(banner()).not.toBeNull();
    expect(sw.updateServiceWorker).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays hidden while a round is scored, and shows when scoring ends', async () => {
    const { rerender } = mount({ view: 'play', suppressed: true });
    newBuildWaits();
    rerender(<UpdatePrompt reload={reload} view="play" suppressed checkNow={1} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    expect(banner()).toBeNull();
    rerender(<UpdatePrompt reload={reload} view="results" checkNow={1} />);
    expect(banner()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('waits for the registration when the link came first', async () => {
    const { rerender } = render(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(update).not.toHaveBeenCalled();
    act(() => captured?.('/sw.js', registration));
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
    expect(banner()).not.toBeNull();
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('offers what is already here with no signal, without asking the server', async () => {
    const { rerender } = mount({ view: 'setup' });
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    rerender(<UpdatePrompt reload={reload} view="setup" checkNow={1} />);
    await act(async () => {});
    expect(update).not.toHaveBeenCalled();
    expect(banner()).not.toBeNull();
  });
});
