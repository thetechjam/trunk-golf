import { useMemo } from 'react';
import type { Trip } from '../trips';
import { tripLedger } from '../trips';
import { formatMoney, isCashRound, isPaid, settlesUp } from '../games/settlement';
import { CoinIcon } from '../icons';
import { seatColor } from '../player';
import { PlayerAvatar } from './PlayerAvatar';

/**
 * Home's way to the trip being played: its name, where the money stands
 * across every round so far, where the drinks stand on a line of their own,
 * and the way to settle up.
 *
 * Only for a trip touched in the last few days (`activeTrip`). A finished
 * trip is reached from its rounds, not from the top of Home a month later.
 */
export function TripCard({ trip, onOpen }: { trip: Trip; onOpen: () => void }) {
  const ledger = useMemo(() => tripLedger(trip.rounds), [trip]);
  const top = ledger.players[0];
  const bottom = ledger.players[ledger.players.length - 1];
  const drinks = ledger.drinks;
  const drinksTop = drinks.players[0];
  const drinksBottom = drinks.players[drinks.players.length - 1];
  const n = trip.rounds.length;
  const txCount = ledger.transactions.length;
  const unpaidCount =
    txCount > 0 ? ledger.transactions.filter((tx) => !isPaid(trip.paid, tx)).length : 0;
  const showPaidBadge = txCount > 0 && (unpaidCount === 0 || ledger.unfinishedCash === 0);
  // Nothing on the trip is owed: points are a tally. No settle-up to offer,
  // and no "No money on it yet", which promised some was coming.
  const pointsOnly = trip.rounds.every((r) => !settlesUp(r));
  // Played for drinks with no stake set yet: still nothing to say about money.
  const drinksOnly =
    trip.rounds.every((r) => !isCashRound(r)) &&
    trip.rounds.some((r) => r.options.stakeMode === 'drinks');
  // Whose avatar leads the card: the money's leader, or on a trip with no
  // money, the drinks'.
  const leader = top && top.total > 0 ? top : drinksTop && drinksTop.total > 0 ? drinksTop : null;

  return (
    <button className="trip-card" onClick={onOpen}>
      {/* The trip's leader, ringed in gold like the winner on Results, so the
          card says who is on top before it is read. Decorative: the line
          below names them. */}
      {leader && (
        <span className="trip-card-leader" aria-hidden="true">
          <PlayerAvatar name={leader.name} color={seatColor(trip.rounds, leader.name, 0)} size={40} />
        </span>
      )}
      <span className="trip-card-eyebrow">
        <CoinIcon size={14} /> Trip · {n} {n === 1 ? 'round' : 'rounds'}
        {showPaidBadge && (
          <span className={`tag ${unpaidCount === 0 ? 'paid' : 'unpaid'}`}>
            {unpaidCount === 0 ? 'All paid' : `${unpaidCount} unpaid`}
          </span>
        )}
      </span>
      <span className="trip-card-name">{trip.name}</span>
      {/* Money from cash rounds only. A trip played only for drinks has no
          money line at all, rather than "No money on it yet". */}
      {(ledger.moneyRounds > 0 || drinks.rounds === 0) && (
        <span className="trip-card-standing">
          {top && top.total > 0 ? (
            <>
              <span className="up">
                {top.name} up {formatMoney(top.total)}
              </span>{' '}
              ·{' '}
              <span className="down">
                {bottom.name} down {formatMoney(-bottom.total)}
              </span>
            </>
          ) : ledger.moneyRounds > 0 ? (
            drinks.rounds > 0 ? 'Money all square' : 'All square across the trip'
          ) : pointsOnly ? (
            'Played for points'
          ) : drinksOnly ? (
            'No drinks on it yet'
          ) : (
            'No money on it yet'
          )}
        </span>
      )}
      {drinks.rounds > 0 && (
        <span className="trip-card-standing trip-card-drinks">
          {drinksTop && drinksTop.total > 0 ? (
            <>
              <span className="up">
                {drinksTop.name} up {formatMoney(drinksTop.total, 'drinks')}
              </span>{' '}
              ·{' '}
              <span className="down">
                {drinksBottom.name} down {formatMoney(-drinksBottom.total, 'drinks')}
              </span>
            </>
          ) : (
            'Drinks all square'
          )}
        </span>
      )}
      <span className="trip-card-cta">
        {pointsOnly ? 'See the trip' : 'Trip settle-up'} <span aria-hidden="true">›</span>
      </span>
    </button>
  );
}
