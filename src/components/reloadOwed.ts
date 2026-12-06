/**
 * The new build has taken over this page's worker, but this page did not
 * reload for it. Module-level because it belongs to the page, not to one
 * mount of the prompt: App unmounts the prompt on the arrival screens, and
 * the mount that comes back has to know the page is out of date. In a module
 * of its own so the prompt's file exports only the component, and tests can
 * start each page clean.
 */
let owed = false;

export const reloadOwed = () => owed;

export const oweReload = () => {
  owed = true;
};

/** Cleared as the page goes: it is about this page, and this page is done. */
export const reloading = () => {
  owed = false;
};
