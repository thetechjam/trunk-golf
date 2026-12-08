import type { Round, RoundTrip, TripCup } from './types';
import {
  computeSettlement,
  formatMoney,
  formatSignedMoney,
  isCashRound,
  isPaid,
  settleBalances,
  settlesUp,
  type Transaction,
} from './games/settlement';
import { computeSkins } from './games/skins';
import { matchSegmentSides, resolveSides } from './games/matchPlay';
import { nassauTeams } from './games/nassau';
import { formatToPar } from './stats';
import { nameKey } from './people';
import { daysSince } from './roundDate';
import { isScramble } from './games/scramble';

/**
 * Trips: several rounds that settle their money once, at the end.
 *
 * A buddies trip is four rounds in three days, and settling each one on the
 * eighteenth green is twelve payments where the trip needed three — Sam pays
 * Alex on Friday and Alex pays Sam on Saturday. Here the rounds keep their own
 * settlements and the trip adds them up and settles the sum.
 *
 * A trip is not stored anywhere: it is the rounds whose `trip.id` matches.
 * Players are matched across rounds by name, as Stats matches them, because a
 * `Player.id` belongs to one round.
 */

export interface Trip extends RoundTrip {
  /** Newest first: by date, then by last touched. */
  rounds: Round[];
  /** First and last dates played, yyyy-mm-dd. */
  first: string;
  last: string;
  /** When any of its rounds was last changed. */
  touched: number;
}

const norm = nameKey;
const newestFirst = (a: Round, b: Round) =>
  a.date > b.date ? -1 : a.date < b.date ? 1 : b.updatedAt - a.updatedAt;

function buildTrip(id: string, list: Round[]): Trip {
  const sorted = [...list].sort(newestFirst);
  // The name on the most recently touched round wins: that is the one a
  // rename last wrote, should a copy from before it arrive by link.
  let named = list[0];
  let touched = list[0].updatedAt;
  for (let i = 1; i < list.length; i++) {
    if (list[i].updatedAt > touched) {
      touched = list[i].updatedAt;
      named = list[i];
    }
  }
  return {
    id,
    name: named.trip!.name,
    ...(named.trip?.paid?.length ? { paid: named.trip.paid } : {}),
    ...(named.trip?.cup ? { cup: named.trip.cup } : {}),
    rounds: sorted,
    first: sorted[sorted.length - 1].date,
    last: sorted[0].date,
    touched,
  };
}

/** Every trip on the phone, the one played most recently first. */
export function listTrips(rounds: Round[]): Trip[] {
  const byId = new Map<string, Round[]>();
  for (const r of rounds) {
    if (!r.trip?.id) continue;
    const list = byId.get(r.trip.id);
    if (list) list.push(r);
    else byId.set(r.trip.id, [r]);
  }
  return [...byId.entries()]
    .map(([id, list]) => buildTrip(id, list))
    .sort((a, b) => (a.last > b.last ? -1 : a.last < b.last ? 1 : b.touched - a.touched));
}

export function findTrip(rounds: Round[], id: string): Trip | null {
  const matching = rounds.filter((r) => r.trip?.id === id);
  return matching.length ? buildTrip(id, matching) : null;
}

/** "Apr 1–3", "Apr 30 – May 2", or one day; the year only when it is not this one. */
export function tripDates(first: string, last: string, now: Date = new Date()): string {
  const d = (s: string) => {
    const [y, m, day] = s.split('-').map(Number);
    return new Date(y, m - 1, day);
  };
  const a = d(first);
  const b = d(last);
  const year = b.getFullYear() !== now.getFullYear() ? `, ${b.getFullYear()}` : '';
  const md = (x: Date) => x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (first === last) return md(a) + year;
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear())
    return `${md(a)}–${b.getDate()}${year}`;
  return `${md(a)} – ${md(b)}${year}`;
}

/** How long after its last round a trip still counts as the one being played. */
export const ACTIVE_TRIP_DAYS = 4;

/**
 * The trip being played now, if there is one: the latest trip with a round
 * touched in the last few days. A trip is a long weekend, and the gap between
 * its rounds is a night or two — four days covers a rest day without keeping
 * last month's trip on Home.
 */
