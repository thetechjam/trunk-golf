import type { Round } from '../types';
import { playAgainLines } from '../playAgain';
import { colorMap } from '../player';
import { PlayerAvatar } from './PlayerAvatar';

/**
 * Home's offer to set up the last round again: same course, same crew, same
 * games and money, on a New Round screen that is already filled in.
 *
 * Quiet on purpose — an outlined card, not a filled button — so Start New
 * Round stays the one primary on Home. Course and names share one line: an
 * element reading only the course name would make "the course" ambiguous on
 * a Home that also lists that round below.
 *
 * The spaces between the lines are for the accessible name ("Play again
 * Sunset Ridge · … $5 Nassau"); the lines are blocks, so they show nothing.
 * The avatar stack is decorative (aria-hidden) so the button's accessible
 * name stays clean and unchanged.
 */
export function PlayAgainCard({ round, onPlay }: { round: Round; onPlay: () => void }) {
  const { who, games } = playAgainLines(round);
  const colors = colorMap(round);
  const shown = round.players.slice(0, 4);
  const extra = round.players.length - shown.length;

  return (
    <button type="button" className="play-again" onClick={onPlay}>
      <span className="play-again-text">
        <span className="play-again-eyebrow">Play again</span>{' '}
        <span className="play-again-who">{who}</span>{' '}
        <span className="play-again-games">{games}</span>
        {shown.length > 0 && (
          <span className="play-again-avatars" aria-hidden="true">
            {shown.map((p) => (
              <PlayerAvatar key={p.id} name={p.name} color={colors[p.id]} size={24} />
            ))}
            {extra > 0 && <span className="play-again-extra">+{extra}</span>}
          </span>
        )}
      </span>
      <span className="play-again-chev" aria-hidden="true">
        ›
      </span>
    </button>
  );
}
