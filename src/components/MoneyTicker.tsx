import { useState } from 'react';
import type { Round, Hole } from '../types';
import { computeSettlement, formatSignedMoney, type Settlement } from '../games/settlement';
import { completedHoleCount } from '../games/util';
import { colorMap } from '../player';
import { PlayerAvatar } from './PlayerAvatar';
import { useEdgeFade } from '../useEdgeFade';

/** The money line as last seen on screen, and which figures are flipping. */
interface Line {
  seen: { key: string; totals: Record<string, number>; done: number; hole?: number } | null;
  gens: Record<string, number>;
  flipping: Record<string, boolean>;
}

/**
 * Glanceable money line for the Hole tab. Player order is fixed, never sorted,
 * so it maps 1:1 to the steppers below and never reshuffles mid-entry.
 * Renders nothing when no stake is set — a friendly round shows no dead $0 bar.
 *
 * Each player is their avatar monogram, not their name: with full names a
 * four-ball ran past 390px and the fourth player's money was behind the edge
 * fade — the one figure the line exists to show. The monograms are the same
 * badges the steppers below lead with, so they map without reading, and the
 * full name is still there for a screen reader.
 */
export function MoneyTicker({
  round,
  hole,
  visible = true,
  settlement: precomputed,
  chevron = false,
}: {
  round: Round;
  /** The hole on screen. A figure that moved since the last hole seen flips. */
  hole?: Hole;
  visible?: boolean;
  /** Optional memoized settlement from Play to avoid recomputing on every tap. */
  settlement?: Settlement;
  /** Shows a trailing › cue when wrapped in a clickable HoleTicker button. */
  chevron?: boolean;
}) {
  const { ref, edge } = useEdgeFade<HTMLDivElement>();
  const settlement = precomputed ?? computeSettlement(round);
  const colors = colorMap(round);
  const done = completedHoleCount(round);
  // The line as last seen, so a figure that has moved since can flip like a
  // score does — but only when that is news: a hole has just been finished, or
  // the user has moved to another hole and the total is different there.
  // Money does not only move when a hole completes. Stableford and the other
  // points games settle every point as it is scored, so each chip tap moved a
  // figure, and flipping on every change played the 320ms 3D flip a few
  // hundred times a round, right above the row the scorekeeper was tapping.
  // A change mid-hole now just takes its new value (and eases its colour).
  // "Seen" matters too: a hole completing is exactly when HoleTicker swaps
  // this face out for the hole's swing, so the flip is held until this face
  // is back on screen. Nothing flips on the first render: resuming a round is
  // not news.
  //
  // Kept in state and adjusted during render (React's "storing information
  // from previous renders" pattern) rather than in a ref an effect writes,
  // because the flip is decided in the same render that shows the new figure.
  const snap = {
    key: `${done}|${hole?.number}|${round.players.map((p) => settlement.totals[p.id] ?? 0)}`,
    totals: settlement.totals,
    done,
    hole: hole?.number,
  };
  const [line, setLine] = useState<Line>(() => ({ seen: visible ? snap : null, gens: {}, flipping: {} }));
  if (visible && line.seen?.key !== snap.key) {
    const before = line.seen;
    const news = !!before && (done > before.done || hole?.number !== before.hole);
    if (!before || news || Object.keys(line.flipping).length > 0) {
      const gens = { ...line.gens };
      const flipping: Record<string, boolean> = {};
      for (const p of round.players) {
        if (news && (before.totals[p.id] ?? 0) !== (settlement.totals[p.id] ?? 0)) {
          flipping[p.id] = true;
          // Bumped per flip and used as the figure's key: a remount is what
          // replays the flip, and keeping the key otherwise is what lets a
          // mid-hole change ease its colour instead of snapping in a new node.
          gens[p.id] = (gens[p.id] ?? 0) + 1;
        }
      }
      setLine({ seen: snap, gens, flipping });
    }
  }
  if (!settlement.active) return null;
  const mode = round.options.stakeMode ?? 'cash';

  return (
    <div
      className="money-ticker"
      ref={ref}
      data-fade={edge}
      role="group"
      aria-label={mode === 'cash' ? 'Money so far' : mode === 'points' ? 'Points so far' : 'Tab so far'}
    >
      {round.players.map((p) => {
        const net = settlement.totals[p.id] ?? 0;
        const flip = !!line.flipping[p.id];
        return (
          <span key={p.id} className={`tick${net > 0 ? ' up' : net < 0 ? ' down' : ''}`}>
            <PlayerAvatar name={p.name} color={colors[p.id]} size={22} />
            <span className="sr-only">{p.name} </span>
            <span
              key={line.gens[p.id] ?? 0}
              className={`tick-net${flip ? ' flap' : ''}`}
            >
              {net === 0 ? '—' : formatSignedMoney(net, mode)}
            </span>
          </span>
        );
      })}
      {chevron && (
        <span className="tick ticker-chev" aria-hidden="true">
          ›
        </span>
      )}
    </div>
  );
}

/**
 * Compact single-hole swing pill rendered directly beneath the pinned
 * cumulative totals strip so players never mistake a one-hole swing for their
 * round balance.
 *
 * `swing` must already be gated by `visibleSwing` (games/money.ts) — this
 * component only renders what it's given, it re-derives nothing.
 */
export function SwingTicker({
  round,
  hole,
  swing,
}: {
  round: Round;
  hole: Hole;
  swing: Record<string, number>;
}) {
  const { ref, edge } = useEdgeFade<HTMLDivElement>();
  const colors = colorMap(round);
  const mode = round.options.stakeMode ?? 'cash';
  return (
    <div
      className="money-ticker swing-pill"
      ref={ref}
      data-fade={edge}
      role="group"
      aria-label={`Swing on hole ${hole.number}`}
    >
      <span className="swing-label">Hole {hole.number} swing</span>
      {round.players.map((p) => {
        const n = swing[p.id] ?? 0;
        if (n === 0) return null;
        return (
          <span key={p.id} className={`tick${n > 0 ? ' up' : ' down'}`}>
            <PlayerAvatar name={p.name} color={colors[p.id]} size={18} />
            <span className="sr-only">{p.name}</span>
            <span className="tick-net">{formatSignedMoney(n, mode)}</span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * The Hole tab's money header: cumulative round totals remain permanently
 * visible at top, with the latest completed hole's swing tucked in a distinct
 * pill directly beneath it so the two figures can never be confused.
 */
export function HoleTicker({
  round,
  hole,
  swing,
  settlement: precomputed,
  onOpenMoney,
}: {
  round: Round;
  hole: Hole;
  swing: Record<string, number> | null;
  settlement?: Settlement;
  /** Opens the Money breakdown on the Board tab when tapped. */
  onOpenMoney?: () => void;
}) {
  const settlement = precomputed ?? computeSettlement(round);
  if (!settlement.active) return null;

  const content = (
    <>
      <MoneyTicker round={round} hole={hole} visible settlement={settlement} chevron={!!onOpenMoney} />
      {swing && <SwingTicker round={round} hole={hole} swing={swing} />}
    </>
  );

  if (onOpenMoney) {
    return (
      <button
        type="button"
        className="ticker-stack ticker-btn"
        onClick={onOpenMoney}
      >
        {content}
        <span className="sr-only"> Open breakdown on Board</span>
      </button>
    );
  }

  return <div className="ticker-stack">{content}</div>;
}
