// Core data model for Trunk — golf side-game tracker.

export type GameType =
  | 'strokePlay'
  | 'matchPlay'
  | 'skins'
  | 'stableford'
  | 'wolf'
  | 'nassau'
  | 'vegas'
  | 'quota'
  | 'junk'
  | 'nines'
  | 'sixes'
  | 'bbb';

/** How stakes are denominated on a round: real dollars, casual points, or drinks. */
export type StakeMode = 'cash' | 'points' | 'drinks';

/** The three per-hole awards in Bingo Bango Bongo. */
export type BbbKind = 'bingo' | 'bango' | 'bongo';

/** Claimed Bingo Bango Bongo awards: hole number -> kind -> winning player id. */
export type BbbClaims = Record<number, Partial<Record<BbbKind, string>>>;

/**
 * The side bets a scorecard cannot see.
 *
 * Every other game in this app is derived: hand it the scores and it tells you
 * who won. Junk is the opposite — a sandie is a par out of a bunker and a
 * barkie is a par after hitting a tree, and the card records neither, only the
 * par. So these are claimed by hand, on the hole, by the people who watched it
 * happen.
 *
 * Six, and the six are not configurable. A list somebody has to agree on
 * before the first tee is a list that gets argued about on the first tee;
 * these are the ones nearly every group already plays, and a group that plays
 * others can simply not tap them.
 */
export type JunkKind = 'greenie' | 'sandie' | 'barkie' | 'arnie' | 'chipIn' | 'polie';

/**
 * Claimed junk: hole number -> player id -> what they claimed there.
 *
 * Shaped like `scores` deliberately, which is the same lookup by the same two
 * keys. A player can hold more than one on a hole — hitting a tree and then
 * getting up and down from sand for the par is a barkie and a sandie, and
 * anyone who has done it will want both.
 */
export type JunkClaims = Record<number, Record<string, JunkKind[]>>;

export interface Player {
  id: string;
  /**
   * Course handicap in whole strokes — what stroke allocation spends.
   *
   * Still the number the round is scored on, and still what is stored, so
   * nothing saved before Handicap Index existed changed meaning. When the
   * course carries a slope and rating and the player carries an `index`, this
   * is derived from those; otherwise it is whatever was typed in.
   */
  handicap?: number;
  name: string;
  /**
   * The player's 18-hole Handicap Index, when they know it.
   *
   * Kept separately because it is the number that travels: a course handicap
   * is only worth anything at the course it was worked out for, while an Index
   * is the same figure wherever it is played. That is what lets the roster
   * recall a player and get their strokes right at a course they have never
   * been to.
   */
  index?: number;
}

export interface Hole {
  number: number;
  par: number;
  /** Difficulty rank 1..N for handicap-stroke allocation. Optional. */
  strokeIndex?: number;
}

export interface SavedCourse {
  id: string;
  name: string;
  holes: Hole[];
  /** Slope of these holes, 55-155. Needed to turn an Index into strokes. */
  slope?: number;
  /** Course rating in strokes, covering the holes in this record. */
  rating?: number;
}

/** playerId -> strokes taken (null = not yet entered). */
export type HoleScores = Record<string, number | null>;
/** holeNumber -> per-player scores. */
export type Scores = Record<number, HoleScores>;

export type WolfChoice =
  | { type: 'partner'; partnerId: string }
  | { type: 'lone' }
  | { type: 'blind' }
  | null;

export interface WolfHole {
  wolfPlayerId: string;
  choice: WolfChoice;
}

/** Dollar stake per game. Unit varies by game (per skin, per point, etc.). */
export type Stakes = Partial<Record<GameType, number>>;

/** A matchup: 1v1 (one player per side) or 2v2 (best-ball teams). Used by Nassau and Match Play. */
export interface TeamSetup {
  mode: '1v1' | '2v2';
  teamA: string[]; // player ids
  teamB: string[]; // player ids
}

/** A league team: an A player and a B player. */
export interface LeagueTeam {
  name?: string;
  aId: string; // A player id ('' when that slot is absent)
  bId: string; // B player id ('' when that slot is absent)
  /**
   * League rule: a team playing one player short. The absent slot's id is ''
   * and they are not in `round.players`; their singles match is forfeited to
   * the opponent, and the partner plays their own match and the team point
   * alone.
   */
  absent?: 'a' | 'b';
  /** Who was missing, so the board can say so. Optional. */
  absentName?: string;
}

/** Which lowest handicap sets the stroke baseline in a league match. */
export type LeagueStrokeBaseline = 'foursome' | 'match';

