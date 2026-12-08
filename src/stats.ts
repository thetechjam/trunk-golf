import type { Round } from './types';
import { computeSettlement } from './games/settlement';
import { computeSkins } from './games/skins';
import { courseHandicapFor, strokeIndexMap, strokesReceivedOnHole } from './games/handicap';
import { nameKey } from './people';
import { isScramble } from './games/scramble';

/**
 * Cross-round history, derived from the rounds already on the device.
 *
 * Nothing new is stored. Every number here is computed from `press.rounds.v1`
 * on demand, which is what keeps this feature on the free side of the backend
 * question the roadmap describes: local history needs no account and no sync,
 * because the rounds are already local.
 *
 * Players are keyed by name, not id — a `Player.id` is minted per round by
 * `uid()`, so the same person is a different id in every round they have ever
 * played. Matching on the lower-cased, trimmed name is exactly what
 * `roster.ts` already does to recall players at setup, so the two agree about
 * who is who.
 */

export interface ScoreTally {
  eagles: number;
  birdies: number;
  pars: number;
  bogeys: number;
  /** Double bogey or worse — one bucket, because the tail is long and rare. */
  others: number;
}

export interface BestRound {
  toPar: number;
  course: string;
  date: string;
  holes: number;
}

/** One fully scored round, for the trend line on a player's card. */
export interface RoundPoint {
  date: string;
  course: string;
  holes: number;
  toPar: number;
}

/** One money round in chronological order, for the cumulative money trend. */
export interface MoneyPoint {
  date: string;
  course: string;
  /** Net dollars won/lost in this round. */
  delta: number;
  /** Running cumulative net dollars through this round. */
  cumulative: number;
}

/** Average gross strokes on Par 3, Par 4, and Par 5 holes. */
export interface ParAverages {
  par3: number | null;
  par4: number | null;
  par5: number | null;
}

/** One player's head-to-head record against a single opponent across shared rounds. */
export interface HeadToHead {
  key: string;
  name: string;
  /** Counted rounds both players scored in. */
  rounds: number;
  /** Full-card gross scoring record (lower total wins). */
  wins: number;
  losses: number;
  ties: number;
  /** Shared rounds with stakes, and each player's net across them. */
  moneyRounds: number;
  money: number;
  oppMoney: number;
}

export interface PlayerStats {
  /** Display spelling from the most recent round, as `roster.ts` resolves it. */
  name: string;
  key: string;
  rounds: number;
  /** Holes with a score — the denominator for every average below. */
  holes: number;
  /** Gross strokes over par across those holes. */
  toPar: number;
  /** The same, net of the handicap strokes the player received. */
  netToPar: number;
  /** `toPar` scaled to 18 holes so a nine and a full round compare. */
  avgToPar: number | null;
  netAvgToPar: number | null;
  best: BestRound | null;
  tally: ScoreTally;
  /** Net dollars across every counted round that had stakes. */
  money: number;
  /** How many of those rounds had money on them — the money line's denominator. */
  moneyRounds: number;
  skins: number;
  /**
   * Every fully scored round, oldest first. Partial cards are left out for the
   * same reason they cannot be a best round: three holes missing would plot as
   * a good day.
   */
  history: RoundPoint[];
  /** Gross scoring averages by hole par across all scored holes. */
  parAvg: ParAverages;
  /** Chronological cumulative money trajectory across counted money rounds. */
  moneyHistory: MoneyPoint[];
  /** Head-to-head breakdown against every opponent shared on counted rounds. */
  rivals: HeadToHead[];
}

export interface Stats {
  rounds: number;
  /**
   * Holes of golf across the counted rounds — 36 for two eighteens, however
   * many players were on the card. Deliberately not the sum of every player's
   * scored holes, which is the right denominator for one player's average but
   * would read on screen as a group of four having played 72 holes in a round.
   */
  holes: number;
  /** Total dollars that changed hands: the sum of every winner's net. */
  moneyMoved: number;
  players: PlayerStats[];
}

/**
 * Whether a round is finished enough to be a fact about how someone plays.
 *
 * Finished is the obvious half. The other half is the round that was scored to
 * the last hole and then simply never had Finish tapped — a common enough end
 * to a round that excluding it would leave a regular user staring at an empty
 * Stats screen and no way to work out why.
 *
 * An abandoned round scored through four holes is excluded by both tests, which
 * is the point: it would drag a scoring average toward whatever those four
 * holes happened to be.
 */
export function countsForStats(round: Round): boolean {
  if (round.players.length === 0 || round.holes.length === 0) return false;
  // A scramble's "players" are teams, and a team score is nobody's own: a
  // 62 played on four people's best shots would become one person's best
  // round and drag their average ten shots low.
  if (isScramble(round)) return false;
  if (round.status === 'finished') return true;
  return round.holes.every((h) => round.players.every((p) => round.scores[h.number]?.[p.id] != null));
}

