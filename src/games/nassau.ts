import type { Round, Hole, GameResult, GameStanding } from '../types';
import { netHoleScore } from './handicap';
import { pickedUp } from './league';
import {
  matchSegmentSides,
  matchStrokesFor,
  matchStrokesNote,
  resolveSides,
  type Side,
} from './matchPlay';
import { creditSide, zeroNet, type MoneyFn } from './moneyModels';

/** Resolves the two Nassau sides from options (defaults to 1v1, first two players). */
export function nassauTeams(round: Round): { a: Side; b: Side } {
  return resolveSides(round, round.options.nassau);
}

/**
 * "Jesse & Marcus leads 4–0" is wrong — a 2v2 side is a plural subject. The
 * singular-only phrasing shipped because the copy was written against 1v1.
 */
function leadVerb(side: Side): string {
  return side.ids.length > 1 ? 'lead' : 'leads';
}

/** Holes belonging to the same nine as the given hole. */
export function nineHolesFor(round: Round, holeNumber: number): Hole[] {
  const isFront = holeNumber <= 9;
  return round.holes.filter((h) => h.number <= 9 === isFront);
}

/** Last hole number of the nine that contains the given hole. */
export function endOfNine(round: Round, holeNumber: number): number {
  const nine = nineHolesFor(round, holeNumber);
  return nine.length ? nine[nine.length - 1].number : holeNumber;
}

/** A press covers from its start hole through the end of that nine. */
export function pressHoles(round: Round, startHole: number): Hole[] {
  return nineHolesFor(round, startHole).filter((h) => h.number >= startHole);
}

export interface NassauSegment {
  label: string;
  holes: Hole[];
  isPress: boolean;
  /** Fired by the two-down rule rather than tapped. Not removable by hand. */
  isAuto: boolean;
}

/** True when every player has a score on this hole. */
const holeComplete = (round: Round, holeNumber: number): boolean =>
  round.players.every((p) => round.scores[holeNumber]?.[p.id] != null);

function sideBest(
  round: Round,
  ids: string[],
  hole: Hole,
  strokes: Record<string, number>
): number | null {
  let sawPickup = false;
  let best = Infinity;
  let hasReal = false;
  for (const id of ids) {
    const s = netHoleScore(round, id, hole, strokes[id] ?? 0);
    if (s == null) continue;
    if (pickedUp(round, hole.number, id)) {
      sawPickup = true;
      continue;
    }
    hasReal = true;
    if (s < best) best = s;
  }
  if (hasReal) return best;
  return sawPickup ? Infinity : null;
}

const autoPressCache = new WeakMap<Round, number[]>();
const segmentsCache = new WeakMap<Round, NassauSegment[]>();

/**
 * Hole numbers where the two-down rule starts a press, derived from the card.
 *
 * **Derived, never stored.** A press is a fact about the state of a bet at a
 * moment, so writing these into `round.presses` would leave a press stranded
 * on a hole that is no longer two down the instant somebody corrects a score —
 * and the money would follow the stale one. Recomputing costs nothing and
 * cannot drift.
 *
 * Presses belong to a nine, like every other Nassau bet, so each nine is
 * walked on its own. A press is itself a bet that can go two down and press
 * again, which is the cascade the rule is notorious for, so each new press
 * joins the set being watched. A given bet presses only once: the second press
 * comes from the press, not from the bet that spawned it.
 *
 * While the round is in progress, evaluation stops at the first hole that
 * isn't fully scored. "Two down after the 4th" has no meaning if the 4th is
 * blank, and guessing past the gap would invent a bet nobody agreed to. On a
 * finished round the blank is halved, so the 4th has a meaning again.
 */
export function autoPressStarts(round: Round): number[] {
  const cached = autoPressCache.get(round);
  if (cached) return cached;

  if (!round.options.autoPress || round.players.length < 2) {
    const empty: number[] = [];
    autoPressCache.set(round, empty);
    return empty;
  }

  const { a, b } = nassauTeams(round);
  const strokes = matchStrokesFor(round, a, b, 'nassau');
  const starts = new Set<number>();
  const finished = round.status === 'finished';

  const front = round.holes.filter((h) => h.number <= 9);
  const back = round.holes.filter((h) => h.number > 9);

  for (const nine of [front, back]) {
    if (nine.length < 2) continue;

    // Precompute per-hole net outcomes (+1 = A wins, -1 = B wins, 0 = halved/blank)
    // once for the nine, stopping before the last hole (a press cannot start past it)
    // or at the first incomplete hole while in progress.
    const deltas: number[] = [];
    for (let i = 0; i < nine.length - 1; i++) {
      const hole = nine[i];
      if (!finished && !holeComplete(round, hole.number)) break;
      const sa = sideBest(round, a.ids, hole, strokes);
      const sb = sideBest(round, b.ids, hole, strokes);
      deltas.push(sa == null || sb == null ? 0 : sa < sb ? 1 : sb < sa ? -1 : 0);
    }
    if (deltas.length === 0) continue;

    // Every bet running on this nine, by the hole it starts from — the base
    // bet and any press called by hand. A called press is a bet like any
    // other, and one that goes two down presses again; watching only the
    // presses this rule itself had spawned left the called ones out.
    const openMargins = new Map<number, number>();
    openMargins.set(nine[0].number, 0);
    for (const h of round.presses ?? []) {
      if (nine.some((n) => n.number === h) && !openMargins.has(h)) {
        openMargins.set(h, 0);
      }
    }
    const spawned = new Set<number>();

    for (let i = 0; i < deltas.length; i++) {
      const hole = nine[i];
      const next = nine[i + 1].number;
      const delta = deltas[i];
      const activeStarts = [...openMargins.keys()];

      for (const segStart of activeStarts) {
        if (hole.number < segStart) continue;
        const margin = openMargins.get(segStart)! + delta;
        if (Math.abs(margin) < 2) {
          openMargins.set(segStart, margin);
          continue;
        }
        openMargins.delete(segStart);
        spawned.add(segStart);
        starts.add(next);
        if (!spawned.has(next) && !openMargins.has(next)) {
          openMargins.set(next, 0);
        }
      }
    }
  }

  const sorted = [...starts].sort((x, y) => x - y);
  autoPressCache.set(round, sorted);
  return sorted;
}

