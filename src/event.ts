import type { EventFormat, EventPots, Hole, Round } from './types';
import { DEFAULT_OPTIONS } from './types';
import { computeSkins } from './games/skins';
import { isScramble, teamOf } from './games/scramble';
import { courseHandicapFor, holeScore } from './games/handicap';
import { formatMoney } from './games/settlement';
import { formatToPar } from './stats';
import { count } from './plural';

/** One foursome in an event, with its round as its live room last held it. */
export interface EventGroup {
  room: string;
  label: string;
  /** Null once the group's live room has ended. */
  round: Round | null;
}

/** An event as `/api/live-event/:code` serves it. */
export interface EventInfo {
  code: string;
  version: number;
  locked?: boolean;
  expiresAt: number;
  syncTag?: string;
  name: string;
  /** Absent = 'individual'. */
  format?: EventFormat;
  /** Scramble events only: minimum tee shots per team member. */
  minDrives?: number;
  course?: string;
  holes: Hole[];
  slope?: number;
  rating?: number;
  ratingHoles?: number;
  pots: EventPots;
  groups: EventGroup[];
}

export const isScrambleEvent = (info: Pick<EventInfo, 'format'>): boolean =>
  info.format === 'scramble';

export interface EventRow {
  /** Unique across the field: the group's room and the player's id in it. */
  id: string;
  name: string;
  group: string;
  /** Holes scored. */
  thru: number;
  gross: number;
  /** Against par over the holes scored, net when the event is. */
  toPar: number;
  /** "1", "T2" — blank for somebody who has not scored a hole. */
  pos: string;
  skins: number;
  /** Dollars from each pot, and the two together less the buy-ins. */
  lowPay: number;
  skinsPay: number;
  net: number;
}

export interface EventBoard {
  /** Everyone in the field, leader first. */
  rows: EventRow[];
  players: number;
  holes: number;
  net: boolean;
  /** True when the event is a multi-group scramble (entries are teams). */
  scramble: boolean;
  /** Every group has finished, so the payouts are the payouts. */
  final: boolean;
  lowPot: number;
  skinsPot: number;
  /** Percent of the low pot each place takes, first place first. */
  places: number[];
  /** Skins won across the field so far. */
  skinsWon: number;
  /** The skins engine's own line about the last hole and any carry. */
  skinsStatus: string;
}

/**
 * The share of the low-score pot each place takes, by the size of the field.
 * One foursome is winner-take-all; a field pays deeper as it grows, so the
 * fourth group is not playing for nothing.
 */
export function payoutPlaces(players: number): number[] {
  if (players >= 12) return [50, 30, 20];
  if (players >= 6) return [60, 40];
  return [100];
}

/** Splits whole cents by weight, handing the odd cents to the first in line. */
function splitCents(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0 || total <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] += 1;
    left -= 1;
  }
  return out;
}

/**
 * The whole field as one round.
 *
 * Every group's players go on one card, under ids that cannot collide, with
 * the scores their own phones entered. That is all an event is to the scoring
 * engines: a round with sixteen players in it, so skins across the field is
 * `computeSkins` and nothing new. Each player brings the course handicap
 * their own group's round worked out, because that round is where their Index
 * and the slope were entered.
 */
export function eventField(info: EventInfo): Round {
  const players: Round['players'] = [];
  const scores: Round['scores'] = {};
  const pickups: Record<number, string[]> = {};
  for (const h of info.holes) scores[h.number] = {};
  for (const g of info.groups) {
    if (!g.round) continue;
    // Event responses strip per-group `holes` to trim payload size; fall back to the event card.
    const roundForHcp = g.round.holes?.length ? g.round : { ...g.round, holes: info.holes };
    for (const p of g.round.players) {
      const id = `${g.room}:${p.id}`;
      players.push({ id, name: p.name, handicap: courseHandicapFor(roundForHcp, p) });
      for (const h of info.holes) {
        scores[h.number][id] = g.round.scores?.[h.number]?.[p.id] ?? null;
        if (g.round.pickups?.[h.number]?.includes(p.id)) {
          (pickups[h.number] ??= []).push(id);
        }
      }
    }
  }
  const finished =
    info.groups.some((g) => g.round) &&
    info.groups.every((g) => !g.round || g.round.status === 'finished');
  return {
    id: `event-${info.code}`,
    course: info.course,
    date: '',
    createdAt: 0,
    updatedAt: 0,
    players,
    holes: info.holes,
    games: ['skins', 'strokePlay'],
    options: { ...DEFAULT_OPTIONS, useNet: !!info.pots.net },
    scores,
    ...(Object.keys(pickups).length ? { pickups } : {}),
    wolf: {},
    status: finished ? 'finished' : 'in_progress',
  };
}

/**
 * The event's board: the field ranked against par, skins across everyone, and
 * what each pot is paying.
 *
 * While groups are still out the payouts are what the board would pay if it
 * ended now — the low pot by the current order, the skins pot by skins won so
 * far — and `final` says when they stop moving. A skin is only won once every
 * group has finished the hole, which is the skins engine's own rule: a three
 * that stands as low in one group is not a skin until the last group fails to
 * match it.
 */
