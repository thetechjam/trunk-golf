import { isNative } from './native';

/**
 * A page left behind by a newer build.
 *
 * Most screens are loaded on demand (`lazyScreens.ts`), and every release
 * renames their files. A tab still running the old build when another tab
 * takes the update asks for files the new service worker has already deleted
 * from its cache, and the server has never heard of either: it answers with
 * the app's own page. The import fails, and the screen with it — Results at
 * the end of a round, the Live sheet halfway through one.
 *
 * Nothing is wrong except the copy of Trunk in this tab, so the answer is to
 * reload into the new one and put the round back on screen, at most once in
 * a while: a failure that is still there after the reload is a real one, and
 * gets the error screen rather than another reload.
 */

/**
 * What a failed `import()` says, one browser at a time. Matched anywhere in
 * the message, whatever the error's type.
 */
const MISSING_MODULE = [
  // Chromium (Chrome, Edge, Android WebView).
  'Failed to fetch dynamically imported module',
  // WebKit (Safari, every browser on iOS).
  'Importing a module script failed',
  // Firefox.
  'error loading dynamically imported module',
];

/** True for an `import()` that failed because its file could not be loaded. */
export function isMissingModuleError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const message = (err as { message?: unknown }).message;
  return typeof message === 'string' && MISSING_MODULE.some((m) => message.includes(m));
}

/** The screen to put back after the reload, and the round on it. */
export interface Resume {
  view: 'play' | 'results';
  roundId: string;
}

/** When this tab last reloaded for a missing file, so it does not do so again. */
const RELOAD_KEY = 'trunk.missingModuleReloadAt';
/** The screen to reopen once the new build is up; read and removed on start. */
const RESUME_KEY = 'trunk.resumeAfterReload';
/** How long one such reload stands before another may follow it. */
const RELOAD_GAP = 30 * 1000;

let resumeProvider: (() => Resume | null) | null = null;

/**
 * What App has on screen that is worth reopening after the reload, asked at
 * the moment of reloading. Null when App is not mounted.
 */
export function setResumeProvider(fn: (() => Resume | null) | null): void {
  resumeProvider = fn;
}

/**
 * Reloads into the newer build, once: true if the page is going, false if it
 * is not and nothing was done.
 *
 * Refused in the native shell, whose files ship inside the app and so cannot
 * be missing for this reason; when sessionStorage cannot hold the guard, since
 * without it nothing would stop a loop; and when this tab already reloaded for
 * this within RELOAD_GAP, which means the reload did not help.
 */
export function reloadForNewBuild({
  reload = () => window.location.reload(),
  now = Date.now,
}: { reload?: () => void; now?: () => number } = {}): boolean {
  if (isNative()) return false;
  const at = now();
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY));
    if (last && at >= last && at - last < RELOAD_GAP) return false;
    sessionStorage.setItem(RELOAD_KEY, String(at));
  } catch {
    return false;
  }
  // Best effort: a hint that cannot be written costs the round its screen,
  // not the reload, which still lands on the new build's Home.
  try {
    const resume = resumeProvider?.() ?? null;
    if (resume) sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
    else sessionStorage.removeItem(RESUME_KEY);
  } catch {
    // Nothing to do; see above.
  }
  reload();
  return true;
}

/** The screen the last reload asked to reopen, once: it is removed as it is read. */
export function takeResumeHint(): Resume | null {
  let raw: string | null;
  try {
    raw = sessionStorage.getItem(RESUME_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(RESUME_KEY);
  } catch {
    return null;
  }
  try {
    const hint = JSON.parse(raw) as Partial<Resume> | null;
    if (
      hint &&
      (hint.view === 'play' || hint.view === 'results') &&
      typeof hint.roundId === 'string' &&
      hint.roundId
    ) {
      return { view: hint.view, roundId: hint.roundId };
    }
  } catch {
    // Not ours, or cut short: nothing to reopen.
  }
  return null;
}
