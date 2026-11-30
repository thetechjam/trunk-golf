import { useEffect, useState } from 'react';
import type { StakeMode } from '../types';
import {
  allPaid,
  formatMoney,
  isPaid,
  paymentCopyText,
  paymentKey,
  venmoUrl,
  type Transaction,
} from '../games/settlement';
import { nameKey } from '../people';
import { getVenmoHandles, saveVenmoHandle } from '../storage';

interface Props {
  transactions: Transaction[];
  paid?: readonly string[];
  /** Present when the user can mark transfers paid on this round or trip. */
  onTogglePaid?: (tx: Transaction) => void;
  /** Course or trip name used in the Venmo note and copied text. */
  label?: string;
  /** Cash ($) shows Venmo/Cash rails; points & drinks show settle + text/copy. */
  stakeMode?: StakeMode;
}

const COPIED_MS = 2000;

/**
 * The payout slip shared by single-round Settlement and multi-round TripScreen.
 *
 * Keeps each `.payment` line intact for narrow-phone wrapping while tucking
 * Mark paid, Venmo, and Copy underneath; once marked paid, the row collapses
 * down to its `✓ Paid` pill.
 */
export function PaymentList({
  transactions,
  paid,
  onTogglePaid,
  label,
  stakeMode = 'cash',
}: Props) {
  const isCash = stakeMode === 'cash';
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [handles, setHandles] = useState<Record<string, string>>(getVenmoHandles);
  const [editingHandles, setEditingHandles] = useState(false);

  useEffect(() => {
    if (!copiedKey) return;
    const t = setTimeout(() => setCopiedKey(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [copiedKey]);

  const copy = async (tx: Transaction, key: string) => {
    try {
      await navigator.clipboard.writeText(paymentCopyText(tx, label, stakeMode));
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
  const recipients = [...new Set(transactions.filter((t) => !isPaid(paid, t)).map((t) => t.to))];

  const updateHandle = (name: string, raw: string) => {
    const saved = saveVenmoHandle(name, raw);
    if (saved) setHandles(saved);
    else {
      const k = nameKey(name);
      const clean = raw.trim().replace(/^@+/, '').replace(/\s+/g, '');
      setHandles((cur) => {
        const next = { ...cur };
        if (clean) next[k] = clean;
        else delete next[k];
        return next;
      });
    }
  };

  return (
    <div className="payments">
      {transactions.map((t) => {
        const key = paymentKey(t);
        const settled = isPaid(paid, t);
        const amount = formatMoney(t.amount, stakeMode);
        const verb = isCash ? 'pays' : 'owes';
        const handle = handles[nameKey(t.to)];
        return (
          <div key={key} className={`payment-item${settled ? ' paid' : ''}`}>
            <div className="payment">
              <strong>{t.from}</strong> {verb} <strong>{t.to}</strong>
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
                      ? `${t.from} ${verb} ${t.to} ${amount} — ${isCash ? 'paid' : 'settled'}`
                      : `Mark ${t.from} ${verb} ${t.to} ${amount} as ${isCash ? 'paid' : 'settled'}`
                  }
                  onClick={() => onTogglePaid(t)}
                >
                  {settled ? (isCash ? '✓ Paid' : '✓ Settled') : isCash ? 'Mark paid' : 'Mark settled'}
                </button>
              )}
              {!settled && (
                <>
                  {isCash && (
                    <a
                      className="pay-chip pay-venmo"
                      href={venmoUrl(t, label, handle)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={
                        handle
                          ? `Open Venmo for ${t.from} pays ${t.to} (@${handle}) ${amount}`
                          : `Open Venmo for ${t.from} pays ${t.to} ${amount}`
                      }
                    >
                      {handle ? `Venmo @${handle}` : 'Venmo'}
                    </a>
                  )}
                  <a
                    className="pay-chip"
                    href={`sms:?&body=${encodeURIComponent(paymentCopyText(t, label, stakeMode))}`}
                    aria-label={`Text ${t.from} ${verb} ${t.to} ${amount}`}
                  >
                    {isCash ? 'Text / Cash' : 'Text'}
                  </a>
                  <button
                    type="button"
                    className="pay-chip"
                    aria-label={`Copy ${t.from} ${verb} ${t.to} ${amount}`}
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
      {isCash && !everyoneSettled && recipients.length > 0 && (
        <div className="venmo-handles-wrap">
          <button
            type="button"
            className="breakdown-toggle"
            aria-expanded={editingHandles}
            onClick={() => setEditingHandles((v) => !v)}
          >
            <span>{editingHandles ? 'Done with Venmo handles' : 'Venmo handles'}</span>
            <span aria-hidden="true">{editingHandles ? '▾' : '▸'}</span>
          </button>
          {editingHandles && (
            <div className="venmo-handles-list">
              {recipients.map((name) => {
                const k = nameKey(name);
                return (
                  <label key={k} className="venmo-handle-row">
                    <span className="venmo-handle-name">{name}</span>
                    <span className="venmo-handle-field">
                      <span className="venmo-at" aria-hidden="true">@</span>
                      <input
                        type="text"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        placeholder="username"
                        aria-label={`Venmo handle for ${name}`}
                        defaultValue={handles[k] ?? ''}
                        onBlur={(e) => updateHandle(name, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.currentTarget.blur();
                          }
                        }}
                      />
                    </span>
                  </label>
                );
              })}
              <p className="venmo-handle-note">Saved on this phone to pre-fill Venmo.</p>
            </div>
          )}
        </div>
      )}
      {everyoneSettled && (
        <div className="all-even" role="status">
          All settled
        </div>
      )}
    </div>
  );
}
