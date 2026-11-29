import type { GameType, Player, Round, TeamSetup } from '../types';
import { gameMeta } from './index';
import { netByDefault, roundRated } from './handicap';
import { isScramble } from './scramble';
import { wolfForHole } from './wolf';

/** playerId -> new handicap (or Index, on a rated round), or undefined to clear it. */
export type HandicapEdits = Record<string, number | undefined>;

/**
 * Which number the sheet edits for this round. On a course with a slope and
 * rating the strokes come from the Index, so that is the number to change —
 * a typed stroke count is ignored while a valid Index exists, and editing it
 * would have done nothing.
 */
export const editsIndex = (round: Round): boolean => !round.options.league && roundRated(round);

const MAX_HANDICAP = 54;
/** A plus handicap, as a negative number: +10 is the best the system issues. */
const MIN_HANDICAP = -10;

const clamp = (v: number): number =>
  Math.min(Math.max(MIN_HANDICAP, Math.round(v)), MAX_HANDICAP);

/** The Handicap Index range the system issues, same as courseHandicap's. */
const MAX_INDEX = 54;
const MIN_INDEX = -10;
const clampIndex = (v: number): number =>
  Math.min(Math.max(MIN_INDEX, Math.round(v * 10) / 10), MAX_INDEX);

const merged = (round: Round, edits: HandicapEdits) => {
  const index = editsIndex(round);
  return round.players.map((p) => {
    if (!(p.id in edits)) return p;
    const v = edits[p.id];
    const blank = v == null || Number.isNaN(v);
    if (index) return { ...p, index: blank ? undefined : clampIndex(v) };
    return { ...p, handicap: blank ? undefined : clamp(v) };
  });
};

/** Returns an error message, or null when the edits are valid to save. */
export function validateHandicaps(round: Round, edits: HandicapEdits): string | null {
  if (!round.options.league) return null;
  // League scoring is net off these values in all three matches — a blank must
  // not silently become scratch (same rule LeagueSetup enforces at creation).
  // A first-night player may stay blank: tonight's score is what sets it.
  const firstNight = round.options.league.firstNight ?? [];
  const ok = merged(round, edits).every((p) => p.handicap != null || firstNight.includes(p.id));
  return ok ? null : 'Enter a handicap for every player — league scoring needs it.';
}

/**
 * Applies handicap edits and recomputes `useNet` with Setup's rule, so adding a
 * handicap to a round that started gross actually switches on net scoring
 * instead of writing a value nothing reads.
 */
export function applyHandicaps(round: Round, edits: HandicapEdits): Round {
  const players = merged(round, edits);
  // League rounds carry useNet: false by construction and score net through
  // computeLeague regardless. Recomputing it here would switch on stroke dots
  // they have never shown — a behavior change this has no mandate to make.
  const useNet = round.options.league
    ? round.options.useNet
    : netByDefault(players, roundRated(round));
  return { ...round, players, options: { ...round.options, useNet } };
}

/**
 * Settles a first-night league player's handicap: writes it onto the player
 * and takes them off the first-night list, which turns the board's results
 * from provisional into scored.
 */
export function setFirstNightHandicap(round: Round, playerId: string, handicap: number): Round {
  const league = round.options.league;
  if (!league) return round;
  const firstNight = (league.firstNight ?? []).filter((id) => id !== playerId);
  const nextLeague = { ...league };
  if (firstNight.length) nextLeague.firstNight = firstNight;
  else delete nextLeague.firstNight;
  return {
    ...round,
    players: round.players.map((p) => (p.id === playerId ? { ...p, handicap } : p)),
    options: { ...round.options, league: nextLeague },
  };
}

/** Optional team assignments supplied when switching team games on mid-round. */
export interface GameTeamEdits {
  nassau?: TeamSetup;
  matchPlay?: TeamSetup;
  vegas?: TeamSetup;
}

/** Optional game-rule adjustments edited alongside game selection. */
export interface GameOptionEdits {
  netByGame?: Partial<Record<GameType, boolean>>;
  skinsCarry?: boolean;
  skinsParOrBetter?: boolean;
  autoPress?: boolean;
  stablefordMode?: 'standard' | 'modified';
  vegasFlip?: boolean;
}

/**
 * Only regular rounds can switch games mid-round: league rounds carry
 * `games: []` and score through `computeLeague`, and scrambles are fixed
 * team-ball stroke play where `round.players` are teams.
 */
export const canEditGames = (round: Round): boolean =>
  !round.options.league && !isScramble(round);

/** True once any player has a score recorded on any hole. */
export function hasScoredHoles(round: Round): boolean {
  return Object.values(round.scores).some((hole) =>
    Object.values(hole ?? {}).some((score) => score != null)
  );
}

/**
 * Why `game` cannot be toggled in `selected` right now, or null if toggling is
 * allowed. Passing `selected` lets an in-progress edit sheet re-evaluate the
 * last-game guard live as the user toggles tiles.
 */
