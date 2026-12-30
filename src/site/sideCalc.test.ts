import { describe, it, expect } from 'vitest';
import { DEFAULT_OPTIONS, type Round, type WolfChoice as RoundWolfChoice } from '../types';
import { nassauMoney, nassauSegments } from '../games/nassau';
import { matchSegmentSides, resolveSides } from '../games/matchPlay';
import { computeWolf, wolfMoney } from '../games/wolf';
import { computeSettlement } from '../games/settlement';
import {
  BLIND_WOLF_POINTS,
  LONE_WOLF_POINTS,
  nassauResult,
  wolfHolePoints,
  wolfResult,
  type NassauOutcome,
  type WolfChoice,
  type WolfHoleResult,
} from './sideCalc';

function makeHoles(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    par: 4,
    strokeIndex: i + 1,
  }));
}

function makeNassauRound(opts: {
  mode: '1v1' | '2v2';
  stake: number;
  /** Per-hole outcome: 1 = A wins, -1 = B wins, 0 = halved. */
  holeResults: number[];
  presses?: number[];
  autoPress?: boolean;
}): Round {
  const players =
    opts.mode === '1v1'
      ? [
          { id: 'a0', name: 'Al' },
          { id: 'b0', name: 'Bo' },
        ]
      : [
          { id: 'a0', name: 'Al' },
          { id: 'a1', name: 'Bo' },
          { id: 'b0', name: 'Cy' },
          { id: 'b1', name: 'Di' },
        ];
  const teamA = opts.mode === '1v1' ? ['a0'] : ['a0', 'a1'];
  const teamB = opts.mode === '1v1' ? ['b0'] : ['b0', 'b1'];
  const holes = makeHoles(opts.holeResults.length);
  const scores: Round['scores'] = {};
  opts.holeResults.forEach((res, i) => {
    const h = i + 1;
    const aScore = res === 1 ? 3 : 4;
    const bScore = res === -1 ? 3 : 4;
    scores[h] = {};
    for (const id of teamA) scores[h][id] = aScore;
    for (const id of teamB) scores[h][id] = bScore;
  });

  return {
    id: `nassau-test-${opts.mode}-${opts.stake}`,
    date: '2026-06-15',
    createdAt: 0,
    updatedAt: 0,
    players,
    holes,
    games: ['nassau'],
    options: {
      ...DEFAULT_OPTIONS,
      autoPress: opts.autoPress ?? false,
      nassau: { mode: opts.mode, teamA, teamB },
      stakes: { nassau: opts.stake },
    },
    scores,
    wolf: {},
    presses: opts.presses,
    status: 'finished',
  };
}

function nassauSummaryFromRound(round: Round) {
  const { a, b } = resolveSides(round, round.options.nassau);
  const segs = nassauSegments(round);
  const outcomeOf = (label: string): NassauOutcome => {
    const seg = segs.find((s) => !s.isPress && s.label === label);
    if (!seg) return 'halved';
    const w = matchSegmentSides(round, seg.holes, a, b, 'nassau').winner;
    return w ?? 'halved';
  };
  let pressesA = 0;
  let pressesB = 0;
  for (const seg of segs.filter((s) => s.isPress)) {
    const w = matchSegmentSides(round, seg.holes, a, b, 'nassau').winner;
    if (w === 'A') pressesA += 1;
    else if (w === 'B') pressesB += 1;
  }
  return {
    front: outcomeOf('Front'),
    back: outcomeOf('Back'),
    overall: outcomeOf('Total'),
    pressesA,
    pressesB,
  };
}

interface WolfHoleScript {
  choice: WolfChoice;
  result: WolfHoleResult;
}

