import { formatMoney, settleBalances, type Transaction } from '../games/payments';

/**
 * The settle-up calculator's arithmetic, with no DOM: what a group that kept
 * score on paper types in, and the fewest payments that square it.
 *
 * The payments are `settleBalances`, the same search the app's settle-up and
 * trip ledger use, imported from games/payments.ts — which imports nothing
 * else, so this page does not carry the scoring engines with it. Everything
 * here is about getting from a page of text fields to the balances that
 * function wants, and saying plainly when that cannot be done.
 *
 * Amounts are handled in whole cents from the moment they are read. "Sums to
 * zero" is the one question the page has to answer exactly, and 0.1 + 0.2 is
 * not 0.3 in floating point.
 */

export const MIN_ROWS = 2;
export const MAX_ROWS = 12;

export interface CalcRow {
  name: string;
  /** As typed: "45", "-45", "+12.50", "$20", "−$7". */
  amount: string;
}

export type CalcResult =
  /** Nothing typed yet: say nothing rather than complain. */
  | { kind: 'empty' }
  /** Something has to be fixed first. `rows` are the 0-based rows at fault. */
  | { kind: 'invalid'; message: string; rows: number[]; field: 'name' | 'amount' }
  /** The amounts do not add up to zero, by `off` cents (positive: too much won). */
  | { kind: 'unbalanced'; off: number }
  | { kind: 'settled'; payments: Transaction[] };

/**
 * An amount as typed, in whole cents; null when it is not a number at all.
 *
 * Forgiving about what people actually type: a leading `$`, a `+`, either
 * minus sign (a phone's keyboard offers the typographic one), spaces, and
 * thousands commas. A blank is null too — the caller decides what a blank
 * means. More than two decimals is rounded to the cent, since nobody settles
 * a tenth of one.
 */
export function parseAmount(raw: string): number | null {
  const s = raw.trim().replace(/[\s,]/g, '').replace(/[−–—]/g, '-');
  const m = /^([+-]?)\$?([+-]?)(\d+(?:\.\d*)?|\.\d+)$/.exec(s);
  if (!m) return null;
  // One sign at most, before or after the dollar sign.
  if (m[1] && m[2]) return null;
  const sign = (m[1] || m[2]) === '-' ? -1 : 1;
  // Read off the digits rather than multiplied: 12.345 × 100 is
  // 1234.4999…, which would round a typed half-cent the wrong way.
  const [whole, frac = ''] = m[3].split('.');
  const f = (frac + '000').slice(0, 3);
  const cents = Number(whole || '0') * 100 + Number(f.slice(0, 2)) + (Number(f[2]) >= 5 ? 1 : 0);
  return cents === 0 ? 0 : sign * cents;
}

const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * From the rows on the page to the payments, or to the first thing in the way.
 *
 * A row with neither a name nor an amount is a spare row and is skipped. A
 * name with no amount broke even. An amount with no name cannot be paid or
 * collected, and two rows under one name would read "Bo pays Bo" — both are
 * refused with the rows named, as New Round refuses two players called the
 * same thing rather than guessing which is which.
 */
export function settleRows(rows: readonly CalcRow[]): CalcResult {
  const used = rows
    .map((r, i) => ({ i, name: r.name.trim(), amount: r.amount.trim() }))
    .filter((r) => r.name || r.amount);
  if (used.length === 0) return { kind: 'empty' };

  const unnamed = used.filter((r) => !r.name).map((r) => r.i);
  if (unnamed.length) {
    return {
      kind: 'invalid',
      field: 'name',
      rows: unnamed,
      message: `Give ${rowList(unnamed)} a name.`,
    };
  }

  const bad = used.filter((r) => r.amount && parseAmount(r.amount) == null).map((r) => r.i);
  if (bad.length) {
    return {
      kind: 'invalid',
      field: 'amount',
      rows: bad,
      message: `${capitalise(rowList(bad))}: type the amount as a number, like 45 or −12.50.`,
    };
  }

  const seen = new Map<string, number>();
  for (const r of used) {
    const k = key(r.name);
    const first = seen.get(k);
    if (first !== undefined) {
      return {
        kind: 'invalid',
        field: 'name',
        rows: [first, r.i],
        message: `Two players are called ${r.name} — add an initial to one of them.`,
      };
    }
    seen.set(k, r.i);
  }

  if (used.length < MIN_ROWS) {
    return { kind: 'invalid', field: 'name', rows: [], message: 'Add at least two players.' };
  }

  const cents = used.map((r) => ({ name: r.name, cents: r.amount ? parseAmount(r.amount)! : 0 }));
  const off = cents.reduce((a, r) => a + r.cents, 0);
  if (off !== 0) return { kind: 'unbalanced', off };

  const byName: Record<string, number> = {};
  for (const r of cents) byName[r.name] = r.cents / 100;
  return { kind: 'settled', payments: settleBalances(byName) };
}

/** "row 3", "rows 2 and 5", "rows 1, 4 and 6" — 1-based, as the page labels them. */
function rowList(rows: number[]): string {
  const n = rows.map((i) => String(i + 1));
  if (n.length === 1) return `row ${n[0]}`;
  return `rows ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Bo pays Al $45" — one line per payment, for the list and for Copy. */
export const paymentLine = (t: Transaction): string => `${t.from} pays ${t.to} ${formatMoney(t.amount)}`;

/**
 * What to say about amounts that do not add up. Somebody's figure is wrong,
 * and the page cannot know whose, so it says by how much and which way.
 */
export function unbalancedMessage(off: number): string {
  const amount = formatMoney(Math.abs(off) / 100);
  return off > 0
    ? `The winnings come to ${amount} more than the losses. Every dollar won was lost by somebody, so the amounts have to add up to $0 — check the figures.`
    : `The losses come to ${amount} more than the winnings. Every dollar lost was won by somebody, so the amounts have to add up to $0 — check the figures.`;
}
