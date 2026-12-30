import type { Side } from '../games/matchPlay';
import { creditSide, fieldNet } from '../games/moneyModels';
import { formatMoney, formatSignedMoney, settleTransactions, type Transaction } from '../games/payments';
import { parseAmount, paymentLine } from './calculator';

/**
 * Pure arithmetic for the Nassau and Wolf calculators embedded on
 * /games/nassau/ and /games/wolf/.
 *
 * Uses the same money models (`creditSide`, `fieldNet`) and fewest-payments
 * search (`settleTransactions`) as Trunk's own engines, evaluated in whole
 * cents so every result sums to $0 with zero floating-point drift and matches
 * `nassauMoney`, `computeWolf`, `wolfMoney` and `computeSettlement` exactly.
 *
 * Pure TypeScript: no DOM, no React, no storage, no fetch.
 */

/** Maximum stake per bet / point ($10,000.00 in cents). */
export const MAX_STAKE_CENTS = 1_000_000;

/** Default Wolf win multipliers — must match DEFAULT_OPTIONS in src/types.ts. */
export const LONE_WOLF_POINTS = 2;
export const BLIND_WOLF_POINTS = 3;

export type NassauMode = '1v1' | '2v2';
export type NassauOutcome = 'A' | 'halved' | 'B';

export interface NassauInput {
  mode: NassauMode;
  stake: string;
  /** 1v1: [playerA], 2v2: [playerA1, playerA2]. */
  sideA: string[];
  /** 1v1: [playerB], 2v2: [playerB1, playerB2]. */
  sideB: string[];
  front: NassauOutcome | null;
  back: NassauOutcome | null;
  overall: NassauOutcome | null;
  pressesA: string;
  pressesB: string;
}

export type WolfChoice =
  | { type: 'partner'; partnerIndex: number }
  | { type: 'lone' }
  | { type: 'blind' };

export type WolfHoleResult = 'wolf' | 'opponents' | 'push';

export interface WolfHoleInput {
  playerCount: 3 | 4;
  wolfIndex: number;
  choice: WolfChoice;
  result: WolfHoleResult;
  loneMultiplier?: number;
  blindMultiplier?: number;
}

export interface WolfPlayerInput {
  name: string;
  points: string;
}

export interface WolfInput {
  stake: string;
  players: WolfPlayerInput[];
}

export interface PlayerNet {
  name: string;
  /** Whole cents; positive = won, negative = owes. */
  cents: number;
  /** Dollars (`cents / 100`). */
  amount: number;
  /** Wolf total points when applicable. */
  points?: number;
}

export type SideCalcResult =
  | { kind: 'invalid'; message: string; fields: string[] }
  | {
      kind: 'settled';
      nets: PlayerNet[];
      payments: Transaction[];
      summary: string;
    };

const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/** Parses a positive dollar stake in whole cents, up to $10,000. */
export function parseStakeCents(raw: string): number | null {
  const cents = parseAmount(raw);
  if (cents == null || cents <= 0 || cents > MAX_STAKE_CENTS) return null;
  return cents;
}

