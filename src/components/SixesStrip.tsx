import type { Round, Hole } from '../types';
import { sixesSegmentForHole } from '../games/sixes';
import { matchSegmentSides } from '../games/matchPlay';
import { ScrambleIcon } from '../icons';

interface Props {
  round: Round;
  hole: Hole;
}

/**
 * Compact one-line banner on the Hole tab showing who is partnered with whom
 * for the current 6-hole (or 3-hole) Sixes segment and its live match score.
 */
export function SixesStrip({ round, hole }: Props) {
  const seg = sixesSegmentForHole(round, hole.number);
  if (!seg) return null;
  const res = matchSegmentSides(round, seg.holes, seg.a, seg.b, 'sixes');

  return (
    <div className="vegas-strip collapsed" role="status">
      <ScrambleIcon size={14} />
      <span className="collapsed-text">
        <strong>Sixes ({seg.label}):</strong> {seg.a.label} vs {seg.b.label}
      </span>
      <span className="collapsed-hint">{res.status}</span>
    </div>
  );
}