export function computeEventBoard(info: EventInfo): EventBoard {
  const scramble = isScrambleEvent(info);
  const field = eventField(info);
  const useNet = !scramble && !!info.pots.net;
  const groupOf = new Map<string, string>();
  for (const g of info.groups) {
    if (!g.round) continue;
    for (const p of g.round.players) {
      const members = scramble ? teamOf(g.round, p.id)?.members.join(', ') : undefined;
      groupOf.set(`${g.room}:${p.id}`, members || g.label);
    }
  }

  const skins = computeSkins(field);
  const skinsBy = new Map(skins.standings.map((s) => [s.playerId, s.value]));

  const rows: EventRow[] = field.players.map((p) => {
    let thru = 0;
    let gross = 0;
    let toPar = 0;
    for (const h of field.holes) {
      const raw = field.scores[h.number]?.[p.id];
      if (raw == null) continue;
      thru += 1;
      gross += raw;
      toPar += (holeScore(field, p.id, h, useNet, 'strokePlay') as number) - h.par;
    }
    return {
      id: p.id,
      name: p.name,
      group: groupOf.get(p.id) ?? '',
      thru,
      gross,
      toPar,
      pos: '',
      skins: skinsBy.get(p.id) ?? 0,
      lowPay: 0,
      skinsPay: 0,
      net: 0,
    };
  });

  // Leader first: lowest against par, then whoever has played more holes to
  // get there. Anyone yet to score a hole goes to the bottom, unranked.
  rows.sort(
    (a, b) =>
      Number(b.thru > 0) - Number(a.thru > 0) ||
      a.toPar - b.toPar ||
      b.thru - a.thru ||
      a.name.localeCompare(b.name)
  );

  const players = rows.length;
  const places = payoutPlaces(players);
  const lowPotCents = Math.round((info.pots.low ?? 0) * 100) * players;
  const skinsPotCents = Math.round((info.pots.skins ?? 0) * 100) * players;
  const placeCents = splitCents(lowPotCents, places);

  // Positions, and the low pot. Players level against par share the places
  // they cover between them: two tied for first split first and second money.
  const ranked = rows.filter((r) => r.thru > 0);
  for (let i = 0; i < ranked.length; ) {
    let j = i;
    while (j < ranked.length && ranked[j].toPar === ranked[i].toPar) j += 1;
    const tied = j - i;
    const pos = `${tied > 1 ? 'T' : ''}${i + 1}`;
    const pool = placeCents.slice(i, j).reduce((a, b) => a + b, 0);
    const each = splitCents(pool, Array.from({ length: tied }, () => 1));
    for (let k = i; k < j; k += 1) {
      ranked[k].pos = pos;
      ranked[k].lowPay = each[k - i] / 100;
    }
    i = j;
  }

  const skinsWon = rows.reduce((n, r) => n + r.skins, 0);
  const skinCents = splitCents(skinsPotCents, rows.map((r) => r.skins));
  // Only charge a pot's buy-in when that pot actually has a payout to distribute,
  // so net totals stay zero-sum (e.g. if every hole ties and 0 skins are won,
  // skins buy-ins return rather than vanishing into negative net figures).
  const activeLowBuyIn = ranked.length > 0 ? (info.pots.low ?? 0) : 0;
  const activeSkinsBuyIn = skinsWon > 0 ? (info.pots.skins ?? 0) : 0;
  const buyIn = activeLowBuyIn + activeSkinsBuyIn;
  rows.forEach((r, i) => {
    r.skinsPay = skinCents[i] / 100;
    r.net = Math.round((r.lowPay + r.skinsPay - buyIn) * 100) / 100;
  });

  return {
    rows,
    players,
    holes: info.holes.length,
    net: useNet,
    scramble,
    final: field.status === 'finished',
    lowPot: lowPotCents / 100,
    skinsPot: skinsPotCents / 100,
    places,
    skinsWon,
    skinsStatus: skins.status,
  };
}

/** What a group is called on the board when it was not given a name. */
export function groupLabel(round: Round): string {
  if (isScramble(round)) {
    const names = round.players.map((p) => p.name.trim()).filter(Boolean);
    if (names.length === 1) return names[0];
    if (names.length > 1) return names.join(' / ');
    return 'Team';
  }
  const first = round.players[0]?.name.trim();
  return first ? `${first}’s group` : 'Group';
}

/** How far a group has got: "thru 7", "finished", or "not started". */
export function groupProgress(round: Round | null, holes: Hole[]): string {
  if (!round) return 'live link ended';
  if (round.status === 'finished') return 'finished';
  const done = holes.filter((h) =>
    round.players.every((p) => round.scores?.[h.number]?.[p.id] != null)
  ).length;
  return done === 0 ? 'not started' : `thru ${done}`;
}

/** The board as plain text, for the group chat. */
export function eventSummary(info: EventInfo, board: EventBoard): string {
  const lines = [`${info.name}${info.course ? ` — ${info.course}` : ''}`];
  const meta = board.scramble
    ? ['Scramble', count(board.players, 'team'), board.final ? 'Final' : 'In play']
    : [count(board.players, 'player'), count(info.groups.length, 'group'), board.final ? 'Final' : 'In play'];
  lines.push(meta.join(' · '));
  lines.push('');
  lines.push(board.net ? 'Leaderboard (net)' : 'Leaderboard');
  for (const r of board.rows.filter((x) => x.thru > 0).slice(0, 10)) {
    const thru = r.thru === board.holes ? `${r.gross}` : `thru ${r.thru}`;
    const pay = r.lowPay > 0 ? ` · ${formatMoney(r.lowPay)}` : '';
    lines.push(`  ${r.pos} ${r.name} ${formatToPar(r.toPar)} (${thru})${pay}`);
  }
  const winners = board.rows.filter((r) => r.skins > 0).sort((a, b) => b.skins - a.skins);
  if (winners.length > 0) {
    lines.push('');
    lines.push(board.skinsPot > 0 ? `Skins — ${formatMoney(board.skinsPot)} pot` : 'Skins');
    for (const r of winners) {
      const pay = r.skinsPay > 0 ? ` · ${formatMoney(r.skinsPay)}` : '';
      lines.push(`  ${r.name} — ${count(r.skins, 'skin')}${pay}`);
    }
  }
  lines.push('');
  lines.push('via Trunk · trunk.golf');
  return lines.join('\n');
}
