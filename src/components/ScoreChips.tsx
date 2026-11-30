import { useId, useState } from 'react';
import { chipRange, isOverflowValue, nextValue, overflowRange } from '../scoreChips';
import { scoreLabel } from '../scoreMark';

interface Props {
  /** Player name, for the group's accessible label. */
  name: string;
  par: number;
  value: number | null;
  /** null means "clear this score" — see nextValue. */
  onChange: (value: number | null) => void;
  /** Highest score offered behind "…". Defaults to SCORE_MAX. */
  max?: number;
  /** League only: this player picked up ("X") on this hole. */
  pickedUp?: boolean;
  /** League only: offers an "X" (picked up) choice behind "…" and toggles it. */
  onPickup?: () => void;
}

const shortTag = (toPar: number): string => {
  if (toPar <= -3) return 'ALB';
  if (toPar === -2) return 'EAG';
  if (toPar === -1) return 'BRD';
  if (toPar === 0) return 'PAR';
  if (toPar === 1) return 'BOG';
  if (toPar === 2) return 'DBL';
  return `+${toPar}`;
};

export function ScoreChips({ name, par, value, onChange, max, pickedUp = false, onPickup }: Props) {
  const [showAll, setShowAll] = useState(false);
  const overflowId = useId();
  const chips = chipRange(par);
  // A score outside the inline range lives behind "…" — mark the chip so the
  // row doesn't read as empty when a 9 is entered on a par 4.
  const hidden = pickedUp || isOverflowValue(par, value);

  const pick = (n: number) => {
    onChange(nextValue(value, n));
    setShowAll(false);
  };

  return (
    <div className="score-chips-wrap">
      <div className="score-chips">
        {/* .score-chip-group is a real, boxed subgrid element (not
            display:contents) — an ARIA role assigned to a boxless element is
            exposed unreliably across engines, so the radiogroup role needs
            an actual box. subgrid lets it align to .score-chips's six
            column tracks without owning its own width math. The "…" button
            is a disclosure, not a score choice, so it stays a plain button
            outside the group instead of a non-radio child of it. */}
        <div
          className="score-chip-group"
          role="radiogroup"
          aria-label={`${name}'s score, par ${par}`}
        >
          {chips.map((n) => (
            <button
              key={n}
              type="button"
              role="radio"
              aria-checked={!pickedUp && value === n}
              aria-label={`${n}, ${scoreLabel(n - par)}`}
              className={`score-chip${n === par ? ' par' : ''}`}
              onClick={() => pick(n)}
            >
              <span className="score-chip-num">{n}</span>
              <span className="score-chip-sub" aria-hidden="true">
                {shortTag(n - par)}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`score-chip score-more${hidden ? ' has-value' : ''}`}
          aria-expanded={showAll}
          aria-controls={overflowId}
          aria-label={
            hidden
              ? `More scores for ${name}, currently ${pickedUp ? 'picked up' : value}`
              : `More scores for ${name}`
          }
          onClick={() => setShowAll((s) => !s)}
        >
          {pickedUp ? 'X' : hidden ? value : '…'}
        </button>
      </div>

      {showAll && (
        <div
          id={overflowId}
          className="score-overflow"
          role="group"
          aria-label={`All scores for ${name}`}
        >
          {overflowRange(max).map((n) => (
            <button
              key={n}
              type="button"
              className={`score-chip${!pickedUp && value === n ? ' sel' : ''}`}
              aria-pressed={!pickedUp && value === n}
              aria-label={`${n}, ${scoreLabel(n - par)}`}
              onClick={() => pick(n)}
            >
              {n}
            </button>
          ))}
          {/* League rule: a player who picks up takes an X, and forfeits the
              hole in both their matches. Last in the grid, spanning the rest
              of its row, so it is never mistaken for a number. */}
          {onPickup && (
            <button
              type="button"
              className={`score-chip score-x${pickedUp ? ' sel' : ''}`}
              aria-pressed={pickedUp}
              aria-label={`Picked up — X, forfeits the hole`}
              onClick={() => {
                onPickup();
                setShowAll(false);
              }}
            >
              X · picked up
            </button>
          )}
        </div>
      )}
    </div>
  );
}
