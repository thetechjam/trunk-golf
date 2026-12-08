import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  forgetReloadForTests,
  isMissingModuleError,
  reloadForNewBuild,
  reloadGivenUp,
  reloadIsSafe,
  setReloadSafety,
  setResumeProvider,
  takeResumeHint,
} from './staleBuild';

/**
 * A tab left on an old build, asking for a file the new one deleted.
 *
 * What has to hold: the three browsers' words for a failed import are
 * recognised and nothing else is; the reload happens once and never loops;
 * it never happens where it cannot help; and the round on screen is written
 * down for the new build to reopen.
 */

const RELOAD_KEY = 'trunk.missingModuleReloadAt';
const RESUME_KEY = 'trunk.resumeAfterReload';

/** sessionStorage as a browser has it: per tab, strings only. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k: string) => data.get(k) ?? null,
    key: (i: number) => [...data.keys()][i] ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
  };
}

/** Storage that refuses everything, as a locked-down private window may. */
const throwingStorage = (): Storage =>
  new Proxy(memoryStorage(), {
    get(target, prop) {
      if (prop === 'getItem' || prop === 'setItem' || prop === 'removeItem') {
        return () => {
          throw new DOMException('denied', 'SecurityError');
        };
      }
      return Reflect.get(target, prop);
    },
  });

let store: Storage;
beforeEach(() => {
  store = memoryStorage();
  vi.stubGlobal('sessionStorage', store);
  forgetReloadForTests();
});
afterEach(() => {
  forgetReloadForTests();
  setResumeProvider(null);
  setReloadSafety(null);
  vi.unstubAllGlobals();
});

describe('isMissingModuleError', () => {
  it.each([
    [
      'Chromium',
      'Failed to fetch dynamically imported module: https://trunk.golf/assets/Results-abc123.js',
    ],
    ['Safari, the file not fetched', 'Importing a module script failed.'],
    [
      // Caught in iOS 27.2 Safari: a missing file answered with the app's page.
      'Safari, the app’s page served for the file',
      "'text/html' is not a valid JavaScript MIME type for module script 'http://127.0.0.1:4610/assets/Results-DAd7HEti.js'.",
    ],
    [
      'Firefox',
      'error loading dynamically imported module: https://trunk.golf/assets/Results-abc123.js',
    ],
    ['Vite, the screen’s stylesheet gone', 'Unable to preload CSS for /assets/Results-abc123.css'],
  ])('recognises a failed import: %s', (_browser, message) => {
    expect(isMissingModuleError(new TypeError(message))).toBe(true);
  });

  it('matches whatever the case', () => {
    expect(isMissingModuleError(new TypeError('IMPORTING A MODULE SCRIPT FAILED'))).toBe(true);
    expect(
      isMissingModuleError(new TypeError("'text/html' is not a valid javascript mime type"))
    ).toBe(true);
  });

  it('goes by the message, whatever the type of the error', () => {
    expect(isMissingModuleError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isMissingModuleError({ message: 'Importing a module script failed.' })).toBe(true);
  });

  it('is false for anything else', () => {
    expect(isMissingModuleError(new TypeError('scores[undefined] is not iterable'))).toBe(false);
    expect(isMissingModuleError(new Error('Failed to fetch'))).toBe(false);
    expect(isMissingModuleError(null)).toBe(false);
    expect(isMissingModuleError(undefined)).toBe(false);
    expect(isMissingModuleError('Failed to fetch dynamically imported module: x.js')).toBe(false);
    expect(isMissingModuleError({ message: 42 })).toBe(false);
  });
});

