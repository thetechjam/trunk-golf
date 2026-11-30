import type { GameType, Player } from '../types';

export interface GameRecommendation {
  /** Short badge describing the spread/group size (e.g. "14-stroke spread"). */
  headline: string;
  /** Plain-English one-liner explaining why these games fit. */
  reason: string;
  /** Games applied on tap. */
  games: GameType[];
}

const playerHandicap = (p: Player): number | null => {
  if (typeof p.handicap === 'number' && Number.isFinite(p.handicap)) return p.handicap;
  if (typeof p.index === 'number' && Number.isFinite(p.index)) return p.index;
  return null;
};

/**
 * Recommends formats that keep a mixed-skill group competitive based on the
 * handicap spread and group size. Returns null when fewer than two players have
 * a handicap/index entered, when the spread is tight (< 6 strokes), or when the
 * recommended set is already selected.
 */
export function recommendGamesForSpread(
  players: readonly Player[],
  currentGames: readonly GameType[] = []
): GameRecommendation | null {
  const hcps = players.map(playerHandicap).filter((v): v is number => v !== null);
  if (hcps.length < 2) return null;

  const spread = Math.round((Math.max(...hcps) - Math.min(...hcps)) * 10) / 10;
  if (spread < 6) return null;

  const spreadLabel = Number.isInteger(spread) ? String(spread) : spread.toFixed(1);
  let rec: GameRecommendation;

  if (spread >= 10) {
    rec = {
      headline: `${spreadLabel}-stroke spread`,
      reason:
        'Bingo Bango Bongo + Stableford keep every hole live without one blow-up deciding the round.',
      games: ['bbb', 'stableford'],
    };
  } else if (players.length === 4) {
    rec = {
      headline: `${spreadLabel}-stroke spread · 4 players`,
      reason:
        'Sixes (6-6-6) + Skins rotate partners every six holes so nobody carries the day alone.',
      games: ['sixes', 'skins'],
    };
  } else if (players.length === 3) {
    rec = {
      headline: `${spreadLabel}-stroke spread · 3 players`,
      reason:
        'Nine Point (5-3-1) + Skins give every player a way onto the board on every hole.',
      games: ['nines', 'skins'],
    };
  } else {
    rec = {
      headline: `${spreadLabel}-stroke spread`,
      reason: 'Quota + Skins let each player chase their own handicap target.',
      games: ['quota', 'skins'],
    };
  }

  const alreadySelected =
    rec.games.length === currentGames.length &&
    rec.games.every((g) => currentGames.includes(g));
  if (alreadySelected) return null;

  return rec;
}
