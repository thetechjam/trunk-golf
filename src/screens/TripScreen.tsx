import { useMemo, useState } from 'react';
import type { Round, RoundTrip } from '../types';
import {
  ALIASES_KEY,
  DISTINCT_KEY,
  ROUNDS_KEY,
  getDistinct,
  listRounds,
  markDistinct,
  mergePeople,
  saveRounds,
} from '../storage';
import { notSavedReason } from '../notSaved';
import { SamePersonNudge } from '../components/SamePerson';
import { likelySame } from '../people';
import {
  computeTripAwards,
  findTrip,
  tripCandidates,
  tripDates,
  tripLedger,
  tripSettleText,
  withTrip,
} from '../trips';
import { formatMoney, togglePaid, type Transaction } from '../games/settlement';
import { seatColor } from '../player';
import { formatRoundDate } from '../roundDate';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PaymentList } from '../components/PaymentList';
import { RoundCard } from '../components/RoundCard';
import { CoinIcon, ShareIcon, StarIcon } from '../icons';
import { renderTripCard } from '../tripCard';

export { tripDates };

interface Props {
  tripId: string;
  onBack: () => void;
  onOpenRound: (round: Round) => void;
  /** Starts a new round pre-attached to this trip, seeded from its latest round. */
  onStartRound?: (trip: RoundTrip, lastRound: Round) => void;
}

