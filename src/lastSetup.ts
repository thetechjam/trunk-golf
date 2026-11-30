import type { GameOptions, GameType, Round } from './types';

/**
 * The games, stakes and options of the most recent regular round, for New
 * Round to start from.
 *
 * A weekly group plays the same $5 Nassau with auto-press and $2 skins every
 * week, and was re-picking the games, retyping both stakes and turning
 * auto-press back on every time — with the stakes out of sight, so a
 * forgotten stake was a round played for nothing. The players were
 * already remembered; this remembers the rest.
 *
 * Teams are not carried: they name player ids, and the next round's players
 * have new ones. The 1v1/2v2 modes are. League nights are skipped — they
 * settle on points and have a setup of their own — and so are scrambles,
 * whose single stroke-play game between teams is no week's usual bet.
 */
export interface LastSetup {
  games: GameType[];
  options: Pick<
    GameOptions,
    | 'stakes'
    | 'stakeMode'
    | 'stablefordMode'
    | 'loneWolfMultiplier'
    | 'blindWolfMultiplier'
    | 'autoPress'
    | 'vegasFlip'
    | 'skinsCarry'
    | 'skinsParOrBetter'
  >;
  netByGame: NonNullable<GameOptions['netByGame']>;
  allowanceByGame: NonNullable<GameOptions['allowanceByGame']>;
  nassauMode: '1v1' | '2v2';
  matchMode: '1v1' | '2v2';
}

/** Rounds are newest first, as `listRounds()` returns them. */
export function lastSetup(rounds: Round[]): LastSetup | null {
  const last = rounds.find(
    (r) => !r.options.league && !r.options.scramble && r.games.length > 0
  );
  if (!last) return null;
  const o = last.options;
  const stakes: GameOptions['stakes'] = {};
  for (const g of last.games) {
    const v = o.stakes?.[g];
    if (typeof v === 'number' && v > 0) stakes[g] = v;
  }
  return {
    games: [...last.games],
    options: {
      stakes,
      ...(o.stakeMode === undefined ? {} : { stakeMode: o.stakeMode }),
      stablefordMode: o.stablefordMode,
      loneWolfMultiplier: o.loneWolfMultiplier,
      blindWolfMultiplier: o.blindWolfMultiplier,
      ...(o.autoPress === undefined ? {} : { autoPress: o.autoPress }),
      ...(o.vegasFlip === undefined ? {} : { vegasFlip: o.vegasFlip }),
      ...(o.skinsCarry === undefined ? {} : { skinsCarry: o.skinsCarry }),
      ...(o.skinsParOrBetter === undefined ? {} : { skinsParOrBetter: o.skinsParOrBetter }),
    },
    netByGame: { ...(o.netByGame ?? {}) },
    allowanceByGame: { ...(o.allowanceByGame ?? {}) },
    nassauMode: o.nassau?.mode ?? '1v1',
    matchMode: o.matchPlay?.mode ?? '1v1',
  };
}

/**
 * Last time's setup narrowed to one game, for New Round opened on that game
 * by a rules page's link (`?game=`).
 *
 * The link picks the game; what last time can still offer is how that game
 * was played — its stake, its options, its gross/net choice — and only if it
 * was played last time. A group that played $5 Wolf with blind wolves at ×4
 * gets that back; a Wolf link after a Nassau round gets Wolf as it comes, not
 * the Nassau's stake carried onto a game it was never set for. Null then, as
 * for a phone with no rounds: everything starts at its default.
 */
export function lastSetupFor(last: LastSetup | null, game: GameType): LastSetup | null {
  if (!last?.games.includes(game)) return null;
  const only = <T,>(map: Partial<Record<GameType, T>>): Partial<Record<GameType, T>> =>
    map[game] === undefined ? {} : { [game]: map[game] };
  return {
    ...last,
    games: [game],
    options: { ...last.options, stakes: only(last.options.stakes) },
    netByGame: only(last.netByGame),
    allowanceByGame: only(last.allowanceByGame),
  };
}
