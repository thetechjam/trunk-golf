import type { Round, GameResult, GameStanding, BbbKind, BbbClaims } from '../types';
import { rankStandings } from './util';
import { countedMoney, type MoneyFn } from './moneyModels';

/**
 * Bingo Bango Bongo — three points up for grabs on every hole, regardless of
 * handicap:
 *   - Bingo: first ball on the green
 *   - Bango: closest to the pin once every ball is on the green
 *   - Bongo: first ball in the hole
 *
 * Like Junk, none of the three can be deduced from a stroke total, so the
 * engine counts what the group tapped on each hole. Each of the three has at
 * most one winner per hole (tapping the same player again clears it; tapping a
 * different player moves it).
 */

export interface BbbMeta {
  id: BbbKind;
  label: string;
  blurb: string;
}

export const BBB: BbbMeta[] = [
  { id: 'bingo', label: 'Bingo', blurb: 'First ball on the green' },
  { id: 'bango', label: 'Bango', blurb: 'Closest to the pin once all are on' },
  { id: 'bongo', label: 'Bongo', blurb: 'First ball in the hole' },
];

const KINDS = new Set<string>(BBB.map((b) => b.id));

export const bbbMeta = (id: BbbKind): BbbMeta => BBB.find((b) => b.id === id) as BbbMeta;

export const isBbbKind = (kind: string): kind is BbbKind => KINDS.has(kind);

/** Active Bingo / Bango / Bongo winner ids on a hole (filtered to current players). */
export function bbbOnHole(round: Round, holeNumber: number): Partial<Record<BbbKind, string>> {
  const raw = round.bbb?.[holeNumber];
  if (!raw) return {};
  const known = new Set(round.players.map((p) => p.id));
  const out: Partial<Record<BbbKind, string>> = {};
  for (const b of BBB) {
    const id = raw[b.id];
    if (typeof id === 'string' && known.has(id)) out[b.id] = id;
  }
  return out;
}

/**
 * Sets (or toggles off if already holding) the winner of one BBB point on a
 * hole, pruning empty hole objects so untouched/cleared rounds serialize
 * cleanly in share links.
 */
export function setBbb(
  round: Round,
  holeNumber: number,
  kind: BbbKind,
  playerId: string
): BbbClaims {
  const next: BbbClaims = { ...(round.bbb ?? {}) };
  const onHole: Partial<Record<BbbKind, string>> = { ...(next[holeNumber] ?? {}) };
  if (onHole[kind] === playerId) delete onHole[kind];
  else onHole[kind] = playerId;

  if (Object.keys(onHole).length === 0) delete next[holeNumber];
  else next[holeNumber] = onHole;
  return next;
}

/** Total Bingo Bango Bongo points per player across the round's holes. */
export function bbbCounts(round: Round): Record<string, number> {
  const counts: Record<string, number> = {};
  round.players.forEach((p) => (counts[p.id] = 0));
  for (const h of round.holes) {
    const onHole = bbbOnHole(round, h.number);
    for (const id of Object.values(onHole)) {
      if (id && id in counts) counts[id] += 1;
    }
  }
  return counts;
}

export function computeBbb(round: Round): GameResult {
  const counts = bbbCounts(round);
  const standings: GameStanding[] = round.players.map((p) => ({
    playerId: p.id,
    label: p.name,
    detail: `${counts[p.id]} ${counts[p.id] === 1 ? 'pt' : 'pts'}`,
    value: counts[p.id],
    rank: 0,
    isLeader: false,
  }));
  const sorted = rankStandings(standings, false);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  let status: string;
  if (total === 0) {
    status = 'No points tapped yet';
  } else {
    const top = Math.max(...Object.values(counts));
    const leaders = round.players.filter((p) => counts[p.id] === top);
    status =
      leaders.length === 1
        ? `${leaders[0].name} leads on ${top}`
        : `${leaders.length} tied on ${top}`;
  }

  return {
    gameType: 'bbb',
    title: 'Bingo Bango Bongo',
    status,
    standings: sorted,
  };
}

/** Each point won pays `stake` from every other player (zero-sum). */
export const bbbMoney: MoneyFn = countedMoney(computeBbb);