async function shareText(text: string): Promise<boolean> {
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return false;
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * One trip: its money added up across every round and settled once, and the
 * rounds it is made of.
 *
 * The settle-up sits at the top because it is what the screen is for — the
 * last night of the trip, everyone at one table, one set of payments. The
 * rounds are underneath, each still opening its own card.
 */
export function TripScreen({ tripId, onBack, onOpenRound, onStartRound }: Props) {
  const [rounds, setRounds] = useState<Round[]>(listRounds);
  const trip = useMemo(() => findTrip(rounds, tripId), [rounds, tripId]);
  const ledger = useMemo(() => (trip ? tripLedger(trip.rounds) : null), [trip]);
  const tripAwards = useMemo(
    () => (trip && ledger ? computeTripAwards(trip, ledger) : []),
    [trip, ledger]
  );
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sharingImage, setSharingImage] = useState(false);
  // Whose rounds are opened out under their total. "Why am I −$254?" was
  // answered by opening each round; the ledger had the figures all along.
  const [opened, setOpened] = useState<string | null>(null);
  const [distinct, setDistinct] = useState(getDistinct);
  // The one place a split name costs real money: "Al" owing "Alex" what
  // "Alex" owes himself. Asked here, above the payments it would change.
  const suggestion = useMemo(
    () => (trip ? (likelySame(trip.rounds, distinct)[0] ?? null) : null),
    [trip, distinct]
  );

  // Why a write the phone refused was refused. The screen re-reads storage
  // either way, so what is shown is what was kept; this is what says the
  // change was not.
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const failed = (ok: boolean, keys: string[]) =>
    setSaveFailed(ok ? null : notSavedReason(keys));

  /**
   * Writes every changed round in one write and re-reads, so the screen shows
   * what was saved. All or nothing: a rename that stopped partway used to
   * leave the trip's rounds under two names. False so the caller can leave
   * its form up.
   */
  const save = (changed: Round[]): boolean => {
    const ok = saveRounds(changed);
    failed(ok, [ROUNDS_KEY]);
    setRounds(listRounds());
    return ok;
  };

  if (!trip || !ledger) {
    // Every round taken off the trip: there is no trip left to show.
    return (
      <div className="screen trip">
        <header className="bar">
          <button className="btn-ghost icon back" onClick={onBack} aria-label="Back">
            ‹
          </button>
          <h1 tabIndex={-1}>Trip</h1>
          <span className="bar-spacer" aria-hidden="true" />
        </header>
        <p className="history-empty">This trip has no rounds left on this phone.</p>
      </div>
    );
  }

  const rename = () => {
    const name = draft.trim();
    if (name && name !== trip.name) {
      // A refused rename keeps the form up with the typed name in it.
      if (!save(trip.rounds.map((r) => withTrip(r, { id: trip.id, name, paid: trip.paid })))) return;
    }
    setRenaming(false);
  };

  const toggleRound = (r: Round) => {
    // Taking the last round off would leave a trip with nothing in it and
    // nowhere to come back to; the screen says so rather than allowing it.
    if (r.trip?.id === trip.id && trip.rounds.length === 1) return;
    save([
      withTrip(
        r,
        r.trip?.id === trip.id ? null : { id: trip.id, name: trip.name, paid: trip.paid }
      ),
    ]);
  };

  const handleTogglePaid = (tx: Transaction) => {
    const nextPaid = togglePaid(trip.paid, tx);
    save(trip.rounds.map((r) => withTrip(r, { id: trip.id, name: trip.name, paid: nextPaid })));
  };

  const shareImage = async () => {
    if (sharingImage) return;
    setSharingImage(true);
    let file: File;
    let blobUrl: string;
    try {
      const blob = await renderTripCard(trip, ledger, tripDates(trip.first, trip.last));
      file = new File([blob], 'trunk-trip-settle.png', { type: 'image/png' });
      blobUrl = URL.createObjectURL(blob);
    } catch {
      setSharingImage(false);
      setCopied(await shareText(tripSettleText(trip, ledger)));
      return;
    }
    setSharingImage(false);
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = 'trunk-trip-settle.png';
        a.click();
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setCopied(await shareText(tripSettleText(trip, ledger)));
      }
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  const candidates = choosing ? tripCandidates(rounds, trip) : [];

  // Each player's badge colour from the latest round they are in, so Casey is
  // the same colour here as on the card the group has been looking at all day.
  const colorOf = (name: string, i: number) => seatColor(trip.rounds, name, i);
  const n = trip.rounds.length;

  return (
    <div className="screen trip">
      <header className="bar">
        <button className="btn-ghost icon back" onClick={onBack} aria-label="Back">
          ‹
        </button>
        <h1 tabIndex={-1}>{trip.name}</h1>
        <button
          className="btn-ghost"
          onClick={() => {
            setDraft(trip.name);
            setRenaming((v) => !v);
          }}
        >
          {renaming ? 'Cancel' : 'Rename'}
        </button>
      </header>

      {saveFailed && (
        <div className="unsaved" role="alert">
          <strong>Not saved.</strong> That change was not kept. {saveFailed}
        </div>
      )}

      {renaming && (
        <form
          className="card trip-rename"
          onSubmit={(e) => {
            e.preventDefault();
            rename();
          }}
        >
          <label className="field">
            <span>Trip name</span>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={40} />
          </label>
          <button className="btn-secondary" type="submit" disabled={!draft.trim()}>
            Save name
          </button>
        </form>
      )}

      <p className="trip-meta">
        {n} {n === 1 ? 'round' : 'rounds'} · {tripDates(trip.first, trip.last)}
        {ledger.unfinished > 0 && ` · ${ledger.unfinished} still in play`}
      </p>

      {suggestion && (
        <SamePersonNudge
          pair={suggestion}
          onMerge={() => {
            failed(mergePeople(suggestion.from, suggestion.into), [ALIASES_KEY, ROUNDS_KEY]);
            setRounds(listRounds());
          }}
          onDistinct={() => {
            failed(markDistinct(suggestion.from, suggestion.into), [DISTINCT_KEY]);
            setDistinct(getDistinct());
          }}
        />
      )}

      <section className="board settlement trip-settle">
        <div className="board-head">
          <h2 className="board-title">
            <CoinIcon size={16} /> Settle up
          </h2>
          {/* Only when it explains something: a round with no stakes adds
              nothing here, and the totals should not look like they missed it. */}
          {ledger.moneyRounds < n && ledger.moneyRounds > 0 && (
            <span className="board-status">
              {ledger.moneyRounds} of {n} had stakes
            </span>
          )}
        </div>

        {ledger.players.length === 0 ? (
          <div className="board-note">
            No money on these rounds yet. Set stakes on a round and it counts here.
          </div>
        ) : (
          <>
            <ol className="board-list net-list">
              {ledger.players.map((p, i) => {
                const open = opened === p.name;
                const perRound = trip.rounds
                  .filter((r) => r.id in p.byRound)
                  .map((r) => ({ round: r, net: p.byRound[r.id] }));
                return (
                  <li key={p.name} className="net-row net-row-open">
                    <button
                      type="button"
                      className="net-row-btn"
                      aria-expanded={open}
                      onClick={() => setOpened(open ? null : p.name)}
                    >
                      <PlayerAvatar name={p.name} color={colorOf(p.name, i)} size={22} />
                      <span className="net-name">{p.name}</span>
                      <span className={`net-amount${p.total > 0 ? ' up' : p.total < 0 ? ' down' : ''}`}>
                        {p.total === 0 ? '—' : formatMoney(p.total)}
                      </span>
                      <span className="net-row-chevron" aria-hidden="true">
                        {open ? '▾' : '▸'}
                      </span>
                    </button>
                    {open && (
                      <ul className="net-breakdown">
                        {perRound.map(({ round: r, net }) => (
                          <li key={r.id}>
                            <span className="net-breakdown-round">
                              {r.course || 'Round'} · {formatRoundDate(r.date)}
                            </span>
                            <span className={`net-amount${net > 0 ? ' up' : net < 0 ? ' down' : ''}`}>
                              {net === 0 ? '—' : formatMoney(net)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ol>
            <PaymentList
              transactions={ledger.transactions}
              paid={trip.paid}
              onTogglePaid={handleTogglePaid}
              label={trip.name}
            />
            <div className="trip-share-actions">
              <button
                type="button"
                className="btn-secondary trip-share"
                aria-disabled={sharingImage}
                aria-busy={sharingImage}
                onClick={() => void shareImage()}
              >
                <ShareIcon size={16} /> {sharingImage ? 'Building…' : 'Share image'}
              </button>
              <button
                type="button"
                className="btn-ghost trip-share"
                onClick={async () => setCopied(await shareText(tripSettleText(trip, ledger)))}
              >
                {copied ? 'Copied — paste it in the chat' : 'Send text'}
              </button>
            </div>
          </>
        )}
      </section>

      {tripAwards.length > 0 && (
        <section className="board awards trip-awards" aria-label="Trip superlatives">
          <div className="board-head">
            <h2 className="board-title">
              <StarIcon size={16} /> Trip Awards
            </h2>
          </div>
          <ul className="board-list award-list">
            {tripAwards.map((a) => (
              <li key={a.id} className="award-row">
                <span className="award-avatars">
                  {a.playerNames.map((name, idx) => (
                    <PlayerAvatar key={name} name={name} color={colorOf(name, idx)} size={26} />
                  ))}
                </span>
                <span className="award-text">
                  <span className="award-head">
                    <span className="award-title">{a.title}</span>
                    <span className="award-detail">{a.detail}</span>
                  </span>
                  <span className="award-line">{a.line}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="trip-rounds">
        <div className="trip-rounds-head">
          <h2>Rounds</h2>
          <button className="link-btn" onClick={() => setChoosing((v) => !v)}>
            {choosing ? 'Done' : 'Add or remove'}
          </button>
        </div>

        {!choosing && onStartRound && (
          <button
            type="button"
            className="btn-secondary trip-next-round"
            onClick={() =>
              onStartRound(
                { id: trip.id, name: trip.name, ...(trip.paid?.length ? { paid: trip.paid } : {}) },
                trip.rounds[0]
              )
            }
          >
            Start next round
          </button>
        )}

        {choosing ? (
          <>
            <p className="trip-meta">
              Rounds played within a week of the trip. Tap one to put it on the trip or take it
              off.
            </p>
            <ul className="trip-choose">
              {candidates.map((r) => {
                const on = r.trip?.id === trip.id;
                const last = on && trip.rounds.length === 1;
                return (
                  <li key={r.id}>
                    <button
                      className={`trip-choice${on ? ' on' : ''}`}
                      aria-pressed={on}
                      disabled={last}
                      onClick={() => toggleRound(r)}
                    >
                      <span className={`round-tick${on ? ' on' : ''}`} aria-hidden="true">
                        {on ? '✓' : ''}
                      </span>
                      <span className="trip-choice-text">
                        <span className="trip-choice-name">{r.course || 'Round'}</span>
                        <span className="trip-choice-sub">
                          {formatRoundDate(r.date)} · {r.players.map((p) => p.name).join(', ')}
                          {last ? ' · a trip needs one round' : ''}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          trip.rounds.map((r) => <RoundCard key={r.id} round={r} onOpen={() => onOpenRound(r)} hideTrip />)
        )}
      </section>
    </div>
  );
}