/** Parses a non-negative integer; blank counts as 0. */
export function parseNonNegInt(raw: string): number | null {
  const s = raw.trim();
  if (s === '') return 0;
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function validateNames(
  entries: { field: string; name: string }[]
): { ok: true; names: string[] } | { ok: false; message: string; fields: string[] } {
  const trimmed = entries.map((e) => ({ field: e.field, name: e.name.trim() }));
  const blank = trimmed.filter((e) => !e.name).map((e) => e.field);
  if (blank.length > 0) {
    return {
      ok: false,
      message: 'Give every player a name before calculating.',
      fields: blank,
    };
  }
  const seen = new Map<string, string>();
  for (const e of trimmed) {
    const k = nameKey(e.name);
    const first = seen.get(k);
    if (first !== undefined) {
      return {
        ok: false,
        message: `Two players are called ${e.name} — add an initial to one of them.`,
        fields: [first, e.field],
      };
    }
    seen.set(k, e.field);
  }
  return { ok: true, names: trimmed.map((e) => e.name) };
}

function settleFromCents(
  players: { id: string; name: string; points?: number }[],
  netCents: Record<string, number>
): { nets: PlayerNet[]; payments: Transaction[] } {
  const totals: Record<string, number> = {};
  const nameById: Record<string, string> = {};
  const nets: PlayerNet[] = players.map((p) => {
    const cents = netCents[p.id] ?? 0;
    const amount = cents === 0 ? 0 : cents / 100;
    totals[p.id] = amount;
    nameById[p.id] = p.name;
    return p.points !== undefined
      ? { name: p.name, cents, amount, points: p.points }
      : { name: p.name, cents, amount };
  });
  return { nets, payments: settleTransactions(totals, nameById) };
}

/**
 * Computes Nassau net balances and fewest-payment settlement.
 *
 * Matches Trunk's `nassauMoney` + `computeSettlement`: each bet (front, back,
 * overall, and every press) is worth `stake` per player — every player on the
 * winning side collects `stake` and every player on the losing side pays `stake`.
 */
export function nassauResult(input: NassauInput): SideCalcResult {
  const sideSize = input.mode === '2v2' ? 2 : 1;
  if (input.sideA.length !== sideSize || input.sideB.length !== sideSize) {
    return {
      kind: 'invalid',
      message: `Enter ${sideSize === 1 ? 'one player' : 'two players'} on each side.`,
      fields: [],
    };
  }

  const nameEntries = [
    ...input.sideA.map((name, i) => ({ field: `sideA-${i}`, name })),
    ...input.sideB.map((name, i) => ({ field: `sideB-${i}`, name })),
  ];
  const checkedNames = validateNames(nameEntries);
  if (!checkedNames.ok) {
    return { kind: 'invalid', message: checkedNames.message, fields: checkedNames.fields };
  }

  const stakeCents = parseStakeCents(input.stake);
  if (stakeCents == null) {
    return {
      kind: 'invalid',
      message: 'Enter a stake between $0.01 and $10,000.',
      fields: ['stake'],
    };
  }

  const missingBets: string[] = [];
  const missingLabels: string[] = [];
  if (input.front == null) {
    missingBets.push('front');
    missingLabels.push('Front 9');
  }
  if (input.back == null) {
    missingBets.push('back');
    missingLabels.push('Back 9');
  }
  if (input.overall == null) {
    missingBets.push('overall');
    missingLabels.push('Overall 18');
  }
  if (missingBets.length > 0) {
    const list =
      missingLabels.length === 1
        ? missingLabels[0]
        : `${missingLabels.slice(0, -1).join(', ')} and ${missingLabels[missingLabels.length - 1]}`;
    return {
      kind: 'invalid',
      message: `Pick a result for ${list} before calculating.`,
      fields: missingBets,
    };
  }

  const pressesA = parseNonNegInt(input.pressesA);
  const pressesB = parseNonNegInt(input.pressesB);
  const badPresses: string[] = [];
  if (pressesA == null) badPresses.push('pressesA');
  if (pressesB == null) badPresses.push('pressesB');
  if (badPresses.length > 0) {
    return {
      kind: 'invalid',
      message: 'Presses won must be a whole number (0 or more).',
      fields: badPresses,
    };
  }

  const aNames = checkedNames.names.slice(0, sideSize);
  const bNames = checkedNames.names.slice(sideSize);
  const aIds = aNames.map((_, i) => `a${i}`);
  const bIds = bNames.map((_, i) => `b${i}`);
  const sideA: Side = { ids: aIds, label: aNames.join(' & ') };
  const sideB: Side = { ids: bIds, label: bNames.join(' & ') };

  const netCents: Record<string, number> = {};
  for (const id of [...aIds, ...bIds]) netCents[id] = 0;

  const baseOutcomes: (NassauOutcome | null)[] = [input.front, input.back, input.overall];
  for (const outcome of baseOutcomes) {
    creditSide(netCents, outcome === 'A' || outcome === 'B' ? outcome : null, sideA, sideB, stakeCents);
  }
  if (pressesA! > 0) creditSide(netCents, 'A', sideA, sideB, stakeCents * pressesA!);
  if (pressesB! > 0) creditSide(netCents, 'B', sideA, sideB, stakeCents * pressesB!);

  const players = [
    ...aNames.map((name, i) => ({ id: aIds[i], name })),
    ...bNames.map((name, i) => ({ id: bIds[i], name })),
  ];
  const { nets, payments } = settleFromCents(players, netCents);

  const header = `Nassau (${input.mode}, ${formatMoney(stakeCents / 100)}/bet)`;
  const netLines = nets.map((n) => `${n.name}: ${formatSignedMoney(n.amount)}`);
  const payLines =
    payments.length > 0 ? payments.map(paymentLine) : ['Everyone is even. Nobody pays anybody.'];

  return {
    kind: 'settled',
    nets,
    payments,
    summary: [header, ...netLines, ...payLines].join('\n'),
  };
}

/**
 * Points awarded on one Wolf hole, matching Trunk's `wolfOutcomes` + `computeWolf`:
 * - Push: 0 points to everyone.
 * - Wolf's side wins: partner hole = 1 pt each to Wolf & partner; lone wolf = 2 pts;
 *   blind wolf = 3 pts.
 * - Opponents win: 1 pt to each opponent (regardless of lone/blind call).
 */
export function wolfHolePoints(input: WolfHoleInput): number[] {
  const { playerCount, wolfIndex, choice, result } = input;
  if (wolfIndex < 0 || wolfIndex >= playerCount || !Number.isInteger(wolfIndex)) {
    throw new RangeError(`Invalid wolfIndex ${wolfIndex} for ${playerCount} players`);
  }
  const deltas = Array<number>(playerCount).fill(0);

  let side: number[];
  if (choice.type === 'partner') {
    const p = choice.partnerIndex;
    if (p < 0 || p >= playerCount || !Number.isInteger(p) || p === wolfIndex) {
      throw new RangeError(`Invalid partnerIndex ${p} for wolf ${wolfIndex}`);
    }
    side = [wolfIndex, p];
  } else {
    side = [wolfIndex];
  }

  if (result === 'push') return deltas;

  if (result === 'wolf') {
    const mult =
      choice.type === 'blind'
        ? (input.blindMultiplier ?? BLIND_WOLF_POINTS)
        : choice.type === 'lone'
          ? (input.loneMultiplier ?? LONE_WOLF_POINTS)
          : 1;
    for (const idx of side) deltas[idx] += mult;
  } else {
    for (let idx = 0; idx < playerCount; idx += 1) {
      if (!side.includes(idx)) deltas[idx] += 1;
    }
  }
  return deltas;
}

/**
 * Computes Wolf net balances and fewest-payment settlement from player point totals.
 *
 * Matches Trunk's `wolfMoney` (`countedMoney(computeWolf)`) + `computeSettlement`
 * identically for both 3-player and 4-player groups, in exact whole cents.
 */
export function wolfResult(input: WolfInput): SideCalcResult {
  if (input.players.length !== 3 && input.players.length !== 4) {
    return {
      kind: 'invalid',
      message: 'Wolf needs 3 or 4 players.',
      fields: [],
    };
  }

  const nameEntries = input.players.map((p, i) => ({ field: `name-${i}`, name: p.name }));
  const checkedNames = validateNames(nameEntries);
  if (!checkedNames.ok) {
    return { kind: 'invalid', message: checkedNames.message, fields: checkedNames.fields };
  }

  const stakeCents = parseStakeCents(input.stake);
  if (stakeCents == null) {
    return {
      kind: 'invalid',
      message: 'Enter a stake between $0.01 and $10,000.',
      fields: ['stake'],
    };
  }

  const pointsById: Record<string, number> = {};
  const badPoints: string[] = [];
  const ids = input.players.map((_, i) => `p${i}`);
  input.players.forEach((p, i) => {
    const pts = parseNonNegInt(p.points);
    if (pts == null) {
      badPoints.push(`points-${i}`);
    } else {
      pointsById[ids[i]] = pts;
    }
  });
  if (badPoints.length > 0) {
    return {
      kind: 'invalid',
      message: 'Points must be a whole number (0 or more).',
      fields: badPoints,
    };
  }

  // Exact integer arithmetic: stakeCents * (n * pts_i - sum(pts)) always sums to 0.
  const netCents = fieldNet(ids, pointsById, stakeCents);
  const players = checkedNames.names.map((name, i) => ({
    id: ids[i],
    name,
    points: pointsById[ids[i]],
  }));
  const { nets, payments } = settleFromCents(players, netCents);

  const header = `Wolf (${formatMoney(stakeCents / 100)}/pt)`;
  const netLines = nets.map((n) => {
    const ptLabel = n.points === 1 ? '1 pt' : `${n.points} pts`;
    return `${n.name} (${ptLabel}): ${formatSignedMoney(n.amount)}`;
  });
  const payLines =
    payments.length > 0 ? payments.map(paymentLine) : ['Everyone is even. Nobody pays anybody.'];

  return {
    kind: 'settled',
    nets,
    payments,
    summary: [header, ...netLines, ...payLines].join('\n'),
  };
}
