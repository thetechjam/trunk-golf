import type { Round } from '../types';
import { completedHoleCount } from '../games/util';
import { GAMES } from '../games';
import { DeleteButton } from './DeleteButton';
import { ScrambleIcon, TrophyIcon, XIcon } from '../icons';
import { isScramble } from '../games/scramble';
import { formatRoundDate } from '../roundDate';
import { count } from '../plural';
import { roundTitle, standingLine } from '../roundSummary';
import { computeSettlement, isPaid, settlesUp } from '../games/settlement';

interface Props {
  round: Round;
  onOpen: () => void;
  /** Omitted where deleting one at a time is not on offer — see `selected`. */
  onDelete?: () => void;
  /**
   * Present only in the History screen's select mode. When it is, the card
   * becomes a checkbox: tapping it picks the round rather than opening it, and
   * the per-card delete stands down, because arming one row's delete while
   * eleven others are ticked is two destructive gestures competing.
   */
  selected?: boolean;
  onToggleSelect?: () => void;
  /** On the Trip screen, where every card is on the same trip, its tag says nothing. */
  hideTrip?: boolean;
}

/**
 * One round, as it appears on Home and in the history.
 *
 * Extracted so the two lists cannot drift: a round that reads one way on Home
 * and another in the history is the same round described twice, and the second
 * description is the one that will go stale.
 */
export function RoundCard({ round, onOpen, onDelete, selected, onToggleSelect, hideTrip }: Props) {
  const selecting = onToggleSelect !== undefined;
  const thru = completedHoleCount(round);
  const result = standingLine(round);
  const league = !!round.options.league;
  const scramble = isScramble(round);
  // A points round has no payments, so no paid or unpaid tag: one that could
  // never be cleared stayed on the card for good. A `paid` list it may still
  // hold from when it was played for cash is kept, and counts again if it is
  // switched back.
  const settlement =
    round.status === 'finished' && !league && !round.trip && settlesUp(round)
      ? computeSettlement(round)
      : null;
  const txCount = settlement?.active ? settlement.transactions.length : 0;
  const unpaidCount =
    txCount > 0 ? settlement!.transactions.filter((tx) => !isPaid(round.paid, tx)).length : 0;

  return (
    <div
      className={`round-card${league ? ' league' : ''}${selecting ? ' selecting' : ''}${selected ? ' selected' : ''}`}
    >
      <button
        className="round-main"
        onClick={selecting ? onToggleSelect : onOpen}
        aria-pressed={selecting ? !!selected : undefined}
      >
        {selecting && (
          <span className={`round-tick${selected ? ' on' : ''}`} aria-hidden="true">
            {selected ? '✓' : ''}
          </span>
        )}
        <span className="round-body">
          {/* Above the title rather than one more pill among the game tags,
              where a plain "League" looked like the name of a game. */}
          {league && (
            <span className="round-kind">
              <TrophyIcon size={13} /> League night
            </span>
          )}
          {/* Its games say only "Stroke Play", which is not what was played. */}
          {scramble && (
            <span className="round-kind">
              <ScrambleIcon size={13} /> Scramble
            </span>
          )}
          <span className="round-title">{roundTitle(round)}</span>
          {/* Each part held together with no-break spaces, so on a narrow
              phone the line wraps between "·" parts and never inside one —
              "thru" on one line and "18" alone on the next. */}
          <span className="round-sub">
            {[
              formatRoundDate(round.date),
              count(round.players.length, scramble ? 'team' : 'player'),
              count(round.holes.length, 'hole'),
              round.status === 'finished' ? null : thru === 0 ? 'not started' : `thru ${thru}`,
            ]
              .filter(Boolean)
              .map((part) => part!.replace(/ /g, '\u00a0'))
              .join(' · ')}
          </span>
          {result && (
            <span className="round-result">
              {result.up ? (
                <>
                  <span className="up">{result.up}</span> ·{' '}
                  <span className="down">{result.down}</span>
                </>
              ) : (
                result.text
              )}
            </span>
          )}
          <span className="round-games">
            {/* "thru 18" reads like a finished card at a glance; this is the
                tell that it is not. */}
            {round.status !== 'finished' && <span className="tag live">In progress</span>}
            {round.trip && !hideTrip && <span className="tag trip">{round.trip.name}</span>}
            {txCount > 0 && (
              <span className={`tag ${unpaidCount === 0 ? 'paid' : 'unpaid'}`}>
                {unpaidCount === 0 ? 'All paid' : `${unpaidCount} unpaid`}
              </span>
            )}
            {/* The games as one quiet line rather than a pill each: four
                pills wrapped to a second row on most cards and drowned out
                the two tags above that actually say something about the
                round. */}
            {round.games.length > 0 && !scramble && (
              <span className="round-gamelist">
                {round.games.map((g) => GAMES.find((m) => m.id === g)?.label ?? g).join(' · ')}
              </span>
            )}
          </span>
        </span>
      </button>

      {!selecting && onDelete && (
        <DeleteButton
          className="round-del"
          label={`round ${round.course || round.date}`}
          onDelete={onDelete}
        >
          <XIcon />
        </DeleteButton>
      )}
    </div>
  );
}
