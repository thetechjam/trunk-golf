import type { GameType, Hole, Player, Round, Scores, WolfHole } from '../types';
import { DEFAULT_OPTIONS } from '../types';
import type { PageGame } from './pages';
import { gameMeta } from '../games';
import { skinWinnersByHole } from '../games/skins';
import { wolfOutcomes } from '../games/wolf';
import { vegasHoles } from '../games/vegas';
import { quotaPointsFor } from '../games/quota';
import { junkOnHole, junkMeta } from '../games/junk';
import { ninesHolePoints } from '../games/nines';
import { sixesSegments } from '../games/sixes';
import { BBB, bbbOnHole, bbbMeta } from '../games/bbb';
import { nassauSegments, nassauTeams } from '../games/nassau';
import { matchSegmentSides, resolveSides, type Side } from '../games/matchPlay';
import { memberShort, scrambleSummaryLines, shotsOnHole, teamOf } from '../games/scramble';

/**
 * One worked example per rules page: a small invented round, scored by the
 * app's own engines.
 *
 * The pages print what `compute` and `computeSettlement` make of these, never
 * numbers typed into the copy, so the example cannot say one thing while the
 * app does another — change an engine and the page changes with it, and
 * `site.test.ts` checks the page against a fresh run. The prose around an
 * example therefore describes only what went in (who played, for what, which
 * choices were made), never what came out.
 *
 * Built here rather than from `games/testFixtures.ts`, which is test-only and
 * kept out of the app's build. Each round is set up the way New Round would
 * set it up — Wolf's choices on `round.wolf`, Junk and Bingo Bango Bongo
 * claims on the round, teams on `options` — and is finished, so a match that
 * ended level reads as halved rather than still running.
 *
 * Four invented players, Al, Bo, Cy and Di (and Ed and Fay for a third
 * scramble team), so no example names anybody real.
 */

export interface Example {
  round: Round;
  /** What was played for, in a sentence or two: the inputs, never the outcome. */
  setup: string;
  /** The table's last column, hole by hole, read off the engine where it can be. */
  notes?: (round: Round) => Record<number, string>;
  /** The heading over the notes column. */
  notesLabel?: string;
  /** Lines under the result, from the engine, for what the standings cannot show. */
  extra?: (round: Round) => string[];
  /** "pay" when the payers are teams: "Cy & Di pay Al & Bo $20". */
  payVerb?: 'pays' | 'pay';
}

const NINE_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5];
const NINE_INDEX = [3, 7, 9, 1, 5, 2, 8, 6, 4];
const EIGHTEEN_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const EIGHTEEN_INDEX = [5, 1, 15, 7, 11, 3, 17, 9, 13, 6, 2, 16, 8, 12, 4, 18, 10, 14];

const card = (pars: number[], index: number[]): Hole[] =>
  pars.map((par, i) => ({ number: i + 1, par, strokeIndex: index[i] }));

const NINE = card(NINE_PARS, NINE_INDEX);
const EIGHTEEN = card(EIGHTEEN_PARS, EIGHTEEN_INDEX);

const AL: Player = { id: 'al', name: 'Al' };
const BO: Player = { id: 'bo', name: 'Bo' };
const CY: Player = { id: 'cy', name: 'Cy' };
const DI: Player = { id: 'di', name: 'Di' };
const FOUR = [AL, BO, CY, DI];

/** Scores by player, one number per hole in card order. */
function scores(holes: Hole[], byPlayer: Record<string, number[]>): Scores {
  const out: Scores = {};
  holes.forEach((h, i) => {
    out[h.number] = {};
    for (const [id, row] of Object.entries(byPlayer)) out[h.number][id] = row[i];
  });
  return out;
}

interface RoundSpec {
  game: GameType;
  players: Player[];
  holes: Hole[];
  scores: Record<string, number[]>;
  stake: number;
  options?: Partial<Round['options']>;
  extra?: Partial<Omit<Round, 'options'>>;
}

function round({ game, players, holes, scores: s, stake, options, extra }: RoundSpec): Round {
  return {
    id: `example-${game}`,
    date: '2026-06-06',
    createdAt: 0,
    updatedAt: 0,
    players,
    holes,
    games: [game],
    options: { ...DEFAULT_OPTIONS, ...options, stakes: { [game]: stake } },
    scores: scores(holes, s),
    wolf: {},
    ...extra,
    status: 'finished',
  };
}

