import { useEffect, useMemo, useState } from 'react';
import type { Round, RoundTrip, TripCup } from '../types';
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
import { likelySame, nameKey } from '../people';
import {
  computeTripAwards,
  computeTripCup,
  createDefaultTripCup,
  findTrip,
  formatCupPoints,
  tripCandidates,
  tripDates,
  tripLedger,
  tripPlayerNames,
  tripMeta,
  tripSettleText,
  withTrip,
} from '../trips';
import {
  formatMoney,
  isCashRound,
  settlesUp,
  togglePaid,
  type PaidLedger,
  type Transaction,
} from '../games/settlement';
import { seatColor } from '../player';
import { formatRoundDate } from '../roundDate';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { PaymentList } from '../components/PaymentList';
import { RoundCard } from '../components/RoundCard';
import { CoinIcon, ShareIcon, StarIcon, TrophyIcon } from '../icons';
import { renderTripCard } from '../tripCard';
import { revealOnMount } from '../reveal';

/** Rename opens above the fold when tapped from far down the trip; the name field takes focus. */
const revealRename = revealOnMount('input');

export { tripDates };

interface Props {
  tripId: string;
  onBack: () => void;
  onOpenRound: (round: Round) => void;
  /** Starts a new round pre-attached to this trip, seeded from its latest round. */
  onStartRound?: (trip: RoundTrip, lastRound: Round) => void;
}

