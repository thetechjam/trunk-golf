import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isMissingModuleError,
  reloadForNewBuild,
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
});
afterEach(() => {
  setResumeProvider(null);
  vi.unstubAllGlobals();
});

describe('isMissingModuleError', () => {
  it('recognises a failed import in Chromium, Safari and Firefox', () => {
    expect(
      isMissingModuleError(
        new TypeError(
          'Failed to fetch dynamically imported module: https://trunk.golf/assets/Results-abc123.js'
        )
      )
    ).toBe(true);
    expect(isMissingModuleError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(
      isMissingModuleError(
        new TypeError(
          'error loading dynamically imported module: https://trunk.golf/assets/Results-abc123.js'
        )
      )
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
    expect(reloadForNewBuild({ reload, now: () => 1_029_999 })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild({ reload, now: () => 1_030_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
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
