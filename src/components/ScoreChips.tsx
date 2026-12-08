import { useId, useRef, useState } from 'react';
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
  /** Controlled overflow drawer state (lifted to HoleView so opening one closes others). */
  showAll?: boolean;
  onShowAllChange?: (open: boolean) => void;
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

export function ScoreChips({
  name,
  par,
  value,
  onChange,
  max,
  pickedUp = false,
  onPickup,
  showAll: controlledShowAll,
  onShowAllChange,
}: Props) {
  const [localShowAll, setLocalShowAll] = useState(false);
  const showAll = onShowAllChange ? Boolean(controlledShowAll) : localShowAll;
  const setShowAll = (next: boolean) => {
    if (onShowAllChange) onShowAllChange(next);
    else setLocalShowAll(next);
  };
  const overflowId = useId();
  const chips = chipRange(par);
  const radioRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [focusedIdx, setFocusedIdx] = useState<number | null>(null);
  // A score outside the inline range lives behind "…" — mark the chip so the
  // row doesn't read as empty when a 9 is entered on a par 4.
  const hidden = pickedUp || isOverflowValue(par, value);

  const selectedIdx = !pickedUp && value != null ? chips.indexOf(value) : -1;
  const rovingIdx =
    focusedIdx != null && focusedIdx >= 0 && focusedIdx < chips.length
      ? focusedIdx
      : selectedIdx >= 0
        ? selectedIdx
        : 0;

  const pick = (n: number) => {
    onChange(nextValue(value, n));
    setShowAll(false);
  };

  const onRadioKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % chips.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + chips.length) % chips.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = chips.length - 1;
    if (next == null) return;
    e.preventDefault();
    setFocusedIdx(next);
    radioRefs.current[next]?.focus();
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
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusedIdx(null);
          }}
        >
          {chips.map((n, idx) => (
            <button
              key={n}
              ref={(el) => {
                radioRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={!pickedUp && value === n}
              aria-label={`${n}, ${scoreLabel(n - par)}`}
              tabIndex={rovingIdx === idx ? 0 : -1}
              className={`score-chip${n === par ? ' par' : ''}`}
              onClick={() => pick(n)}
              onKeyDown={(e) => onRadioKeyDown(e, idx)}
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
          aria-controls={showAll ? overflowId : undefined}
          aria-label={
            hidden
              ? `More scores for ${name}, currently ${pickedUp ? 'picked up' : value}`
              : `More scores for ${name}`
          }
          onClick={() => setShowAll(!showAll)}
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
