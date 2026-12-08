import type { Round, GameType, StakeMode } from '../types';
import { nameKey } from '../people';
import { GAMES, gameLabel, gameMeta } from './index';
import { isScramble } from './scramble';
import { nassauSegments } from './nassau';
import { zeroNet } from './moneyModels';
import { formatMoney, settleTransactions, type Transaction } from './payments';

// The payments half lives in payments.ts so the calculator can use it alone;
// re-exported here, where the app has always imported it from.
export { formatMoney, settleBalances, type Transaction } from './payments';

export interface GameMoney {
  gameType: GameType;
  label: string;
  unit: string;
  stake: number;
  net: Record<string, number>; // playerId -> dollars (zero-sum)
}

export interface Settlement {
  active: boolean; // any stake > 0
  totals: Record<string, number>; // playerId -> net dollars
  perGame: GameMoney[];
  transactions: Transaction[];
}

/**
 * The stake unit of each game, for a screen with no round in hand — the
 * setup screen says "per bet" without claiming a number. Read off the
 * registry, where each game declares it beside its money rule.
 */
export const STAKE_UNIT: Record<GameType, string> = Object.fromEntries(
  GAMES.map((g) => [g.id, g.unit])
) as Record<GameType, string>;

/**
 * The stake unit as it reads for a round in progress.
 *
 * Nassau is the one game whose number of bets isn't fixed. The static label
 * used to read "bet (×3)", assuming front, back and total — already wrong on a
 * nine, which has one bet, and wronger with every press running, called or
 * automatic. Anywhere a round is in hand the real count can be shown.
 */
export function unitFor(round: Round, game: GameType): string {
  // A scramble's stroke play is between teams, and its stake is per team —
  // "per low round" describes one golfer's card, which nobody here has.
  if (game === 'strokePlay' && isScramble(round)) return 'team';
  if (game !== 'nassau') return gameMeta(game).unit;
  const bets = nassauSegments(round).length;
  return `bet (×${bets})`;
}

/**
 * `+$18`, `−$9`, `$0`: a running net, where winnings beside a `−$59` must not
 * be told apart by colour alone. Only for figures that are a balance — a
 * stake, or "Al pays Bo $10", is an amount and stays unsigned.
 */
export function formatSignedMoney(n: number, mode: StakeMode = 'cash'): string {
  return n > 0 ? `+${formatMoney(n, mode)}` : formatMoney(n, mode);
}

/**
 * One game's net in dollars, every player present, zero when nothing is at
 * stake. The rule itself is the game's own (`GameMeta.money`): this used to
 * be a table of which games settle on a count, a second list of which of
 * those are scored on points, and a chain of ifs for the rest — three places
 * that had to agree, and a new game meant editing all of them.
 */
function gameNet(round: Round, gameType: GameType, stake: number): Record<string, number> {
  const net = zeroNet(round);
  if (stake <= 0) return net;
  return { ...net, ...gameMeta(gameType).money(round, stake) };
}

/**
 * A game's net, in whole cents, still summing to exactly zero.
 *
 * Money that will not divide evenly is ordinary here, not exotic: four players,
 * a plain $5 stake, and three of them tied for the win is a third of a cent
 * each. Rounding every figure on its own is what a display does, and it broke
 * the one invariant the screen has — what one player is up, the others are
 * down. That round told the loser he owed $5 and then gave him three payments
 * of $1.67 to make.
 *
 * Every share is truncated to a cent and the leftover cents go back only to
 * the players who were truncated. That is the part that matters: the loser's
 * figure is the stake and divides exactly, so he is not a candidate, and the
 * indivisible cent lands on one of the three sharing the pot. $5 three ways is
 * 1.67, 1.67, 1.66.
 *
 * Which of the three absorbs it is decided by order, and order is all that is
 * available — every net this app produces is one group sharing an identical
 * amount against another group paying an identical amount, so the remainders
 * are either equal or zero and there is no "most truncated" player to prefer.
 */
