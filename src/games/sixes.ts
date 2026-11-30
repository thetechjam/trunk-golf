import type { Round, Hole, GameResult, GameStanding } from '../types';
import { matchSegmentSides, matchStrokesFor, matchStrokesNote, type Side } from './matchPlay';
import { creditSide, zeroNet, type MoneyFn } from './moneyModels';

export interface SixesSegment {
  /** 1-based segment index (1, 2, 3). */
  index: number;
  label: string;
  holes: Hole[];
  a: Side;
  b: Side;
}

/**
 * Splits a 4-player round into three rotating 2v2 segments (6-6-6 on 18 holes,
 * 3-3-3 on 9 holes) so every player partners with every other player once:
 *   Seg 1: P0 & P1 vs P2 & P3
 *   Seg 2: P0 & P2 vs P1 & P3
 *   Seg 3: P0 & P3 vs P1 & P2
 */
export function sixesSegments(round: Round): SixesSegment[] {
  if (round.players.length !== 4 || round.holes.length === 0) return [];
  const [p0, p1, p2, p3] = round.players;
  const pairings: [Side, Side][] = [
    [
      { ids: [p0.id, p1.id], label: `${p0.name} & ${p1.name}` },
      { ids: [p2.id, p3.id], label: `${p2.name} & ${p3.name}` },
    ],
    [
      { ids: [p0.id, p2.id], label: `${p0.name} & ${p2.name}` },
      { ids: [p1.id, p3.id], label: `${p1.name} & ${p3.name}` },
    ],
    [
      { ids: [p0.id, p3.id], label: `${p0.name} & ${p3.name}` },
      { ids: [p1.id, p2.id], label: `${p1.name} & ${p2.name}` },
    ],
  ];

  const chunk = Math.max(1, Math.ceil(round.holes.length / 3));
  const out: SixesSegment[] = [];

  for (let i = 0; i < 3; i += 1) {
    const holes = round.holes.slice(i * chunk, (i + 1) * chunk);
    if (holes.length === 0) continue;
    const first = holes[0].number;
    const last = holes[holes.length - 1].number;
    const [a, b] = pairings[i];
    out.push({
      index: i + 1,
      label: first === last ? `Hole ${first}` : `Holes ${first}–${last}`,
      holes,
      a,
      b,
    });
  }

  return out;
}

/** Returns the active Sixes segment for a given hole number, if any. */
export function sixesSegmentForHole(round: Round, holeNumber: number): SixesSegment | null {
  return (
    sixesSegments(round).find((seg) => seg.holes.some((h) => h.number === holeNumber)) ?? null
  );
}

/** Rotating 2v2 best-ball match play across three 6-hole (or 3-hole) segments. */
export function computeSixes(round: Round): GameResult {
  if (round.players.length !== 4) {
    return {
      gameType: 'sixes',
      title: 'Sixes (6-6-6)',
      status: 'Needs 4 players',
      standings: [],
      note: 'Sixes is a 4-player game with rotating partners.',
    };
  }

  const segments = sixesSegments(round);
  const wins: Record<string, number> = {};
  round.players.forEach((p) => (wins[p.id] = 0));

  const standings: GameStanding[] = segments.map((seg, i) => {
    const res = matchSegmentSides(round, seg.holes, seg.a, seg.b, 'sixes');
    if (res.winner === 'A') seg.a.ids.forEach((id) => (wins[id] += 1));
    else if (res.winner === 'B') seg.b.ids.forEach((id) => (wins[id] += 1));
    return {
      label: `${seg.label} · ${seg.a.label} vs ${seg.b.label}`,
      detail: res.status,
      value: i,
      rank: i + 1,
      isLeader: false,
    };
  });

  const maxWins = Math.max(...Object.values(wins));
  let status: string;
  if (maxWins === 0) {
    status = round.status === 'finished' ? 'No segments won' : 'Rotating every 6 holes';
  } else {
    const leaders = round.players.filter((p) => wins[p.id] === maxWins);
    const label = leaders.length <= 2 ? leaders.map((p) => p.name).join(' & ') : `${leaders.length} tied`;
    status = `${label} · ${maxWins} ${maxWins === 1 ? 'win' : 'wins'}`;
  }

  const allSides = segments[0];
  const shots = allSides
    ? matchStrokesNote(round, matchStrokesFor(round, allSides.a, allSides.b, 'sixes'))
    : undefined;

  return {
    gameType: 'sixes',
    title: 'Sixes (6-6-6)',
    status,
    standings,
    note: shots ? `90% four-ball off low · ${shots}` : 'Rotating 2v2 partners every 6 holes',
  };
}

/** Each segment won pays `stake` per player from the losing pair to the winning pair. */
export const sixesMoney: MoneyFn = (round, stake) => {
  const net = zeroNet(round);
  if (round.players.length !== 4) return net;
  for (const seg of sixesSegments(round)) {
    const res = matchSegmentSides(round, seg.holes, seg.a, seg.b, 'sixes');
    creditSide(net, res.winner, seg.a, seg.b, stake);
  }
  return net;
};
