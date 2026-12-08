import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
  type PaidLedger,
  type Transaction,
} from '../games/settlement';
import { nameKey } from '../people';
import {
  cleanCashAppTag,
  cleanVenmoHandle,
  getCashAppTags,
  getSettings,
  getVenmoHandles,
  saveCashAppTag,
  saveSettings,
  saveVenmoHandle,
  type PayRail,
} from '../storage';

interface Props {
  transactions: Transaction[];
  paid?: readonly string[];
  /** Present when the user can mark transfers paid on this round or trip. */
  onTogglePaid?: (tx: Transaction) => void;
  /** Course or trip name used in the Venmo note and copied text. */
  label?: string;
  /** Cash ($) shows Direct Pay rail picker + Bar Tab; drinks show settle + copy. */
  stakeMode?: StakeMode;
  /** Optional full net-by-player map (includes break-even players) for Bar Tab splitting. */
  netByName?: Record<string, number>;
  /** Which keys in `paid` are this list's: 'drinks' only for a trip's drinks block. */
  paidLedger?: PaidLedger;
  /** Said when there is nothing to pay. A trip's money says "Money all square" with drinks owed below. */
  evenText?: string;
}

const COPIED_MS = 2000;

const RAILS: { id: PayRail; label: string }[] = [
  { id: 'venmo', label: 'Venmo' },
  { id: 'cashapp', label: 'Cash App' },
  { id: 'apple', label: 'Apple Cash' },
  { id: 'zelle', label: 'Zelle' },
];

/**
 * The payout slip shared by single-round Settlement, multi-round TripScreen,
 * and Stats Running Tab.
 *
 * Cash mode separates mode (`Direct Pay` vs `Bar Tab`) and payment rail
 * (`Venmo` / `Cash App` / `Apple Cash` / `Zelle`) at the top so each transfer
 * stays a single calm row: paid checkbox on the left, who pays whom + amount
 * in the middle, and one clear action button on the right.
 */