/** How the 2v2 team match is scored on each hole. */
export type LeagueTeamFormat = 'bestBall' | 'combined';

/**
 * Optional rule overrides for a 2v2 league night.
 *
 * Every field is optional and falls back to the classic Thursday League rules
 * when absent (`foursome` baseline, `bestBall` team match, max 9 strokes, max
 * gross score 9, auto-order low handicaps into A), keeping every older saved
 * round and share link scoring identically.
 */
export interface LeagueRules {
  /** 'foursome' = low of all 4 for every match; 'match' = singles off low of its 2 players. */
  strokeBaseline?: LeagueStrokeBaseline;
  /** 'bestBall' = better net of the two partners; 'combined' = sum of both partners' nets. */
  teamFormat?: LeagueTeamFormat;
  /** Maximum strokes a player can receive in a match (default 9; null = uncapped). */
  maxStrokes?: number | null;
  /** Maximum gross score allowed on a hole (default 9; null = uncapped). */
  maxScore?: number | null;
  /** Automatically pair the lower handicap on each team into the A match (default true). */
  autoOrderAB?: boolean;
}

/** A reusable local or shared league template (name + optional home course + rules). */
export interface SavedLeaguePreset {
  id: string;
  name: string;
  /** Optional home course card bundled with the preset (so scanning a flyer QR sets up both). */
  course?: Omit<SavedCourse, 'id'>;
  rules?: LeagueRules;
  updatedAt: number;
}

/** League night format: A-vs-A, B-vs-B, and a combined team match, scored on points. */
export interface LeagueSetup {
  teams: [LeagueTeam, LeagueTeam];
  pointsPerMatch: number;
  /** Optional rule overrides (absent fields use the standard Thursday League rules). */
  rules?: LeagueRules;
  /**
   * League rule: play discontinued for darkness or lightning after 5 or more
   * holes counts as complete. While set, every match is final on the holes
   * the whole group finished, and nothing after them counts. Cleared again if
   * the match is resumed on a later day.
   */
  ended?: boolean;
  /**
   * Brand-new players whose handicap is set from this night's own score (70%
   * of it over par, per the new-player rule) once they have finished. Until
   * then they have no handicap and play off the low man, and every result on
   * the board is provisional.
   */
  firstNight?: string[];
}

/**
 * A scramble team: one ball, one score.
 *
 * The team itself is a `Player` in `round.players` — named after the team,
 * holding the team's score — so the card, stroke play, the money, share links
 * and backups all read a scramble without knowing it is one. What a `Player`
 * cannot say is who is on the team, and that is all this carries.
 */
export interface ScrambleTeam {
  /** The id of the `Player` in `round.players` that stands for this team. */
  id: string;
  /** The people on the team, in the order they were entered. Two to four. */
  members: string[];
}

/** Scramble format: present on `options.scramble` when the round is one. */
export interface ScrambleSetup {
  teams: ScrambleTeam[];
  /**
   * Each member's tee shot must be used at least this often. Absent = no
   * minimum, which is also what a round without the rule means.
   */
  minDrives?: number;
}

/**
 * Whose ball was played: hole number -> team id -> one entry per shot.
 *
 * Each entry is a position in that team's `members`, or -1 for "not said".
 * Index 0 is the tee shot. Shaped like `scores` and `junk` — the same lookup
 * by the same two keys — so a share link and a hand-over can remap it the
 * way they already remap those. Positions rather than names, so correcting
 * the spelling of a member's name does not orphan their shots.
 */
export type ScrambleShots = Record<number, Record<string, number[]>>;

