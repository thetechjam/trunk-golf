/**
 * What a link waiting on a newer build does next. One pure function, so the
 * rules can be read and tested in one place; UpdatePrompt only gathers the
 * inputs and carries out the answer.
 *
 * The rules:
 *
 * 1. A newer build that is live (waiting, or installing and not failed) is
 *    always preferred: wait for it, and apply it once it is waiting and the
 *    check has answered. One reload, into the newest. With no signal only a
 *    build already waiting counts: one still installing needs the network.
 * 2. A reload owed is taken only when no newer build can still come for this
 *    wait: the check has answered (found nothing, or failed) or cannot run
 *    (offline, registration failed, no service workers), and nothing live is
 *    waiting or installing — or the wait has timed out. Never before the
 *    check has answered.
 * 3. Give up only when neither is to be had. The reason is `failed` ("could
 *    not check") whenever anything failed or timed out during this wait, or
 *    the phone is offline; `none` ("damaged") only when the check answered
 *    cleanly with nothing newer — no reload owed, or one the loop guard alone
 *    kept this tab from taking. Without service workers the page came from
 *    the server itself, which is that clean answer.
 * 4. A timeout never gives up while a reload is owed: it ends the hold, and
 *    rule 2 takes the reload.
 * 5. When the loop guard refuses what rules 1 and 2 chose, the answer is a
 *    give-up with the reason from rule 3, never a silent wait.
 *
 * Time limits: `find` (LINK_FIND) counts only while nothing has been found —
 * the check has not answered and nothing is waiting or installing. `wait`
 * (LINK_WAIT) ends the wait whatever is happening.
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
  const installing = i.installing && i.online;
  const timedOut =
    i.timeout === 'wait' || (i.timeout === 'find' && i.check === 'pending' && !i.waiting && !installing);
  // The check can still bring something newer: it can run, and has not answered.
  const checking = i.online && i.serviceWorkers && i.registration !== 'failed' && i.check === 'pending';
  const answeredNone = i.serviceWorkers ? i.check === 'none' : true;
  const why =
    !i.failed && !timedOut && i.online && i.registration !== 'failed' && answeredNone ? 'none' : 'failed';

  if (!timedOut) {
    // Rule 1. A build waiting before the check has answered waits for it:
    // the check may find a newer one still.
    if (i.waiting && !checking) return i.mayApply ? 'applyNewer' : { giveUp: why };
    if (i.waiting || installing || checking) return 'wait';
  }
  // Rules 2 and 4.
  if (i.owed) return i.mayReload ? 'reloadOwed' : { giveUp: why };
  // Rule 3.
  return { giveUp: why };
}