export function PaymentList({
  transactions,
  paid,
  onTogglePaid,
  label,
  stakeMode = 'cash',
  netByName,
  paidLedger = 'cash',
  evenText = 'Everyone\'s even',
}: Props) {
  const isCash = stakeMode === 'cash';
  const [settleView, setSettleView] = useState<'direct' | 'bartab'>('direct');
  const [rail, setRail] = useState<PayRail>(() => getSettings().payRail ?? 'venmo');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [handles, setHandles] = useState<Record<string, string>>(getVenmoHandles);
  const [cashTags, setCashTags] = useState<Record<string, string>>(getCashAppTags);
  const [editingHandles, setEditingHandles] = useState(false);
  const [barTabRaw, setBarTabRaw] = useState('');
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const railRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!copiedKey) return;
    const t = setTimeout(() => setCopiedKey(null), COPIED_MS);
    return () => clearTimeout(t);
  }, [copiedKey]);

  const selectRail = (next: PayRail) => {
    setRail(next);
    setEditingHandles(false);
    setCopyError(null);
    saveSettings({ payRail: next });
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyError(null);
      setCopiedKey(key);
    } catch {
      setCopyError('Couldn’t copy to clipboard — check browser permissions.');
    }
  };

  const settleTabs: { id: 'direct' | 'bartab'; label: string }[] = [
    { id: 'direct', label: 'Direct Pay' },
    { id: 'bartab', label: 'Bar Tab' },
  ];

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % settleTabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + settleTabs.length) % settleTabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = settleTabs.length - 1;
    if (next == null) return;
    e.preventDefault();
    setCopyError(null);
    setSettleView(settleTabs[next].id);
    tabRefs.current[next]?.focus();
  };

  const onRailKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % RAILS.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + RAILS.length) % RAILS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = RAILS.length - 1;
    if (next == null) return;
    e.preventDefault();
    selectRail(RAILS[next].id);
    railRefs.current[next]?.focus();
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
    () => (settleView === 'bartab' ? computeBarTab(effectiveNetByName, barTabAmount) : null),
    [settleView, effectiveNetByName, barTabAmount]
  );

  if (transactions.length === 0) {
    return (
      <div className="payments">
        <div className="all-even">{evenText}</div>
      </div>
    );
  }

  const everyoneSettled = allPaid(paid, transactions, paidLedger);
  const recipients = [...new Set(transactions.filter((t) => !isPaid(paid, t, paidLedger)).map((t) => t.to))];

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
      {isCash && !everyoneSettled && (
        <div className="pay-controls">
          <div className="seg pay-mode-seg" role="tablist" aria-label="Settlement mode">
            {settleTabs.map((t, idx) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`${tabsId}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={settleView === t.id}
                aria-controls={`${tabsId}-panel-${t.id}`}
                tabIndex={settleView === t.id ? 0 : -1}
                className={`seg-btn${settleView === t.id ? ' active' : ''}`}
                onClick={() => {
                  setCopyError(null);
                  setSettleView(t.id);
                }}
                onKeyDown={(e) => onTabKeyDown(e, idx)}
              >
                {t.label}
              </button>
            ))}
          </div>
          {settleView === 'direct' && (
            <div className="pay-rail-bar" role="radiogroup" aria-label="Payment method">
              {RAILS.map((r, idx) => (
                <button
                  key={r.id}
                  ref={(el) => {
                    railRefs.current[idx] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={rail === r.id}
                  tabIndex={rail === r.id ? 0 : -1}
                  className={`pay-rail-btn${rail === r.id ? ' active' : ''}`}
                  onClick={() => selectRail(r.id)}
                  onKeyDown={(e) => onRailKeyDown(e, idx)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {isCash && !everyoneSettled && settleView === 'bartab' ? (
        <div
          className="bar-tab-body"
          role="tabpanel"
          id={`${tabsId}-panel-bartab`}
          aria-labelledby={`${tabsId}-tab-bartab`}
        >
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
                className="pay-cta bar-tab-copy"
                onClick={() => void copyText(barTabCopyText(barTabSplit, label), '__bar_tab__')}
              >
                {copiedKey === '__bar_tab__' ? 'Copied ✓' : 'Copy bar tab split'}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div
          role={isCash && !everyoneSettled ? 'tabpanel' : undefined}
          id={isCash && !everyoneSettled ? `${tabsId}-panel-direct` : undefined}
          aria-labelledby={isCash && !everyoneSettled ? `${tabsId}-tab-direct` : undefined}
        >
          <div className="payment-rows">
            {transactions.map((t) => {
              const key = paymentKey(t);
              const settled = isPaid(paid, t, paidLedger);
              const amount = formatMoney(t.amount, stakeMode);
              const verb = isCash ? 'pays' : 'owes';
              const k = nameKey(t.to);
              const handle = handles[k];
              const cashTag = cashTags[k];

              const activeHandle =
                isCash && !settled
                  ? rail === 'venmo' && handle
                    ? `@${handle}`
                    : rail === 'cashapp' && cashTag
                      ? `$${cashTag}`
                      : null
                  : null;

              return (
                <div key={key} className={`payment-row${settled ? ' paid' : ''}`}>
                  {onTogglePaid && (
                    <button
                      type="button"
                      className={`pay-check${settled ? ' checked' : ''}`}
                      aria-pressed={settled}
                      aria-label={
                        settled
                          ? `${t.from} ${verb} ${t.to} ${amount} — ${isCash ? 'paid' : 'settled'}`
                          : `Mark ${t.from} ${verb} ${t.to} ${amount} as ${isCash ? 'paid' : 'settled'}`
                      }
                      onClick={() => onTogglePaid(t)}
                    >
                      <span className="pay-check-box" aria-hidden="true">
                        {settled ? '✓' : ''}
                      </span>
                    </button>
                  )}

                  <div className="payment-main">
                    <div className="payment payment-info">
                      <span className="payment-who">
                        <strong>{t.from}</strong> {verb} <strong>{t.to}</strong>
                      </span>
                      <span className="pay-amount">{amount}</span>
                    </div>
                    {activeHandle && <span className="payment-handle-sub">{activeHandle}</span>}
                  </div>

                  <div className="payment-cta-wrap">
                    {settled ? (
                      <span className="pay-settled-tag">{isCash ? 'Paid' : 'Settled'}</span>
                    ) : !isCash ? (
                      <button
                        type="button"
                        className="pay-cta"
                        aria-label={`Copy ${t.from} ${verb} ${t.to} ${amount}`}
                        onClick={() => void copyText(paymentCopyText(t, label, stakeMode), key)}
                      >
                        {copiedKey === key ? 'Copied ✓' : 'Copy'}
                      </button>
                    ) : rail === 'venmo' ? (
                      <a
                        className="pay-cta pay-cta-primary"
                        href={venmoUrl(t, label, handle)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={
                          handle
                            ? `Open Venmo for ${t.from} pays ${t.to} (@${handle}) ${amount}`
                            : `Open Venmo for ${t.from} pays ${t.to} ${amount}`
                        }
                      >
                        Venmo ›
                      </a>
                    ) : rail === 'cashapp' ? (
                      <a
                        className="pay-cta pay-cta-primary"
                        href={cashAppUrl(t, cashTag)}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={
                          cashTag
                            ? `Open Cash App for ${t.from} pays ${t.to} ($${cashTag}) ${amount}`
                            : `Open Cash App for ${t.from} pays ${t.to} ${amount}`
                        }
                      >
                        Cash App ›
                      </a>
                    ) : rail === 'apple' ? (
                      <a
                        className="pay-cta pay-cta-primary"
                        href={`sms:?&body=${encodeURIComponent(paymentCopyText(t, label, stakeMode))}`}
                        aria-label={`Text Apple Cash ${t.from} pays ${t.to} ${amount}`}
                      >
                        Text ›
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="pay-cta pay-cta-primary"
                        aria-label={`Copy ${t.from} pays ${t.to} ${amount} for Zelle`}
                        onClick={() => void copyText(paymentCopyText(t, label, stakeMode), key)}
                      >
                        {copiedKey === key ? 'Copied ✓' : 'Copy'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {isCash && !everyoneSettled && recipients.length > 0 && (rail === 'venmo' || rail === 'cashapp') && (
            <div className="venmo-handles-wrap">
              <button
                type="button"
                className="breakdown-toggle"
                aria-expanded={editingHandles}
                onClick={() => setEditingHandles((v) => !v)}
              >
                <span>
                  {rail === 'venmo'
                    ? editingHandles
                      ? 'Done with Venmo handles'
                      : 'Venmo handles'
                    : editingHandles
                      ? 'Done with Cash App tags'
                      : 'Cash App $cashtags'}
                </span>
                <span aria-hidden="true">{editingHandles ? '▾' : '▸'}</span>
              </button>
              {editingHandles && (
                <div className="venmo-handles-list">
                  {recipients.map((name) => {
                    const k = nameKey(name);
                    return (
                      <label key={k} className="venmo-handle-row">
                        <span className="venmo-handle-name">{name}</span>
                        {rail === 'venmo' ? (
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
                                if (e.key === 'Enter') e.currentTarget.blur();
                              }}
                            />
                          </span>
                        ) : (
                          <span className="venmo-handle-field">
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
                          </span>
                        )}
                      </label>
                    );
                  })}
                  <p className="venmo-handle-note">
                    {rail === 'venmo'
                      ? 'Saved only on this phone to pre-fill Venmo.'
                      : 'Saved only on this phone to pre-fill Cash App.'}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {copyError && (
        <p className="warn-banner" role="alert">
          {copyError}
        </p>
      )}

      {everyoneSettled && (
        <div className="all-even" role="status">
          All settled
        </div>
      )}
    </div>
  );
}