function makeWolfRound(playerNames: string[], stake: number, script: WolfHoleScript[]): Round {
  const players = playerNames.map((name, i) => ({ id: `p${i}`, name }));
  const holes = makeHoles(script.length);
  const scores: Round['scores'] = {};
  const wolf: Round['wolf'] = {};

  script.forEach((step, idx) => {
    const holeNum = idx + 1;
    const wolfIdx = idx % players.length;
    const wolfId = players[wolfIdx].id;
    let choice: RoundWolfChoice;
    let side: number[];
    if (step.choice.type === 'partner') {
      choice = { type: 'partner', partnerId: players[step.choice.partnerIndex].id };
      side = [wolfIdx, step.choice.partnerIndex];
    } else if (step.choice.type === 'lone') {
      choice = { type: 'lone' };
      side = [wolfIdx];
    } else {
      choice = { type: 'blind' };
      side = [wolfIdx];
    }
    wolf[holeNum] = { wolfPlayerId: wolfId, choice };

    scores[holeNum] = {};
    for (let p = 0; p < players.length; p += 1) {
      const inWolfSide = side.includes(p);
      if (step.result === 'push') {
        scores[holeNum][players[p].id] = 4;
      } else if (step.result === 'wolf') {
        scores[holeNum][players[p].id] = inWolfSide ? 3 : 5;
      } else {
        scores[holeNum][players[p].id] = inWolfSide ? 5 : 3;
      }
    }
  });

  return {
    id: `wolf-test-${playerNames.length}-${stake}`,
    date: '2026-06-15',
    createdAt: 0,
    updatedAt: 0,
    players,
    holes,
    games: ['wolf'],
    options: {
      ...DEFAULT_OPTIONS,
      loneWolfMultiplier: LONE_WOLF_POINTS,
      blindWolfMultiplier: BLIND_WOLF_POINTS,
      stakes: { wolf: stake },
    },
    scores,
    wolf,
    status: 'finished',
  };
}

describe('nassauResult — matches Trunk engine 100%', () => {
  it('matches nassauMoney + computeSettlement on a 1v1 18-hole round with auto-presses', () => {
    const round = makeNassauRound({
      mode: '1v1',
      stake: 5,
      // Front: A wins 1,2 (triggers auto-press on 3), B wins 3,4, rest halved -> Front halved, press B
      // Back: A wins 10,11,12,13 -> Back A, auto-presses A; Overall A
      holeResults: [1, 1, -1, -1, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0],
      autoPress: true,
    });
    const engineNet = nassauMoney(round, 5);
    const engineSettle = computeSettlement(round);
    const picked = nassauSummaryFromRound(round);

    const calc = nassauResult({
      mode: '1v1',
      stake: '5',
      sideA: ['Al'],
      sideB: ['Bo'],
      front: picked.front,
      back: picked.back,
      overall: picked.overall,
      pressesA: String(picked.pressesA),
      pressesB: String(picked.pressesB),
    });

    expect(calc.kind).toBe('settled');
    if (calc.kind !== 'settled') return;
    expect(calc.nets.map((n) => n.amount)).toEqual([engineNet.a0, engineNet.b0]);
    expect(calc.nets.map((n) => n.amount)).toEqual([engineSettle.totals.a0, engineSettle.totals.b0]);
    expect(calc.payments).toEqual(engineSettle.transactions);
    expect(calc.nets.reduce((s, n) => s + n.cents, 0)).toBe(0);
  });

  it.each([0.3, 2.5, 10])(
    'matches nassauMoney + computeSettlement on a 2v2 round at $%s per bet (per-player stake)',
    (stake) => {
      const round = makeNassauRound({
        mode: '2v2',
        stake,
        // Front: A wins; Back: B wins; Total: A wins; manual press on 14 won by B
        holeResults: [1, 1, 1, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, -1, 0, 0, 0, 0],
        presses: [14],
      });
      const engineSettle = computeSettlement(round);
      const picked = nassauSummaryFromRound(round);

      const calc = nassauResult({
        mode: '2v2',
        stake: String(stake),
        sideA: ['Al', 'Bo'],
        sideB: ['Cy', 'Di'],
        front: picked.front,
        back: picked.back,
        overall: picked.overall,
        pressesA: String(picked.pressesA),
        pressesB: String(picked.pressesB),
      });

      expect(calc.kind).toBe('settled');
      if (calc.kind !== 'settled') return;
      expect(calc.nets.map((n) => n.amount)).toEqual([
        engineSettle.totals.a0,
        engineSettle.totals.a1,
        engineSettle.totals.b0,
        engineSettle.totals.b1,
      ]);
      expect(calc.payments).toEqual(engineSettle.transactions);
      expect(calc.nets.reduce((s, n) => s + n.cents, 0)).toBe(0);
    }
  );

  it('handles all-even Nassau with zero payments', () => {
    const calc = nassauResult({
      mode: '2v2',
      stake: '5',
      sideA: ['Al', 'Bo'],
      sideB: ['Cy', 'Di'],
      front: 'A',
      back: 'B',
      overall: 'halved',
      pressesA: '1',
      pressesB: '1',
    });
    expect(calc.kind).toBe('settled');
    if (calc.kind !== 'settled') return;
    expect(calc.nets.every((n) => n.cents === 0)).toBe(true);
    expect(calc.payments).toEqual([]);
    expect(calc.summary).toContain('Everyone is even.');
  });

  it('validates unselected bets, bad stakes, bad presses, blank and duplicate names', () => {
    const missing = nassauResult({
      mode: '1v1',
      stake: '5',
      sideA: ['Al'],
      sideB: ['Bo'],
      front: null,
      back: 'halved',
      overall: null,
      pressesA: '0',
      pressesB: '0',
    });
    expect(missing).toMatchObject({ kind: 'invalid', fields: ['front', 'overall'] });

    expect(
      nassauResult({
        mode: '1v1',
        stake: '0',
        sideA: ['Al'],
        sideB: ['Bo'],
        front: 'A',
        back: 'B',
        overall: 'halved',
        pressesA: '0',
        pressesB: '0',
      })
    ).toMatchObject({ kind: 'invalid', fields: ['stake'] });

    expect(
      nassauResult({
        mode: '1v1',
        stake: '10000.01',
        sideA: ['Al'],
        sideB: ['Bo'],
        front: 'A',
        back: 'B',
        overall: 'halved',
        pressesA: '0',
        pressesB: '0',
      })
    ).toMatchObject({ kind: 'invalid', fields: ['stake'] });

    expect(
      nassauResult({
        mode: '1v1',
        stake: '5',
        sideA: ['Al'],
        sideB: ['al '],
        front: 'A',
        back: 'B',
        overall: 'halved',
        pressesA: '0',
        pressesB: '0',
      })
    ).toMatchObject({ kind: 'invalid', fields: ['sideA-0', 'sideB-0'] });

    expect(
      nassauResult({
        mode: '1v1',
        stake: '5',
        sideA: [''],
        sideB: ['Bo'],
        front: 'A',
        back: 'B',
        overall: 'halved',
        pressesA: '0',
        pressesB: '0',
      })
    ).toMatchObject({ kind: 'invalid', fields: ['sideA-0'] });

    expect(
      nassauResult({
        mode: '1v1',
        stake: '5',
        sideA: ['Al'],
        sideB: ['Bo'],
        front: 'A',
        back: 'B',
        overall: 'halved',
        pressesA: '-1',
        pressesB: '1.5',
      })
    ).toMatchObject({ kind: 'invalid', fields: ['pressesA', 'pressesB'] });
  });
});