describe('reloadForNewBuild', () => {
  it('reloads, and remembers when', () => {
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.getItem(RELOAD_KEY)).toBe('1000000');
  });

  it('does not reload again within thirty seconds, and does after', () => {
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    // The next page, still within the gap.
    forgetReloadForTests();
    expect(reloadForNewBuild({ reload, now: () => 1_029_999 })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild({ reload, now: () => 1_030_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('says the page is going, and reloads no more, while its reload is under way', () => {
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    // A second file found missing on the way out, long after the gap.
    expect(reloadForNewBuild({ reload, now: () => 9_000_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.getItem(RELOAD_KEY)).toBe('1000000');
  });

  it('treats a guard that is no number as none', () => {
    const reload = vi.fn();
    store.setItem(RELOAD_KEY, 'not a time');
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    forgetReloadForTests();
    store.setItem(RELOAD_KEY, '');
    // Inside the gap of a guard at 0, which Number('') would make it.
    expect(reloadForNewBuild({ reload, now: () => 1_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('says the page stays when the reload throws, waits on it no more, and drops its round', async () => {
    setResumeProvider(() => ({ view: 'results', roundId: 'r1' }));
    const reload = vi.fn(() => {
      throw new Error('reload blocked');
    });
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(false);
    await reloadGivenUp();
    // Not to be reopened by some later reload of this tab.
    expect(store.getItem(RESUME_KEY)).toBeNull();
    // Not waiting on a reload: the next file missing meets the guard, not a
    // page said to be going.
    const next = vi.fn();
    expect(reloadForNewBuild({ reload: next, now: () => 1_000_001 })).toBe(false);
    expect(next).not.toHaveBeenCalled();
  });

  describe('a reload that does not happen', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('is given up on after ten seconds, its round dropped, and the guard then refuses another', async () => {
      setResumeProvider(() => ({ view: 'play', roundId: 'r1' }));
      const reload = vi.fn();
      let gaveUp = false;
      expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
      void reloadGivenUp().then(() => (gaveUp = true));
      // Still going, as far as anyone can tell.
      await vi.advanceTimersByTimeAsync(9_999);
      expect(gaveUp).toBe(false);
      expect(store.getItem(RESUME_KEY)).toBe(JSON.stringify({ view: 'play', roundId: 'r1' }));
      expect(reloadForNewBuild({ reload, now: () => 1_009_999 })).toBe(true);
      // Stopped: what waited on it takes the refused path, and the round
      // written down for it is not left for a later reload to reopen.
      await vi.advanceTimersByTimeAsync(1);
      expect(gaveUp).toBe(true);
      expect(store.getItem(RESUME_KEY)).toBeNull();
      expect(reloadForNewBuild({ reload, now: () => 1_010_000 })).toBe(false);
      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  it('refuses at once while a reload is under way, once a reload would lose something', () => {
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    // A sheet asked for over a round that is now only in memory: its
    // stand-in now, not after a reload that may have been stopped.
    setReloadSafety(() => false);
    expect(reloadForNewBuild({ reload, now: () => 1_000_001, file: 'ShareSheet' })).toBe(false);
    setReloadSafety(() => true);
    expect(reloadForNewBuild({ reload, now: () => 1_000_002 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves what waited on the last page’s reload waiting when a new page starts', async () => {
    expect(reloadForNewBuild({ reload: vi.fn(), now: () => 1_000_000 })).toBe(true);
    let settled = false;
    void reloadGivenUp().then(() => (settled = true));
    forgetReloadForTests();
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    // And the new page has nothing under way.
    await reloadGivenUp();
  });

  it('does not reload when App says it would lose something, and asks about the file', () => {
    const safe = vi.fn(() => false);
    setReloadSafety(safe);
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000, file: 'SendRound' })).toBe(false);
    expect(safe).toHaveBeenCalledWith('SendRound');
    expect(reload).not.toHaveBeenCalled();
    // Refused before the guard: a reload once it is safe is not spent.
    expect(store.getItem(RELOAD_KEY)).toBeNull();
    expect(reloadIsSafe()).toBe(false);
    setReloadSafety(() => true);
    expect(reloadForNewBuild({ reload, now: () => 1_000_001 })).toBe(true);
  });

  it('counts a reload as safe when App is not there to ask', () => {
    expect(reloadIsSafe('Results')).toBe(true);
  });

  it('does not count a guard from the future (a clock set back) as spent', () => {
    store.setItem(RELOAD_KEY, '2000000');
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads in the native shell, whose files ship inside it', () => {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(store.getItem(RELOAD_KEY)).toBeNull();
  });

  it('does not reload when sessionStorage cannot hold the guard', () => {
    vi.stubGlobal('sessionStorage', throwingStorage());
    const reload = vi.fn();
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('writes the round on screen down before reloading', () => {
    setResumeProvider(() => ({ view: 'results', roundId: 'r1' }));
    let atReload: string | null = null;
    const reload = vi.fn(() => {
      atReload = store.getItem(RESUME_KEY);
    });
    expect(reloadForNewBuild({ reload, now: () => 1_000_000 })).toBe(true);
    expect(atReload).toBe(JSON.stringify({ view: 'results', roundId: 'r1' }));
  });

  it('writes no hint when there is no round to reopen', () => {
    setResumeProvider(() => null);
    expect(reloadForNewBuild({ reload: vi.fn(), now: () => 1_000_000 })).toBe(true);
    expect(store.getItem(RESUME_KEY)).toBeNull();
  });

  it('clears an older hint when there is no round to reopen', () => {
    store.setItem(RESUME_KEY, JSON.stringify({ view: 'play', roundId: 'old' }));
    setResumeProvider(() => null);
    expect(reloadForNewBuild({ reload: vi.fn(), now: () => 1_000_000 })).toBe(true);
    expect(takeResumeHint()).toBeNull();
  });

  it('writes no hint when nothing provides one', () => {
    expect(reloadForNewBuild({ reload: vi.fn(), now: () => 1_000_000 })).toBe(true);
    expect(store.getItem(RESUME_KEY)).toBeNull();
  });
});

describe('takeResumeHint', () => {
  it('reads the hint once', () => {
    store.setItem(RESUME_KEY, JSON.stringify({ view: 'play', roundId: 'r1' }));
    expect(takeResumeHint()).toEqual({ view: 'play', roundId: 'r1' });
    expect(takeResumeHint()).toBeNull();
    expect(store.getItem(RESUME_KEY)).toBeNull();
  });

  it('gives null for a hint that is not JSON, and removes it', () => {
    store.setItem(RESUME_KEY, '{"view":"play"');
    expect(takeResumeHint()).toBeNull();
    expect(store.getItem(RESUME_KEY)).toBeNull();
  });

  it('gives null for a hint naming a screen it does not reopen', () => {
    store.setItem(RESUME_KEY, JSON.stringify({ view: 'setup', roundId: 'r1' }));
    expect(takeResumeHint()).toBeNull();
    store.setItem(RESUME_KEY, JSON.stringify({ view: 'play' }));
    expect(takeResumeHint()).toBeNull();
    store.setItem(RESUME_KEY, 'null');
    expect(takeResumeHint()).toBeNull();
  });

  it('gives null when there is none, or storage cannot be read', () => {
    expect(takeResumeHint()).toBeNull();
    vi.stubGlobal('sessionStorage', throwingStorage());
    expect(takeResumeHint()).toBeNull();
  });

  it('reads back what a reload wrote', () => {
    setResumeProvider(() => ({ view: 'play', roundId: 'r9' }));
    reloadForNewBuild({ reload: vi.fn(), now: () => 1_000_000 });
    expect(takeResumeHint()).toEqual({ view: 'play', roundId: 'r9' });
  });
});
