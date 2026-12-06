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
              for (const activating of bools)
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
                          activating,
                          owed,
                          timeout,
                          failed,
                          mayApply,
                          mayReload,
                        };
}
const all = [...every()];

const isGiveUp = (s: LinkStep): s is { giveUp: 'none' | 'failed' } => typeof s === 'object';
/**
 * A newer build still on its way: installing, which needs the network, or
 * (rule 7) activating by itself, which does not.
 */
const coming = (i: LinkInput) => (i.installing && i.online) || i.activating;
/**
 * Rule 4: until the `find` limit the registration and the check may still
 * answer. Rule 6: a registration not known yet may answer, with or without a
 * signal. The check is asked of a known registration, and only online. With
 * no service workers there is neither to wait for.
 */
const mayStillAnswer = (i: LinkInput) => {
  if (i.timeout !== null || !i.serviceWorkers) return false;
  const registrationMayAnswer = i.registration === 'pending';
  const checkMayAnswer = i.registration === 'known' && i.online && i.check === 'pending';
  return registrationMayAnswer || checkMayAnswer;
};
/**
 * Rule 3: nothing newer on the phone, and the server said so (or there are
 * no service workers, so the page came from the server itself).
 */
const clean = (i: LinkInput) =>
  i.online &&
  !i.failed &&
  i.timeout === null &&
  !i.owed &&
  !i.waiting &&
  !i.installing &&
  !i.activating &&
  (!i.serviceWorkers || (i.registration === 'known' && i.check === 'none'));

type Property = (i: LinkInput, s: LinkStep) => boolean;
/** Each property, by what it says. */
const properties: Record<string, Property> = {
  "'applyNewer' only for a build waiting that may be applied": (i, s) =>
    s !== 'applyNewer' || (i.waiting && i.mayApply),
  "'applyNewer' never while a newer build is still coming, before the last limit": (i, s) =>
    s !== 'applyNewer' || !coming(i) || i.timeout === 'wait',
  "'applyNewer' never while the registration or the check may still answer": (i, s) =>
    s !== 'applyNewer' || !mayStillAnswer(i),
  "'applyNewer' never once the last limit has passed": (i, s) => s !== 'applyNewer' || i.timeout !== 'wait',
  "'reloadOwed' only when owed and allowed": (i, s) => s !== 'reloadOwed' || (i.owed && i.mayReload),
  'never a give-up while a reload is owed and allowed': (i, s) => !isGiveUp(s) || !(i.owed && i.mayReload),
  // The one exception: the last limit has passed, so the build waiting (in
  // practice the one this tab applied) is not waited for any longer.
  'never a give-up while a build waiting may be applied, unless the last limit passed': (i, s) =>
    !isGiveUp(s) || !(i.waiting && i.mayApply) || i.timeout === 'wait',
  'never a give-up before the last limit while the registration or the check may still answer, or a newer build is still coming':
    (i, s) => !isGiveUp(s) || i.timeout === 'wait' || !(mayStillAnswer(i) || coming(i)),
  "'none' only when everything is clean": (i, s) => !isGiveUp(s) || s.giveUp !== 'none' || clean(i),
  "a give-up when everything is clean says 'none'": (i, s) => !isGiveUp(s) || !clean(i) || s.giveUp === 'none',
  "'wait' only while something can still change it, never once the last limit has passed": (i, s) =>
    s !== 'wait' || (i.timeout !== 'wait' && (mayStillAnswer(i) || coming(i))),
  "never 'reloadOwed' while a newer build could still come, before the last limit": (i, s) =>
    s !== 'reloadOwed' || i.timeout === 'wait' || !((i.waiting && i.mayApply) || coming(i) || mayStillAnswer(i)),
};

/** Rows where, other inputs the same, a later time limit goes back to 'wait'. */
const goesBackToWaiting = (step: (i: LinkInput) => LinkStep) =>
  all.filter((i) => {
    if (i.timeout !== null) return false;
    const steps = ([null, 'find', 'wait'] as const).map((timeout) => step({ ...i, timeout }));
    return steps.some((s, n) => n > 0 && s === 'wait' && steps[n - 1] !== 'wait');
  });

const brokenRows = (step: (i: LinkInput) => LinkStep, holds: Property) => all.filter((i) => !holds(i, step(i)));

/**
 * Deliberately broken copies of linkStep, each making one mistake a new
 * property is there to catch. A property that passes its broken copy would
 * not catch that mistake.
 */
const mutants: [string, (i: LinkInput) => LinkStep][] = [
  [
    "'applyNewer' never while the registration or the check may still answer",
    // Applies a build waiting without waiting for the check.
    (i) => (i.waiting && i.mayApply && !coming(i) && i.timeout !== 'wait' ? 'applyNewer' : linkStep(i)),
  ],
  [
    "'applyNewer' never once the last limit has passed",
    // Still applies a build waiting at the last limit.
    (i) => (i.timeout === 'wait' && i.waiting && i.mayApply ? 'applyNewer' : linkStep(i)),
  ],
  [
    'never a give-up before the last limit while the registration or the check may still answer, or a newer build is still coming',
    // Gives up instead of waiting — but not where a reload owed or a build
    // waiting could be had, which other properties already forbid.
    (i) => {
      const s = linkStep(i);
      return s === 'wait' && !(i.owed && i.mayReload) && !(i.waiting && i.mayApply) ? { giveUp: 'failed' } : s;
    },
  ],
  [
    "a give-up when everything is clean says 'none'",
    // Says "could not check" for every give-up.
    (i) => {
      const s = linkStep(i);
      return isGiveUp(s) ? { giveUp: 'failed' } : s;
    },
  ],
];

describe('linkStep, for every input', () => {
  it('covers every combination', () => {
    expect(all).toHaveLength(2 * 2 * 3 * 4 * 2 * 2 * 2 * 2 * 3 * 2 * 2 * 2);
  });

  it.each(Object.entries(properties))('%s', (_name, holds) => {
    const broken = brokenRows(linkStep, holds);
    expect(broken.slice(0, 3).map((i) => ({ ...i, step: linkStep(i) })), `${broken.length} rows`).toEqual([]);
  });

  it('never goes back to waiting as time passes', () => {
    const broken = goesBackToWaiting(linkStep);
    expect(broken.slice(0, 3), `${broken.length} rows`).toEqual([]);
  });

  it.each(mutants)('catches a copy that breaks: %s', (name, broken) => {
    expect(properties[name]).toBeDefined();
    expect(brokenRows(broken, properties[name]).length).toBeGreaterThan(0);
    // It breaks that property alone, so it is that property that catches it.
    for (const [other, holds] of Object.entries(properties)) {
      if (other !== name) expect(brokenRows(broken, holds).length, other).toBe(0);
    }
    expect(goesBackToWaiting(broken)).toHaveLength(0);
  });
});
