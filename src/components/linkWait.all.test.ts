import { describe, it, expect } from 'vitest';
import { linkStep, type LinkInput, type LinkStep } from './linkWait';

/**
 * Every input linkStep can be given, checked against properties written from
 * the rules in linkWait.ts — not from its code. A row the rules forbid is
 * reported with the input that produced it.
 */
const bools = [false, true];
function* every(): Generator<LinkInput> {
  for (const online of bools)
    for (const serviceWorkers of bools)
      for (const registration of ['pending', 'failed', 'known'] as const)
        for (const check of ['pending', 'found', 'none', 'failed'] as const)
          for (const waiting of bools)
            for (const installing of bools)
              for (const owed of bools)
                for (const timeout of [null, 'find', 'wait'] as const)
                  for (const failed of bools)
                    for (const mayApply of bools)
                      for (const mayReload of bools)
                        yield {
                          online,
                          serviceWorkers,
                          registration,
                          check,
                          waiting,
                          installing,
                          owed,
                          timeout,
                          failed,
                          mayApply,
                          mayReload,
                        };
}
const all = [...every()];

const isGiveUp = (s: LinkStep): s is { giveUp: 'none' | 'failed' } => typeof s === 'object';
/** A newer build still installing, which needs the network. */
const installingOnline = (i: LinkInput) => i.installing && i.online;
/** The registration or the check may still answer: before the `find` limit. */
const answerPending = (i: LinkInput) =>
  i.timeout === null &&
  i.serviceWorkers &&
  (i.registration === 'pending' || (i.registration === 'known' && i.online && i.check === 'pending'));

/** [property, holds for (input, its step)]. */
const properties: [string, (i: LinkInput, s: LinkStep) => boolean][] = [
  ["'applyNewer' only for a build waiting that may be applied", (i, s) => s !== 'applyNewer' || (i.waiting && i.mayApply)],
  [
    "'applyNewer' never while a newer build installs online, before the last limit",
    (i, s) => s !== 'applyNewer' || !installingOnline(i) || i.timeout === 'wait',
  ],
  ["'reloadOwed' only when owed and allowed", (i, s) => s !== 'reloadOwed' || (i.owed && i.mayReload)],
  ['never a give-up while a reload is owed and allowed', (i, s) => !isGiveUp(s) || !(i.owed && i.mayReload)],
  [
    // The one exception: the last limit has passed, so the build waiting
    // (in practice the one this tab applied) is not waited for any longer.
    "never a give-up while a build waiting may be applied, unless the last limit passed",
    (i, s) => !isGiveUp(s) || !(i.waiting && i.mayApply) || i.timeout === 'wait',
  ],
  [
    "'none' only when there is truly nothing newer on the phone and the server said so",
    (i, s) =>
      !isGiveUp(s) ||
      s.giveUp !== 'none' ||
      (i.online &&
        !i.failed &&
        i.timeout === null &&
        !i.owed &&
        !i.waiting &&
        !i.installing &&
        // The check answered cleanly; or there are no service workers, so
        // this page came from the server itself.
        ((i.serviceWorkers && i.registration === 'known' && i.check === 'none') || !i.serviceWorkers)),
  ],
  [
    "'wait' only while something can still change it",
    (i, s) =>
      s !== 'wait' ||
      (i.timeout !== 'wait' && (answerPending(i) || installingOnline(i))),
  ],
  ["never 'wait' once the last limit has passed", (i, s) => s !== 'wait' || i.timeout !== 'wait'],
  [
    "never 'reloadOwed' while a newer build could still come, before the last limit",
    (i, s) =>
      s !== 'reloadOwed' ||
      i.timeout === 'wait' ||
      !((i.waiting && i.mayApply) || installingOnline(i) || answerPending(i)),
  ],
];

describe('linkStep, for every input', () => {
  it('covers every combination', () => {
    expect(all).toHaveLength(2 * 2 * 3 * 4 * 2 * 2 * 2 * 3 * 2 * 2 * 2);
  });

  it.each(properties)('%s', (_name, holds) => {
    const broken = all.filter((i) => !holds(i, linkStep(i)));
    expect(broken.slice(0, 3).map((i) => ({ ...i, step: linkStep(i) })), `${broken.length} rows`).toEqual([]);
  });

  it('never goes back to waiting as time passes', () => {
    const broken = all.filter((i) => {
      if (i.timeout !== null) return false;
      const steps = ([null, 'find', 'wait'] as const).map((timeout) => linkStep({ ...i, timeout }));
      return steps.some((s, n) => n > 0 && s === 'wait' && steps[n - 1] !== 'wait');
    });
    expect(broken.slice(0, 3), `${broken.length} rows`).toEqual([]);
  });
});
