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
 * What a failed `import()` says, one browser at a time, in lower case: matched
 * anywhere in the message, whatever its case and the error's type.
 */
const MISSING_MODULE = [
  // Chromium (Chrome, Edge, Android WebView).
  'failed to fetch dynamically imported module',
  // WebKit (Safari, every browser on iOS), when the file cannot be fetched.
  'importing a module script failed',
  // WebKit, when the server answers a missing file with the app's own page,
  // as Netlify does: "'text/html' is not a valid JavaScript MIME type for
  // module script '…/Results-….js'".
  'is not a valid javascript mime type',
  // Firefox.
  'error loading dynamically imported module',
  // Vite, when the stylesheet that goes with a screen's file is the one gone.
  'unable to preload css for',
];

/** True for an `import()` that failed because its file could not be loaded. */
export function isMissingModuleError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const message = (err as { message?: unknown }).message;
  if (typeof message !== 'string') return false;
  const text = message.toLowerCase();
  return MISSING_MODULE.some((m) => text.includes(m));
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
/**
 * How long a reload this page started is waited on before it counts as not
 * having happened: the user pressed Stop, or the network let it drop. Well
 * inside RELOAD_GAP, so the guard then refuses a second reload and what
 * asked for this one gets its error.
 */
const RELOAD_WAIT = 5 * 1000;

let resumeProvider: (() => Resume | null) | null = null;
let safety: ((file?: string) => boolean) | null = null;
/** A reload this page has already started: the page is going. */
let reloading = false;
/** Settles when the reload under way is given up on; see RELOAD_WAIT. */
let givenUp: Promise<void> = Promise.resolve();
let giveUp: (() => void) | null = null;
let waitTimer: ReturnType<typeof setTimeout> | undefined;

/** The page stayed after all: the reload under way is no longer waited on. */
function stopWaiting(): void {
  clearTimeout(waitTimer);
  reloading = false;
  giveUp?.();
  giveUp = null;
}

/**
 * What App has on screen that is worth reopening after the reload, asked at
 * the moment of reloading. Null when App is not mounted.
 */
export function setResumeProvider(fn: (() => Resume | null) | null): void {
  resumeProvider = fn;
}

/**
 * Whether a reload now would lose nothing that is only in memory, asked at
 * the moment of reloading: App's answer (a round storage could not take, a
 * round sent by link and not kept, a form being filled in), given the file
 * that failed. Null when App is not mounted, and then nothing is at stake.
 */
export function setReloadSafety(fn: ((file?: string) => boolean) | null): void {
  safety = fn;
}

/** True if a reload would cost nothing; `file` is the screen whose file is gone, if one is. */
export function reloadIsSafe(file?: string): boolean {
  return safety ? safety(file) : true;
}

/**
 * Settles if the reload under way does not happen (see RELOAD_WAIT), and never
 * if the page goes, as it should. Settled already when no reload is under way.
 * What waits on the reload — a screen whose file is gone, a link held for the
 * new build — waits on this, and then takes the path of a reload refused.
 */
export function reloadGivenUp(): Promise<void> {
  return givenUp;
}

/** Tests only: a page that has not started a reload, as each new page is. */
export function forgetReloadForTests(): void {
  stopWaiting();
}

/**
 * Reloads into the newer build, once: true if the page is going, false if it
 * is not and nothing was done.
 *
 * True at once, doing nothing more, when this page has already started the
 * reload: a second file found missing on the way out must neither reload
 * again nor be put on screen as a failure. That lasts RELOAD_WAIT: a reload
 * that has not happened by then was stopped, and is no longer waited on
 * (see `reloadGivenUp`). False, too, when `reload` throws.
 *
 * Refused in the native shell, whose files ship inside the app and so cannot be missing for this reason; when
 * the reload would lose something only in memory (see `setReloadSafety`);
 * when sessionStorage cannot hold the guard, since without it nothing would
 * stop a loop; and when this tab already reloaded for this within
 * RELOAD_GAP, which means the reload did not help.
 */
export function reloadForNewBuild({
  reload = () => window.location.reload(),
  now = Date.now,
  file,
}: { reload?: () => void; now?: () => number; file?: string } = {}): boolean {
  if (reloading) return true;
  if (isNative()) return false;
  if (!reloadIsSafe(file)) return false;
  const at = now();
  try {
    const raw = sessionStorage.getItem(RELOAD_KEY);
    const last = raw?.trim() ? Number(raw) : NaN;
    if (Number.isFinite(last) && at >= last && at - last < RELOAD_GAP) return false;
    sessionStorage.setItem(RELOAD_KEY, String(at));
  } catch {
    return false;
  }
  // Best effort: a hint that cannot be written costs the round its screen,
  // not the reload, which still lands on the new build's Home. With no round
  // to reopen, an older hint is cleared, not left to reopen the wrong one.
  try {
    const resume = resumeProvider?.() ?? null;
    if (resume) sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
    else sessionStorage.removeItem(RESUME_KEY);
  } catch {
    // Nothing to do; see above.
  }
  reloading = true;
  givenUp = new Promise((resolve) => (giveUp = resolve));
  waitTimer = setTimeout(stopWaiting, RELOAD_WAIT);
  try {
    reload();
  } catch {
    stopWaiting();
    return false;
  }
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