function toCents(ids: string[], raw: Record<string, number>): Record<string, number> {
  // Snapped to a millionth of a cent first: 0.3 × 3 × 100 is 89.999999…, and
  // truncating that dropped a real cent on $0.30-a-point games with nothing
  // left over to put it back.
  const exact = ids.map((id) => Math.round((raw[id] ?? 0) * 100 * 1e6) / 1e6);
  const cents = exact.map((v) => Math.trunc(v));
  let residual = -cents.reduce((a, c) => a + c, 0);

  for (let i = 0; i < ids.length && residual !== 0; i += 1) {
    // Below a millionth of a cent the difference is float noise from the
    // multiplication above, not a share of anything, and stepping on it would
    // move real money.
    const step = Math.abs(exact[i] - cents[i]) < 1e-6 ? 0 : Math.sign(exact[i] - cents[i]);
    if (step === 0) continue;
    cents[i] += step;
    residual -= step;
  }

  // Unreachable while every caller hands in a zero-sum net, which they all do.
  // Kept because zero-sum is the invariant the settlement is read through, and
  // a screen that does not balance is worse than one player's cent being off.
  if (residual !== 0) {
    let at = 0;
    for (let i = 1; i < cents.length; i += 1) {
      if (Math.abs(cents[i]) > Math.abs(cents[at])) at = i;
    }
    cents[at] += residual;
  }

  const out: Record<string, number> = {};
  ids.forEach((id, i) => (out[id] = cents[i]));
  return out;
}

const fromCents = (ids: string[], cents: Record<string, number>): Record<string, number> => {
  const out: Record<string, number> = {};
  ids.forEach((id) => (out[id] = cents[id] / 100));
  return out;
};

const settlementCache = new WeakMap<Round, Settlement>();

export function computeSettlement(round: Round): Settlement {
  const cached = settlementCache.get(round);
  if (cached) return cached;

  const ids = round.players.map((p) => p.id);
  const nameById: Record<string, string> = {};
  round.players.forEach((p) => (nameById[p.id] = p.name));

  // Accumulated in whole cents rather than dollars: a round playing three games
  // adds three rounded figures together, and 0.01 + 0.02 is not 0.03 in
  // binary floating point. Integers make the sum exact and keep the totals
  // row agreeing with the per-game rows above it.
  const totalCents: Record<string, number> = {};
  ids.forEach((id) => (totalCents[id] = 0));
  const perGame: GameMoney[] = [];

  for (const gt of round.games) {
    const stake = round.options.stakes?.[gt] ?? 0;
    if (stake <= 0) continue;
    const cents = toCents(ids, gameNet(round, gt, stake));
    perGame.push({
      gameType: gt,
      label: gameLabel(round, gt),
      unit: unitFor(round, gt),
      stake,
      net: fromCents(ids, cents),
    });
    ids.forEach((id) => (totalCents[id] += cents[id]));
  }

  const totals = fromCents(ids, totalCents);
  const result: Settlement = {
    active: perGame.length > 0,
    totals,
    perGame,
    transactions: settleTransactions(totals, nameById),
  };
  settlementCache.set(round, result);
  return result;
}

/**
 * Which of a trip's two settle-ups a paid mark belongs to. A trip settles its
 * cash and its drinks apart, both into the one `trip.paid` list, and "Bo pays
 * Al $2" and "Bo owes Al 2 drinks" would otherwise have the same key: ticking
 * one ticked the other. Cash keeps the plain key, so every mark saved before
 * drinks were split out still matches; a single round has one mode and
 * nothing to collide with, so its drinks marks stay plain too.
 */
export type PaidLedger = 'cash' | 'drinks';

/** Put in front of the plain key for a trip's drinks marks. */
export const TRIP_DRINKS_KEY_PREFIX = 'drinks|';

/**
 * Stable key for one settlement transfer: normalized names plus exact cents.
 *
 * Including the cents means editing a score or stake later — turning a $25
 * payment into $30 — automatically stops matching the old paid mark instead of
 * leaving a changed amount looking settled.
 */