const nameOf = (r: Round, id: string): string => r.players.find((p) => p.id === id)?.name ?? id;

/**
 * Who took a hole in a two-sided match, read off the match engine by playing
 * that hole alone: one hole won is a match won 1 up, a halve is a halve.
 */
function holeWinner(r: Round, h: Hole, a: Side, b: Side, game: GameType): string {
  const one = matchSegmentSides(r, [h], a, b, game);
  return one.winner === 'A' ? `${a.label} win the hole` : one.winner === 'B' ? `${b.label} win the hole` : 'Halved';
}

/** The same, worded for one player a side. */
const singular = (note: string): string => note.replace(' win the hole', ' wins the hole');

/** "Al 2 · Bo 1 · Cy 2": a figure per player, in tee order. */
const perPlayer = (r: Round, value: (id: string) => number | string): string =>
  r.players.map((p) => `${p.name} ${value(p.id)}`).join(' · ');

/** A single-hole copy of a round, for engines that only total a whole card. */
const onlyHole = (r: Round, h: Hole): Round => ({ ...r, holes: [h] });

// --- The examples ---------------------------------------------------------

const strokePlay: Example = {
  setup: 'Al, Bo, Cy and Di play nine holes of stroke play for $5, gross: low round takes $5 from each of the others.',
  round: round({
    game: 'strokePlay',
    players: FOUR,
    holes: NINE,
    stake: 5,
    scores: {
      al: [4, 5, 3, 5, 4, 5, 3, 4, 6],
      bo: [5, 4, 4, 6, 5, 4, 3, 5, 5],
      cy: [4, 4, 3, 5, 5, 4, 4, 4, 5],
      di: [6, 5, 3, 6, 4, 5, 3, 5, 6],
    },
  }),
};

const matchPlay: Example = {
  setup:
    'Al and Di play Bo and Cy, best ball, gross, for $10 a man: each player on the side that wins the match collects $10 from one on the side that loses.',
  round: round({
    game: 'matchPlay',
    players: FOUR,
    holes: NINE,
    stake: 10,
    options: { matchPlay: { mode: '2v2', teamA: ['al', 'di'], teamB: ['bo', 'cy'] } },
    scores: {
      al: [4, 4, 3, 5, 4, 4, 3, 4, 5],
      bo: [5, 5, 3, 4, 5, 5, 4, 5, 4],
      cy: [4, 5, 4, 6, 4, 5, 3, 5, 5],
      di: [5, 5, 4, 6, 3, 5, 3, 4, 5],
    },
  }),
  notesLabel: 'Hole',
  notes: (r) => {
    const { a, b } = resolveSides(r, r.options.matchPlay);
    const match = matchSegmentSides(r, r.holes, a, b);
    const out: Record<number, string> = {};
    r.holes.forEach((h, i) => {
      // Holes after a closeout are still played — for the other bets, or for
      // pride — but the match is already decided.
      out[h.number] = match.decided && i >= match.holesPlayed ? 'Match already over' : holeWinner(r, h, a, b, 'matchPlay');
    });
    return out;
  },
};

const skins: Example = {
  setup: 'Al, Bo, Cy and Di play nine holes of skins for $2 a skin, gross, with ties carrying over.',
  round: round({
    game: 'skins',
    players: FOUR,
    holes: NINE,
    stake: 2,
    scores: {
      al: [4, 5, 3, 5, 4, 4, 3, 4, 5],
      bo: [4, 4, 3, 6, 4, 5, 3, 5, 5],
      cy: [5, 5, 3, 4, 4, 5, 4, 5, 6],
      di: [5, 5, 4, 5, 4, 5, 2, 5, 6],
    },
  }),
  notesLabel: 'Skins',
  notes: (r) => {
    const won = skinWinnersByHole(r);
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const w = won[h.number];
      out[h.number] = w ? `${nameOf(r, w.playerId)} wins ${w.skins} ${w.skins === 1 ? 'skin' : 'skins'}` : 'Tied — carries';
    }
    return out;
  },
};

const stableford: Example = {
  setup:
    'Al, Bo, Cy and Di play nine holes of standard Stableford, gross, for $1 a point: every point between two players is worth $1.',
  round: round({
    game: 'stableford',
    players: FOUR,
    holes: NINE,
    stake: 1,
    scores: {
      al: [5, 4, 3, 6, 4, 5, 2, 5, 5],
      bo: [4, 5, 4, 5, 5, 4, 3, 4, 7],
      cy: [6, 4, 3, 5, 4, 6, 4, 5, 6],
      di: [4, 6, 5, 4, 5, 5, 3, 6, 5],
    },
  }),
  notesLabel: 'Points',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const one = gameMeta('stableford').compute(onlyHole(r, h));
      const pts = Object.fromEntries(one.standings.map((s) => [s.playerId, s.value]));
      out[h.number] = perPlayer(r, (id) => pts[id]);
    }
    return out;
  },
};

