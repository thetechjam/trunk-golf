import { useEffect, useRef, useState } from 'react';
import { useCovered } from '../cover';
import type { Round, Hole, JunkClaims, BbbClaims, WolfChoice } from '../types';
import { PlayerScoreRow } from '../components/PlayerScoreRow';
import { WolfControls } from '../components/WolfControls';
import { NassauControls } from '../components/NassauControls';
import { JunkControls } from '../components/JunkControls';
import { BbbControls } from '../components/BbbControls';
import { VegasStrip } from '../components/VegasStrip';
import { MatchStrip } from '../components/MatchStrip';
import { SixesStrip } from '../components/SixesStrip';
import { LeagueStrip } from '../components/LeagueStrip';
import { ScrambleShots } from '../components/ScrambleShots';
import { SwingTicker } from '../components/MoneyTicker';
import { CoinIcon } from '../icons';
import { isScramble } from '../games/scramble';
import { strokeIndexMap, strokesReceivedOnHole, usesHandicaps, courseHandicapFor } from '../games/handicap';
import { strokeIndexesUsable } from '../games/strokeIndex';
import { dotHandicapFor, holeStrokesByGame } from '../games/strokeDisplay';
import { awaitingHandicap, leagueMaxScoreFor, leagueStrokesOnHole, pickedUp } from '../games/league';
import { skinsOnHole } from '../games/skins';
import { formatMoney } from '../games/settlement';
import { playerColor } from '../player';
import { useEdgeFade } from '../useEdgeFade';

interface Props {
  round: Round;
  hole: Hole;
  idx: number;
  dir: 'next' | 'prev';
  /** Per-hole money swing once all players have scored this hole (shown below steppers). */
  swing?: Record<string, number> | null;
  highlightId: string | null;
  holeComplete: boolean[];
  /** Some scores in, not everyone's. */
  holePartial?: boolean[];
  onGo: (index: number) => void;
  /** Validated advance (› and swipe-next); falls back to onGo(idx + 1) when absent. */
  onNext?: () => void;
  onScore: (playerId: string, value: number | null) => void;
  /** League only: toggle a pick-up ("X") for a player on this hole. */
  onPickup: (playerId: string) => void;
  onWolf: (choice: WolfChoice) => void;
  onPresses: (presses: number[]) => void;
  onJunk: (junk: JunkClaims) => void;
  onBbb?: (bbb: BbbClaims) => void;
  /** Rewrites this hole's par on the round. Absent when the card is read-only. */
  onPar?: (holeNumber: number, par: number) => void;
  /** Scramble only: credits one shot on this hole to a member of a team. */
  onShot?: (teamId: string, shot: number, member: number) => void;
  /** Jumps to the Board tab (used by the compact League strip). */
  onOpenBoard?: () => void;
}

/** The pars a hole can be corrected to: golf is 3 to 6 in practice. */
const PARS = [3, 4, 5, 6];