/** The full set of Nassau bets: base bets plus any presses, called or automatic. */
export function nassauSegments(round: Round): NassauSegment[] {
  const cached = segmentsCache.get(round);
  if (cached) return cached;

  const front = round.holes.filter((h) => h.number <= 9);
  const back = round.holes.filter((h) => h.number > 9);
  // Three bets only when there are two nines to bet on. A round played on
  // the back nine alone — holes 10–18 — is one nine, and used to be scored
  // as an empty Front, a Back and a Total over the same holes: the one bet
  // paid twice.
  const segments: NassauSegment[] =
    front.length && back.length
      ? [
          { label: 'Front', holes: front, isPress: false, isAuto: false },
          { label: 'Back', holes: back, isPress: false, isAuto: false },
          { label: 'Total', holes: round.holes, isPress: false, isAuto: false },
        ]
      : [{ label: 'Total', holes: round.holes, isPress: false, isAuto: false }];

  const manual = round.presses ?? [];
  // A hole can be both: the two-down rule fires where somebody had already
  // tapped Press. One bet, not two — deduped so the money isn't doubled.
  const all = [...new Set([...manual, ...autoPressStarts(round)])].sort((x, y) => x - y);

  for (const start of all) {
    segments.push({
      // Dropped the `h` prefix: the board renders labels uppercase, where
      // "PRESS H13–18" read as a typo.
      label: `Press ${start}–${endOfNine(round, start)}`,
      holes: pressHoles(round, start),
      isPress: true,
      isAuto: !manual.includes(start),
    });
  }
  segmentsCache.set(round, segments);
  return segments;
}

/** Three match-play bets in one (front / back / total), plus any presses. */
export function computeNassau(round: Round): GameResult {
  if (round.players.length < 2) {
    return {
      gameType: 'nassau',
      title: 'Nassau',
      status: 'Needs 2 players',
      standings: [],
      note: 'Add a second player to start this match.',
    };
  }

  const { a, b } = nassauTeams(round);
  const segments = nassauSegments(round);
  let aWins = 0;
  let bWins = 0;

  const standings: GameStanding[] = segments.map((seg, i) => {
    const res = matchSegmentSides(round, seg.holes, a, b, 'nassau');
    if (res.winner === 'A') aWins += 1;
    else if (res.winner === 'B') bWins += 1;
    return { label: seg.label, detail: res.status, value: i, rank: i + 1, isLeader: false };
  });

  let status: string;
  if (aWins === 0 && bWins === 0)
    // "All bets open" on a finished card reads as if the round never ended.
    status = round.status === 'finished' ? 'No bets won' : 'All bets open';
  else if (aWins > bWins) status = `${a.label} ${leadVerb(a)} ${aWins}–${bWins}`;
  else if (bWins > aWins) status = `${b.label} ${leadVerb(b)} ${bWins}–${aWins}`;
  else status = `Tied ${aWins}–${bWins}`;

  // Every bet, presses included, is played off the same strokes — the
  // difference from the low man — so one line covers them all.
  const shots = matchStrokesNote(round, matchStrokesFor(round, a, b, 'nassau'));

  return {
    gameType: 'nassau',
    title: round.options.nassau?.mode === '2v2' ? 'Nassau (2v2)' : 'Nassau',
    status,
    standings,
    note: shots ? `${a.label} vs ${b.label} · ${shots}` : `${a.label} vs ${b.label}`,
  };
}

/** Each bet — front, back, total, every press — is worth `stake` per player: winning side collects, losing side pays. */
export const nassauMoney: MoneyFn = (round, stake) => {
  const net = zeroNet(round);
  if (round.players.length < 2) return net;
  const { a, b } = nassauTeams(round);
  for (const seg of nassauSegments(round)) {
    creditSide(net, matchSegmentSides(round, seg.holes, a, b, 'nassau').winner, a, b, stake);
  }
  return net;
};