const bucket = (strokes: number, par: number): keyof ScoreTally => {
  const d = strokes - par;
  if (d <= -2) return 'eagles';
  if (d === -1) return 'birdies';
  if (d === 0) return 'pars';
  if (d === 1) return 'bogeys';
  return 'others';
};

const emptyTally = (): ScoreTally => ({ eagles: 0, birdies: 0, pars: 0, bogeys: 0, others: 0 });

/** Round to cents, so summed floats don't surface as $12.000000000000002. */
const money2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Builds the history.
 *
 * `rounds` is whatever `listRounds()` returned — newest first. That ordering is
 * load-bearing in one place only: the display spelling of a name is taken from
 * the first round it is seen in, i.e. the most recent, matching how
 * `buildRoster` resolves the same question.
 */
export function computeStats(rounds: Round[]): Stats {
  const counted = rounds.filter(countsForStats);
  const byKey = new Map<string, PlayerStats>();
  const parAcc = new Map<string, { s3: number; n3: number; s4: number; n4: number; s5: number; n5: number }>();
  const moneyEntries = new Map<
    string,
    { date: string; updatedAt: number; course: string; cents: number }[]
  >();
  const h2h = new Map<
    string,
    Map<
      string,
      {
        rounds: number;
        wins: number;
        losses: number;
        ties: number;
        moneyRounds: number;
        cents: number;
        oppCents: number;
      }
    >
  >();
  let moneyMoved = 0;

  for (const round of counted) {
    const settlement = computeSettlement(round);
    const cashActive = settlement.active && (round.options.stakeMode ?? 'cash') === 'cash';
    const skinsByPlayer: Record<string, number> = {};
    if (round.games.includes('skins')) {
      for (const s of computeSkins(round).standings) {
        if (s.playerId) skinsByPlayer[s.playerId] = s.value;
      }
    }
    if (cashActive) {
      moneyMoved += money2(
        Object.values(settlement.totals).reduce((sum, v) => sum + (v > 0 ? v : 0), 0)
      );
    }

    const siMap = strokeIndexMap(round);
    const totalHoles = round.holes.length;

    const scoredHere: {
      key: string;
      full: boolean;
      toPar: number;
      cents: number | null;
    }[] = [];

    for (const p of round.players) {
      const name = p.name.trim();
      // Setup seeds a new round with blank players; an abandoned one is full
      // of them. They are nobody, and must never become a row here.
      if (!name) continue;

      // Walked before the player is entered into the map, so that someone
      // listed in a round they never actually scored in — a no-show still on
      // the card — does not become an all-zero row on the Stats screen.
      const tallyHere = emptyTally();
      const hcp = courseHandicapFor(round, p);
      let holesHere = 0;
      let toParHere = 0;
      let netToParHere = 0;
      let s3 = 0;
      let n3 = 0;
      let s4 = 0;
      let n4 = 0;
      let s5 = 0;
      let n5 = 0;
      for (const h of round.holes) {
        const gross = round.scores[h.number]?.[p.id];
        if (gross == null) continue;
        holesHere += 1;
        toParHere += gross - h.par;
        if (h.par === 3) {
          s3 += gross;
          n3 += 1;
        } else if (h.par === 4) {
          s4 += gross;
          n4 += 1;
        } else if (h.par === 5) {
          s5 += gross;
          n5 += 1;
        }
        tallyHere[bucket(gross, h.par)] += 1;
        // Net is computed with the same rules as `holeScore(round, p.id, h, true)`
        // (hoisting strokeIndexMap and courseHandicapFor per round/player).
        const net =
          hcp === 0 ? gross : gross - strokesReceivedOnHole(hcp, siMap[h.number], totalHoles);
        netToParHere += net - h.par;
      }
      if (holesHere === 0) continue;

      const key = nameKey(name);
      let ps = byKey.get(key);
      if (!ps) {
        ps = {
          name,
          key,
          rounds: 0,
          holes: 0,
          toPar: 0,
          netToPar: 0,
          avgToPar: null,
          netAvgToPar: null,
          best: null,
          tally: emptyTally(),
          money: 0,
          moneyRounds: 0,
          skins: 0,
          history: [],
          parAvg: { par3: null, par4: null, par5: null },
          moneyHistory: [],
          rivals: [],
        };
        byKey.set(key, ps);
      }

      const pa = parAcc.get(key) ?? { s3: 0, n3: 0, s4: 0, n4: 0, s5: 0, n5: 0 };
      pa.s3 += s3;
      pa.n3 += n3;
      pa.s4 += s4;
      pa.n4 += n4;
      pa.s5 += s5;
      pa.n5 += n5;
      parAcc.set(key, pa);

      for (const k of Object.keys(tallyHere) as (keyof ScoreTally)[]) {
        ps.tally[k] += tallyHere[k];
      }
      ps.netToPar += netToParHere;
      ps.rounds += 1;
      ps.holes += holesHere;
      ps.toPar += toParHere;
      ps.skins += skinsByPlayer[p.id] ?? 0;

      if (cashActive) {
        const delta = settlement.totals[p.id] ?? 0;
        ps.money = money2(ps.money + delta);
        ps.moneyRounds += 1;
        const list = moneyEntries.get(key) ?? [];
        list.push({
          date: round.date,
          updatedAt: round.updatedAt,
          course: round.course || '',
          cents: Math.round(delta * 100),
        });
        moneyEntries.set(key, list);
      }

      scoredHere.push({
        key,
        full: holesHere === round.holes.length,
        toPar: toParHere,
        cents: cashActive ? Math.round((settlement.totals[p.id] ?? 0) * 100) : null,
      });

      // Only a fully scored round can be somebody's best — a card with three
      // holes missing would win on to-par for the wrong reason. The hole count
      // travels with it so a nine is never silently compared to a full round.
      if (holesHere === round.holes.length) {
        ps.history.push({
          date: round.date,
          course: round.course || '',
          holes: holesHere,
          toPar: toParHere,
        });
      }
      if (holesHere === round.holes.length && (!ps.best || toParHere < ps.best.toPar)) {
        ps.best = {
          toPar: toParHere,
          course: round.course || '',
          date: round.date,
          holes: holesHere,
        };
      }
    }

    const recordPair = (
      a: (typeof scoredHere)[number],
      b: (typeof scoredHere)[number]
    ) => {
      let map = h2h.get(a.key);
      if (!map) {
        map = new Map();
        h2h.set(a.key, map);
      }
      let rec = map.get(b.key);
      if (!rec) {
        rec = { rounds: 0, wins: 0, losses: 0, ties: 0, moneyRounds: 0, cents: 0, oppCents: 0 };
        map.set(b.key, rec);
      }
      rec.rounds += 1;
      if (a.full && b.full) {
        if (a.toPar < b.toPar) rec.wins += 1;
        else if (a.toPar > b.toPar) rec.losses += 1;
        else rec.ties += 1;
      }
      if (a.cents != null && b.cents != null) {
        rec.moneyRounds += 1;
        rec.cents += a.cents;
        rec.oppCents += b.cents;
      }
    };

    for (let i = 0; i < scoredHere.length; i += 1) {
      for (let j = i + 1; j < scoredHere.length; j += 1) {
        if (scoredHere[i].key === scoredHere[j].key) continue;
        recordPair(scoredHere[i], scoredHere[j]);
        recordPair(scoredHere[j], scoredHere[i]);
      }
    }
  }

  const players = [...byKey.values()];
  for (const ps of players) {
    // Rounds arrive newest-updated first; a trend reads left to right in time.
    ps.history.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    ps.avgToPar = ps.holes ? (ps.toPar / ps.holes) * 18 : null;
    ps.netAvgToPar = ps.holes ? (ps.netToPar / ps.holes) * 18 : null;
    const pa = parAcc.get(ps.key);
    if (pa) {
      ps.parAvg = {
        par3: pa.n3 ? pa.s3 / pa.n3 : null,
        par4: pa.n4 ? pa.s4 / pa.n4 : null,
        par5: pa.n5 ? pa.s5 / pa.n5 : null,
      };
    }
    const entries = moneyEntries.get(ps.key);
    if (entries && entries.length > 0) {
      entries.sort((a, b) =>
        a.date < b.date ? -1 : a.date > b.date ? 1 : a.updatedAt - b.updatedAt
      );
      let runningCents = 0;
      ps.moneyHistory = entries.map((e) => {
        runningCents += e.cents;
        return {
          date: e.date,
          course: e.course,
          delta: e.cents / 100,
          cumulative: runningCents / 100,
        };
      });
    }
    const rivalsMap = h2h.get(ps.key);
    if (rivalsMap) {
      ps.rivals = [...rivalsMap.entries()]
        .map(([oppKey, rec]) => ({
          key: oppKey,
          name: byKey.get(oppKey)?.name ?? oppKey,
          rounds: rec.rounds,
          wins: rec.wins,
          losses: rec.losses,
          ties: rec.ties,
          moneyRounds: rec.moneyRounds,
          money: rec.cents / 100,
          oppMoney: rec.oppCents / 100,
        }))
        .sort(
          (a, b) =>
            b.rounds - a.rounds ||
            b.wins - b.losses - (a.wins - a.losses) ||
            a.name.localeCompare(b.name)
        );
    }
  }

  // Most rounds first — the people you actually play with lead the list — and
  // the better scoring average breaks the tie.
  players.sort((a, b) => b.rounds - a.rounds || (a.avgToPar ?? 0) - (b.avgToPar ?? 0));

  const holes = counted.reduce((n, r) => n + r.holes.length, 0);
  return { rounds: counted.length, holes, moneyMoved: money2(moneyMoved), players };
}

/** "+2.4" / "−1.0" / "E" — a to-par figure as golfers write it. */
export function formatToPar(n: number, digits = 0): string {
  const v = Number(n.toFixed(digits));
  if (v === 0) return 'E';
  return v > 0 ? `+${v.toFixed(digits)}` : `−${Math.abs(v).toFixed(digits)}`;
}
