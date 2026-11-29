import type { Round } from '../types';
import { computeMatchPlay } from '../games/matchPlay';
import { FlagIcon } from '../icons';

interface Props {
  round: Round;
}

/**
 * Live Match Play status on the Hole tab. Informational, matching VegasStrip,
 * so the scorekeeper sees "Al 2 UP thru 11" without switching to the Board.
 */
export function MatchStrip({ round }: Props) {
  if (round.players.length < 2) return null;
  const res = computeMatchPlay(round);
  return (
    <div className="vegas-strip match-strip collapsed">
      <FlagIcon size={14} />
      <span className="collapsed-text">
        {res.title} · {res.status}
      </span>
    </div>
  );
}