export function paymentKey(tx: Transaction, ledger: PaidLedger = 'cash'): string {
  const key = `${nameKey(tx.from)}>${nameKey(tx.to)}:${Math.round(tx.amount * 100)}`;
  return ledger === 'drinks' ? `${TRIP_DRINKS_KEY_PREFIX}${key}` : key;
}

/**
 * Whether this round has payments to make and mark paid.
 *
 * Not for a round played for points: points are a tally, and nobody owes
 * anybody for them, so there is nothing to pay, nothing to mark paid and
 * nothing to count as unpaid. Drinks are owed and settle up like cash. A
 * round saved before stake modes existed has no mode and was played for cash.
 */
export function settlesUp(round: Round): boolean {
  return (round.options.stakeMode ?? 'cash') !== 'points';
}

/**
 * Whether this round is played for money. Drinks settle up too, but a drink
 * is not a dollar, so anything that adds rounds up into dollars takes only
 * these. A round saved before stake modes existed has no mode and is cash.
 */
export function isCashRound(round: Round): boolean {
  return (round.options.stakeMode ?? 'cash') === 'cash';
}

/**
 * What the Board tab calls a round's money card, and so its jump chip: the
 * chip said "Money" above a card titled "Points" or "Drinks".
 */
export function moneyBoardTitle(round: Round): string {
  const mode = round.options.stakeMode ?? 'cash';
  return mode === 'cash' ? 'Money' : mode === 'points' ? 'Points' : 'Drinks';
}

/** True when this transfer has been marked paid. */
export function isPaid(
  paid: readonly string[] | undefined,
  tx: Transaction,
  ledger: PaidLedger = 'cash'
): boolean {
  return Boolean(paid?.includes(paymentKey(tx, ledger)));
}

/** True when there is at least one transfer and every transfer is marked paid. */
export function allPaid(
  paid: readonly string[] | undefined,
  transactions: readonly Transaction[],
  ledger: PaidLedger = 'cash'
): boolean {
  return transactions.length > 0 && transactions.every((tx) => isPaid(paid, tx, ledger));
}

/**
 * Toggles one transfer's paid mark, pruning to undefined when nothing is left.
 * Every other key is kept as it was, whatever it is: a mark from the other
 * ledger, or one this version does not know.
 */
export function togglePaid(
  paid: readonly string[] | undefined,
  tx: Transaction,
  ledger: PaidLedger = 'cash'
): string[] | undefined {
  const key = paymentKey(tx, ledger);
  const cur = paid ?? [];
  const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
  return next.length ? next : undefined;
}

/** Short plain-ASCII Venmo note naming the course or trip (avoids middots that deep-link parsers mangle). */
export function paymentNote(label?: string): string {
  const clean = label?.trim();
  return clean ? `Trunk - ${clean}` : 'Trunk golf';
}

/**
 * Venmo universal link targeting `account.venmo.com/pay` directly (skipping the
 * `venmo.com` redirect hop that re-encodes spaces into literal `+` signs in the
 * Venmo mobile app) with `%20`-encoded parameters and optional saved handle.
 */
export function venmoUrl(tx: Transaction, label?: string, recipientHandle?: string): string {
  const amount = Number.isInteger(tx.amount) ? String(tx.amount) : tx.amount.toFixed(2);
  const handle = recipientHandle?.trim().replace(/^@+/, '').replace(/\s+/g, '');
  const pairs: [string, string][] = [
    ['txn', 'pay'],
    ...(handle ? ([['recipients', handle]] as [string, string][]) : []),
    ['amount', amount],
    ['note', paymentNote(label)],
  ];
  return `https://account.venmo.com/pay?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

/**
 * Cash App universal link pre-filled with the saved $cashtag and exact amount.
 * When no $cashtag is saved, opens cash.app so the user can pick their buddy.
 */
export function cashAppUrl(tx: Transaction, recipientTag?: string): string {
  const amount = Number.isInteger(tx.amount) ? String(tx.amount) : tx.amount.toFixed(2);
  const tag = recipientTag?.trim().replace(/^\$+/, '').replace(/\s+/g, '');
  if (!tag) return 'https://cash.app/';
  return `https://cash.app/$${encodeURIComponent(tag)}/${amount}`;
}

