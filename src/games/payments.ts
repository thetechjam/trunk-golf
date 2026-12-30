import type { StakeMode } from '../types';

/**
 * Who pays whom, and how a sum of money reads.
 *
 * Split out of settlement.ts so that something which only needs to turn
 * balances into payments — the settle-up calculator at /calculator/ — can
 * have that without the game engines. settlement.ts imports the registry, and
 * the registry imports every engine; this file imports nothing but a type, so
 * the calculator's bundle is these few hundred lines and not the app. The
 * settlement re-exports all of it, so nothing in the app had to change where
 * it imports from.
 */

export interface Transaction {
  from: string; // debtor name
  to: string; // creditor name
  amount: number;
}

/**
 * `$5`, `$2.50`, `−$165`, `$1,648`. Grouped by hand rather than through
 * toLocaleString: the unicode minus and the dropped `.00` are already ours, and
 * a phone set to a comma-decimal locale would otherwise print `$1.648` on the
 * Stats screen — a different number to anyone reading it.
 */
export function formatMoney(n: number, mode: StakeMode = 'cash'): string {
  const abs = Math.abs(n);
  if (mode === 'points' || mode === 'drinks') {
    const num = Number.isInteger(abs) ? String(abs) : String(Math.round(abs * 100) / 100);
    const unit =
      mode === 'points' ? (abs === 1 ? 'pt' : 'pts') : abs === 1 ? 'drink' : 'drinks';
    const s = `${num} ${unit}`;
    return n < 0 ? `−${s}` : s;
  }
  const [whole, cents] = (Number.isInteger(abs) ? String(abs) : abs.toFixed(2)).split('.');
  const s = `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${cents ? `.${cents}` : ''}`;
  return n < 0 ? `−${s}` : s;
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
 * Who pays whom for balances already keyed by name — the trip ledger's, which
 * adds up several rounds whose player ids have nothing to do with each other.
 */
export function settleBalances(byName: Record<string, number>): Transaction[] {
  const names: Record<string, string> = {};
  for (const n of Object.keys(byName)) names[n] = n;
  return settleTransactions(byName, names);
}

/** A player with money to move, in whole cents: positive is owed, negative owes. */
interface Party {
  id: string;
  cents: number;
}

/**
 * Past this many players with a balance the exact search below is skipped for
 * the greedy pass. Twelve covers a trip of three four-balls settled as one
 * ledger, and costs 4,096 subsets — well under a millisecond on a phone. The
 * search doubles with every player past it, which is why there is a cap at
 * all rather than where it sits.
 */
const MAX_EXACT_PARTIES = 12;

/**
 * Largest debtor pays largest creditor, repeat. Every payment zeroes at least
 * one of the two, so this never needs more than n − 1 payments — but it can
 * need more than the fewest. Kept as the fallback for a group too big to
 * search, and as the way each group found by `fewestTransactions` is paid
 * out inside itself.
 */
function greedyTransactions(parties: readonly Party[]): [Party, Party, number][] {
  const creditors = parties.filter((p) => p.cents > 0).map((p) => ({ ...p }));
  const debtors = parties.filter((p) => p.cents < 0).map((p) => ({ ...p, cents: -p.cents }));
  creditors.sort((a, b) => b.cents - a.cents);
  debtors.sort((a, b) => b.cents - a.cents);

  const tx: [Party, Party, number][] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].cents, creditors[j].cents);
    tx.push([debtors[i], creditors[j], amount]);
    debtors[i].cents -= amount;
    creditors[j].cents -= amount;
    if (debtors[i].cents === 0) i += 1;
    if (creditors[j].cents === 0) j += 1;
  }
  return tx;
}

/**
 * The fewest payments that settle a zero-sum set of balances.
 *
 * The README promises "the fewest payments", and the greedy pass alone did
 * not keep that promise: Al +5, Bo +4, Cy +1, Di −6, Ed −4 is three payments
 * (Di pays Al and Cy, Ed pays Bo) and greedy finds four, because it pairs Di
 * with Al first and then has to spread Di's last dollar and Ed's four across
 * the rest.
 *
 * The fewest is n − g, where g is the most groups the players can be split
 * into with each group's balances summing to zero: a group of k that cannot
 * be split again needs exactly k − 1 payments. Finding g is a search over
 * subsets, which for eight players is 256 of them. `dp[mask]` is the most
 * zero-sum groups the players in `mask` split into; the answer for a mask is
 * the best answer with any one player removed, plus one if the mask itself
 * sums to zero. Walking the recorded choices back from the full set lists the
 * groups, and greedy settles each one inside itself — which on a group that
 * cannot be split is exactly k − 1 payments.
 *
 * Deterministic: parties arrive in a fixed order and the lowest-indexed
 * player is chosen on a tie, so two phones reading the same round print the
 * same payments.
 */
function fewestTransactions(parties: readonly Party[]): [Party, Party, number][] {
  const n = parties.length;
  const full = (1 << n) - 1;
  const sum = new Float64Array(1 << n);
  for (let mask = 1; mask <= full; mask += 1) {
    const low = mask & -mask;
    sum[mask] = sum[mask ^ low] + parties[31 - Math.clz32(low)].cents;
  }

  const dp = new Int8Array(1 << n);
  const choice = new Int8Array(1 << n);
  for (let mask = 1; mask <= full; mask += 1) {
    let best = -1;
    let at = 0;
    for (let i = 0; i < n; i += 1) {
      if (!(mask & (1 << i))) continue;
      const without = dp[mask ^ (1 << i)];
      if (without > best) {
        best = without;
        at = i;
      }
    }
    dp[mask] = best + (sum[mask] === 0 ? 1 : 0);
    choice[mask] = at;
  }

  const tx: [Party, Party, number][] = [];
  let group: Party[] = [];
  let mask = full;
  while (mask) {
    const i = choice[mask];
    group.push(parties[i]);
    mask ^= 1 << i;
    if (sum[mask] === 0) {
      tx.push(...greedyTransactions(group));
      group = [];
    }
  }
  return tx;
}

/**
 * Who pays whom, in the fewest payments, from net balances.
 *
 * Balances are taken in whole cents, which is what `toCents` already made
 * them and what the trip ledger sums in; every payment is then an integer and
 * the "is this zero yet" question has one answer. Above `MAX_EXACT_PARTIES`
 * players with money to move, or on balances that do not sum to zero (which
 * no caller produces, but which the search would mis-read as "no groups"),
 * greedy stands in — at most n − 1 payments, every one of them real.
 */
export function settleTransactions(
  totals: Record<string, number>,
  nameById: Record<string, string>
): Transaction[] {
  // Biggest creditor first, then biggest debtor, ties in the order the
  // balances were given: the same order greedy pays in, so the fixed order
  // the subset search needs is one a reader can also predict.
  const parties: Party[] = Object.entries(totals)
    .map(([id, v]) => ({ id, cents: Math.round(v * 100) }))
    .filter((p) => p.cents !== 0)
    .sort((a, b) => Math.sign(b.cents) - Math.sign(a.cents) || Math.abs(b.cents) - Math.abs(a.cents));

  const balanced = parties.reduce((a, p) => a + p.cents, 0) === 0;
  const tx =
    balanced && parties.length <= MAX_EXACT_PARTIES
      ? fewestTransactions(parties)
      : greedyTransactions(parties);

  return tx.map(([from, to, cents]) => ({
    from: nameById[from.id],
    to: nameById[to.id],
    amount: cents / 100,
  }));
}
