import type { GameType, Round, StakeMode, Stakes } from '../types';
import { StakeInput } from './StakeInput';
import { STAKE_UNIT, unitFor } from '../games/settlement';
import { gameLabel, gameMeta } from '../games';
import { isScramble } from '../games/scramble';

interface Props {
  games: GameType[];
  stakes: Stakes;
  onChange: (stakes: Stakes) => void;
  /** How stakes are denominated. Defaults to the round's stakeMode or 'cash'. */
  stakeMode?: StakeMode;
  onStakeMode?: (mode: StakeMode) => void;
  /**
   * The round being edited, when there is one: its games are then named and
   * priced the way the money board below names them (a scramble's stroke
   * play is "Scramble", per team), so the input and the line it sets agree.
   */
  round?: Round;
}

/**
 * One stake input per game in play. Takes games + stakes rather than a Round so
 * Setup (which has no Round yet) and Results can share one implementation.
 * Each field keeps its own typing draft (see StakeInput).
 */
export function StakesEditor({ games, stakes, onChange, stakeMode, onStakeMode, round }: Props) {
  const mode: StakeMode = stakeMode ?? round?.options.stakeMode ?? 'cash';
  return (
    <div className="stakes-editor">
      {onStakeMode && (
        <div className="stake-mode-bar compact" role="group" aria-label="Stakes unit">
          <span className="stake-mode-label">Play for</span>
          <div className="seg small">
            {(
              [
                ['cash', 'Cash ($)'],
                ['points', 'Points'],
                ['drinks', 'Drinks'],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                className={`seg-btn${mode === m ? ' active' : ''}`}
                aria-pressed={mode === m}
                onClick={() => onStakeMode(m)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      {games.map((gt) => (
        <label key={gt} className="stake-row">
          <span className="stake-label">{round ? gameLabel(round, gt) : gameMeta(gt).label}</span>
          <span className="stake-input">
            {mode === 'cash' && <span className="dollar">$</span>}
            <StakeInput value={stakes?.[gt]} onCommit={(v) => onChange({ ...stakes, [gt]: v })} />
            <span className="per">
              {mode === 'cash'
                ? `per ${round && isScramble(round) ? unitFor(round, gt) : STAKE_UNIT[gt]}`
                : `${mode === 'points' ? 'pts' : 'drinks'} / ${round && isScramble(round) ? unitFor(round, gt) : STAKE_UNIT[gt]}`}
            </span>
          </span>
        </label>
      ))}
    </div>
  );
}
