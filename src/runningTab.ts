import type { Round } from './types';
import {
  computeSettlement,
  isPaid,
  paymentKey,
  settleBalances,
  type Transaction,
} from './games/settlement';
import { isScramble } from './games/scramble';
import { nameKey } from './people';

export interface RunningTabBalance {
  name: string;
  /** Positive = owed across unpaid rounds, negative = owes. */
  total: number;
}

export interface RunningTab {
  /** Number of finished standalone cash rounds with at least one unpaid IOU. */
  roundCount: number;
  /** Ids of the rounds contributing unpaid balances. */
  roundIds: string[];
  /** Net unpaid balance per player (largest creditor first). */
  balances: RunningTabBalance[];
  /** Simplified fewest-payments settle-up across all unpaid rounds. */
  transactions: Transaction[];
}

/**
 * Aggregates unpaid cash balances across all finished standalone (non-trip)
 * rounds, simplifying back-and-forth IOUs across weeks into a single running tab.
 *
 * Trip rounds are intentionally excluded because trips already carry their own
 * combined settle-up ledger on TripScreen.
 */
export function computeRunningTab(rounds: readonly Round[]): RunningTab {
  const cents = new Map<string, { name: string; total: number }>();
  const roundIds: string[] = [];

  // Process oldest first so the most recent spelling of each player's name wins.
  const ordered = [...rounds].sort(
    (a, b) => a.date.localeCompare(b.date) || a.updatedAt - b.updatedAt
  );

  for (const r of ordered) {
    if (r.status !== 'finished') continue;
    if (r.trip) continue;
    if (r.options.league || isScramble(r)) continue;
    if ((r.options.stakeMode ?? 'cash') !== 'cash') continue;

    const s = computeSettlement(r);
    if (!s.active || s.transactions.length === 0) continue;

    const unpaid = s.transactions.filter((tx) => !isPaid(r.paid, tx));
    if (unpaid.length === 0) continue;

    roundIds.push(r.id);
    for (const tx of unpaid) {
      const c = Math.round(tx.amount * 100);
      const fromKey = nameKey(tx.from);
      const toKey = nameKey(tx.to);
      if (!fromKey || !toKey) continue;

      const debtor = cents.get(fromKey) ?? { name: tx.from.trim(), total: 0 };
      debtor.name = tx.from.trim();
      debtor.total -= c;
      cents.set(fromKey, debtor);

      const creditor = cents.get(toKey) ?? { name: tx.to.trim(), total: 0 };
      creditor.name = tx.to.trim();
      creditor.total += c;
      cents.set(toKey, creditor);
    }
  }

  const balances: RunningTabBalance[] = [...cents.values()]
    .filter((p) => p.total !== 0)
    .map((p) => ({ name: p.name, total: p.total / 100 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const map: Record<string, number> = {};
  for (const p of balances) map[p.name] = p.total;

  return {
    roundCount: roundIds.length,
    roundIds,
    balances,
    transactions: settleBalances(map),
  };
}

/**
 * Returns the subset of `rounds` (matching `roundIds`) updated so every open
 * settlement transfer on those rounds is marked paid.
 */
export function settleTabRounds(
  rounds: readonly Round[],
  roundIds: readonly string[]
): Round[] {
  const idSet = new Set(roundIds);
  const changed: Round[] = [];

  for (const r of rounds) {
    if (!idSet.has(r.id)) continue;
    const s = computeSettlement(r);
    if (!s.active || s.transactions.length === 0) continue;
    const paid = new Set(r.paid ?? []);
    let added = false;
    for (const tx of s.transactions) {
      const key = paymentKey(tx);
      if (!paid.has(key)) {
        paid.add(key);
        added = true;
      }
    }
    if (added) {
      changed.push({ ...r, paid: [...paid], updatedAt: Date.now() });
    }
  }

  return changed;
}
