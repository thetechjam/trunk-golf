import { useEffect, useRef, useState } from 'react';
import type { Player, SavedCrew } from '../../types';
import { IndexWarning } from './IndexWarning';
import { formatHandicap } from '../../games/handicap';
import type { RosterEntry } from '../../roster';
import { CrewChip, RecentChips } from '../../components/RosterChips';
import { PlayerAvatar } from '../../components/PlayerAvatar';
import { playerColor } from '../../player';
import { XIcon } from '../../icons';
import { wholeStrokes } from '../../numberInput';

interface Props {
  players: Player[];
  /** Whether any chosen game uses handicaps — the gate for the number fields. */
  showNet: boolean;
  /** Whether the course can turn an Index into strokes — which number is asked for. */
  rated: boolean;
  derivedHandicap: (index: number | undefined) => number | null;
  /** Last round's crew, or empty when the list already matches it. */
  crew: RosterEntry[];
  onUseCrew: () => void;
  /** User-named saved groups (e.g. "Saturday Foursome") for 1-tap recall. */
  savedCrews?: SavedCrew[];
  onLoadSavedCrew?: (crew: SavedCrew) => void;
  onSaveCrew?: (name: string) => void;
  onDeleteCrew?: (id: string) => void;
  /** Known players not yet on the list. */
  recent: RosterEntry[];
  onAddFromRoster: (entry: RosterEntry) => void;
  onUpdate: (id: string, patch: Partial<Player>) => void;
  onAdd: () => void;
  onRemove: (id: string) => void;
  /**
   * A player already has a Handicap Index and this course cannot use it.
   * Shown here only while Holes & pars is collapsed — once that row is open
   * the same warning sits on the slope and rating fields.
   */
  indexWaiting: boolean;
}

const SCORE_ESTIMATES = [
  { label: 'Shoots ~75', hcp: 3 },
  { label: 'Shoots ~85', hcp: 12 },
  { label: 'Shoots ~95', hcp: 22 },
  { label: 'Shoots ~105+', hcp: 30 },
] as const;

/** Two-tap delete for compact pill buttons that do not size to .del-face. */
export function PillDeleteButton({
  label,
  onDelete,
}: {
  label: string;
  onDelete: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!armed) return;
    timer.current = setTimeout(() => setArmed(false), 3000);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [armed]);

  return (
    <button
      type="button"
      className={`saved-crew-del${armed ? ' armed' : ''}`}
      aria-label={armed ? `Tap again to delete ${label}` : `Delete ${label}`}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onDelete();
        } else {
          setArmed(true);
        }
      }}
    >
      {armed ? 'Delete?' : '×'}
    </button>
  );
}