export function activeTrip(rounds: Round[], now: number = Date.now()): Trip | null {
  // By the date its last round was played, not by when a round was last
  // written: renaming June's trip in October, or merging a name that
  // appears in it, used to put it back on Home and start the next round on
  // it.
  const today = new Date(now);
  const summary = new Map<string, { last: string; touched: number }>();
  for (const r of rounds) {
    const id = r.trip?.id;
    if (!id) continue;
    const cur = summary.get(id);
    if (!cur) {
      summary.set(id, { last: r.date, touched: r.updatedAt });
    } else {
      if (r.date > cur.last) cur.last = r.date;
      if (r.updatedAt > cur.touched) cur.touched = r.updatedAt;
    }
  }
  let bestId: string | null = null;
  let bestLast = '';
  let bestTouched = -Infinity;
  for (const [id, info] of summary) {
    const days = daysSince(info.last, today);
    if (days === null || days < 0 || days >= ACTIVE_TRIP_DAYS) continue;
    if (
      bestId === null ||
      info.last > bestLast ||
      (info.last === bestLast && info.touched > bestTouched)
    ) {
      bestId = id;
      bestLast = info.last;
      bestTouched = info.touched;
    }
  }
  return bestId ? findTrip(rounds, bestId) : null;
}

export interface TripPlayer {
  name: string;
  /** Net across the trip: dollars in the cash ledger, drinks in `drinks`. */
  total: number;
  /** Net in each round they played that had a stake on it, by round id. */
  byRound: Record<string, number>;
}

/** Drinks owed across the trip, kept apart from the money. */
export interface TripDrinks {
  /** Most drinks owed to them first. */
  players: TripPlayer[];
  /** Fewest handovers for the summed drinks. */
  transactions: Transaction[];
  /** Rounds played for drinks that had a stake on them. */
  rounds: number;
}

export interface TripLedger {
  /** Biggest winner first. Cash rounds only. */
  players: TripPlayer[];
  /** The trip settled as one: fewest payments for the summed balances. */
  transactions: Transaction[];
  /** Cash rounds that had a stake on them, so moved money. */
  moneyRounds: number;
  /** Rounds still being played, whatever they are played for. */
  unfinished: number;
  /**
   * Cash rounds still being played: the ones that can still move the money,
   * so the ones that decide whether "2 unpaid" is the last word yet. A points
   * or drinks round in play used to hide the cash rounds' unpaid tag.
   */
  unfinishedCash: number;
  /**
   * The drinks rounds, added up on their own. A drink is not a dollar: summed
   * into the money they made "Bo pays Al $12" out of $10 and two drinks.
   */
  drinks: TripDrinks;
}

/**
 * The trip's money, added up by player, and its drinks, added up apart.
 *
 * Summed in whole cents: each round's figures are already rounded to the cent,
 * and adding dollars in floating point would leave the totals a fraction off
 * zero — enough for the settlement to invent a one-cent payment. Drinks are
 * summed the same way, in hundredths of a drink.
 */
