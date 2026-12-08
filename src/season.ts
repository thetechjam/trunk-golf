import type { Round } from './types';
import { computeSettlement, isCashRound } from './games/settlement';
import { filterByYear, roundYears } from './history';
import { nameKey } from './people';
import { isScramble } from './games/scramble';

/**
 * "This season" on the Stats screen: the year's money, by player and between
 * the regular crew.
 *
 * A season is a calendar year — the same years the segment row above offers,
 * and the same season a league runs on. Nothing is stored; it is read from the
 * rounds `Stats` already counts.
 *
 * League nights and scrambles are not in it. A league night settles on points,
 * and a scramble's players are teams nobody can be matched to by name — the
 * same two exclusions the trip ledger makes, for the same reasons. Its money
 * is the ledger's cash side only: rounds played for drinks or points are not
 * dollars, the same rule `computeStats` keeps for each player's money.
 */

export interface SeasonPlayer {
  name: string;
  key: string;
  /** Rounds played this year (scored in, not merely listed). */
  rounds: number;
  /** Rounds this year that had money on them. */
  moneyRounds: number;
  /** Net dollars over those rounds; `null` when there were none. */
  money: number | null;
}

export interface SeasonPair {
  /** The pair, leader first. */
  a: string;
  b: string;
  /** Money rounds both played. */
  shared: number;
  /** Of those, how many each finished ahead in, and how many were level. */
  aWins: number;
  bWins: number;
  even: number;
  /** Each player's own net over the shared rounds. */
  aNet: number;
  bNet: number;
}

export interface Season {
  year: number;
  /** Regular rounds counted this year. */
  rounds: number;
  /** Of those, the ones with a stake on them. */
  moneyRounds: number;
  /**
   * League nights counted for stats this year but left out of the season, so
   * the card can say why its round counts are lower than the player cards'.
   */
  leagueNights: number;
  /** Biggest net first. */
  players: SeasonPlayer[];
  /** Most shared rounds first. */
  pairs: SeasonPair[];
}

/** The most players the head-to-head covers: a four-ball's worth of pairs. */
const CREW = 4;

const regular = (r: Round) => !r.options.league && !isScramble(r);

/**
 * The year to show: the one picked on the segment row, or with "All" the
 * latest year with a regular round played for money — so a January league
 * night, or a friendly with nothing on it, does not hide last year's season
 * before this year's first money round. Without one, the latest year
 * anything was played in (the card then has nothing to show). `null` when
 * there are no rounds.
 */
export function seasonYear(counted: Round[], pick: number | 'all'): number | null {
  if (pick !== 'all') return pick;
  const years = roundYears(counted);
  const withMoney = years.find((y) =>
    filterByYear(counted, y).some((r) => regular(r) && isCashRound(r) && computeSettlement(r).active)
  );
  return withMoney ?? years[0] ?? null;
}

/**
 * The season's figures. `counted` is the Stats screen's population — rounds
 * that count for stats, newest first.
 */
export function computeSeason(counted: Round[], year: number): Season {
  const inYear = filterByYear(counted, year);
  const rounds = inYear.filter(regular);
  const leagueNights = inYear.filter((r) => !!r.options.league).length;

  // Sort newest-first so the most recent spelling wins cleanly even if a caller
  // did not pre-sort `counted`.
  const ordered = [...rounds].sort((a, b) =>
    a.date > b.date ? -1 : a.date < b.date ? 1 : b.updatedAt - a.updatedAt
  );

  // Single pass over regular rounds: track played rounds, money rounds, and
  // whole-cent per-round nets without calling computeStats or tripLedger.
  const acc = new Map<
    string,
    {
      name: string;
      key: string;
      rounds: number;
      moneyRounds: number;
      totalCents: number;
      byRound: Map<string, number>;
    }
  >();
  let moneyRounds = 0;

  for (const r of ordered) {
    const s = computeSettlement(r);
    const cashActive = s.active && isCashRound(r);
    if (cashActive) moneyRounds += 1;

    for (const p of r.players) {
      const clean = p.name.trim();
      if (!clean) continue;
      if (!r.holes.some((h) => r.scores[h.number]?.[p.id] != null)) continue;
      const key = nameKey(clean);
      if (!key) continue;

      let row = acc.get(key);
      if (!row) {
        row = { name: clean, key, rounds: 0, moneyRounds: 0, totalCents: 0, byRound: new Map() };
        acc.set(key, row);
      }
      row.rounds += 1;
      if (cashActive) {
        row.moneyRounds += 1;
        const c = Math.round((s.totals[p.id] ?? 0) * 100);
        row.totalCents += c;
        row.byRound.set(r.id, (row.byRound.get(r.id) ?? 0) + c);
      }
    }
  }

  const players: SeasonPlayer[] = [...acc.values()]
    .map((p) => ({
      name: p.name,
      key: p.key,
      rounds: p.rounds,
      moneyRounds: p.moneyRounds,
      money: p.moneyRounds > 0 ? p.totalCents / 100 : null,
    }))
    .sort(
      (a, b) =>
        (b.money ?? -Infinity) - (a.money ?? -Infinity) || a.name.localeCompare(b.name)
    );

  // The regular crew: whoever played for money most this year.
  const crew = players
    .filter((p) => p.moneyRounds > 0)
    .sort(
      (a, b) =>
        b.moneyRounds - a.moneyRounds || b.rounds - a.rounds || a.name.localeCompare(b.name)
    )
    .slice(0, CREW);

  const pairs: SeasonPair[] = [];
  for (let i = 0; i < crew.length; i++) {
    for (let j = i + 1; j < crew.length; j++) {
      let [x, y] = [crew[i], crew[j]];
      const xMoney = acc.get(x.key)?.byRound ?? new Map<string, number>();
      const yMoney = acc.get(y.key)?.byRound ?? new Map<string, number>();
      let sharedCount = 0;
      let xWins = 0;
      let yWins = 0;
      let xNet = 0;
      let yNet = 0;
      for (const [id, cx] of xMoney) {
        const cy = yMoney.get(id);
        if (cy === undefined) continue;
        sharedCount += 1;
        xNet += cx;
        yNet += cy;
        if (cx > cy) xWins += 1;
        else if (cy > cx) yWins += 1;
      }
      if (sharedCount === 0) continue;
      // Leader first: more rounds won, then more money in them, then by name.
      const swap =
        yWins > xWins ||
        (yWins === xWins && (yNet > xNet || (yNet === xNet && y.name.localeCompare(x.name) < 0)));
      if (swap) {
        [x, y] = [y, x];
        [xWins, yWins] = [yWins, xWins];
        [xNet, yNet] = [yNet, xNet];
      }
      pairs.push({
        a: x.name,
        b: y.name,
        shared: sharedCount,
        aWins: xWins,
        bWins: yWins,
        even: sharedCount - xWins - yWins,
        aNet: xNet / 100,
        bNet: yNet / 100,
      });
    }
  }
  pairs.sort((p, q) => q.shared - p.shared || p.a.localeCompare(q.a) || p.b.localeCompare(q.b));

  return { year, rounds: ordered.length, moneyRounds, leagueNights, players, pairs };
}
