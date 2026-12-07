/**
 * What this page load knows about its own build. Module-level because it
 * belongs to the page, not to one mount of the prompt: App unmounts the prompt
 * on the arrival screens, and the mount that comes back has to know what the
 * page came with and whether it is out of date. In a module of its own so the
 * prompt's file exports only the component, and tests can start each page
 * clean.
 */

/**
 * The new build has taken over this page's worker, but this page did not
 * reload for it.
 */
let owed = false;

/**
 * The worker of the build this page came with: its controller, else the one
 * active, waiting or installing when it first registered. Set once per page
 * load: a later registration, or a mount after an arrival screen, may find a
 * newer worker in those slots, and that one is not the page's.
 */
let worker: ServiceWorker | null = null;

export const reloadOwed = () => owed;

export const oweReload = () => {
  owed = true;
};

export const pageWorker = () => worker;

/** The first worker noted is the page's; any after it are not. */
export const notePageWorker = (w: ServiceWorker | null) => {
  if (!worker && w) worker = w;
};

/** Cleared as the page goes: it is about this page, and this page is done. */
export const reloading = () => {
  owed = false;
  worker = null;
};