export function tripLedger(rounds: Round[]): TripLedger {
  type Row = { total: number; byRound: Record<string, number> };
  const cash = new Map<string, Row>();
  const drinks = new Map<string, Row>();
  // One name per player for both ledgers: the one they were last entered
  // under, in any round that counts here.
  const names = new Map<string, string>();
  let moneyRounds = 0;
  let drinksRounds = 0;
  // Oldest first, so the name a player was last entered under is the one shown.
  for (const r of [...rounds].sort((a, b) => -newestFirst(a, b))) {
    // League nights settle on points; a scramble's money is between teams,
    // and a team is not somebody the trip can send a bill to.
    if (r.options.league || isScramble(r)) continue;
    // A round played for points is a tally, not money: its points added in
    // as dollars made payments nobody owes. It still counts in `unfinished`.
    if (!settlesUp(r)) continue;
    const s = computeSettlement(r);
    if (!s.active) continue;
    const into = isCashRound(r) ? cash : drinks;
    if (into === cash) moneyRounds += 1;
    else drinksRounds += 1;
    for (const p of r.players) {
      const key = norm(p.name);
      if (!key) continue;
      const row = into.get(key) ?? { total: 0, byRound: {} };
      const c = Math.round((s.totals[p.id] ?? 0) * 100);
      names.set(key, p.name.trim());
      row.total += c;
      row.byRound[r.id] = (row.byRound[r.id] ?? 0) + c / 100;
      into.set(key, row);
    }
  }

  const settle = (rows: Map<string, Row>) => {
    const players = [...rows.entries()]
      .map(([key, p]) => ({ name: names.get(key)!, total: p.total / 100, byRound: p.byRound }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    const balances: Record<string, number> = {};
    for (const p of players) balances[p.name] = p.total;
    return { players, transactions: settleBalances(balances) };
  };

  return {
    ...settle(cash),
    moneyRounds,
    unfinished: rounds.filter((r) => r.status !== 'finished').length,
    unfinishedCash: rounds.filter(
      (r) => r.status !== 'finished' && !r.options.league && !isScramble(r) && isCashRound(r)
    ).length,
    drinks: { ...settle(drinks), rounds: drinksRounds },
  };
}

/**
 * Everything a round stores about its trip: id, name, paid marks and cup.
 * A round joining a trip takes all of it, not just `{ id, name }`: the trip
 * reads its marks and cup from its most recently touched round (`listTrips`),
 * which a new round is.
 */
export function tripMeta(trip: RoundTrip): RoundTrip {
  const next: RoundTrip = { id: trip.id, name: trip.name.trim() };
  if (trip.paid?.length) next.paid = trip.paid;
  if (trip.cup) next.cup = trip.cup;
  return next;
}

/** A round with its trip set, or cleared. */
export const withTrip = (round: Round, trip: RoundTrip | null): Round => {
  const { trip: _old, ...rest } = round;
  if (!trip) return rest;
  return { ...rest, trip: tripMeta(trip) };
};

/** How far either side of a trip's dates a round can be offered for it. */
const NEARBY_DAYS = 7;

/**
 * Rounds that could be put on this trip: ones played within a week of it
 * that are not on another trip. League nights are left out — they settle on
 * points, not money, and belong to the league's season — and so are
 * scrambles, whose players are teams the trip's ledger cannot match by name.
 */
export function tripCandidates(rounds: Round[], trip: Trip): Round[] {
  const ms = (d: string) => Date.parse(`${d}T12:00:00Z`);
  const from = ms(trip.first) - NEARBY_DAYS * 864e5;
  const to = ms(trip.last) + NEARBY_DAYS * 864e5;
  return rounds
    .filter((r) => !r.options.league && !isScramble(r))
    .filter((r) => r.trip?.id === trip.id || (!r.trip && ms(r.date) >= from && ms(r.date) <= to))
    .sort(newestFirst);
}

/**
 * The trip's settle-up as text for the group chat: who is up, who is down,
 * and the payments. Plain text, because that is what every chat app takes.
 * Drinks follow under their own heading, as drinks: never added to the money.
 */
export function tripSettleText(trip: Trip, ledger: TripLedger): string {
  const lines = [`${trip.name} — trip settle-up`];
  const n = trip.rounds.length;
  lines.push(`${n} ${n === 1 ? 'round' : 'rounds'}${ledger.unfinished ? ` (${ledger.unfinished} still being played)` : ''}`);
  const block = (
    { players, transactions }: Pick<TripLedger, 'players' | 'transactions'>,
    mode: 'cash' | 'drinks'
  ) => {
    for (const p of players) {
      lines.push(`${p.name}: ${p.total === 0 ? 'even' : formatMoney(p.total, mode)}`);
    }
    if (transactions.length) {
      lines.push('');
      for (const t of transactions) {
        const done = isPaid(trip.paid, t, mode) ? (mode === 'cash' ? ' ✓ paid' : ' ✓ settled') : '';
        const verb = mode === 'cash' ? 'pays' : 'owes';
        lines.push(`${t.from} ${verb} ${t.to} ${formatMoney(t.amount, mode)}${done}`);
      }
    }
  };
  if (ledger.players.length) {
    lines.push('');
    block(ledger, 'cash');
  }
  if (ledger.drinks.players.length) {
    lines.push('', 'Drinks');
    block(ledger.drinks, 'drinks');
    if (!ledger.drinks.transactions.length) lines.push('', 'Drinks all square');
  }
  lines.push('', 'Scored with Trunk · trunk.golf');
  return lines.join('\n');
}

export interface TripAward {
  id: string;
  title: string;
  line: string;
  detail: string;
  playerNames: string[];
}

/**
 * Weekend-wide superlatives across a multi-round trip, derived purely from the
 * rounds already on it. Returns nothing for single-round trips (whose Results
 * screen already carries round awards).
 */
export function computeTripAwards(trip: Trip, ledger: TripLedger): TripAward[] {
  if (trip.rounds.length < 2) return [];
  const awards: TripAward[] = [];

  // 1. Trip MVP — biggest net money winner across the trip (unambiguous leader).
  if (ledger.players.length >= 2 && ledger.players[0].total > 0) {
    const top = ledger.players[0];
    const tied = ledger.players.filter((p) => p.total === top.total);
    if (tied.length === 1) {
      awards.push({
        id: 'trip-mvp',
        title: 'Trip MVP',
        line: `${top.name} led the weekend`,
        detail: `${formatSignedMoney(top.total)} over ${ledger.moneyRounds} ${ledger.moneyRounds === 1 ? 'round' : 'rounds'}`,
        playerNames: [top.name],
      });
    }
  }

  // 2. Biggest Haul — single best money round on the trip.
  let bestHaul: { name: string; net: number; course: string } | null = null;
  for (const p of ledger.players) {
    for (const [roundId, net] of Object.entries(p.byRound)) {
      if (net <= 0) continue;
      if (!bestHaul || net > bestHaul.net) {
        const r = trip.rounds.find((x) => x.id === roundId);
        bestHaul = { name: p.name, net, course: r?.course?.trim() || 'one round' };
      }
    }
  }
  if (bestHaul && ledger.moneyRounds >= 2) {
    awards.push({
      id: 'trip-haul',
      title: 'Biggest Haul',
      line: `${bestHaul.name} owned ${bestHaul.course}`,
      detail: `${formatSignedMoney(bestHaul.net)} in one round`,
      playerNames: [bestHaul.name],
    });
  }

  // 3. Skins Boss — most total skins across all trip rounds playing Skins.
  const skinsByKey = new Map<string, { name: string; skins: number }>();
  for (const r of trip.rounds) {
    if (!r.games.includes('skins') || r.options.league || isScramble(r)) continue;
    for (const s of computeSkins(r).standings) {
      if (!s.playerId || s.value <= 0) continue;
      const p = r.players.find((x) => x.id === s.playerId);
      const clean = p?.name.trim();
      if (!clean) continue;
      const k = norm(clean);
      const cur = skinsByKey.get(k) ?? { name: clean, skins: 0 };
      cur.skins += s.value;
      skinsByKey.set(k, cur);
    }
  }
  const skinLeaders = [...skinsByKey.values()].sort((a, b) => b.skins - a.skins);
  if (skinLeaders.length > 0 && skinLeaders[0].skins >= 2) {
    const max = skinLeaders[0].skins;
    const winners = skinLeaders.filter((x) => x.skins === max);
    if (winners.length <= 2) {
      const names = winners.map((w) => w.name);
      awards.push({
        id: 'trip-skins',
        title: 'Most Skins',
        line: `${names.join(' & ')} swept the skins`,
        detail: `${max} skins`,
        playerNames: names,
      });
    }
  }

  // 4. Low Card — best single fully scored round vs par across the trip.
  let lowCard: { name: string; toPar: number; gross: number; holes: number; course: string } | null =
    null;
  for (const r of trip.rounds) {
    if (r.options.league || isScramble(r) || r.holes.length === 0) continue;
    for (const p of r.players) {
      const clean = p.name.trim();
      if (!clean) continue;
      let gross = 0;
      let par = 0;
      let scored = 0;
      for (const h of r.holes) {
        const s = r.scores[h.number]?.[p.id];
        if (s == null) break;
        gross += s;
        par += h.par;
        scored += 1;
      }
      if (scored !== r.holes.length) continue;
      const toPar = gross - par;
      if (!lowCard || toPar < lowCard.toPar) {
        lowCard = {
          name: clean,
          toPar,
          gross,
          holes: r.holes.length,
          course: r.course?.trim() || 'the trip',
        };
      }
    }
  }
  if (lowCard && awards.length < 3) {
    awards.push({
      id: 'trip-low-card',
      title: 'Low Round',
      line: `${lowCard.name} went low at ${lowCard.course}`,
      detail: `${formatToPar(lowCard.toPar)} (${lowCard.gross})`,
      playerNames: [lowCard.name],
    });
  }

  return awards.slice(0, 3);
}

/** Unique player names appearing across a trip's rounds (preserving latest spelling). */
export function tripPlayerNames(trip: Trip): string[] {
  const seen = new Map<string, string>();
  const oldestFirst = [...trip.rounds].sort((a, b) => -newestFirst(a, b));
  for (const r of oldestFirst) {
    if (isScramble(r)) continue;
    for (const p of r.players) {
      const clean = p.name.trim();
      const k = norm(clean);
      if (k) seen.set(k, clean);
    }
  }
  return [...seen.values()];
}

/** Creates a default Ryder Cup configuration splitting the trip's players across two teams. */
export function createDefaultTripCup(trip: Trip): TripCup {
  const names = tripPlayerNames(trip);
  const rosters: Record<string, 'A' | 'B'> = {};
  names.forEach((n, i) => {
    rosters[norm(n)] = i % 2 === 0 ? 'A' : 'B';
  });
  return {
    teamA: 'Team Pine',
    teamB: 'Team Gold',
    rosters,
    points: {},
  };
}

export interface TripCupRoundScore {
  roundId: string;
  a: number;
  b: number;
  source: 'manual' | 'auto' | 'unset';
}

export interface TripCupStanding {
  teamA: string;
  teamB: string;
  totalA: number;
  totalB: number;
  status: string;
  byRound: TripCupRoundScore[];
}

/** Formats Ryder Cup points with crisp half-point glyph: 2.5 -> "2½", 0.5 -> "½". */
export function formatCupPoints(n: number): string {
  const whole = Math.floor(n);
  const half = Math.abs(n - whole - 0.5) < 1e-6;
  if (half) return whole === 0 ? '½' : `${whole}½`;
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);
}

/**
 * Auto-derives 1 cup point (or 0.5 / 0.5 for a halve) when a round plays
 * Match Play or Nassau between pure Team A and Team B sides.
 */
function autoRoundCupPoints(round: Round, cup: TripCup): { a: number; b: number } | null {
  const sideTeam = (ids: string[]): 'A' | 'B' | null => {
    const teams = new Set(
      ids
        .map((id) => round.players.find((p) => p.id === id)?.name ?? '')
        .map((name) => cup.rosters[norm(name)])
        .filter((t): t is 'A' | 'B' => t === 'A' || t === 'B')
    );
    return teams.size === 1 ? [...teams][0] : null;
  };

  for (const game of ['matchPlay', 'nassau'] as const) {
    if (!round.games.includes(game)) continue;
    const { a, b } = game === 'nassau' ? nassauTeams(round) : resolveSides(round, round.options.matchPlay);
    const tA = sideTeam(a.ids);
    const tB = sideTeam(b.ids);
    if (!tA || !tB || tA === tB) continue;

    const res = matchSegmentSides(round, round.holes, a, b, game);
    if (res.holesPlayed === 0) continue;
    if (res.winner === 'A') return tA === 'A' ? { a: 1, b: 0 } : { a: 0, b: 1 };
    if (res.winner === 'B') return tB === 'A' ? { a: 1, b: 0 } : { a: 0, b: 1 };
    if (res.holesPlayed === res.totalHoles && res.margin === 0) return { a: 0.5, b: 0.5 };
  }
  return null;
}

/** Computes cumulative Ryder Cup standings across all rounds on a trip. */
export function computeTripCup(trip: Trip): TripCupStanding | null {
  const cup = trip.cup;
  if (!cup) return null;

  let totalA = 0;
  let totalB = 0;
  const byRound: TripCupRoundScore[] = [];

  for (const r of trip.rounds) {
    const manual = cup.points?.[r.id];
    if (manual && (manual.a > 0 || manual.b > 0)) {
      totalA += manual.a;
      totalB += manual.b;
      byRound.push({ roundId: r.id, a: manual.a, b: manual.b, source: 'manual' });
      continue;
    }
    const auto = autoRoundCupPoints(r, cup);
    if (auto) {
      totalA += auto.a;
      totalB += auto.b;
      byRound.push({ roundId: r.id, a: auto.a, b: auto.b, source: 'auto' });
      continue;
    }
    byRound.push({ roundId: r.id, a: 0, b: 0, source: 'unset' });
  }

  let status: string;
  if (totalA === 0 && totalB === 0) {
    status = 'No cup points awarded yet';
  } else if (totalA === totalB) {
    status = `All square at ${formatCupPoints(totalA)}`;
  } else if (totalA > totalB) {
    status = `${cup.teamA} leads ${formatCupPoints(totalA)}–${formatCupPoints(totalB)}`;
  } else {
    status = `${cup.teamB} leads ${formatCupPoints(totalB)}–${formatCupPoints(totalA)}`;
  }

  return {
    teamA: cup.teamA,
    teamB: cup.teamB,
    totalA,
    totalB,
    status,
    byRound,
  };
}
