/**
 * What a link waiting on a newer build does next. One pure function, so the
 * rules can be read and tested in one place; UpdatePrompt only gathers the
 * inputs and carries out the answer.
 *
 * The rules:
 *
 * 1. A newer build that is live (waiting, installing or activating, and not
 *    failed) is always preferred: wait for it, and apply it once it is
 *    waiting, the registration and the check have answered, and nothing
 *    newer is still installing or activating. One reload, into the newest. With no signal only a build
 *    already waiting counts: one still installing needs the network.
 * 2. A reload owed is taken only when no newer build can be had for this
 *    wait: the registration and the check have answered (found nothing, or
 *    failed) or cannot run (offline, registration failed, no service
 *    workers), and nothing is waiting, installing or activating — or what is waiting may
 *    not be applied — or the last time limit has passed. Never before the
 *    registration and the check have answered.
 * 3. Give up only when neither is to be had. The reason is `none` ("damaged")
 *    only when there is truly no newer build on the phone and the server said
 *    so: online, the check answered cleanly with nothing (or there are no
 *    service workers, so the page came from the server itself), nothing
 *    failed, no time limit passed, no reload owed, nothing waiting,
 *    installing or activating. Every other give-up is `failed` ("could not
 *    check").
 * 4. The time limits. `find` (LINK_FIND) ends the wait for the registration
 *    and the check: a build waiting is applied, one installing or
 *    activating is still waited for, and with neither rule 2 or 3 ends it. `wait` (LINK_WAIT)
 *    ends everything: the reload owed if it may be taken, else a give-up.
 *    A time limit never gives up while a reload owed may be taken.
 * 5. When the loop guard refuses what rules 1 and 2 chose, the reload owed
 *    is taken if it may be, else the answer is a give-up with the reason from
 *    rule 3 — never a silent wait.
 * 6. Offline, a registration not yet known is waited for (until `find`): it
 *    normally answers at once from the one saved on the phone, and may have
 *    a build waiting that needs no network.
 * 7. A newer build that has installed and is taking over by itself —
 *    activating, never waiting, because no page is held by the old one (in
 *    Safari a tab opened on the very first visit is not) — is on its way:
 *    it is waited for, with or without a signal, and nothing older is
 *    applied or reloaded into meanwhile. Once it has taken over, the reload
 *    into it is a reload owed (rule 2); if it fails, it is a failed install.
 */

export type LinkStep = 'wait' | 'applyNewer' | 'reloadOwed' | { giveUp: 'none' | 'failed' };

export interface LinkInput {
  online: boolean;
  /** The browser has service workers at all. */
  serviceWorkers: boolean;
  /** Has the worker registered: not yet, failed, or known. */
  registration: 'pending' | 'failed' | 'known';
  /**
   * `update()` for this wait: not answered yet, answered with a newer build
   * live, answered with nothing, or rejected.
   */
  check: 'pending' | 'found' | 'none' | 'failed';
  /** A newer build waiting and not failed, or one this tab is applying. */
  waiting: boolean;
  /** A newer build installing and not failed. */
  installing: boolean;
  /**
   * A newer build installed and taking over by itself (rule 7): not this
   * tab's apply, and never in the waiting slot.
   */
  activating: boolean;
  /** A reload is owed: a newer build is already active under this page. */
  owed: boolean;
  /** Which time limit has passed, if any. */
  timeout: null | 'find' | 'wait';
  /** An install went redundant during this wait. */
  failed: boolean;
  /**
   * May this tab act now: apply the waiting build (the loop guard allows, or
   * the apply is this tab's own and already under way), or take the reload
   * owed (the loop guard allows, or the reload is for this tab's own apply).
   */
  mayApply: boolean;
  mayReload: boolean;
}

export function linkStep(i: LinkInput): LinkStep {
  // Installing needs the network; activating does not.
  const coming = (i.installing && i.online) || i.activating;
  const last = i.timeout === 'wait';
  // The registration or the check may still answer, until the find limit.
  const answerPending =
    i.timeout === null &&
    i.serviceWorkers &&
    (i.registration === 'pending' || (i.registration === 'known' && i.online && i.check === 'pending'));
  const cleanNone = i.serviceWorkers ? i.registration === 'known' && i.check === 'none' : true;
  const why =
    i.online &&
    cleanNone &&
    !i.failed &&
    i.timeout === null &&
    !i.owed &&
    !i.waiting &&
    !i.installing &&
    !i.activating
      ? 'none'
      : 'failed';
  const owedReload = i.owed && i.mayReload;

  if (!last) {
    // Rule 1.
    if (i.waiting && !coming && !answerPending) {
      if (i.mayApply) return 'applyNewer';
      // Rule 5.
      return owedReload ? 'reloadOwed' : { giveUp: why };
    }
    if (i.waiting || coming || answerPending) return 'wait';
  }
  // Rules 2, 3 and 4.
  return owedReload ? 'reloadOwed' : { giveUp: why };
}