/** Who is wolf on each hole and what they did, as New Round's rotation sets it. */
function wolfHoles(choices: WolfHole['choice'][]): Record<number, WolfHole> {
  const out: Record<number, WolfHole> = {};
  choices.forEach((choice, i) => {
    out[i + 1] = { wolfPlayerId: FOUR[i % FOUR.length].id, choice };
  });
  return out;
}

const wolf: Example = {
  setup:
    'Al, Bo, Cy and Di play eight holes of Wolf for $1 a point, gross, with the default multipliers: a lone wolf plays for 2 points, a blind wolf for 3. The wolf rotates in tee order, so each of them is the wolf twice.',
  round: round({
    game: 'wolf',
    players: FOUR,
    holes: NINE.slice(0, 8),
    stake: 1,
    scores: {
      al: [4, 4, 3, 5, 5, 4, 3, 4],
      bo: [5, 3, 4, 4, 4, 5, 3, 5],
      cy: [4, 5, 2, 6, 5, 5, 4, 5],
      di: [5, 5, 3, 5, 5, 4, 3, 3],
    },
    extra: {
      wolf: wolfHoles([
        { type: 'partner', partnerId: 'cy' },
        { type: 'lone' },
        { type: 'partner', partnerId: 'di' },
        { type: 'blind' },
        { type: 'partner', partnerId: 'bo' },
        { type: 'lone' },
        { type: 'partner', partnerId: 'al' },
        { type: 'partner', partnerId: 'bo' },
      ]),
    },
  }),
  notesLabel: 'Wolf',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const o of wolfOutcomes(r)) {
      const wolfName = nameOf(r, o.wolfId);
      const call =
        o.choice === 'partner'
          ? `${wolfName} takes ${nameOf(r, o.side[1])}`
          : o.choice === 'lone'
            ? `${wolfName} goes lone (×${o.multiplier})`
            : `${wolfName} goes blind (×${o.multiplier})`;
      const result = o.result === 'won' ? 'wolf wins' : o.result === 'lost' ? 'wolf loses' : 'push';
      out[o.hole] = `${call} — ${result}`;
    }
    return out;
  },
};

const vegas: Example = {
  setup:
    'Al and Bo play Cy and Di at Vegas for 25¢ a point, gross, with the birdie flip on. Each side’s two scores make one number, low score first.',
  round: round({
    game: 'vegas',
    players: FOUR,
    holes: NINE.slice(0, 6),
    stake: 0.25,
    options: { vegas: { mode: '2v2', teamA: ['al', 'bo'], teamB: ['cy', 'di'] } },
    scores: {
      al: [4, 5, 3, 5, 4, 5],
      bo: [5, 4, 4, 6, 3, 4],
      cy: [4, 4, 3, 5, 5, 4],
      di: [6, 5, 3, 7, 4, 5],
    },
  }),
  notesLabel: 'Numbers',
  notes: (r) => {
    const { a, b } = resolveSides(r, r.options.vegas);
    const out: Record<number, string> = {};
    for (const h of vegasHoles(r).holes) {
      const flip = h.aFlipped ? ` (${a.label} flipped)` : h.bFlipped ? ` (${b.label} flipped)` : '';
      const who = h.swing > 0 ? a.label : h.swing < 0 ? b.label : null;
      out[h.hole] = `${h.a} v ${h.b}${flip} — ${who ? `${who} +${Math.abs(h.swing)}` : 'push'}`;
    }
    return out;
  },
};

const quota: Example = {
  setup:
    'Al, Bo, Cy and Di play nine holes of Quota for $1 a point. Their handicaps for the nine are 2, 4, 6 and 9, so their targets are 18 points less those strokes.',
  round: round({
    game: 'quota',
    players: [
      { ...AL, handicap: 2 },
      { ...BO, handicap: 4 },
      { ...CY, handicap: 6 },
      { ...DI, handicap: 9 },
    ],
    holes: NINE,
    stake: 1,
    scores: {
      al: [4, 4, 3, 5, 4, 5, 3, 4, 5],
      bo: [5, 4, 3, 6, 5, 4, 4, 5, 5],
      cy: [5, 5, 4, 6, 4, 5, 3, 5, 6],
      di: [5, 6, 4, 6, 5, 5, 4, 5, 7],
    },
  }),
  notesLabel: 'Points',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      out[h.number] = perPlayer(r, (id) => quotaPointsFor((r.scores[h.number]?.[id] ?? 0) - h.par));
    }
    return out;
  },
};

