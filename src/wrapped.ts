import type { Round } from './types';
import { computeStats, countsForStats } from './stats';
import { computeSeason, type SeasonPair } from './season';
import { filterByYear } from './history';
import { isScramble } from './games/scramble';

/** A year needs this many counted rounds before it is worth wrapping up. */
export const WRAPPED_MIN_ROUNDS = 3;

export interface WrappedLine {
  name: string;
  /** The figure the line is about: dollars, skins, or strokes to par. */
  value: number;
}

/**
 * The year in one card: what the group played, and who it was good and bad for.
 *
 * Every figure is one Stats already shows somewhere — this picks the handful
 * worth saying out loud in December. Nothing is stored; it is read from the
 * rounds, like the season.
 */
export interface Wrapped {
  year: number;
  rounds: number;
  holes: number;
  /** Dollars that changed hands over the year. 0 when nothing was played for. */
  moneyMoved: number;
  /** Distinct named courses, and the one played most. */
  courses: number;
  homeCourse: { name: string; rounds: number } | null;
  /** Birdies or better, by everyone. */
  birdies: number;
  /** Biggest net winner and biggest net loser, when money was played for. */
  bank: WrappedLine | null;
  atm: WrappedLine | null;
  /** Most skins won. */
  skins: WrappedLine | null;
  /** Lowest full round against par, with where it was shot. */
  best: (WrappedLine & { course: string }) | null;
  /** The pair who played each other for money most often. */
  rivalry: SeasonPair | null;
}

const wrappedCache = new WeakMap<Round[], Map<number, Wrapped | null>>();

/**
 * The year's figures, or `null` when the year is too thin to make a card of.
 * `rounds` is everything on the phone, newest first.
 */
export function computeWrapped(rounds: Round[], year: number): Wrapped | null {
  let byYear = wrappedCache.get(rounds);
  if (byYear?.has(year)) return byYear.get(year) ?? null;

  const counted = filterByYear(rounds.filter(countsForStats), year);
  if (counted.length < WRAPPED_MIN_ROUNDS) {
    if (!byYear) {
      byYear = new Map();
      wrappedCache.set(rounds, byYear);
    }
    byYear.set(year, null);
    return null;
  }

  const stats = computeStats(counted);
  // League nights and scrambles are left out of the season's money, for the
  // reasons season.ts gives; the round and hole counts above keep them.
  const season = computeSeason(counted, year);

  const byCourse = new Map<string, { name: string; rounds: number }>();
  for (const r of counted) {
    const name = r.course?.trim();
    if (!name || isScramble(r)) continue;
    const key = name.toLowerCase();
    const hit = byCourse.get(key) ?? { name, rounds: 0 };
    hit.rounds += 1;
    byCourse.set(key, hit);
  }
  const home = [...byCourse.values()].sort(
    (a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name)
  )[0];

  const withMoney = season.players.filter((p) => p.money != null);
  const top = withMoney[0];
  const bottom = withMoney[withMoney.length - 1];

  const skins = [...stats.players].sort((a, b) => b.skins - a.skins || a.name.localeCompare(b.name))[0];
  const best = stats.players
    .filter((p) => p.best)
    .sort((a, b) => a.best!.toPar - b.best!.toPar || a.name.localeCompare(b.name))[0];

  const result: Wrapped = {
    year,
    rounds: stats.rounds,
    holes: stats.holes,
    moneyMoved: stats.moneyMoved,
    courses: byCourse.size,
    homeCourse: home && home.rounds > 1 ? home : null,
    birdies: stats.players.reduce((n, p) => n + p.tally.birdies + p.tally.eagles, 0),
    bank: top && (top.money ?? 0) > 0 ? { name: top.name, value: top.money as number } : null,
    atm:
      bottom && bottom !== top && (bottom.money ?? 0) < 0
        ? { name: bottom.name, value: bottom.money as number }
        : null,
    skins: skins && skins.skins > 0 ? { name: skins.name, value: skins.skins } : null,
    best: best?.best
      ? { name: best.name, value: best.best.toPar, course: best.best.course }
      : null,
    rivalry: season.pairs[0] ?? null,
  };
  if (!byYear) {
    byYear = new Map();
    wrappedCache.set(rounds, byYear);
  }
  byYear.set(year, result);
  return result;
}

/**
 * The year Home should offer a Wrapped for today, or `null`.
 *
 * Offered from mid-November, when most seasons are over, to the end of
 * January, for the year just played. Outside that window the card is still on
 * the Stats screen for anyone who goes looking; Home only raises it when it is
 * the season for it.
 */
export function wrappedYearDue(rounds: Round[], now: Date = new Date()): number | null {
  const month = now.getMonth();
  const year =
    month === 0
      ? now.getFullYear() - 1
      : month === 11 || (month === 10 && now.getDate() >= 15)
        ? now.getFullYear()
        : null;
  if (year == null) return null;
  return computeWrapped(rounds, year) ? year : null;
}
