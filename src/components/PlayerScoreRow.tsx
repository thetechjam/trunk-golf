import { formatHandicap } from '../games/handicap';
import { useRef, useState, type ReactNode } from 'react';
import { scoreLabel, scoreNumClass } from '../scoreMark';
import { PlayerAvatar } from './PlayerAvatar';
import { ScoreChips } from './ScoreChips';
import { buzz } from '../haptics';

interface Props {
  id?: string;
  highlight?: boolean;
  name: string;
  color: string;
  value: number | null;
  par: number;
  strokesReceived?: number;
  /** Course handicap, shown as a small badge so you can see what net scores off. */
  handicap?: number;
  /**
   * League only: which matches give this player a stroke on this hole, e.g.
   * ['A', 'T']. Kept as plain strings so this component stays league-agnostic.
   */
  matchStrokes?: string[];
  onChange: (value: number | null) => void;
  /** Highest score entry offers; passed through to the chips. */
  max?: number;
  /** League only: this player picked up here, shown as an X. */
  pickedUp?: boolean;
  /** League only: toggles the pick-up. */
  onPickup?: () => void;
  /** Controlled overflow drawer state for ScoreChips. */
  overflowOpen?: boolean;
  onOverflowChange?: (open: boolean) => void;
  /**
   * Anything that belongs to this row's score rather than beside it — a
   * scramble's shot credits. Inside the row so it shares its tone bar and its
   * highlight: a flagged row is the whole of what needs filling in.
   */
  children?: ReactNode;
}


export function PlayerScoreRow({
  id,
  highlight = false,
  name,
  color,
  value,
  par,
  strokesReceived = 0,
  handicap,
  matchStrokes,
  onChange,
  max,
  pickedUp = false,
  onPickup,
  overflowOpen,
  onOverflowChange,
  children,
}: Props) {
  const toPar = value == null ? 0 : value - par;
  const tone =
    value == null ? 'empty' : toPar < 0 ? 'under' : toPar > 0 ? 'over' : 'even';

  // Celebrate is scoped to the exact score it fired on, so it never carries onto
  // another hole: navigation swaps `value`, the match breaks, and the glow stops.
  const [celebrateFor, setCelebrateFor] = useState<number | null>(null);
  const celebrateTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const celebrating = celebrateFor != null && celebrateFor === value && toPar < 0;

  // Same scoping trick as celebrate, for the same reason. The split-flap used
  // to fire on mount, and .hole-body is keyed by hole number — so every swipe
  // remounted every row and flipped four dashes down on top of the slide. The
  // flap now means one thing only: a score just landed on this row.
  const [flapFor, setFlapFor] = useState<number | null>(null);
  const flapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flapping = flapFor != null && flapFor === value;

  const commit = (next: number) => {
    setFlapFor(next);
    clearTimeout(flapTimer.current);
    // Just past the 0.26s keyframe, so the class is gone before any unrelated
    // re-render can remount the node and replay it.
    flapTimer.current = setTimeout(() => setFlapFor(null), 320);
    if (next - par < 0) {
      buzz([12, 30, 18]);
      setCelebrateFor(next);
      clearTimeout(celebrateTimer.current);
      celebrateTimer.current = setTimeout(() => setCelebrateFor(null), 900);
    } else {
      buzz(10);
      setCelebrateFor(null);
    }
    onChange(next);
  };

  return (
    <div id={id} className={`stepper tone-${tone}${highlight ? ' highlight' : ''}`}>
      <div className="stepper-name">
        <PlayerAvatar name={name} color={color} />
        <span className="stepper-name-text">{name}</span>
        {handicap != null && (
          <span className="stepper-hcp" aria-label={`Handicap ${formatHandicap(handicap)}`}>
            HCP {formatHandicap(handicap)}
          </span>
        )}
        {matchStrokes && matchStrokes.length > 0 && (
          <span
            className="lg-chips"
            aria-label={`Gets a stroke in: ${matchStrokes.map((m) => (m === 'T' ? 'Team match' : `${m} singles match`)).join(', ')}`}
            title="Stroke in: A = A match · B = B match · T = Team match"
          >
            <span className="stroke-pip-word" aria-hidden="true">
              +1
            </span>
            {matchStrokes.map((m) => (
              <span
                key={m}
                className="lg-chip"
                title={m === 'T' ? 'Team match stroke' : `${m} singles match stroke`}
              >
                {m}
              </span>
            ))}
          </span>
        )}
        {/* Spelled out rather than a dot: "who gets one here?" is asked on
            every hole, and a dot was only explained by the legend on the
            Card tab. */}
        {!matchStrokes && strokesReceived !== 0 && (
          <span
            className="stroke-pip"
            aria-label={
              strokesReceived > 0
                ? `Gets ${strokesReceived} handicap stroke${strokesReceived === 1 ? '' : 's'} here`
                : `Gives back ${-strokesReceived} stroke${strokesReceived === -1 ? '' : 's'} here`
            }
          >
            {strokesReceived > 0 ? `+${strokesReceived}` : `−${-strokesReceived}`}
            <span className="stroke-pip-word" aria-hidden="true">
              {Math.abs(strokesReceived) === 1 ? ' shot' : ' shots'}
            </span>
          </span>
        )}
        {/* Display only — the chips are the control. Must not be styled as one. */}
        <span className="stepper-value" aria-hidden="true">
          <span
            className={scoreNumClass({ celebrating, flapping })}
            key={value ?? 'empty'}
          >
            {pickedUp ? 'X' : (value ?? '–')}
          </span>
          {/* No tag on an unscored player: the dash says it, and a "TAP"
              here was read as a word to decode, not an instruction. */}
          {(pickedUp || value != null) && (
            <span className="score-tag">{pickedUp ? 'picked up' : scoreLabel(toPar)}</span>
          )}
        </span>
      </div>
      <ScoreChips
        name={name}
        par={par}
        value={value}
        // Clearing must not buzz or celebrate — commit() is for real scores only.
        onChange={(v) => (v == null ? onChange(null) : commit(v))}
        max={max}
        pickedUp={pickedUp}
        onPickup={onPickup}
        showAll={overflowOpen}
        onShowAllChange={onOverflowChange}
      />
      {children}
    </div>
  );
}