export function HoleView({
  round, hole, idx, dir, swing, highlightId, holeComplete, holePartial, onGo, onNext, onScore, onPickup, onWolf,
  onPresses, onJunk, onBbb, onPar, onShot, onOpenBoard,
}: Props) {
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  // Whether the par picker is open. Local to this hole: a swipe remounts the
  // body but not this, so it is closed on every hole change below.
  const [pickingPar, setPickingPar] = useState(false);
  const [showStrokes, setShowStrokes] = useState(false);
  const [openOverflowPlayerId, setOpenOverflowPlayerId] = useState<string | null>(null);
  useEffect(() => {
    setPickingPar(false);
    setShowStrokes(false);
    setOpenOverflowPlayerId(null);
  }, [hole.number]);
  // Escape under an arriving link is the link's, not this picker's.
  const covered = useCovered();
  useEffect(() => {
    if (covered || (!pickingPar && !showStrokes)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickingPar(false);
        setShowStrokes(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pickingPar, showStrokes, covered]);
  // One ref serves both jobs: keeping the current dot centred, and measuring
  // which edge still hides holes.
  const { ref: dotsRef, edge: dotsEdge } = useEdgeFade<HTMLDivElement>();
  const siMap = strokeIndexMap(round);
  const last = idx === round.holes.length - 1;

  // Keep the current hole's dot in view within the horizontally-scrolling strip.
  // This only ever sets the strip's own scrollLeft — never scrollIntoView, which
  // walks every scrollable ancestor (including the page) and would undo the
  // one-screen layout this task depends on.
  useEffect(() => {
    const container = dotsRef.current;
    if (!container) return;
    const dot = container.querySelector<HTMLButtonElement>('.hole-dot.current');
    if (!dot) return;
    const target = dot.offsetLeft - container.clientWidth / 2 + dot.offsetWidth / 2;
    const max = container.scrollWidth - container.clientWidth;
    const left = Math.max(0, Math.min(target, max));
    // Jump immediately rather than smooth-scrolling for 300ms so rapid
    // Next Hole taps never queue behind a dot-strip scroll animation.
    container.scrollTo({ left, behavior: 'auto' });
    // dotsRef now comes from useEdgeFade rather than a local useRef, so the
    // linter can no longer see that it's a stable ref object. Listing it is a
    // no-op at runtime and keeps the rule honest.
  }, [idx, dotsRef]);

  const onTouchStart = (e: React.TouchEvent) => {
    // The dot strip scrolls sideways on narrow phones, and score chip rows are
    // rapid-tap targets — never treat a touch starting on either as a swipe.
    if ((e.target as Element).closest('.hole-dots, .score-chips')) {
      touchStart.current = null;
      return;
    }
    const t = e.changedTouches[0];
    const edgeInset = 24;
    const vw = window.innerWidth || document.documentElement.clientWidth || 0;
    if (t.clientX <= edgeInset || (vw > 0 && t.clientX >= vw - edgeInset)) {
      touchStart.current = null;
      return;
    }
    touchStart.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStart.current == null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.current.x;
    const dy = t.clientY - touchStart.current.y;
    // Only decisively horizontal swipes navigate — a diagonal scroll must not flip holes.
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
      if (dx < 0) {
        if (!last) (onNext ? onNext() : onGo(idx + 1));
      } else if (idx > 0) {
        onGo(idx - 1);
      }
    }
    touchStart.current = null;
  };

  // League strokes are per-match off three different baselines, so a single dot
  // count would be ambiguous — chips name the matches instead. See the spec.
  const chips = round.options.league ? leagueStrokesOnHole(round, hole) : null;
  // A carried pot is the loudest thing about a hole in a skins game and it was
  // only on the Board. Worth a line under the scores once it is more than the
  // one skin every hole carries.
  const riding = round.games.includes('skins') ? skinsOnHole(round, hole.number) : 1;
  const scramble = isScramble(round) && !!onShot;
  const strokesByGame =
    !round.options.league && usesHandicaps(round) ? holeStrokesByGame(round, hole) : [];
  const hasHoleStrokes = strokesByGame.length > 0;

  return (
    <div className="hole-view" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="hole-nav">
        <button className="nav-arrow" onClick={() => onGo(idx - 1)} disabled={idx === 0} aria-label="Previous hole">‹</button>
        <div className="hole-head">
          <div className="hole-num">Hole {hole.number}</div>
          {/* The par is a button when it can be corrected: a course-search
              par off by one changes every net score, Stableford point and
              quota target, and the only fix used to be a new round. A tap
              opens a picker rather than stepping the par, so a brush of the
              thumb cannot move it. */}
          {(() => {
            const si = hole.strokeIndex != null && strokeIndexesUsable(round.holes) && (
              <>
                {' · '}
                <abbr title="Stroke index">SI</abbr> {hole.strokeIndex}
              </>
            );
            const parEl = onPar ? (
              <button
                type="button"
                className="hole-par hole-par-btn"
                aria-expanded={pickingPar}
                aria-label={`Par ${hole.par}. Change this hole's par`}
                onClick={() => {
                  setShowStrokes(false);
                  setPickingPar((v) => !v);
                }}
              >
                Par {hole.par}
                <span className="hole-par-cue" aria-hidden="true"> ▾</span>
                {si}
              </button>
            ) : (
              <div className="hole-par">
                Par {hole.par}
                {si}
              </div>
            );
            return (
              <div className="hole-sub-row">
                {parEl}
                {hasHoleStrokes && (
                  <button
                    type="button"
                    className="hole-strokes-btn"
                    aria-expanded={showStrokes}
                    aria-label={`Strokes breakdown on hole ${hole.number}`}
                    onClick={() => {
                      setPickingPar(false);
                      setShowStrokes((v) => !v);
                    }}
                  >
                    Strokes ⓘ
                  </button>
                )}
              </div>
            );
          })()}
        </div>
        <button className="nav-arrow" onClick={() => (onNext ? onNext() : onGo(idx + 1))} disabled={last} aria-label="Next hole">›</button>
      </div>

      {pickingPar && onPar && (
        <div className="par-pick" role="group" aria-label={`Par for hole ${hole.number}`}>
          <div className="seg">
            {PARS.map((p) => (
              <button
                key={p}
                type="button"
                className={`seg-btn${hole.par === p ? ' active' : ''}`}
                aria-pressed={hole.par === p}
                onClick={() => {
                  onPar(hole.number, p);
                  setPickingPar(false);
                }}
              >
                Par {p}
              </button>
            ))}
          </div>
          <p className="par-pick-note">Changes this round’s card only.</p>
        </div>
      )}

      {showStrokes && hasHoleStrokes && (
        <div
          className="strokes-popover"
          role="region"
          aria-label={`Handicap strokes on hole ${hole.number}`}
        >
          {strokesByGame.map((g) => (
            <div key={g.game} className="strokes-popover-row">
              <strong>{g.label}</strong>
              <span>
                {g.strokes.length === 0
                  ? 'No strokes on this hole'
                  : g.strokes
                      .map((s) => `${s.name} ${s.count > 0 ? `+${s.count}` : s.count}`)
                      .join(' · ')}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* role="group" is what makes the label count: aria-label on a bare div
          has no role to name, and is ignored. */}
      <div className="hole-dots" ref={dotsRef} data-fade={dotsEdge} role="group" aria-label="Hole progress">
        {round.holes.map((h, i) => (
          <button
            key={h.number}
            className={`hole-dot${i === idx ? ' current' : ''}${holeComplete[i] ? ' done' : ''}${holePartial?.[i] ? ' partial' : ''}`}
            onClick={() => onGo(i)}
            aria-label={`Hole ${h.number}${holeComplete[i] ? ', complete' : holePartial?.[i] ? ', some scores missing' : ''}`}
            aria-current={i === idx ? 'true' : undefined}
          />
        ))}
      </div>

      <div key={hole.number} className={`hole-body slide-${dir}`}>
        {round.options.league && <LeagueStrip round={round} onOpenBoard={onOpenBoard} />}
        {round.games.includes('wolf') && (
          <WolfControls round={round} hole={hole} onChange={onWolf} />
        )}
        {round.games.includes('matchPlay') && <MatchStrip round={round} />}
        {round.games.includes('nassau') && (
          <NassauControls round={round} hole={hole} onChange={onPresses} />
        )}
        {round.games.includes('vegas') && <VegasStrip round={round} hole={hole} />}
        {round.games.includes('sixes') && <SixesStrip round={round} hole={hole} />}
        {riding > 1 && (
          <div className="vegas-strip skins-strip collapsed" role="status">
            <CoinIcon size={14} />
            <span className="collapsed-text">
              <strong>
                {round.options.stakes?.skins
                  ? `${formatMoney(riding * round.options.stakes.skins, round.options.stakeMode)} · ${riding} skins`
                  : `${riding} skins`}
              </strong>{' '}
              on the line
            </span>
            <span className="collapsed-hint">{riding - 1} carried</span>
          </div>
        )}
        <section className="steppers">
          {round.players.map((p, i) => (
            <PlayerScoreRow
              key={p.id}
              id={`player-row-${p.id}`}
              highlight={highlightId === p.id}
              name={p.name}
              color={playerColor(i)}
              par={hole.par}
              value={round.scores[hole.number]?.[p.id] ?? null}
              // A first-night league player has no number yet — no badge
              // rather than a "HCP 0" that looks like a real one.
              handicap={
                usesHandicaps(round) && !awaitingHandicap(round, p.id)
                  ? courseHandicapFor(round, p)
                  : undefined
              }
              // The strokes this hole is actually played off — a match's
              // relative strokes when that is all the round scores net. Zero
              // in a gross round. See strokeDisplay.ts.
              strokesReceived={strokesReceivedOnHole(
                dotHandicapFor(round, p.id),
                siMap[hole.number],
                round.holes.length
              )}
              matchStrokes={chips ? chips[p.id] : undefined}
              onChange={(v) => onScore(p.id, v)}
              max={leagueMaxScoreFor(round)}
              pickedUp={!isScramble(round) && pickedUp(round, hole.number, p.id)}
              onPickup={!isScramble(round) ? () => onPickup(p.id) : undefined}
              overflowOpen={openOverflowPlayerId === p.id}
              onOverflowChange={(open) => setOpenOverflowPlayerId(open ? p.id : null)}
            >
              {scramble && (
                <ScrambleShots
                  round={round}
                  hole={hole}
                  teamId={p.id}
                  onCredit={(shot, member) => onShot!(p.id, shot, member)}
                />
              )}
            </PlayerScoreRow>
          ))}
        </section>
        {round.games.includes('junk') && (
          <JunkControls round={round} hole={hole} onChange={onJunk} />
        )}
        {round.games.includes('bbb') && onBbb && (
          <BbbControls round={round} hole={hole} onChange={onBbb} />
        )}
        {!round.options.league &&
          Object.values(round.options.stakes ?? {}).some((s) => (s ?? 0) > 0) && (
            <div className="swing-slot">
              {swing && <SwingTicker round={round} hole={hole} swing={swing} />}
            </div>
          )}
      </div>
    </div>
  );
}
