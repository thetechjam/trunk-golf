import { describe, it, expect } from 'vitest';
import { linkStep, type LinkInput, type LinkStep } from './linkWait';

/** Online, registered, the check not yet answered, nothing newer, nothing owed. */
const base: LinkInput = {
  online: true,
  serviceWorkers: true,
  registration: 'known',
  check: 'pending',
  waiting: false,
  installing: false,
  owed: false,
  timeout: null,
  failed: false,
  mayApply: true,
  mayReload: true,
};

const none = { giveUp: 'none' } as const;
const failed = { giveUp: 'failed' } as const;

/** [what it shows, the inputs that differ from `base`, the answer]. */
const rows: [string, Partial<LinkInput>, LinkStep][] = [
  // Rule 1: a live newer build is always preferred.
  ['1: applies a build waiting once the check has found it', { check: 'found', waiting: true }, 'applyNewer'],
  ['1: applies a build waiting though the check failed', { check: 'failed', waiting: true }, 'applyNewer'],
  ['1: a build waiting waits for the check, which may find a newer one', { waiting: true }, 'wait'],
  ['1: waits for a build installing', { check: 'found', installing: true }, 'wait'],
  ['1: a build waiting beats a reload owed', { check: 'found', waiting: true, owed: true }, 'applyNewer'],
  ['1: a build installing holds a reload owed', { check: 'found', installing: true, owed: true }, 'wait'],
  ['1: a build waiting with no signal is applied all the same', { online: false, waiting: true }, 'applyNewer'],

  // Rule 2: the reload owed, once nothing newer can come.
  ['2: holds a reload owed until the check answers', { owed: true }, 'wait'],
  ['2: holds a reload owed until the worker has registered', { owed: true, registration: 'pending' }, 'wait'],
  ['2: takes it when the check found nothing', { owed: true, check: 'none' }, 'reloadOwed'],
  ['2: takes it when the check failed', { owed: true, check: 'failed' }, 'reloadOwed'],
  ['2: takes it offline, when the check cannot run', { owed: true, online: false }, 'reloadOwed'],
  ['2: takes it when the worker cannot register', { owed: true, registration: 'failed' }, 'reloadOwed'],
  ['2: takes it without service workers', { owed: true, serviceWorkers: false, registration: 'pending' }, 'reloadOwed'],

  // Rule 3: giving up, and why.
  ['3: nothing newer, nothing owed: damaged', { check: 'none' }, none],
  ['3: the check failed: could not check', { check: 'failed' }, failed],
  ['3: offline: could not check', { online: false }, failed],
  ['3: no service workers: the server answered', { serviceWorkers: false, registration: 'pending' }, none],
  ['3: offline without service workers: could not check', { serviceWorkers: false, online: false }, failed],
  ['3: the worker cannot register: could not check', { registration: 'failed' }, failed],
  ['3: the build found failed to install: could not check', { check: 'found', failed: true }, failed],
  ['3: an owed reload the guard alone refused, after a clean check: damaged', { owed: true, check: 'none', mayReload: false }, none],

  // Rule 4: a timeout ends the hold on a reload owed.
  ['4: the find limit with nothing found takes the reload owed', { owed: true, timeout: 'find' }, 'reloadOwed'],
  ['4: the wait limit takes the reload owed over a build installing', { owed: true, check: 'found', installing: true, timeout: 'wait' }, 'reloadOwed'],
  ['4: the wait limit takes the reload owed over a build applied that never took over', { owed: true, check: 'found', waiting: true, timeout: 'wait' }, 'reloadOwed'],
  ['4: the find limit with nothing found and nothing owed: could not check', { timeout: 'find' }, failed],
  ['4: the find limit does not count once a build is found', { check: 'found', installing: true, timeout: 'find' }, 'wait'],
  ['4: the find limit does not count with a build installing before the check answers', { installing: true, timeout: 'find' }, 'wait'],
  ['4: the wait limit with nothing owed: could not check', { check: 'found', waiting: true, timeout: 'wait' }, failed],

  // Rule 5: the guard refusing is a give-up, never a silent wait.
  ['5: the guard refuses the apply: could not check', { check: 'found', waiting: true, mayApply: false }, failed],
  ['5: the guard refuses the reload after a failure: could not check', { owed: true, check: 'found', failed: true, mayReload: false }, failed],
  ['5: the guard refuses the reload after a timeout: could not check', { owed: true, timeout: 'wait', mayReload: false }, failed],

  // Sequences A–E (the last round).
  ['A: the newer build fails to install after the check: reload owed', { owed: true, check: 'found', failed: true }, 'reloadOwed'],
  ['B: it fails before the check answers: still held', { owed: true, failed: true }, 'wait'],
  ['B: then the check answers: reload owed', { owed: true, check: 'none', failed: true }, 'reloadOwed'],
  ['C: a build waiting behind the one that failed is applied', { check: 'found', failed: true, waiting: true }, 'applyNewer'],
  ['D: offline with a build installing: reload owed', { owed: true, online: false, installing: true }, 'reloadOwed'],
  ['E: the worker cannot register: reload owed', { owed: true, registration: 'failed' }, 'reloadOwed'],

  // This review.
  ['review 1: an open tab, registered, reload owed, check not answered: held', { owed: true }, 'wait'],
  ['review 1: the check then finds a newer build waiting: applied', { owed: true, check: 'found', waiting: true }, 'applyNewer'],
  ['review 2a: w2 waiting failed, w3 still installing: wait', { check: 'found', failed: true, installing: true }, 'wait'],
  ['review 2a: w3 fails too, reload owed: take it', { owed: true, check: 'found', failed: true }, 'reloadOwed'],
  ['review 2a: w3 fails too, nothing owed: could not check', { check: 'found', failed: true }, failed],
  ['review 2b: w3 replaced by w4 installing: wait', { check: 'found', failed: true, installing: true }, 'wait'],
  ['review 2b: w4 fails, reload owed: take it', { owed: true, check: 'found', failed: true }, 'reloadOwed'],
  ['review 3: refused after a failed install: could not check', { owed: true, check: 'found', failed: true, mayReload: false }, failed],
  ['review 3: refused after a failed check: could not check', { owed: true, check: 'failed', mayReload: false }, failed],
  ['review 3: refused after the worker could not register: could not check', { owed: true, registration: 'failed', mayReload: false }, failed],
  ['review 4: an install stalled past the limit, reload owed: take it', { owed: true, check: 'found', installing: true, timeout: 'wait' }, 'reloadOwed'],
  ['review 4: the check hung past the find limit, reload owed: take it', { owed: true, timeout: 'find' }, 'reloadOwed'],
];

describe('linkStep', () => {
  it.each(rows)('%s', (_name, input, step) => {
    expect(linkStep({ ...base, ...input })).toEqual(step);
  });
});