/** The Players card at the top of New Round. */
export function PlayersSection({
  players,
  showNet,
  rated,
  derivedHandicap,
  crew,
  onUseCrew,
  savedCrews = [],
  onLoadSavedCrew,
  onSaveCrew,
  onDeleteCrew,
  recent,
  onAddFromRoster,
  onUpdate,
  onAdd,
  onRemove,
  indexWaiting,
}: Props) {
  const [showEstimator, setShowEstimator] = useState(false);
  const [estimateTargetId, setEstimateTargetId] = useState<string | null>(null);
  const [savingCrew, setSavingCrew] = useState(false);
  const [crewName, setCrewName] = useState('');
  const namedCount = players.filter((p) => p.name.trim()).length;
  /** The seat row `i` takes in the round: how many named rows sit above it. */
  const seatOf = (i: number) => players.slice(0, i).filter((p) => p.name.trim()).length;
  const defaultTarget =
    players.find((p) => (rated ? p.index == null && p.handicap == null : p.handicap == null)) ??
    players[players.length - 1];
  const estimateTarget = players.find((p) => p.id === estimateTargetId) ?? defaultTarget;

  return (
    <section className="card">
      <div className="players-head">
        <h2>Players</h2>
        {onSaveCrew && namedCount >= 2 && (
          <button
            type="button"
            className={`save-crew-pill${savingCrew ? ' active' : ''}`}
            aria-expanded={savingCrew}
            onClick={() => {
              setSavingCrew((v) => !v);
              setCrewName('');
            }}
          >
            {savingCrew ? 'Close' : 'Save crew'}
          </button>
        )}
      </div>
      {savingCrew && onSaveCrew && (
        <form
          className="save-crew-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!crewName.trim()) return;
            onSaveCrew(crewName.trim());
            setCrewName('');
            setSavingCrew(false);
          }}
        >
          <input
            type="text"
            className="save-crew-input"
            value={crewName}
            onChange={(e) => setCrewName(e.target.value)}
            placeholder="Crew name (e.g. Saturday 4)"
            maxLength={32}
            aria-label="Crew name"
            autoFocus
          />
          <button type="submit" className="btn-secondary small" disabled={!crewName.trim()}>
            Save
          </button>
        </form>
      )}
      <CrewChip crew={crew} onUseCrew={onUseCrew} />
      {savedCrews.length > 0 && onLoadSavedCrew && (
        <div className="saved-crews" role="group" aria-label="Saved crews">
          {savedCrews.map((c) => (
            <span key={c.id} className="saved-crew-pill">
              <button
                type="button"
                className="saved-crew-load"
                onClick={() => onLoadSavedCrew(c)}
                aria-label={`Load saved crew ${c.name} (${c.members.length} players)`}
              >
                {c.name} <span className="saved-crew-n">{c.members.length}</span>
              </button>
              {onDeleteCrew && (
                <PillDeleteButton
                  label={`saved crew ${c.name}`}
                  onDelete={() => onDeleteCrew(c.id)}
                />
              )}
            </span>
          ))}
        </div>
      )}
      {players.map((p, i) => (
        <div key={p.id} className="player-row">
          {/* Coloured by place among the named rows, which is the seat the
              round will give them: a blank row above used to shift every
              colour below it the moment the round started. */}
          <PlayerAvatar name={p.name || `${i + 1}`} color={playerColor(seatOf(i))} />
          <input
            className="player-name"
            value={p.name}
            onChange={(e) => onUpdate(p.id, { name: e.target.value })}
            list="press-known-names"
            autoComplete="off"
            placeholder={`Player ${i + 1}`}
            aria-label={`Name of player ${i + 1}`}
          />
          {showNet &&
            (rated ? (
              /* A rated course can work the strokes out, so the field asks
                 for the number the player actually carries between courses
                 and shows what it is worth here. Asking for both would be
                 asking the same question twice. */
              <span className="player-index">
                {/* No inputMode: iOS's decimal and numeric pads have no
                    minus key, and a plus player's Index is negative. The
                    number keyboard type=number brings up on its own does. */}
                <input
                  className="player-hcp"
                  type="number"
                  step="0.1"
                  value={p.index ?? ''}
                  onChange={(e) =>
                    onUpdate(p.id, {
                      index: e.target.value === '' ? undefined : Number(e.target.value),
                    })
                  }
                  placeholder="Index"
                  aria-label={`Handicap Index for ${p.name || `player ${i + 1}`}`}
                />
                {/* Recalled with strokes but no Index: they play off those
                    strokes, and the field being blank said otherwise. Shown,
                    and cleared with a tap for anyone who would rather type
                    an Index. */}
                {p.index == null && p.handicap != null && (
                  <button
                    type="button"
                    className="player-recalled"
                    onClick={() => onUpdate(p.id, { handicap: undefined })}
                    aria-label={`${p.name || `Player ${i + 1}`} plays off ${formatHandicap(p.handicap)} from a remembered stroke count. Clear it`}
                  >
                    <span className="player-recalled-pill">
                      <span aria-hidden="true" className="player-derived-arrow">→</span>
                      {formatHandicap(p.handicap)}
                      <span className="player-recalled-x" aria-hidden="true">×</span>
                    </span>
                  </button>
                )}
                {derivedHandicap(p.index) != null && (
                  <span
                    className="player-derived"
                    aria-label={`Plays off ${formatHandicap(derivedHandicap(p.index)!)} on these holes`}
                  >
                    {/* The arrow is doing real work: without it this is a
                        second number beside the first with nothing to say
                        it is the answer rather than another question. */}
                    <span aria-hidden="true" className="player-derived-arrow">
                      →
                    </span>
                    {formatHandicap(derivedHandicap(p.index)!)}
                  </span>
                )}
              </span>
            ) : (
              <input
                className="player-hcp"
                type="number"
                step={1}
                value={p.handicap ?? ''}
                onChange={(e) =>
                  onUpdate(p.id, {
                    handicap: e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
                // Strokes are whole. Rounded on leaving the field rather than
                // per keystroke, which would turn "12." into 12 before the 7
                // arrived; Start rounds again for a field never left.
                onBlur={() => {
                  const whole = wholeStrokes(p.handicap);
                  if (whole !== p.handicap) onUpdate(p.id, { handicap: whole });
                }}
                placeholder="HCP"
                aria-label={`Handicap for ${p.name || `player ${i + 1}`}`}
              />
            ))}
          <button
            className="player-del"
            onClick={() => onRemove(p.id)}
            aria-label={`Remove ${p.name.trim() || `player ${i + 1}`}`}
          >
            <XIcon />
          </button>
        </div>
      ))}
      {/* One row. Both of these add a single player — which is why the
          chips sit beside the button rather than under it — and stacked
          they spent 50px of a screen that was already scrolling with every
          row collapsed. */}
      <div className="add-row">
        <button type="button" className="add player-action-btn add-player-btn" onClick={onAdd}>
          + Add player
        </button>
        {showNet && estimateTarget && (
          <button
            type="button"
            className={`player-action-btn est-hcp-btn${showEstimator ? ' active' : ''}`}
            aria-expanded={showEstimator}
            onClick={() => setShowEstimator((v) => !v)}
          >
            Estimate HCP {showEstimator ? '▾' : '▸'}
          </button>
        )}
        <RecentChips recent={recent} onAdd={onAddFromRoster} />
      </div>
      {indexWaiting && <IndexWarning />}
      {showNet && estimateTarget && showEstimator && (
        <div className="hcp-est-body">
          {players.length > 1 && (
            <div
              className="hcp-est-chips"
              role="group"
              aria-label="Player to estimate"
              style={{ marginBottom: 8 }}
            >
              {players.map((p, i) => {
                const label = p.name.trim() || `Player ${i + 1}`;
                const active = p.id === estimateTarget.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`pack-chip${active ? ' active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setEstimateTargetId(p.id)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
          <div className="hcp-est-note">
            Tap typical 18-hole score to estimate {rated ? 'Index' : 'handicap'} for{' '}
            <strong>
              {estimateTarget.name.trim() || `Player ${players.indexOf(estimateTarget) + 1}`}
            </strong>
            :
          </div>
          <div
            className="hcp-est-chips"
            role="group"
            aria-label="Estimate handicap from typical score"
          >
            {SCORE_ESTIMATES.map((est) => (
              <button
                key={est.hcp}
                type="button"
                className="chip hcp-est-chip"
                onClick={() =>
                  onUpdate(
                    estimateTarget.id,
                    rated ? { index: est.hcp, handicap: undefined } : { handicap: est.hcp }
                  )
                }
              >
                {est.label} → {est.hcp}
              </button>
            ))}
          </div>
        </div>
      )}
      {showNet && (
        <p className="hint">
          {rated
            ? `Enter each player’s Handicap Index — the number after the arrow is what they play off here. All blank scores gross.${
                players.some((p) => p.index == null && p.handicap != null)
                  ? ' A player recalled with a stroke count and no Index plays off those strokes; tap the × to clear them.'
                  : ''
              }`
            : 'Enter handicaps to score net — all blank scores gross, and a blank plays off 0. A plus handicap goes in as a minus number: +3 is −3.'}
        </p>
      )}
    </section>
  );
}
