import { useEffect, useMemo, useState } from 'react';
import type { StakeMode } from '../types';
import {
  allPaid,
  barTabCopyText,
  cashAppUrl,
  computeBarTab,
  formatMoney,
  isPaid,
  paymentCopyText,
  paymentKey,
  venmoUrl,
  type Transaction,
} from '../games/settlement';
import { nameKey } from '../people';
import {
  cleanCashAppTag,
  cleanVenmoHandle,
  getCashAppTags,
  getVenmoHandles,
  saveCashAppTag,
  saveVenmoHandle,
} from '../storage';

interface Props {
  transactions: Transaction[];
  paid?: readonly string[];
  /** Present when the user can mark transfers paid on this round or trip. */
  onTogglePaid?: (tx: Transaction) => void;
  /** Course or trip name used in the Venmo note and copied text. */
  label?: string;
  /** Cash ($) shows Venmo/Cash App/Apple Cash/Zelle/Bar Tab; points & drinks show settle + text/copy. */
  stakeMode?: StakeMode;
  /** Optional full net-by-player map (includes break-even players) for Bar Tab splitting. */
  netByName?: Record<string, number>;
}

const COPIED_MS = 2000;

/**
 * The payout slip shared by single-round Settlement, multi-round TripScreen,
 * and Stats Running Tab.
 *
 * Keeps each `.payment` line intact for narrow-phone wrapping while tucking
 * Mark paid, Venmo, Cash App, Apple Cash / Text, and Copy (Zelle) underneath;
 * once marked paid, the row collapses down to its `✓ Paid` pill.
 */
