import type { Round } from '../types';
import { leagueMaxScoreFor, holesFinishedByAll, pickedUp } from './league';
import { netDoubleBogey } from './handicap';
import { nameKey } from '../people';

/**
 * The league's own handicap system, from the 2025 rule sheet:
 *
 *   "an 'over par average of your most recent 5 matches' at 90% … (6 x .90 =
 *   5.4 and we round to the nearest whole number) … Brand new players and
 *   players with less than 3 matches played, will only receive 70% of their
 *   'over par average' until they complete 3 matches. In their 4th match,
 *   they will get 90%."
 *
 * The league director's spreadsheet is the official number. This is here so
 * a sub or a new player can be worked out on the spot, and so a regular's
 * history on this phone can be offered as a hint.
 */

/** How many recent matches the average is taken over. */
export const LEAGUE_HCP_MATCHES = 5;
/** Matches a player needs before the full allowance applies. */
export const LEAGUE_FULL_ALLOWANCE_AFTER = 3;

/** 70% until a player has completed 3 matches; 90% from their 4th. */
export const leagueAllowance = (matchesPlayed: number): number =>
  matchesPlayed < LEAGUE_FULL_ALLOWANCE_AFTER ? 0.7 : 0.9;

/** The handicap an over-par average plays to, rounded to the nearest whole. */
export function leagueHandicap(avgOverPar: number, matchesPlayed: number): number {
  // + 0 turns a -0 from rounding a small negative into a plain 0.
  return Math.round(avgOverPar * leagueAllowance(matchesPlayed)) + 0;
}

export interface LeagueHistory {
  /** League nights this player finished on this phone. */
  matches: number;
  /** Over par in each of the most recent (up to 5), newest first. */
  recent: number[];
  /** Mean of `recent`. */
  average: number;
  /** What that plays to under the allowance their match count earns. */
  handicap: number;
}

/**
 * Computes league records for all players (or a filtered set of normalized
 * name keys) in a single pass over `rounds`.
 */
export function leagueHistories(
  rounds: Round[],
  onlyKeys?: ReadonlySet<string>
): Map<string, LeagueHistory> {
  const nightsByKey = new Map<string, { date: string; at: number; overPar: number }[]>();

  for (const r of rounds) {
    if (!r.options.league) continue;
    const maxScore = leagueMaxScoreFor(r);
    const seen = new Set<string>();
    for (const p of r.players) {
      const k = nameKey(p.name);
      if (!k || seen.has(k)) continue;
      if (onlyKeys && !onlyKeys.has(k)) continue;
      seen.add(k);

      let overPar = 0;
      let complete = true;
      for (const h of r.holes) {
        const g = pickedUp(r, h.number, p.id)
          ? (maxScore ?? netDoubleBogey(r, p.id, h))
          : r.scores[h.number]?.[p.id];
        if (g == null) {
          complete = false;
          break;
        }
        overPar += (maxScore == null ? g : Math.min(g, maxScore)) - h.par;
      }
      if (complete) {
        const list = nightsByKey.get(k);
        const entry = { date: r.date, at: r.updatedAt, overPar };
        if (list) list.push(entry);
        else nightsByKey.set(k, [entry]);
      }
    }
  }

  const out = new Map<string, LeagueHistory>();
  for (const [k, nights] of nightsByKey) {
    nights.sort((a, b) => (a.date > b.date ? -1 : a.date < b.date ? 1 : b.at - a.at));
    const recent = nights.slice(0, LEAGUE_HCP_MATCHES).map((n) => n.overPar);
    const average = recent.reduce((s, n) => s + n, 0) / recent.length;
    out.set(k, {
      matches: nights.length,
      recent,
      average,
      handicap: leagueHandicap(average, nights.length),
    });
  }
  return out;
}

/**
 * A player's league record on this phone, matched by name, or null when
 * there is none. Only nights they finished every hole of count — a card with
 * holes missing would average as a good night. A pick-up counts as the
 * league maximum of 9, the number the card holds for it.
 */
export function leagueHistory(rounds: Round[], name: string): LeagueHistory | null {
  const key = nameKey(name);
  if (!key) return null;
  return leagueHistories(rounds, new Set([key])).get(key) ?? null;
}

export interface NightHandicap {
  /** Over par on the night, scaled to the full nine if play was called early. */
  overPar: number;
  /** What that plays to at the new-player allowance. */
  handicap: number;
}

/**
 * A brand-new player's handicap from this night's own score: 70% of their
 * over par, per the new-player rule, since this night is their whole average.
 * Null until they have finished — every hole, or every hole the group played
 * if the match was called for darkness, in which case the figure is scaled up
 * to the full round so a five-hole night is not a five-hole handicap.
 */
export function handicapFromNight(round: Round, playerId: string): NightHandicap | null {
  const cfg = round.options.league;
  if (!cfg) return null;
  const holes = cfg.ended ? holesFinishedByAll(round) : round.holes;
  if (!holes.length) return null;
  let overPar = 0;
  const maxScore = leagueMaxScoreFor(round);
  for (const h of holes) {
    const g = pickedUp(round, h.number, playerId)
      ? (maxScore ?? netDoubleBogey(round, playerId, h))
      : round.scores[h.number]?.[playerId];
    if (g == null) return null;
    overPar += (maxScore == null ? g : Math.min(g, maxScore)) - h.par;
  }
  const scaled = Math.round(((overPar * round.holes.length) / holes.length) * 10) / 10;
  return { overPar: scaled, handicap: leagueHandicap(scaled, 0) };
}