const junk: Example = {
  setup:
    'Al, Bo, Cy and Di play $1 junk alongside their round. The scores do not decide junk; what was claimed on each hole does.',
  round: round({
    game: 'junk',
    players: FOUR,
    holes: NINE,
    stake: 1,
    scores: {
      al: [4, 5, 3, 5, 4, 5, 3, 4, 6],
      bo: [4, 4, 4, 6, 5, 4, 3, 5, 5],
      cy: [5, 4, 3, 5, 4, 4, 4, 4, 5],
      di: [6, 5, 4, 6, 4, 5, 2, 5, 6],
    },
    extra: {
      junk: {
        1: { bo: ['sandie'] },
        3: { al: ['greenie'], cy: ['polie'] },
        5: { di: ['barkie', 'sandie'] },
        6: { bo: ['chipIn'] },
        7: { di: ['greenie'] },
        8: { cy: ['arnie'] },
      },
    },
  }),
  notesLabel: 'Claimed',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const rows = junkOnHole(r, h.number);
      out[h.number] = rows.length
        ? rows.map((row) => `${row.name}: ${row.kinds.map((k) => junkMeta(k).label.toLowerCase()).join(', ')}`).join(' · ')
        : '—';
    }
    return out;
  },
};

const nassau: Example = {
  setup:
    'Al plays Bo, gross, a $5 Nassau with auto-press on: $5 on the front nine, $5 on the back, $5 on the eighteen, and $5 on every press.',
  round: round({
    game: 'nassau',
    players: [AL, BO],
    holes: EIGHTEEN,
    stake: 5,
    options: { autoPress: true, nassau: { mode: '1v1', teamA: ['al'], teamB: ['bo'] } },
    scores: {
      al: [5, 5, 3, 6, 4, 4, 3, 5, 6, 4, 4, 4, 5, 4, 4, 3, 5, 5],
      bo: [4, 4, 3, 5, 5, 4, 4, 4, 5, 5, 5, 3, 5, 4, 5, 3, 4, 6],
    },
  }),
  notesLabel: 'Hole',
  notes: (r) => {
    const { a, b } = nassauTeams(r);
    // "Auto-press", or "A press": the bet's name stays lower case where it
    // can (BRAND.md), and a capital at the start of a cell is the only place
    // it would otherwise get one.
    const presses = new Map(
      nassauSegments(r)
        .filter((s) => s.isPress)
        .map((s) => [s.holes[0].number, s.isAuto ? 'Auto-press starts' : 'A press starts'])
    );
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const won = singular(holeWinner(r, h, a, b, 'nassau'));
      const press = presses.get(h.number);
      out[h.number] = press ? `${press} · ${won}` : won;
    }
    return out;
  },
};

const nines: Example = {
  setup: 'Al, Bo and Cy play nine holes of Nine Point for $1 a point, gross.',
  round: round({
    game: 'nines',
    players: [AL, BO, CY],
    holes: NINE,
    stake: 1,
    scores: {
      al: [4, 5, 3, 5, 4, 4, 3, 5, 5],
      bo: [5, 4, 3, 6, 4, 5, 4, 4, 5],
      cy: [5, 6, 4, 4, 5, 4, 3, 4, 5],
    },
  }),
  notesLabel: 'Points',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const s = r.players.map((p) => r.scores[h.number][p.id] as number) as [number, number, number];
      const pts = ninesHolePoints(s);
      out[h.number] = r.players.map((p, i) => `${p.name} ${pts[i]}`).join(' · ');
    }
    return out;
  },
};