export function PaymentList({
  transactions,
  paid,
  onTogglePaid,
  label,
  stakeMode = 'cash',
  netByName,
}: Props) {
  const isCash = stakeMode === 'cash';
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [handles, setHandles] = useState<Record<string, string>>(getVenmoHandles);
  const [cashTags, setCashTags] = useState<Record<string, string>>(getCashAppTags);
  const [editingHandles, setEditingHandles] = useState(false);
  const [barTabOpen, setBarTabOpen] = useState(false);
  const [barTabRaw, setBarTabRaw] = useState('');

  useEffect(() => {
    if (!copiedKey) return;
    const t = setTimeout(() => setCopiedKey(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [copiedKey]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
    } catch {
      // Clipboard unavailable (e.g. non-secure context or permission denied).
    }
  };

  const effectiveNetByName = useMemo(() => {
    if (netByName && Object.keys(netByName).length > 0) return netByName;
    const derived: Record<string, number> = {};
    for (const tx of transactions) {
      derived[tx.to] = (derived[tx.to] ?? 0) + tx.amount;
      derived[tx.from] = (derived[tx.from] ?? 0) - tx.amount;
    }
    return derived;
  }, [netByName, transactions]);

  const barTabAmount = Number.parseFloat(barTabRaw);
  const barTabSplit = useMemo(
    () => (barTabOpen ? computeBarTab(effectiveNetByName, barTabAmount) : null),
    [barTabOpen, effectiveNetByName, barTabAmount]
  );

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
      const clean = cleanVenmoHandle(raw);
      setHandles((cur) => {
        const next = { ...cur };
        if (clean) next[k] = clean;
        else delete next[k];
        return next;
      });
    }
  };

  const updateCashTag = (name: string, raw: string) => {
    const saved = saveCashAppTag(name, raw);
    if (saved) setCashTags(saved);
    else {
      const k = nameKey(name);
      const clean = cleanCashAppTag(raw);
      setCashTags((cur) => {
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
        const k = nameKey(t.to);
        const handle = handles[k];
        const cashTag = cashTags[k];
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
                  {isCash && (
                    <a
                      className="pay-chip pay-cashapp"
                      href={cashAppUrl(t, cashTag)}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={
                        cashTag
                          ? `Open Cash App for ${t.from} pays ${t.to} ($${cashTag}) ${amount}`
                          : `Open Cash App for ${t.from} pays ${t.to} ${amount}`
                      }
                    >
                      {cashTag ? `Cash App $${cashTag}` : 'Cash App'}
                    </a>
                  )}
                  <a
                    className="pay-chip"
                    href={`sms:?&body=${encodeURIComponent(paymentCopyText(t, label, stakeMode))}`}
                    aria-label={
                      isCash
                        ? `Text or Apple Cash ${t.from} ${verb} ${t.to} ${amount}`
                        : `Text ${t.from} ${verb} ${t.to} ${amount}`
                    }
                  >
                    {isCash ? 'Apple Cash / Text' : 'Text'}
                  </a>
                  <button
                    type="button"
                    className="pay-chip"
                    aria-label={
                      isCash
                        ? `Copy ${t.from} ${verb} ${t.to} ${amount} for Zelle or chat`
                        : `Copy ${t.from} ${verb} ${t.to} ${amount}`
                    }
                    onClick={() => void copyText(paymentCopyText(t, label, stakeMode), key)}
                  >
                    {copiedKey === key ? 'Copied' : isCash ? 'Zelle / Copy' : 'Copy'}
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
            <span>
              {editingHandles ? 'Done with Venmo handles' : 'Venmo handles & Cash App'}
            </span>
            <span aria-hidden="true">{editingHandles ? '▾' : '▸'}</span>
          </button>
          {editingHandles && (
            <div className="venmo-handles-list">
              {recipients.map((name) => {
                const k = nameKey(name);
                return (
                  <div key={k} className="venmo-handle-group">
                    <span className="venmo-handle-name">{name}</span>
                    <div className="venmo-handle-fields">
                      <label className="venmo-handle-field">
                        <span className="venmo-at" aria-hidden="true">@</span>
                        <input
                          type="text"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="venmo"
                          aria-label={`Venmo handle for ${name}`}
                          defaultValue={handles[k] ?? ''}
                          onBlur={(e) => updateHandle(name, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                        />
                      </label>
                      <label className="venmo-handle-field">
                        <span className="venmo-at" aria-hidden="true">$</span>
                        <input
                          type="text"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="cashtag"
                          aria-label={`Cash App tag for ${name}`}
                          defaultValue={cashTags[k] ?? ''}
                          onBlur={(e) => updateCashTag(name, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur();
                          }}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
              <p className="venmo-handle-note">
                Saved only on this phone to pre-fill Venmo and Cash App links.
              </p>
            </div>
          )}
        </div>
      )}
      {isCash && !everyoneSettled && (
        <div className="bar-tab-wrap">
          <button
            type="button"
            className="breakdown-toggle"
            aria-expanded={barTabOpen}
            onClick={() => setBarTabOpen((v) => !v)}
          >
            <span>{barTabOpen ? 'Hide Bar Tab split' : 'Settle on the Bar Tab'}</span>
            <span aria-hidden="true">{barTabOpen ? '▾' : '▸'}</span>
          </button>
          {barTabOpen && (
            <div className="bar-tab-body">
              <p className="venmo-handle-note">
                Apply winnings straight to the 19th-hole tab instead of passing cash around.
              </p>
              <label className="bar-tab-input-row">
                <span className="bar-tab-label">Total bar tab</span>
                <span className="venmo-handle-field bar-tab-field">
                  <span className="venmo-at" aria-hidden="true">$</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="any"
                    placeholder="80"
                    aria-label="Total bar tab in dollars"
                    value={barTabRaw}
                    onChange={(e) => setBarTabRaw(e.target.value)}
                  />
                </span>
              </label>
              {barTabSplit && (
                <div className="bar-tab-result">
                  <ul className="bar-tab-list">
                    {barTabSplit.barPayments.map((b) => (
                      <li key={b.name} className="bar-tab-row">
                        <span>{b.name}</span>
                        <span className="bar-tab-amt">{formatMoney(b.amount)} to tab</span>
                      </li>
                    ))}
                    {barTabSplit.covered.map((name) => (
                      <li key={name} className="bar-tab-row covered">
                        <span>{name}</span>
                        <span className="bar-tab-free">$0 · tab covered</span>
                      </li>
                    ))}
                  </ul>
                  {barTabSplit.sidePayments.length > 0 ? (
                    <div className="bar-tab-side">
                      <span className="bar-tab-side-label">Still owed on the side:</span>
                      {barTabSplit.sidePayments.map((tx) => (
                        <div key={paymentKey(tx)} className="bar-tab-side-line">
                          <strong>{tx.from}</strong> pays <strong>{tx.to}</strong>{' '}
                          <span>{formatMoney(tx.amount)}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="bar-tab-even">Tab covers all bets — no side transfers left.</p>
                  )}
                  <button
                    type="button"
                    className="pay-chip"
                    onClick={() => void copyText(barTabCopyText(barTabSplit, label), '__bar_tab__')}
                  >
                    {copiedKey === '__bar_tab__' ? 'Copied bar tab' : 'Copy bar tab split'}
                  </button>
                </div>
              )}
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
