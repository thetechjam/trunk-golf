import type { Round } from './types';
import { activeResults } from './games';
import { computeLeague } from './games/league';
import { computeSettlement, formatMoney } from './games/settlement';
import { completedHoleCount } from './games/util';
import { isScramble } from './games/scramble';
import { formatToPar } from './stats';

/**
 * A round's name on Home and in the history. A round with no course name
 * still gets a glanceable identity.
 */
export const roundTitle = (r: Round): string => {
  if (r.course) return r.course;
  if (r.options.league) return 'League night';
  // The players are teams, and "Jesse & Sam v Al & Bo" says less than the
  // format does.
  if (isScramble(r)) return 'Scramble';
  return crewNames(r.players.map((p) => p.name), ' v ');
};

/**
 * A group as people say it: first names, "Mike & Dave", "Mike, Dave, Chris &
 * Tom", and past four "Mike, Dave & 3 more" — "Mike +3" read as a score.
 * `pair` joins exactly two names; a round's title passes " v " so a head to
 * head still reads as one.
 */
export function crewNames(names: string[], pair = ' & '): string {
  const first = names.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean);
  if (first.length <= 1) return first.join('');
  if (first.length === 2) return first.join(pair);
  if (first.length <= 4) return `${first.slice(0, -1).join(', ')} & ${first[first.length - 1]}`;
  return `${first[0]}, ${first[1]} & ${first.length - 2} more`;
}

/**
 * How recently a round must have been touched to be offered as the one to
 * resume. A round runs four or five hours, and a buddies trip picks the card
 * back up the next morning; a card abandoned last month is history, not
 * something to put above Start New Round.
 */
const LIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The round Home should put front and centre, if any. `rounds` is newest first. */
export function liveRound(rounds: Round[], now = Date.now()): Round | undefined {
  // The one touched most recently, whatever order the list came in — the
  // list is by date played, and a backdated round can be the one in play.
  return rounds
    .filter((r) => r.status !== 'finished' && now - r.updatedAt < LIVE_WINDOW_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

const fmtPts = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));

/**
 * One line on how a round stands. `up` and `down` are set when it is about
 * money, so a card can colour the winner and the loser; `text` is always the
 * whole line, for anywhere that shows it plain.
 */
export interface Standing {
  text: string;
  up?: string;
  down?: string;
}

/** "Casey" or "Casey & Sam" — more than two is a count, not a list of names. */
const names = (ns: string[]) => (ns.length <= 2 ? ns.join(' & ') : `${ns.length} players`);

/**
 * Who is ahead, in the terms the round is played for: league points on a
 * league night, the money when there is a stake, otherwise the first game's
 * own status line. `final` switches the verbs from "up" to "won".
 */
export function standingLine(r: Round, final = r.status === 'finished'): Standing | null {
  if (!final && completedHoleCount(r) === 0) return null;
  if (r.options.league) {
    const [a, b] = computeLeague(r).teams;
    if (a.points === b.points) return { text: `All square · ${fmtPts(a.points)}–${fmtPts(b.points)}` };
    const [lead, trail] = a.points > b.points ? [a, b] : [b, a];
    return {
      text: `${lead.name} ${final ? 'won' : 'lead'} ${fmtPts(lead.points)}–${fmtPts(trail.points)}`,
    };
  }
  // One team in a scramble (your own team, in an event) has nobody to lead
  // and no money to win; "Jesse & Sam leads · 68" would be a race of one. Its
  // standing is the number it will hand in.
  if (isScramble(r) && r.players.length === 1) {
    const team = r.players[0].id;
    let gross = 0;
    let toPar = 0;
    let thru = 0;
    for (const h of r.holes) {
      const s = r.scores[h.number]?.[team];
      if (s == null) continue;
      gross += s;
      toPar += s - h.par;
      thru += 1;
    }
    if (thru === 0) return null;
    return { text: final ? `${gross} (${formatToPar(toPar)})` : `${formatToPar(toPar)} thru ${thru}` };
  }
  const settlement = computeSettlement(r);
  const mode = r.options.stakeMode ?? 'cash';
  if (settlement.active) {
    const net = (id: string) => settlement.totals[id] ?? 0;
    const top = Math.max(...r.players.map((p) => net(p.id)));
    if (top <= 0) {
      return {
        text:
          mode === 'cash'
            ? final
              ? 'All square — no money changed hands'
              : 'All square on the money'
            : 'All square',
      };
    }
    const bottom = Math.min(...r.players.map((p) => net(p.id)));
    const winners = names(r.players.filter((p) => net(p.id) === top).map((p) => p.name));
    const losers = names(r.players.filter((p) => net(p.id) === bottom).map((p) => p.name));
    const up = `${winners} ${final ? 'won' : 'up'} ${formatMoney(top, mode)}`;
    const down = `${losers} ${
      final ? (mode === 'cash' ? 'paid' : mode === 'drinks' ? 'owed' : 'down') : 'down'
    } ${formatMoney(-bottom, mode)}`;
    return { text: `${up} · ${down}`, up, down };
  }
  const first = activeResults(r)[0];
  return first ? { text: `${first.title}: ${first.status}` } : null;
}