async function shareText(text: string): Promise<'shared' | 'copied' | 'aborted' | 'failed'> {
  try {
    if (navigator.share) {
      await navigator.share({ text });
      return 'shared';
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') return 'aborted';
  }
  try {
    if (!navigator.clipboard?.writeText) return 'failed';
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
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
  const cupStanding = useMemo(() => (trip ? computeTripCup(trip) : null), [trip]);
  const [editingCup, setEditingCup] = useState(false);
  const [confirmTurnOffCup, setConfirmTurnOffCup] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [choosing, setChoosing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [sharingImage, setSharingImage] = useState(false);

  useEffect(() => {
    if (!confirmTurnOffCup) return;
    const t = setTimeout(() => setConfirmTurnOffCup(false), 3000);
    return () => clearTimeout(t);
  }, [confirmTurnOffCup]);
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

  const metaOf = (over: Partial<RoundTrip> = {}): RoundTrip =>
    tripMeta({
      id: trip.id,
      name: over.name ?? trip.name,
      paid: 'paid' in over ? over.paid : trip.paid,
      cup: 'cup' in over ? over.cup : trip.cup,
    });

  const rename = () => {
    const name = draft.trim();
    if (name && name !== trip.name) {
      // A refused rename keeps the form up with the typed name in it.
      if (!save(trip.rounds.map((r) => withTrip(r, metaOf({ name }))))) return;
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
        r.trip?.id === trip.id ? null : metaOf()
      ),
    ]);
  };

  // The trip's drinks marks carry their own key, so "Bo owes Al 2 drinks"
  // never ticks "Bo pays Al $2" off; every other key is kept as it was.
  const handleTogglePaid = (tx: Transaction, ledger: PaidLedger = 'cash') => {
    const nextPaid = togglePaid(trip.paid, tx, ledger);
    save(trip.rounds.map((r) => withTrip(r, metaOf({ paid: nextPaid }))));
  };

  const saveCup = (cup: TripCup | undefined) => {
    save(trip.rounds.map((r) => withTrip(r, metaOf({ cup }))));
  };

  const setRoundCupPoints = (roundId: string, pts: { a: number; b: number } | null) => {
    if (!trip.cup) return;
    const nextPoints = { ...(trip.cup.points ?? {}) };
    if (pts) nextPoints[roundId] = pts;
    else delete nextPoints[roundId];
    saveCup({ ...trip.cup, points: nextPoints });
  };

  const applyShareTextResult = (result: Awaited<ReturnType<typeof shareText>>) => {
    if (result === 'copied') {
      setCopied(true);
      setCopyError(null);
    } else if (result === 'failed') {
      setCopied(false);
      setCopyError('Couldn’t copy to clipboard — try sharing the image or copying manually.');
    } else {
      setCopyError(null);
    }
  };

  const shareImage = async () => {
    if (sharingImage) return;
    setSharingImage(true);
    setCopyError(null);
    let file: File;
    let blobUrl: string;
    try {
      const blob = await renderTripCard(trip, ledger, tripDates(trip.first, trip.last));
      file = new File([blob], 'trunk-trip-settle.png', { type: 'image/png' });
      blobUrl = URL.createObjectURL(blob);
    } catch {
      setSharingImage(false);
      applyShareTextResult(await shareText(tripSettleText(trip, ledger)));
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
        applyShareTextResult(await shareText(tripSettleText(trip, ledger)));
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
  const drinks = ledger.drinks;
  // The share buttons close whichever block is last: the drinks when there
  // are any, as the text and image carry both.
  const shareActions = (
    <>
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
          onClick={async () =>
            applyShareTextResult(await shareText(tripSettleText(trip, ledger)))
          }
        >
          {copied ? 'Copied — paste it in the chat' : 'Send text'}
        </button>
      </div>
      {copyError && (
        <p className="error" role="alert">
          {copyError}
        </p>
      )}
    </>
  );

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
          ref={revealRename}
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

      {/* The money section: cash rounds only. A drinks-only trip has no
          money to settle, and "No money on these rounds yet" would tell its
          players to go and set stakes they already set. */}
      {!(ledger.players.length === 0 && drinks.players.length > 0) && (
        <section className="board settlement trip-settle">
          <div className="board-head">
            <h2 className="board-title">
              <CoinIcon size={16} /> Settle up
            </h2>
            {/* Only when it explains something: a round with no stakes, or
                played for drinks or points, adds nothing here, and the totals
                should not look like they missed it. "Had stakes" was untrue
                of a points round that had them. */}
            {ledger.moneyRounds < n && ledger.moneyRounds > 0 && (
              <span className="board-status">
                {ledger.moneyRounds} of {n} for money
              </span>
            )}
          </div>
          {ledger.players.length === 0 ? (
            <div className="board-note">
              {/* "Set stakes" would send someone who set point values off to
                  set them again; points are not added up here at all. */}
              {trip.rounds.every((r) => !isCashRound(r)) &&
              trip.rounds.some((r) => r.options.stakeMode === 'drinks')
                ? 'No drinks on these rounds yet. Set a stake on a round and it counts here.'
                : trip.rounds.some((r) => !settlesUp(r))
                ? 'Nothing to settle: rounds played for points are a tally, not money. A round played for cash or drinks counts here.'
                : 'No money on these rounds yet. Set stakes on a round and it counts here.'}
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
                onTogglePaid={(tx) => handleTogglePaid(tx)}
                label={trip.name}
                netByName={Object.fromEntries(ledger.players.map((p) => [p.name, p.total]))}
                // Not "everyone's even" with drinks still owed just below.
                {...(drinks.players.length > 0 ? { evenText: 'Money all square' } : {})}
              />
              {drinks.players.length === 0 && shareActions}
            </>
          )}
        </section>
      )}

      {/* Drinks are owed, not paid: their own block, counted in drinks, with
          no payment apps and no bar tab. Marked settled the way a single
          drinks round's Results marks them, on the trip's paid list. */}
      {drinks.players.length > 0 && (
        <section className="board settlement trip-drinks" aria-label="Drinks owed">
          <div className="board-head">
            <h2 className="board-title">
              <CoinIcon size={16} /> Drinks owed
            </h2>
            <span className="board-status">
              {drinks.rounds} {drinks.rounds === 1 ? 'round' : 'rounds'} for drinks
            </span>
          </div>
          <ol className="board-list net-list">
            {drinks.players.map((p, i) => (
              <li key={p.name} className="net-row">
                <PlayerAvatar name={p.name} color={colorOf(p.name, i)} size={22} />
                <span className="net-name">{p.name}</span>
                <span className={`net-amount${p.total > 0 ? ' up' : p.total < 0 ? ' down' : ''}`}>
                  {p.total === 0 ? '—' : formatMoney(p.total, 'drinks')}
                </span>
              </li>
            ))}
          </ol>
          <PaymentList
            transactions={drinks.transactions}
            paid={trip.paid}
            onTogglePaid={(tx) => handleTogglePaid(tx, 'drinks')}
            label={trip.name}
            stakeMode="drinks"
            paidLedger="drinks"
          />
          {shareActions}
        </section>
      )}

      {trip.cup && cupStanding ? (
        <section className="board cup-board" aria-label="Ryder Cup standings">
          <div className="board-head">
            <h2 className="board-title">
              <TrophyIcon size={16} /> Ryder Cup
            </h2>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                setConfirmTurnOffCup(false);
                setEditingCup((v) => !v);
              }}
            >
              {editingCup ? 'Done' : 'Edit teams'}
            </button>
          </div>

          <div className="cup-scoreboard">
            <div className="cup-team">
              <span className="cup-team-name">{cupStanding.teamA}</span>
              <span className="cup-team-pts">{formatCupPoints(cupStanding.totalA)}</span>
            </div>
            <span className="cup-vs" aria-hidden="true">vs</span>
            <div className="cup-team right">
              <span className="cup-team-name">{cupStanding.teamB}</span>
              <span className="cup-team-pts">{formatCupPoints(cupStanding.totalB)}</span>
            </div>
          </div>

          {cupStanding.totalA + cupStanding.totalB > 0 && (
            <div className="cup-bar" aria-hidden="true">
              <span
                className="cup-bar-a"
                style={{
                  width: `${(cupStanding.totalA / (cupStanding.totalA + cupStanding.totalB)) * 100}%`,
                }}
              />
            </div>
          )}
          <p className="cup-status">{cupStanding.status}</p>

          {editingCup && (
            <div className="cup-edit">
              <div className="cup-edit-names">
                <label className="field">
                  <span>Team A</span>
                  <input
                    value={trip.cup.teamA}
                    maxLength={24}
                    onChange={(e) => saveCup({ ...trip.cup!, teamA: e.target.value })}
                  />
                </label>
                <label className="field">
                  <span>Team B</span>
                  <input
                    value={trip.cup.teamB}
                    maxLength={24}
                    onChange={(e) => saveCup({ ...trip.cup!, teamB: e.target.value })}
                  />
                </label>
              </div>
              <div className="cup-rosters">
                {tripPlayerNames(trip).map((name, i) => {
                  const k = nameKey(name);
                  const side = trip.cup!.rosters[k] ?? 'A';
                  return (
                    <div key={k} className="cup-roster-row">
                      <PlayerAvatar name={name} color={colorOf(name, i)} size={22} />
                      <span className="cup-roster-name">{name}</span>
                      <div className="seg small">
                        {(['A', 'B'] as const).map((s) => (
                          <button
                            key={s}
                            type="button"
                            className={`seg-btn${side === s ? ' active' : ''}`}
                            aria-pressed={side === s}
                            onClick={() =>
                              saveCup({
                                ...trip.cup!,
                                rosters: { ...trip.cup!.rosters, [k]: s },
                              })
                            }
                          >
                            {s === 'A' ? trip.cup!.teamA || 'Team A' : trip.cup!.teamB || 'Team B'}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                className="link-btn cup-remove"
                aria-label={
                  confirmTurnOffCup ? 'Tap again to turn off Ryder Cup' : 'Turn off Ryder Cup'
                }
                onBlur={() => setConfirmTurnOffCup(false)}
                onClick={() => {
                  if (confirmTurnOffCup) {
                    setConfirmTurnOffCup(false);
                    saveCup(undefined);
                    setEditingCup(false);
                  } else {
                    setConfirmTurnOffCup(true);
                  }
                }}
              >
                {confirmTurnOffCup ? 'Tap again to turn off?' : 'Turn off Ryder Cup'}
              </button>
            </div>
          )}

          <div className="cup-rounds">
            {trip.rounds.map((r) => {
              const entry = cupStanding.byRound.find((x) => x.roundId === r.id);
              const isA = entry?.source === 'manual' && entry.a === 1 && entry.b === 0;
              const isHalf = entry?.source === 'manual' && entry.a === 0.5 && entry.b === 0.5;
              const isB = entry?.source === 'manual' && entry.a === 0 && entry.b === 1;
              return (
                <div key={r.id} className="cup-round-row">
                  <div className="cup-round-info">
                    <strong>{r.course || 'Round'}</strong>
                    <span>
                      {formatRoundDate(r.date)}
                      {entry?.source === 'auto'
                        ? ` · auto ${formatCupPoints(entry.a)}–${formatCupPoints(entry.b)}`
                        : ''}
                    </span>
                  </div>
                  <div className="cup-round-btns" role="group" aria-label={`Cup point for ${r.course || 'Round'}`}>
                    <button
                      type="button"
                      className={`cup-pt-btn${isA ? ' active' : ''}`}
                      aria-pressed={isA}
                      onClick={() => setRoundCupPoints(r.id, isA ? null : { a: 1, b: 0 })}
                    >
                      {trip.cup!.teamA.slice(0, 10) || 'A'}
                    </button>
                    <button
                      type="button"
                      className={`cup-pt-btn${isHalf ? ' active' : ''}`}
                      aria-pressed={isHalf}
                      onClick={() => setRoundCupPoints(r.id, isHalf ? null : { a: 0.5, b: 0.5 })}
                    >
                      ½–½
                    </button>
                    <button
                      type="button"
                      className={`cup-pt-btn${isB ? ' active' : ''}`}
                      aria-pressed={isB}
                      onClick={() => setRoundCupPoints(r.id, isB ? null : { a: 0, b: 1 })}
                    >
                      {trip.cup!.teamB.slice(0, 10) || 'B'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <button
          type="button"
          className="trip-cup-start"
          onClick={() => {
            saveCup(createDefaultTripCup(trip));
            setEditingCup(true);
          }}
        >
          <TrophyIcon size={15} /> Track a Ryder Cup team match on this trip
        </button>
      )}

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
            onClick={() => onStartRound(metaOf(), trip.rounds[0])}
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