/** Single-line copy text for pasting a payment into group chat, Zelle, or Cash App. */
export function paymentCopyText(
  tx: Transaction,
  label?: string,
  mode: StakeMode = 'cash'
): string {
  const clean = label?.trim();
  const verb = mode === 'cash' ? 'pays' : 'owes';
  return `${tx.from} ${verb} ${tx.to} ${formatMoney(tx.amount, mode)}${clean ? ` (${clean})` : ''}`;
}

export interface BarTabSplit {
  tabAmount: number;
  /** Exact dollars each golfer pays toward the clubhouse tab (sums to tabAmount). */
  barPayments: { name: string; amount: number }[];
  /** Winners whose entire bar share is covered ($0 toward the tab). */
  covered: string[];
  /** Any remaining side transfers if the bar tab was smaller than someone's winnings. */
  sidePayments: Transaction[];
}

const BAR_TAB_ID = '__bar_tab__';

/**
 * Applies golf winnings/losses directly to a shared clubhouse bar tab.
 *
 * Splits `tabAmount` evenly across everyone in `netByName`, offsets each
 * player's share by their round net, and models the bar itself as a creditor
 * so `settleTransactions` produces exact, zero-sum, fewest-payment splits:
 * - When the tab is large enough, winners get a free/discounted tab and
 *   `sidePayments` is empty.
 * - When someone won more than their share of the tab, their tab is $0 and
 *   `sidePayments` shows the remaining cash owed on top.
 */
export function computeBarTab(
  netByName: Record<string, number>,
  tabAmount: number
): BarTabSplit | null {
  const names = Object.keys(netByName);
  if (names.length === 0 || !Number.isFinite(tabAmount) || tabAmount <= 0) return null;

  const tabCents = Math.round(tabAmount * 100);
  if (tabCents <= 0) return null;

  const base = Math.floor(tabCents / names.length);
  const rem = tabCents - base * names.length;

  const adjTotals: Record<string, number> = { [BAR_TAB_ID]: tabCents / 100 };
  const nameById: Record<string, string> = { [BAR_TAB_ID]: BAR_TAB_ID };
  const covered: string[] = [];

  names.forEach((name, i) => {
    const shareCents = base + (i < rem ? 1 : 0);
    const netCents = Math.round((netByName[name] ?? 0) * 100);
    const adjCents = netCents - shareCents;
    if (adjCents >= 0) covered.push(name);
    adjTotals[name] = adjCents / 100;
    nameById[name] = name;
  });

  const allTx = settleTransactions(adjTotals, nameById);
  const barPayments: { name: string; amount: number }[] = [];
  const sidePayments: Transaction[] = [];

  for (const tx of allTx) {
    if (tx.to === BAR_TAB_ID) {
      barPayments.push({ name: tx.from, amount: tx.amount });
    } else {
      sidePayments.push(tx);
    }
  }
  barPayments.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  return {
    tabAmount: tabCents / 100,
    barPayments,
    covered,
    sidePayments,
  };
}

/** Multi-line plain text for pasting the bar tab split into group chat. */
export function barTabCopyText(split: BarTabSplit, label?: string): string {
  const clean = label?.trim();
  const header = `Bar tab ${formatMoney(split.tabAmount)}${clean ? ` (${clean})` : ''}`;
  const lines = [header];
  for (const b of split.barPayments) {
    lines.push(`${b.name}: ${formatMoney(b.amount)} to tab`);
  }
  for (const name of split.covered) {
    lines.push(`${name}: $0 (covered)`);
  }
  for (const tx of split.sidePayments) {
    lines.push(`Side settle: ${tx.from} pays ${tx.to} ${formatMoney(tx.amount)}`);
  }
  return lines.join('\n');
}