export interface GameOptions {
  /**
   * The round's default for net scoring, still derived at setup: true when any
   * player entered a handicap (> 0), never set manually. `netByGame` overrides
   * it per game.
   */
  useNet: boolean;
  /**
   * Per-game gross/net, holding only the games the user explicitly chose for.
   * An absent entry follows `useNet`, which is what keeps rounds saved before
   * this existed scoring the way they were played — and what lets a handicap
   * added mid-round still switch the untouched games over. Resolve it through
   * `netFor()` in `games/scoring.ts`, never by reading this directly.
   */
  netByGame?: Partial<Record<GameType, boolean>>;
  stablefordMode: 'standard' | 'modified';
  loneWolfMultiplier: number;
  blindWolfMultiplier: number;
  stakes: Stakes;
  /** How stakes are displayed and settled. Absent = 'cash' ($). */
  stakeMode?: StakeMode;
  /**
   * How unfinished match segments (Match Play / Nassau / Sixes) settle when a
   * round finishes with blank holes: 'standing' (default, blank holes count as
   * halved) or 'push' (unfinished segments push instead of paying out).
   */
  incompleteMatch?: 'standing' | 'push';
  /** Nassau / Match Play teams (default to 1v1 between the first two players). */
  nassau?: TeamSetup;
  matchPlay?: TeamSetup;
  /** Vegas teams. Always 2v2 — the game has no 1v1 form. */
  vegas?: TeamSetup;
  /**
   * Whether a birdie turns the other side's Vegas number around. Widely played
   * but not universal, so it is a choice rather than a rule. Undefined counts
   * as on, which keeps rounds saved before this option existed scoring the way
   * they were scored when they were played.
   */
  vegasFlip?: boolean;
  /**
   * Nassau presses itself whenever a side goes two down, on top of any pressed
   * by hand. The automatic ones are derived from the card by
   * `autoPressStarts()` rather than stored, so correcting a score re-decides
   * them instead of leaving one stranded.
   */
  autoPress?: boolean;
  /**
   * Whether tied holes roll their skin onto the next hole. Undefined counts as
   * true, keeping every round saved before this toggle carrying over as before.
   */
  skinsCarry?: boolean;
  /**
   * Par-or-better validation for Skins: when true, a bogey or worse cannot win
   * a skin even if it is the lone low score on the hole.
   */
  skinsParOrBetter?: boolean;
  /**
   * Handicap allowance per game, as a percentage. An absent entry is 100%,
   * except in Match Play and Nassau, which fall back to the handbook's match
   * figure for their format (`matchAllowanceFor()`).
   *
   * Per game rather than per round because the handbook's percentages are a
   * property of the format — 100% for a singles match, 90% for a four-ball
   * match, 95% for individual stroke play or Stableford — and a round playing
   * several at once needs several. Resolved through `allowanceFor()` or
   * `matchAllowanceFor()`, never read directly.
   */
  allowanceByGame?: Partial<Record<GameType, number>>;
  /** Present when this is a league-night round. */
  league?: LeagueSetup;
  /**
   * Present when this is a scramble round. Like `league`, the format lives
   * here rather than in `games`: the score is plain stroke play between the
   * teams, and an older build that does not know this field opens the round
   * as exactly that.
   */
  scramble?: ScrambleSetup;
}

/**
 * The trip a round belongs to: a buddies trip of several rounds that settles
 * its money once, at the end. Carried on the round itself rather than in a
 * store of its own, so a backup, a share link and a handover all take it along
 * with nothing new to keep in step — and a trip is simply the rounds that
 * name it. The name rides along so a round that arrives on another phone can
 * say which trip it was part of.
 */
export interface SavedCrewMember {
  name: string;
  handicap?: number;
  index?: number;
}

/** A named recurring group of players (e.g. "Saturday Foursome") for 1-tap Setup loading. */
export interface SavedCrew {
  id: string;
  name: string;
  members: SavedCrewMember[];
  updatedAt: number;
}

/** Multi-round Ryder Cup style team competition layered onto a Trip. */
export interface TripCup {
  teamA: string;
  teamB: string;
  /** Normalized player name (nameKey) -> 'A' | 'B'. */
  rosters: Record<string, 'A' | 'B'>;
  /** Optional explicit cup points per round id (e.g. { a: 1, b: 0 } or { a: 0.5, b: 0.5 }). */
  points?: Record<string, { a: number; b: number }>;
}

/** Per-section / per-cell LWW timestamps for non-score live-sync fields. */
export interface SectionTimestamps {
  wolf?: Record<number, number>;
  junk?: Record<number, Record<string, number>>;
  bbb?: Record<number, Record<string, number>>;
  shots?: Record<number, Record<string, number>>;
  presses?: number;
  status?: number;
  meta?: number;
}

/** Ephemeral 24-hour live room attached to a round while broadcasting or co-scoring. */
export interface RoundLiveRoom {
  code: string;
  /** Present for host and Cart 2 co-scorers; absent for read-only spectators. */
  token?: string;
  /** Per-cell LWW timestamps (holeNumber -> playerId -> ms) for conflict-free multi-cart sync. */
  scoreTs?: Record<number, Record<string, number>>;
  /** Last observed server room version, used to seed conditional polling on join. */
  version?: number;
  /** Last observed server section LWW timestamps, used to seed side-game/press merges on join. */
  metaTs?: SectionTimestamps;
}

/**
 * What an event plays for across the whole field. Each figure is a buy-in per
 * player in dollars; absent or 0 means that pot is not being played.
 */