export function gameLockReason(
  round: Round,
  game: GameType,
  selected: readonly GameType[] = round.games
): string | null {
  if (selected.includes(game)) {
    return selected.length <= 1 ? 'A round needs at least one game.' : null;
  }

  const meta = gameMeta(game);
  if (
    meta.maxPlayers != null &&
    meta.minPlayers === meta.maxPlayers &&
    round.players.length !== meta.minPlayers
  ) {
    return `${meta.label} is a ${meta.minPlayers}-player game.`;
  }
  if (round.players.length < meta.minPlayers) {
    return `${meta.label} needs at least ${meta.minPlayers} players.`;
  }
  if (meta.maxPlayers != null && round.players.length > meta.maxPlayers) {
    return `${meta.label} is for up to ${meta.maxPlayers} players.`;
  }

  // Wolf requires a tee-shot choice (partner / lone / blind) on every hole.
  // Adding it after holes have been scored would silently score only the
  // remaining holes, so it is locked once scoring has started.
  if (game === 'wolf' && !round.games.includes('wolf') && hasScoredHoles(round)) {
    return 'Wolf has to be picked before the round starts.';
  }

  return null;
}

/** Validates a 1v1 or 2v2 `TeamSetup` against the round's current roster. */
export function validateTeamSetup(
  players: readonly Player[],
  setup: TeamSetup | undefined,
  teamsOnly = false
): string | null {
  const ids = new Set(players.map((p) => p.id));
  if (!setup) {
    return teamsOnly ? 'Assign exactly 2 players to each team.' : 'Pick teams before saving.';
  }
  if (teamsOnly && setup.mode !== '2v2') {
    return 'Assign exactly 2 players to each team.';
  }
  if (setup.mode === '2v2') {
    const all = [...setup.teamA, ...setup.teamB];
    const valid =
      setup.teamA.length === 2 &&
      setup.teamB.length === 2 &&
      new Set(all).size === 4 &&
      all.every((id) => ids.has(id));
    return valid ? null : 'Assign exactly 2 players to each team.';
  }
  const a = setup.teamA[0];
  const b = setup.teamB[0];
  const valid =
    setup.teamA.length === 1 &&
    setup.teamB.length === 1 &&
    a !== b &&
    ids.has(a) &&
    ids.has(b);
  return valid ? null : 'Pick two different players.';
}

const TEAM_GAMES = ['matchPlay', 'nassau', 'vegas'] as const;

/** Returns an error message, or null when `next` and `teams` are valid to save. */
export function validateGames(
  round: Round,
  next: readonly GameType[],
  teams: GameTeamEdits = {}
): string | null {
  const games = [...new Set(next)];
  if (games.length === 0) return 'Pick at least one game.';

  for (const g of games) {
    const meta = gameMeta(g);
    if (
      meta.maxPlayers != null &&
      meta.minPlayers === meta.maxPlayers &&
      round.players.length !== meta.minPlayers
    ) {
      return `${meta.label} is a ${meta.minPlayers}-player game.`;
    }
    if (round.players.length < meta.minPlayers) {
      return `${meta.label} needs at least ${meta.minPlayers} players.`;
    }
    if (meta.maxPlayers != null && round.players.length > meta.maxPlayers) {
      return `${meta.label} is for up to ${meta.maxPlayers} players.`;
    }
    if (g === 'wolf' && !round.games.includes('wolf') && hasScoredHoles(round)) {
      return 'Wolf has to be picked before the round starts.';
    }
  }

  for (const g of TEAM_GAMES) {
    if (!games.includes(g)) continue;
    const needsCheck = !round.games.includes(g) || teams[g] !== undefined || !round.options[g];
    if (!needsCheck) continue;
    const err = validateTeamSetup(round.players, teams[g] ?? round.options[g], g === 'vegas');
    if (err) return `${gameMeta(g).label}: ${err}`;
  }

  return null;
}

/**
 * Updates `round.games` and merges any newly supplied team setups while
 * leaving every other game setting (teams, presses, stakes, wolf, junk) intact
 * so turning a game off and back on restores it cleanly.
 */
export function applyGames(
  round: Round,
  next: readonly GameType[],
  teams: GameTeamEdits = {},
  optionEdits: GameOptionEdits = {}
): Round {
  const games = [...new Set(next)];
  const options = {
    ...round.options,
    ...(teams.nassau ? { nassau: teams.nassau } : {}),
    ...(teams.matchPlay ? { matchPlay: teams.matchPlay } : {}),
    ...(teams.vegas ? { vegas: teams.vegas } : {}),
    ...(optionEdits.netByGame !== undefined ? { netByGame: optionEdits.netByGame } : {}),
    ...(optionEdits.skinsCarry !== undefined ? { skinsCarry: optionEdits.skinsCarry } : {}),
    ...(optionEdits.skinsParOrBetter !== undefined
      ? { skinsParOrBetter: optionEdits.skinsParOrBetter }
      : {}),
    ...(optionEdits.autoPress !== undefined ? { autoPress: optionEdits.autoPress } : {}),
    ...(optionEdits.stablefordMode !== undefined
      ? { stablefordMode: optionEdits.stablefordMode }
      : {}),
    ...(optionEdits.vegasFlip !== undefined ? { vegasFlip: optionEdits.vegasFlip } : {}),
  };

  let wolf = round.wolf;
  if (games.includes('wolf')) {
    const seeded = { ...round.wolf };
    let changed = false;
    for (const h of round.holes) {
      if (!seeded[h.number]) {
        const wolfPlayerId = wolfForHole(round, h);
        if (wolfPlayerId) {
          seeded[h.number] = { wolfPlayerId, choice: null };
          changed = true;
        }
      }
    }
    if (changed) wolf = seeded;
  }

  return { ...round, games, options, wolf };
}
