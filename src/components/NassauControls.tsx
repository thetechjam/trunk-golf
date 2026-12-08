import { useEffect, useState } from 'react';
import type { Round, Hole } from '../types';
import { matchSegmentSides } from '../games/matchPlay';
import { nineHolesFor, endOfNine, nassauTeams, autoPressStarts } from '../games/nassau';
import { FlagIcon } from '../icons';
import { buzz } from '../haptics';

interface Props {
  round: Round;
  hole: Hole;
  onChange: (presses: number[]) => void;
}

export function NassauControls({ round, hole, onChange }: Props) {
  const [open, setOpen] = useState(false);
  // The press just called, so its chip can land with a pop. Held in state and
  // cleared, rather than animating on mount: this card is remounted on every
  // hole swipe, and every chip popping in on every swipe would mean nothing.
  const [justAdded, setJustAdded] = useState<number | null>(null);
  useEffect(() => {
    if (justAdded == null) return;
    const t = setTimeout(() => setJustAdded(null), 600);
    return () => clearTimeout(t);
  }, [justAdded]);
  if (round.players.length < 2) return null;

  const { a, b } = nassauTeams(round);
  const nine = nineHolesFor(round, hole.number);
  const hasBackNine = round.holes.some((h) => h.number > 9);
  const nineLabel = !hasBackNine ? 'Match' : hole.number <= 9 ? 'Front' : 'Back';
  const seg = matchSegmentSides(round, nine, a, b, 'nassau');
  const end = endOfNine(round, hole.number);
  // A press starts on the holes still to be played. Scoring runs a hole
  // behind the golf — hole 4 is entered, Next, and somebody presses on the
  // 5th tee with the 5th on screen — so a hole nobody has a score on yet is
  // one the press can still cover; one already being scored is not.
  const unscored = round.players.every((p) => round.scores[hole.number]?.[p.id] == null);
  const start = unscored ? hole.number : hole.number + 1;

  const presses = round.presses ?? [];
  // Derived from the card, so they appear and disappear as scores are entered
  // and corrected — which is also why they carry no remove button.
  const auto = autoPressStarts(round);
  const allPresses = [...new Set([...presses, ...auto])].sort((x, y) => x - y);
  const alreadyHere = allPresses.includes(start);
  const canPress = start <= end;

  const addPress = () => {
    if (!alreadyHere && canPress) {
      onChange([...presses, start]);
      setJustAdded(start);
      // Two firm taps: doubling the bet should be felt, not just seen.
      buzz([18, 40, 18]);
    }
  };
  const removePress = (s: number) => onChange(presses.filter((x) => x !== s));

  if (!open) {
    return (
      <button className="nassau collapsed" onClick={() => setOpen(true)} aria-expanded={false}>
        <FlagIcon size={14} />
        <span className="collapsed-text">
          {nineLabel}: {seg.status}
        </span>
        <span className="collapsed-hint">
          {allPresses.length
            ? `${allPresses.length} ${allPresses.length === 1 ? 'press' : 'presses'}`
            : 'Press'}
        </span>
      </button>
    );
  }

  return (
    <div className="nassau">
      <div className="nassau-head">
        <FlagIcon size={14} /> Nassau · {nineLabel}: <strong>{seg.status}</strong>
        {/* Nothing closed this panel once it was open, and open it is a
            hundred pixels of a screen that has four players to fit. */}
        <button type="button" className="junk-done" onClick={() => setOpen(false)}>
          Done
        </button>
      </div>
      <button className="press-btn" onClick={addPress} disabled={alreadyHere || !canPress}>
        {alreadyHere
          ? auto.includes(start) && !presses.includes(start)
            ? '✓ Pressed automatically'
            : '✓ Press added'
          : canPress
            ? `Press — new bet on holes ${start}–${end}`
            : 'No holes left to press'}
      </button>
      {/* Until the group has pressed once this round: the word is the jargon
          most likely to stop a new player, and the button alone does not
          say what is at stake. Derived from the round, so nothing is stored. */}
      {allPresses.length === 0 && canPress && (
        <p className="press-note">
          {hasBackNine
            ? 'A press is a new bet on the holes left in this nine, for the same stake.'
            : 'A press is a new bet on the holes left, for the same stake.'}
        </p>
      )}
      {allPresses.length > 0 && (
        <div className="press-list">
          {allPresses.map((s) => {
            const isAuto = !presses.includes(s);
            const pressEnd = endOfNine(round, s);
            const pressHoles = round.holes.filter((h) => h.number >= s && h.number <= pressEnd);
            const pressSeg = matchSegmentSides(round, pressHoles, a, b, 'nassau');
            return (
              <span
                key={s}
                className={`press-chip${isAuto ? ' auto' : ''}${justAdded === s ? ' just-added' : ''}`}
              >
                Press {s}–{pressEnd} · {pressSeg.status}
                {isAuto ? (
                  <span className="press-auto" title="Started by the 2-down rule">
                    auto
                  </span>
                ) : (
                  <button
                    onClick={() => removePress(s)}
                    aria-label={`Remove press starting hole ${s}`}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