export interface EventPots {
  /** Skins across the field: the pot is split by skins won. */
  skins?: number;
  /** Low score across the field: the pot pays the top places. */
  low?: number;
  /** Whether both pots are scored net of handicap. Absent = gross. */
  net?: boolean;
}

/** Format of a multi-group event: individual stroke/skins or team scramble. */
export type EventFormat = 'individual' | 'scramble';

/**
 * The event a round is one group of: a big game over several foursomes, each
 * scoring its own card on its own phone, with one board for the field.
 *
 * Carried on the round, like a trip, so nothing new is stored. `code` is the
 * event's live room; it is absent until the room has been made, which needs
 * signal, and a round without it is an ordinary round that knows it is waiting
 * to be linked.
 */
export interface RoundEvent {
  code?: string;
  name: string;
  /** Absent = 'individual'. */
  format?: EventFormat;
  /** Scramble events only: required minimum tee shots per team member. */
  minDrives?: number;
  pots: EventPots;
}

export interface RoundTrip {
  id: string;
  name: string;
  /**
   * Settled transfer keys (`paymentKey`) on the trip's combined settle-up: the
   * cash payments' plain keys, and the drinks' keys with `drinks|` in front.
   */
  paid?: string[];
  /** Optional Ryder Cup team competition across the trip's rounds. */
  cup?: TripCup;
}

export interface Round {
  id: string;
  course?: string;
  date: string; // ISO yyyy-mm-dd
  createdAt: number;
  updatedAt: number;
  players: Player[];
  holes: Hole[];
  games: GameType[];
  options: GameOptions;
  scores: Scores;
  /** holeNumber -> wolf assignment (only used when Wolf is active). */
  wolf: Record<number, WolfHole>;
  /** Hole numbers where a Nassau press was called (each starts a new bet). */
  presses?: number[];
  /** Claimed junk by hole and player (only used when Junk is active). */
  junk?: JunkClaims;
  /** Bingo Bango Bongo awards by hole (only used when Bingo Bango Bongo is active). */
  bbb?: BbbClaims;
  /**
   * League only: hole number -> ids of players who picked up there (an "X").
   *
   * Kept beside the score rather than in it. The score cell for a pick-up
   * holds the league maximum, 9, so everything that only reads gross numbers
   * — totals, stats, "is this hole complete" — sees a sane card; the league
   * engine reads this and treats the player as having forfeited the hole.
   */
  pickups?: Record<number, string[]>;
  /**
   * Scramble only: whose shot was played, hole by hole. Beside the score
   * rather than in it for the same reason as `pickups` — everything that
   * reads only the card sees the team's number and nothing else.
   */
  shots?: ScrambleShots;
  /**
   * Slope and rating of the course, copied at setup so a round stays scoreable
   * on its own terms — editing the saved course afterwards must not
   * re-handicap a round already in the book.
   */
  slope?: number;
  rating?: number;
  /**
   * How many holes `rating` covers, when that is not the number being played.
   *
   * A rating is a property of a set of holes, and the set it describes is not
   * always the set in front of you: a league night plays nine off a course
   * rated over eighteen, and so does any nine-hole round loaded from a saved
   * eighteen-hole card. Without this the eighteen-hole figure is judged
   * against nine holes, fails as implausible — correctly — and the Index route
   * silently stops working for every one of those rounds.
   *
   * Absent means "it covers the holes being played", which is what every round
   * saved before this recorded and what a hand-typed rating means.
   */
  ratingHoles?: number;
  trip?: RoundTrip;
  /** Active ephemeral live-sync room metadata (never included in static share links). */
  live?: RoundLiveRoom;
  /** Settled transfer keys (`paymentKey`) on this round's settlement. */
  paid?: string[];
  /** Present when this round is one group in an event. */
  event?: RoundEvent;
  /**
   * The sample round offered to somebody who has never used Trunk. Never
   * written to storage: it is not a round anyone played, so it must not reach
   * the history, the stats or a backup.
   */
  sample?: boolean;
  status: 'in_progress' | 'finished';
}

export interface GameStanding {
  playerId?: string;
  label: string;
  detail: string;
  value: number;
  rank: number;
  isLeader: boolean;
}

export interface GameResult {
  gameType: GameType;
  title: string;
  /** Headline shown on the live card, e.g. "Alex 2 UP". */
  status: string;
  standings: GameStanding[];
  note?: string;
}

export const DEFAULT_OPTIONS: GameOptions = {
  useNet: false,
  stablefordMode: 'standard',
  loneWolfMultiplier: 2,
  blindWolfMultiplier: 3,
  stakes: {},
};
