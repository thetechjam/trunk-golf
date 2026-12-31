import type { Hole } from '../types';
import {
  strokeIndexProblem,
  describeStrokeIndexProblem,
  duplicateStrokeIndexes,
  nineSplit,
} from '../games/strokeIndex';
import { MIN_PAR, MAX_PAR, MIN_NINE_SPLIT, type CardNote } from './cardCheck';

/**
 * What looks wrong with an imported scorecard.
 *
 * Course search returns open community data, and it arrives as eighteen
 * numbers that every net score, Stableford point and Quota target is then
 * computed from. The importer used to take whatever came back; this is the
 * reading of it that lets the screen say "this bit looks off" instead of
 * quietly playing the round on it.
 *
 * Deliberately advisory. Nothing here rejects a course or edits a number —
 * plenty of odd-looking scorecards are simply unusual, and the user is holding
 * the real one. The job is to point at the holes worth a second look.
 */

// Defined beside the check the offline list is built with (cardCheck.ts), so
// the build and these warnings can never disagree about what a bad par or a
// generated-looking ranking is. Re-exported because scanGate reads them here.
export { MIN_PAR, MAX_PAR };

const list = (ns: number[]): string => {
  if (ns.length === 1) return `${ns[0]}`;
  if (ns.length === 2) return `${ns[0]} and ${ns[1]}`;
  if (ns.length > 4) return `${ns.slice(0, 4).join(', ')} and ${ns.length - 4} more`;
  return `${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`;
};

/**
 * Human-readable problems with a scorecard, most load-bearing first. Empty
 * when nothing stands out.
 *
 * `used` is the scorecard the round will actually play — already sliced to the
 * right number of holes — so a par is only ever flagged on a hole somebody is
 * going to stand on.
 *
 * `raw` is what the database returned, before slicing, and it is checked for
 * one thing only: a rank used twice. Slicing re-ranks a complete set of
 * indexes into 1..N, which is right and necessary when a front nine is pulled
 * out of an eighteen-hole card — but it also turns a genuinely broken set into
 * a tidy ranking that looks authoritative and is invented, and `used` can no
 * longer show that. Only duplicates are judged on `raw`, because the rest of
 * the check cannot survive being shown a subset: a front nine legitimately
 * carries 1, 3, 5 … 17, out of range for nine holes and exactly correct for
 * the card it came from.
 */
