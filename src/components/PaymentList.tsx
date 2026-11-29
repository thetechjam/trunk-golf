import { useEffect, useState } from 'react';
import {
  allPaid,
  formatMoney,
  isPaid,
  paymentCopyText,
  paymentKey,
  venmoUrl,
  type Transaction,
} from '../games/settlement';

interface Props {
  transactions: Transaction[];
  paid?: readonly string[];
  /** Present when the user can mark transfers paid on this round or trip. */
  onTogglePaid?: (tx: Transaction) => void;
  /** Course or trip name used in the Venmo note and copied text. */
  label?: string;
}

const COPIED_MS = 2000;

/**
 * The payout slip shared by single-round Settlement and multi-round TripScreen.
 *
 * Keeps each `.payment` line intact for narrow-phone wrapping while tucking
 * Mark paid, Venmo, and Copy underneath; once marked paid, the row collapses
 * down to its `✓ Paid` pill.
 */
export function PaymentList({ transactions, paid, onTogglePaid, label }: Props) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!copiedKey) return;
    const t = setTimeout(() => setCopiedKey(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [copiedKey]);

  const copy = async (tx: Transaction, key: string) => {
    try {
      await navigator.clipboard.writeText(paymentCopyText(tx, label));
      setCopiedKey(key);
    } catch {
      // Clipboard unavailable (e.g. non-secure context or permission denied).
    }
  };

  if (transactions.length === 0) {
    return (
      <div className="payments">
        <div className="all-even">Everyone's even</div>
      </div>
    );
  }

  const everyoneSettled = allPaid(paid, transactions);

  return (
    <div className="payments">
      {transactions.map((t) => {
        const key = paymentKey(t);
        const settled = isPaid(paid, t);
        const amount = formatMoney(t.amount);
        return (
          <div key={key} className={`payment-item${settled ? ' paid' : ''}`}>
            <div className="payment">
              <strong>{t.from}</strong> pays <strong>{t.to}</strong>
              <span className="pay-amount">{amount}</span>
            </div>
            <div className="payment-actions">
              {onTogglePaid && (
                <button
                  type="button"
                  className={`pay-chip pay-toggle${settled ? ' active' : ''}`}
                  aria-pressed={settled}
                  aria-label={
                    settled
                      ? `${t.from} pays ${t.to} ${amount} — paid`
                      : `Mark ${t.from} pays ${t.to} ${amount} as paid`
                  }
                  onClick={() => onTogglePaid(t)}
                >
                  {settled ? '✓ Paid' : 'Mark paid'}
                </button>
              )}
              {!settled && (
                <>
                  <a
                    className="pay-chip pay-venmo"
                    href={venmoUrl(t, label)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open Venmo for ${t.from} pays ${t.to} ${amount}`}
                  >
                    Venmo
                  </a>
                  <button
                    type="button"
                    className="pay-chip"
                    aria-label={`Copy ${t.from} pays ${t.to} ${amount}`}
                    onClick={() => void copy(t, key)}
                  >
                    {copiedKey === key ? 'Copied' : 'Copy'}
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
      {everyoneSettled && (
        <div className="all-even" role="status">
          All settled
        </div>
      )}
    </div>
  );
}