const sixes: Example = {
  setup:
    'Al, Bo, Cy and Di play nine holes of Sixes for $5 a segment, gross. On nine holes the segments are three holes each.',
  round: round({
    game: 'sixes',
    players: FOUR,
    holes: NINE,
    stake: 5,
    scores: {
      al: [4, 5, 3, 5, 4, 5, 4, 4, 5],
      bo: [5, 4, 4, 5, 4, 5, 3, 4, 6],
      cy: [5, 5, 3, 4, 5, 4, 2, 5, 5],
      di: [5, 5, 4, 6, 5, 5, 3, 5, 6],
    },
  }),
  notesLabel: 'Hole',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const seg of sixesSegments(r)) {
      const match = matchSegmentSides(r, seg.holes, seg.a, seg.b, 'sixes');
      seg.holes.forEach((h, i) => {
        const won =
          match.decided && i >= match.holesPlayed ? 'Segment already won' : holeWinner(r, h, seg.a, seg.b, 'sixes');
        out[h.number] = i === 0 ? `${seg.a.label} v ${seg.b.label} · ${won}` : won;
      });
    }
    return out;
  },
};

const bbb: Example = {
  setup: 'Al, Bo, Cy and Di play six holes of Bingo Bango Bongo for $1 a point.',
  round: round({
    game: 'bbb',
    players: FOUR,
    holes: NINE.slice(0, 6),
    stake: 1,
    scores: {
      al: [4, 5, 3, 5, 4, 4],
      bo: [5, 4, 3, 6, 4, 5],
      cy: [5, 5, 4, 5, 5, 4],
      di: [6, 5, 4, 6, 4, 5],
    },
    extra: {
      bbb: {
        1: { bingo: 'al', bango: 'cy', bongo: 'al' },
        2: { bingo: 'bo', bango: 'bo', bongo: 'bo' },
        3: { bingo: 'cy', bango: 'al', bongo: 'al' },
        4: { bingo: 'di', bango: 'al', bongo: 'cy' },
        5: { bingo: 'al', bango: 'di', bongo: 'di' },
        6: { bingo: 'cy', bango: 'cy', bongo: 'al' },
      },
    },
  }),
  notesLabel: 'Points',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      const on = bbbOnHole(r, h.number);
      out[h.number] = BBB.filter((k) => on[k.id])
        .map((k) => `${bbbMeta(k.id).label} ${nameOf(r, on[k.id]!)}`)
        .join(' · ');
    }
    return out;
  },
};

/**
 * Built as Scramble setup builds one: a `Player` per team, named after it,
 * stroke play between them scored gross, and the members on
 * `options.scramble`. Every tee shot is credited, so the minimum has a count.
 */
const scrambleTeams = [
  { id: 't1', name: 'Al & Bo', members: ['Al', 'Bo'] },
  { id: 't2', name: 'Cy & Di', members: ['Cy', 'Di'] },
  { id: 't3', name: 'Ed & Fay', members: ['Ed', 'Fay'] },
];

const scramble: Example = {
  setup:
    'Three teams of two play a nine-hole scramble for $20 a team, with each player’s tee shot to be used at least three times. Low team takes $20 from each of the others.',
  payVerb: 'pay',
  round: round({
    game: 'strokePlay',
    players: scrambleTeams.map((t) => ({ id: t.id, name: t.name })),
    holes: NINE,
    stake: 20,
    options: {
      scramble: { teams: scrambleTeams.map((t) => ({ id: t.id, members: t.members })), minDrives: 3 },
    },
    scores: {
      t1: [4, 3, 3, 4, 4, 3, 2, 4, 4],
      t2: [3, 4, 3, 5, 3, 4, 3, 4, 4],
      t3: [4, 4, 2, 4, 4, 4, 3, 3, 5],
    },
    extra: {
      id: 'example-scramble',
      shots: Object.fromEntries(
        NINE.map((h, i) => [
          h.number,
          { t1: [i % 3 === 0 ? 1 : 0], t2: [i % 2], t3: [i < 4 ? 0 : 1] },
        ])
      ),
    },
  }),
  notesLabel: 'Tee shot used',
  notes: (r) => {
    const out: Record<number, string> = {};
    for (const h of r.holes) {
      out[h.number] = r.players
        .map((p) => {
          const team = teamOf(r, p.id);
          const drive = shotsOnHole(r, h.number, p.id)[0];
          return team && drive != null && drive >= 0 ? memberShort(team, drive) : '—';
        })
        .join(' · ');
    }
    return out;
  },
  extra: (r) => scrambleSummaryLines(r),
};

export const EXAMPLES: Record<PageGame, Example> = {
  strokePlay,
  matchPlay,
  skins,
  stableford,
  wolf,
  vegas,
  quota,
  junk,
  nassau,
  nines,
  sixes,
  bbb,
  scramble,
};