export function scorecardIssues(used: Hole[], expected?: number, raw?: Hole[]): string[] {
  const issues: string[] = [];
  const holes = used;

  if (holes.length === 0) return ['No holes came back for that course.'];

  if (expected != null && holes.length < expected) {
    issues.push(
      `Only ${holes.length} of ${expected} holes came back — the rest have been left at par 4.`
    );
  }

  const oddPars = holes.filter((h) => h.par < MIN_PAR || h.par > MAX_PAR);
  if (oddPars.length > 0) {
    issues.push(
      `${oddPars.length === 1 ? 'Hole' : 'Holes'} ${list(oddPars.map((h) => h.number))} came back as par ${list(
        [...new Set(oddPars.map((h) => h.par))]
      )}.`
    );
  }

  // Identical pars all the way down, on a full eighteen. Par 3 is left alone
  // because an eighteen-hole par-3 course is a real thing somebody plays; par
  // 4 and 5 are not, and par 4 in particular is this app's own fill value —
  // the line above says so when holes are missing, which is exactly the state
  // that reaches here looking like a complete card.
  const pars = new Set(holes.map((h) => h.par));
  if (holes.length === 18 && pars.size === 1 && holes[0].par !== 3) {
    issues.push(
      `Every hole came back as par ${holes[0].par}, which is a placeholder rather than a scorecard.`
    );
  }

  // Sorted pars across a full 9- or 18-hole card (e.g. 555443333 or
  // 333444444444445555): open course data sometimes lists holes grouped by par
  // rather than in play order. Judged on the full raw card when one is present
  // so a normal 18-hole course whose front nine happens to be monotonic stays
  // quiet while a nine sliced from a sorted 18 still warns. Single-par cards
  // (all par 3, or the 18-hole placeholder above) are skipped here.
  const parCard = raw && (raw.length === 9 || raw.length === 18) ? raw : holes;
  if (parCard.length === 9 || parCard.length === 18) {
    const cardPars = parCard.map((h) => h.par);
    if (cardPars.every((p) => p >= MIN_PAR && p <= MAX_PAR) && new Set(cardPars).size > 1) {
      const nonDecreasing = cardPars.every((p, i) => i === 0 || cardPars[i - 1] <= p);
      const nonIncreasing = cardPars.every((p, i) => i === 0 || cardPars[i - 1] >= p);
      if (nonDecreasing || nonIncreasing) {
        const first = cardPars[0];
        const last = cardPars[cardPars.length - 1];
        issues.push(
          `The hole pars are listed in order from ${first} to ${last} — they may not match the real hole order, so check the card.`
        );
      }
    }
  }

  const si = strokeIndexProblem(holes);
  if (si) {
    issues.push(describeStrokeIndexProblem(si, holes.length));
  } else if (raw) {
    const dupes = duplicateStrokeIndexes(raw);
    if (dupes.length > 0) {
      issues.push(
        describeStrokeIndexProblem({ kind: 'duplicate', values: dupes }, raw.length) +
          ' They have been re-ranked to fit, so the order shown is a guess.'
      );
    }
  }

  // Judged on the raw card when there is one: a nine sliced out of an eighteen
  // is re-ranked to 1..9, and the split it came from is the thing being asked
  // about. `used` is checked only when it is itself a whole eighteen.
  const card = raw?.length === 18 ? raw : holes;
  const split = nineSplit(card);
  if (split && split.matched < MIN_NINE_SPLIT) {
    issues.push(
      `Only ${split.matched} of the front nine have ${split.frontParity} stroke indexes — a course ranks ` +
        `one nine odd and the other even, so this ranking looks generated rather than measured.`
    );
  }

  return issues;
}

/**
 * What to say about a card from the offline course list, whose holes are
 * often partly made up.
 *
 * `estimated` are the hole numbers the list had no entry for (filled at par 4
 * — see `courseFromRow`); only those on the holes being played are named. The
 * listed total is the one check the list carries on itself, so when the whole
 * card is being played and it does not add up to it, that is said too.
 * `cardHoles` is the length of the card the total describes.
 */
export function estimatedHoleIssues(
  used: Hole[],
  estimated: number[],
  listedPar?: number,
  cardHoles?: number
): string[] {
  const issues: string[] = [];
  const guessed = used.filter((h) => estimated.includes(h.number)).map((h) => h.number);
  if (guessed.length > 0) {
    const one = guessed.length === 1;
    issues.push(
      `${one ? 'Hole' : 'Holes'} ${list(guessed)} ${one ? 'is' : 'are'} missing from the offline course list, so ${
        one ? 'it is' : 'they are'
      } set to par 4.`
    );
  }
  if (listedPar && used.length > 0 && used.length === cardHoles) {
    const total = used.reduce((sum, h) => sum + h.par, 0);
    if (total !== listedPar) {
      issues.push(`The card adds up to par ${total}; the course is listed as par ${listedPar}.`);
    }
  }
  return issues;
}

/**
 * What to say about a stroke index that was left out (see `CardNote`).
 *
 * Without it the card arrives "par only" and reads like the source simply
 * had no stroke index, when it had one that was not trusted. The difference
 * matters to the golfer: one is a gap in the data, the other is a reason to
 * look harder at the card in their hand. One line even when both notes apply,
 * because either is enough to leave the index out and the fallback is the
 * same.
 *
 * `S` only ever comes from the offline list: a live card keeps its stroke
 * index however odd, and `scorecardIssues` names what is wrong with it.
 */
export function cardNoteIssues(notes: readonly CardNote[] | undefined): string[] {
  const fallback = 'Holes are ranked in order until you enter the real ones.';
  if (notes?.includes('P')) {
    return [
      `This card’s stroke index has been left out because its pars don’t check out — it may belong to another course. ${fallback}`,
    ];
  }
  if (notes?.includes('S')) {
    return [
      `This card’s stroke index was left out of the offline course list because it didn’t look like a real ranking. ${fallback}`,
    ];
  }
  return [];
}
