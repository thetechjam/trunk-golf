import type { Round } from '../types';
import { computeLeague, type LeagueMatchResult } from '../games/league';
import { TrophyIcon } from '../icons';

interface Props {
  round: Round;
  /** Opens the full League Board tab when tapped. */
  onOpenBoard?: () => void;
}

const shortLabel = (key: LeagueMatchResult['key']) =>
  key === 'team' ? 'Team' : key;

const compactStatus = (m: LeagueMatchResult): string => {
  if (m.void) return 'Void';
  if (m.forfeit) {
    const win = m.status.split(' — ')[0];
    return `${win} (forfeit)`;
  }
  if (/^all square$/i.test(m.status)) return 'AS';
  if (/^halved$/i.test(m.status)) return 'Halved';
  if (/^not started$/i.test(m.status)) return 'AS';
  return m.status;
};

/**
 * Compact live League match status on the Hole tab, matching MatchStrip /
 * VegasStrip so the scorekeeper sees A, B, and Team standings without
 * switching to the Board after every hole.
 */
export function LeagueStrip({ round, onOpenBoard }: Props) {
  if (!round.options.league) return null;
  const league = computeLeague(round);
  const content = (
    <>
      <span className="league-strip-head">
        <TrophyIcon size={14} />
        <span className="league-strip-items">
          {league.matches.map((m) => (
            <span key={m.key} className={`league-strip-item${m.over ? ' final' : ''}`}>
              <span className="league-strip-key">{shortLabel(m.key)}</span>{' '}
              <span className="league-strip-val">{compactStatus(m)}</span>
            </span>
          ))}
        </span>
      </span>
      {onOpenBoard && (
        <span className="league-strip-chev" aria-hidden="true">
          ›
        </span>
      )}
    </>
  );

  if (onOpenBoard) {
    return (
      <button
        type="button"
        className="vegas-strip league-strip interactive"
        onClick={onOpenBoard}
        aria-label="Open league board"
      >
        {content}
      </button>
    );
  }
  return <div className="vegas-strip league-strip">{content}</div>;
}