describe('wolfHolePoints and wolfResult — matches Trunk engine 100%', () => {
  const fourPlayerScript: WolfHoleScript[] = [
    { choice: { type: 'partner', partnerIndex: 2 }, result: 'wolf' }, // wolf 0 + partner 2 win (+1 each)
    { choice: { type: 'partner', partnerIndex: 0 }, result: 'opponents' }, // wolf 1 + partner 0 lose -> 2,3 (+1 each)
    { choice: { type: 'lone' }, result: 'wolf' }, // wolf 2 lone win (+2)
    { choice: { type: 'lone' }, result: 'opponents' }, // wolf 3 lone loss -> 0,1,2 (+1 each)
    { choice: { type: 'blind' }, result: 'wolf' }, // wolf 0 blind win (+3)
    { choice: { type: 'blind' }, result: 'opponents' }, // wolf 1 blind loss -> 0,2,3 (+1 each)
    { choice: { type: 'partner', partnerIndex: 3 }, result: 'push' }, // push
  ];

  const threePlayerScript: WolfHoleScript[] = [
    { choice: { type: 'partner', partnerIndex: 1 }, result: 'wolf' }, // 0 & 1 win (+1 each)
    { choice: { type: 'partner', partnerIndex: 2 }, result: 'opponents' }, // 0 wins (+1)
    { choice: { type: 'lone' }, result: 'wolf' }, // 2 wins (+2)
    { choice: { type: 'lone' }, result: 'opponents' }, // 1 & 2 win (+1 each)
    { choice: { type: 'blind' }, result: 'wolf' }, // 1 wins (+3)
    { choice: { type: 'blind' }, result: 'opponents' }, // 0 & 1 win (+1 each)
    { choice: { type: 'lone' }, result: 'push' }, // push
  ];

  it.each([0.3, 2.5, 5])(
    'matches computeWolf + wolfMoney + computeSettlement for 4 players at $%s/pt',
    (stake) => {
      const names = ['Al', 'Bo', 'Cy', 'Di'];
      const round = makeWolfRound(names, stake, fourPlayerScript);
      const engineResult = computeWolf(round);
      const engineMoney = wolfMoney(round, stake);
      const engineSettle = computeSettlement(round);

      const totals = [0, 0, 0, 0];
      fourPlayerScript.forEach((step, idx) => {
        const deltas = wolfHolePoints({
          playerCount: 4,
          wolfIndex: idx % 4,
          choice: step.choice,
          result: step.result,
        });
        deltas.forEach((d, i) => (totals[i] += d));
      });

      const enginePointsById = Object.fromEntries(
        engineResult.standings.map((s) => [s.playerId!, s.value])
      );
      expect(totals).toEqual([
        enginePointsById.p0,
        enginePointsById.p1,
        enginePointsById.p2,
        enginePointsById.p3,
      ]);

      const calc = wolfResult({
        stake: String(stake),
        players: names.map((name, i) => ({ name, points: String(totals[i]) })),
      });
      expect(calc.kind).toBe('settled');
      if (calc.kind !== 'settled') return;

      expect(calc.nets.map((n) => n.amount)).toEqual([
        engineSettle.totals.p0,
        engineSettle.totals.p1,
        engineSettle.totals.p2,
        engineSettle.totals.p3,
      ]);
      // Engine raw money matches rounded cents.
      expect(calc.nets.map((n) => n.cents)).toEqual(
        ['p0', 'p1', 'p2', 'p3'].map((id) => Math.round(engineMoney[id] * 100))
      );
      expect(calc.payments).toEqual(engineSettle.transactions);
      expect(calc.nets.reduce((s, n) => s + n.cents, 0)).toBe(0);
    }
  );

  it.each([0.3, 2.5, 1])(
    'matches computeWolf + wolfMoney + computeSettlement for 3 players at $%s/pt (exact zero-sum)',
    (stake) => {
      const names = ['Al', 'Bo', 'Cy'];
      const round = makeWolfRound(names, stake, threePlayerScript);
      const engineResult = computeWolf(round);
      const engineSettle = computeSettlement(round);

      const totals = [0, 0, 0];
      threePlayerScript.forEach((step, idx) => {
        const deltas = wolfHolePoints({
          playerCount: 3,
          wolfIndex: idx % 3,
          choice: step.choice,
          result: step.result,
        });
        deltas.forEach((d, i) => (totals[i] += d));
      });

      const enginePointsById = Object.fromEntries(
        engineResult.standings.map((s) => [s.playerId!, s.value])
      );
      expect(totals).toEqual([enginePointsById.p0, enginePointsById.p1, enginePointsById.p2]);

      const calc = wolfResult({
        stake: String(stake),
        players: names.map((name, i) => ({ name, points: String(totals[i]) })),
      });
      expect(calc.kind).toBe('settled');
      if (calc.kind !== 'settled') return;

      expect(calc.nets.map((n) => n.amount)).toEqual([
        engineSettle.totals.p0,
        engineSettle.totals.p1,
        engineSettle.totals.p2,
      ]);
      expect(calc.payments).toEqual(engineSettle.transactions);
      expect(calc.nets.reduce((s, n) => s + n.cents, 0)).toBe(0);
    }
  );

  it('handles all-even Wolf with zero payments and validates bad inputs', () => {
    const even = wolfResult({
      stake: '2',
      players: [
        { name: 'Al', points: '5' },
        { name: 'Bo', points: '5' },
        { name: 'Cy', points: '5' },
      ],
    });
    expect(even.kind).toBe('settled');
    if (even.kind === 'settled') {
      expect(even.payments).toEqual([]);
      expect(even.nets.every((n) => n.cents === 0)).toBe(true);
    }

    expect(
      wolfResult({
        stake: '2',
        players: [
          { name: 'Al', points: '1' },
          { name: 'Bo', points: '-2' },
          { name: 'Cy', points: '1.5' },
        ],
      })
    ).toMatchObject({ kind: 'invalid', fields: ['points-1', 'points-2'] });

    expect(
      wolfResult({
        stake: '10000',
        players: [
          { name: 'Al', points: '2' },
          { name: 'Bo', points: '1' },
          { name: 'Cy', points: '0' },
        ],
      }).kind
    ).toBe('settled');

    expect(() =>
      wolfHolePoints({
        playerCount: 3,
        wolfIndex: 1,
        choice: { type: 'partner', partnerIndex: 1 },
        result: 'wolf',
      })
    ).toThrow(RangeError);
  });
});
