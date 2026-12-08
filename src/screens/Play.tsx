import { useEffect, useMemo, useRef, useState, Suspense } from 'react';
import type { BbbClaims, JunkClaims, Round, WolfChoice } from '../types';
import { computeSettlement, moneyBoardTitle } from '../games/settlement';
import { leagueMaxScoreFor, pickedUp } from '../games/league';
import { canEditGames, setFirstNightHandicap } from '../games/roundEdits';
import { Leaderboard } from '../components/Leaderboard';
import { Scorecard } from '../components/Scorecard';
import { LeagueBoard } from '../components/LeagueBoard';
import { MoneyBoard } from '../components/MoneyBoard';
import { BoardJump } from '../components/BoardJump';
import { HoleTicker } from '../components/MoneyTicker';
import { HoleView } from './HoleView';
import { activeResults } from '../games';
import { asScrambleResult } from '../scrambleResult';
import { isHolePartial, resumeHole } from '../games/util';
import { visibleSwing } from '../games/money';
import { wolfForHole } from '../games/wolf';
import { creditShot, driveStatus, isScramble, uncreditedDrives } from '../games/scramble';
import { ScrambleBoard, TEE_SHOTS_ID } from '../components/ScrambleBoard';
import { colorMap } from '../player';
import { courseHandicapFor, netDoubleBogey, usesHandicaps } from '../games/handicap';
import { getSettings } from '../storage';
import { useWakeLock } from '../useWakeLock';
import { GearIcon, PencilIcon } from '../icons';
import { EditHandicaps } from '../components/EditHandicaps';
import { EditGames } from '../components/EditGames';
import { LiveRoomSheet, SendRound } from '../lazyScreens';
import { SettingsSheet } from '../components/SettingsSheet';
import { stampScoreDiff, useLiveSync } from '../liveSync';
import {
  cellState,
  editSpoken,
  editText,
  pickupsWith,
  restoreCell,
  sameCell,
  undoLabel,
  undoneText,
  type CellState,
} from '../scoreEdit';

type PlayMode = 'hole' | 'board' | 'card';

/** The last score change made, for the foot's 1-step Undo row. */
interface ScoreEdit {
  source: 'card' | 'hole';
  holeNumber: number;
  playerId: string;
  before: CellState;
  after: CellState;
  /** When it was made (Date.now()), for the Card sheet double-tap guard. */
  at: number;
  /** Undone already: the row says so, with no button. */
  undone?: boolean;
}

/**
 * The Undo row itself does not time out: it stays until the next edit, a tab
 * switch or a move to another hole, so a keyboard or screen-reader user has
 * time to reach it. Only the "back to" line after an Undo goes by itself.
 */
const UNDONE_TOAST_MS = 4000;
/**
 * The sheet closes on the first tap and the Undo row appears in the same
 * frame, roughly where the chips and Clear were. The second tap of a
 * double-tap (a habit the Hole tab's re-tap-to-clear teaches) must not land on
 * Undo or on the foot's button, so for this long after an edit both ignore it.
 */
const EDIT_GUARD_MS = 400;

interface Props {
  round: Round;
  onChange: (round: Round) => void;
  onFinish: () => void;
  onExit: () => void;
  /**
   * Opens the board of the event this round is a group in — or, while the
   * round is not on it yet, tries again to put it there.
   */
  onEvent?: () => void;
  /** True while the round is actively creating/joining its event board. */
  linkingEvent?: boolean;
}

export function Play({ round, onChange, onFinish, onExit, onEvent, linkingEvent = false }: Props) {
  // Resume where scoring left off, not on hole 1.
  const [idx, setIdx] = useState(() => resumeHole(round));
  // A finished round opens on the scorecard — you're reviewing, not scoring.
  const [mode, setMode] = useState<PlayMode>(round.status === 'finished' ? 'card' : 'hole');
  const [warn, setWarn] = useState<'next' | 'finish' | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [keepAwake, setKeepAwake] = useState(() => getSettings().keepAwake);
  const hole = round.holes[idx];
  const last = idx === round.holes.length - 1;

  // Lock lives only while Play is mounted — released on exit/finish by unmount.
  useWakeLock(keepAwake);

  const [showSettings, setShowSettings] = useState(false);
  const [showHcp, setShowHcp] = useState(false);
  const [showGames, setShowGames] = useState(false);
  const [showLive, setShowLive] = useState(false);
  const [handingOver, setHandingOver] = useState(false);
  const [lastEdit, setLastEdit] = useState<ScoreEdit | null>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  /** Stamps per-cell LWW timestamps on local edits while a live room is active. */
  const commitChange = (next: Round) => {
    if (next.live?.code) {
      const now = Date.now();
      const scoreTs = stampScoreDiff(round, next, now);
      onChange({
        ...next,
        updatedAt: Math.max(now, (round.updatedAt ?? 0) + 1),
        live: { ...next.live, scoreTs },
      });
    } else {
      onChange(next);
    }
  };

  const { status: liveStatus, lastSyncedAt, syncNow } = useLiveSync(round, onChange);

  // The "back to" line goes by itself. It holds focus after Undo, so hand
  // focus to the title first rather than let it fall to the page.
  useEffect(() => {
    if (!lastEdit?.undone) return;
    const t = setTimeout(() => {
      if (toastRef.current?.contains(document.activeElement))
        titleRef.current?.focus({ preventScroll: true });
      setLastEdit(null);
    }, UNDONE_TOAST_MS);
    return () => clearTimeout(t);
  }, [lastEdit]);

  /** A Card edit landed a moment ago, so this tap is likely a double-tap's second. */
  const justEdited = () =>
    lastEdit != null &&
    lastEdit.source === 'card' &&
    !lastEdit.undone &&
    Date.now() - lastEdit.at < EDIT_GUARD_MS;

  // Keep screen awake is set in the sheet now, so re-read it on close: the lock
  // itself lives here, for as long as Play is mounted, and has to follow.
  // Glare needs no equivalent — the sheet applies the theme itself, and this
  // screen no longer holds an opinion about it.
  const closeSettings = () => {
    setShowSettings(false);
    setKeepAwake(getSettings().keepAwake);
  };

  // Scroll the flagged player row into view and clear the flash after it plays.
  useEffect(() => {
    if (!highlightId) return;
    document
      .getElementById(`player-row-${highlightId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const t = setTimeout(() => setHighlightId(null), 1400);
    return () => clearTimeout(t);
  }, [highlightId]);

  // Which way the hole content slides in — matches the swipe/arrow direction.
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const go = (next: number) => {
    setWarn(null);
    setLastEdit(null);
    const clamped = Math.max(0, Math.min(round.holes.length - 1, next));
    setDir(clamped >= idx ? 'next' : 'prev');
    setIdx(clamped);
    // Next Hole from the Board or Card moved the hole with nothing to show
    // for it, and a second press skipped one. A new hole is shown on the
    // Hole tab, from its top: with six players, or a strip open, the page
    // was left scrolled to where the last chips had been, with the new
    // hole's header and an open Wolf call above the fold.
    setMode('hole');
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  };

  /** The round with one score set — what every score entry, Hole or Card, comes to. */
  const scoredAt = (holeNumber: number, playerId: string, value: number | null): Round => {
    // League rule: cap at configured max score (default 9) when active.
    const leagueCap = leagueMaxScoreFor(round);
    const capped =
      leagueCap != null && value != null ? Math.min(value, leagueCap) : value;
    const holeScores = { ...(round.scores[holeNumber] ?? {}), [playerId]: capped };
    const next: Round = { ...round, scores: { ...round.scores, [holeNumber]: holeScores } };
    // A number entered over an X replaces it: the player did hole out after all.
    if (pickedUp(round, holeNumber, playerId))
      next.pickups = pickupsWith(round, holeNumber, playerId, false);
    return next;
  };

  /**
   * League: the round with a pick-up toggled. An X is recorded as the league
   * maximum of 9, so the hole counts as scored and totals stay sane; the flag
   * is what makes the league engine treat it as a forfeited hole. Toggling it
   * off clears the score as well, back to a blank.
   */
  const pickupAt = (holeNumber: number, playerId: string): Round => {
    const on = !pickedUp(round, holeNumber, playerId);
    const targetHole = round.holes.find((h) => h.number === holeNumber) ?? hole;
    const leagueCap = leagueMaxScoreFor(round);
    const pickupScore =
      leagueCap != null ? leagueCap : netDoubleBogey(round, playerId, targetHole);
    const holeScores = {
      ...(round.scores[holeNumber] ?? {}),
      [playerId]: on ? pickupScore : null,
    };
    return {
      ...round,
      scores: { ...round.scores, [holeNumber]: holeScores },
      pickups: pickupsWith(round, holeNumber, playerId, on),
    };
  };

  const togglePickup = (playerId: string) => {
    setWarn(null);
    const before = cellState(round, hole.number, playerId);
    const next = pickupAt(hole.number, playerId);
    const after = cellState(next, hole.number, playerId);
    commitChange(next);
    if ((before.score != null || before.x) && !sameCell(before, after)) {
      setLastEdit({ source: 'hole', holeNumber: hole.number, playerId, before, after, at: Date.now() });
    } else {
      setLastEdit(null);
    }
  };

  /**
   * A change made on the Card: kept, and offered back for one Undo. A tap
   * that leaves the cell as it was changes nothing and says nothing.
   */
  const editFromCard = (next: Round, holeNumber: number, playerId: string) => {
    const before = cellState(round, holeNumber, playerId);
    const after = cellState(next, holeNumber, playerId);
    if (sameCell(before, after)) return;
    setWarn(null);
    commitChange(next);
    setLastEdit({ source: 'card', holeNumber, playerId, before, after, at: Date.now() });
  };

  /** Put back that one cell, on the round as it is now. */
  const undoEdit = () => {
    if (!lastEdit || justEdited()) return;
    commitChange(restoreCell(round, lastEdit.holeNumber, lastEdit.playerId, lastEdit.before));
    setLastEdit({ ...lastEdit, undone: true });
    // The button just pressed goes away; keep focus where the news is.
    toastRef.current?.focus({ preventScroll: true });
  };

  const editName = lastEdit
    ? (round.players.find((p) => p.id === lastEdit.playerId)?.name ?? '')
    : '';
  const editSaid = !lastEdit
    ? ''
    : lastEdit.undone
      ? undoneText(editName, lastEdit.holeNumber, lastEdit.before)
      : editSpoken(editName, lastEdit.holeNumber, lastEdit.before, lastEdit.after);

  const setScore = (playerId: string, value: number | null) => {
    setWarn(null);
    const before = cellState(round, hole.number, playerId);
    const next = scoredAt(hole.number, playerId, value);
    const after = cellState(next, hole.number, playerId);
    commitChange(next);
    if ((before.score != null || before.x) && !sameCell(before, after)) {
      setLastEdit({ source: 'hole', holeNumber: hole.number, playerId, before, after, at: Date.now() });
    } else {
      setLastEdit(null);
    }
  };

  const setPresses = (presses: number[]) => commitChange({ ...round, presses });
  const setPar = (holeNumber: number, par: number) =>
    commitChange({
      ...round,
      holes: round.holes.map((h) => (h.number === holeNumber ? { ...h, par } : h)),
    });
  const setJunk = (junk: JunkClaims) => commitChange({ ...round, junk });
  const setBbb = (bbb: BbbClaims) => commitChange({ ...round, bbb });

  const setWolf = (choice: WolfChoice) => {
    const wolfPlayerId =
      round.wolf[hole.number]?.wolfPlayerId ?? wolfForHole(round, hole)!;
    commitChange({
      ...round,
      wolf: { ...round.wolf, [hole.number]: { wolfPlayerId, choice } },
    });
  };

  // Players with no score on the current hole.
  const missing = round.players
    .filter((p) => round.scores[hole.number]?.[p.id] == null)
    .map((p) => p.name);

  // Holes anywhere in the round with at least one blank score.
  const incompleteHoles = round.holes.filter((h) =>
    round.players.some((p) => round.scores[h.number]?.[p.id] == null)
  ).length;

  // Wolf: a hole scored by everybody but with no call made counts for nothing
  // in the game, and used to go by without a word. Only fully scored holes —
  // one nobody played is already reported as missing scores.
  const wolfCallMissing = (h: typeof hole) =>
    round.games.includes('wolf') &&
    !round.wolf[h.number]?.choice &&
    round.players.every((p) => round.scores[h.number]?.[p.id] != null);
  const noCallHere = wolfCallMissing(hole);
  const noCallHoles = round.holes.filter(wolfCallMissing).length;

  // Scramble: a scored hole with nobody's drive picked is the one credit the
  // minimum turns on, and it is only easy to remember on the green it was
  // played to. Asked about only when there is a minimum to keep.
  const scramble = isScramble(round);
  const minDrives = scramble ? driveStatus(round, round.players[0]?.id ?? '').min : 0;
  const noTeeHere = minDrives
    ? round.players.filter((p) => uncreditedDrives(round, p.id).includes(hole.number))
    : [];
  // At the end, the question is the rule itself: whoever is still owed drives.
  const shortTeams = scramble
    ? round.players
        .map((p) => ({ team: p, status: driveStatus(round, p.id) }))
        .filter((t) => t.status.owed.length > 0)
    : [];

  const tryNext = () =>
    missing.length || noCallHere || noTeeHere.length ? setWarn('next') : go(idx + 1);
  const tryFinish = () =>
    incompleteHoles > 0 || noCallHoles > 0 || shortTeams.length
      ? setWarn('finish')
      : onFinish();

  // A scramble team's default name has a comma in it ("Jesse, Sam & 2 more"), so a
  // comma-separated list of teams cannot be read back into teams. "and"
  // keeps each one whole; every other round's list is as it always was.
  const nameList = (names: string[]) => names.join(scramble ? ' and ' : ', ');
  const nextWarning = [
    missing.length ? `No score yet for ${nameList(missing)}.` : '',
    noCallHere ? 'No Wolf call on this hole.' : '',
    noTeeHere.length ? `No tee shot picked for ${nameList(noTeeHere.map((p) => p.name))}.` : '',
    'Move to the next hole anyway?',
  ]
    .filter(Boolean)
    .join(' ');
  const finishWarning = [
    incompleteHoles > 0
      ? `${incompleteHoles} ${incompleteHoles === 1 ? 'hole is' : 'holes are'} missing scores`
      : '',
    noCallHoles > 0
      ? `${noCallHoles} ${noCallHoles === 1 ? 'hole has' : 'holes have'} no Wolf call`
      : '',
  ]
    .filter(Boolean)
    .join(' and ');
  const finishText = [
    finishWarning ? `${finishWarning}.` : '',
    ...shortTeams.map(
      ({ team, status }) =>
        `${team.name}: tee-shot minimum not met (${status.owed
          .map((o) => `${o.name} ${o.count}`)
          .join(', ')}).`
    ),
    'Finish the round anyway?',
  ]
    .filter(Boolean)
    .join(' ');
  const incompleteChoice = round.options.incompleteMatch ?? 'standing';
  const hasMatchGames =
    !round.options.league &&
    round.games.some((g) => g === 'nassau' || g === 'matchPlay' || g === 'sixes');

  const setIncompleteChoice = (incompleteMatch: 'standing' | 'push') => {
    commitChange({
      ...round,
      options: { ...round.options, incompleteMatch },
    });
  };

  const confirmProceed = () => {
    if (warn === 'next') go(idx + 1);
    else onFinish();
    setWarn(null);
  };

  // Dismiss the warning and jump to the first blank score to fill in.
  const keepScoring = () => {
    setWarn(null);
    setMode('hole');
    // Stay on this hole if it has a blank; otherwise go to the first incomplete hole.
    let targetIdx = idx;
    const currentHasBlank = round.players.some(
      (p) => round.scores[hole.number]?.[p.id] == null
    );
    // A tee shot not picked on this hole is fixed here, on this hole: the
    // scores are in, so "the first blank" would be somewhere else entirely.
    if (!currentHasBlank && warn === 'next' && noTeeHere.length) {
      setHighlightId(noTeeHere[0].id);
      return;
    }
    if (!currentHasBlank) {
      const fi = round.holes.findIndex((h) =>
        round.players.some((p) => round.scores[h.number]?.[p.id] == null)
      );
      if (fi >= 0) targetIdx = fi;
      // Every score is in and the minimum is what is short: the likeliest fix
      // is a drive that was never picked, so open the first hole missing one
      // for a team that still owes.
      else if (shortTeams.length) {
        for (const { team } of shortTeams) {
          const holeNumber = uncreditedDrives(round, team.id)[0];
          if (holeNumber == null) continue;
          targetIdx = round.holes.findIndex((h) => h.number === holeNumber);
          setIdx(targetIdx);
          setHighlightId(team.id);
          return;
        }
      }
    }
    setIdx(targetIdx);
    const targetHole = round.holes[targetIdx];
    const firstBlank = round.players.find(
      (p) => round.scores[targetHole.number]?.[p.id] == null
    );
    if (firstBlank) setHighlightId(firstBlank.id);
  };

  // A hole is complete when every player has a score — drives the progress strip.
  const holeComplete = round.holes.map((h) =>
    round.players.every((p) => round.scores[h.number]?.[p.id] != null)
  );
  // Some scores but not all — a hole skipped with a blank on it looked like
  // one not reached yet, so there was no finding the gap from the strip.
  const holePartial = round.holes.map((h) => isHolePartial(round, h.number));

  // Only the Board tab's non-league leaderboards need these — skip the work
  // on the other two tabs, and for league rounds (which render LeagueBoard).
  let results: ReturnType<typeof activeResults> = [];
  let colors: ReturnType<typeof colorMap> = {};
  if (mode === 'board' && !round.options.league) {
    results = activeResults(round).map((r) => asScrambleResult(round, r));
    colors = colorMap(round);
  }

  // One team has nobody to play for money against: no stake can be set that
  // means anything, so no card asking for one.
  const showMoney = !round.options.league && !(scramble && round.players.length < 2);
  const jumpTargets = [
    // Named as the card it jumps to names itself (MoneyBoard).
    ...(showMoney ? [{ id: 'board-money', label: moneyBoardTitle(round) }] : []),
    ...results.map((r) => ({ id: `board-${r.gameType}`, label: r.title })),
    ...(scramble ? [{ id: TEE_SHOTS_ID, label: 'Tee shots' }] : []),
  ];

  // The course handicap, not the stored stroke count: an Index player's
  // badge read "0" while they were getting strokes.
  const hcpOf = (id: string) => {
    const p = round.players.find((q) => q.id === id);
    return usesHandicaps(round) && p ? courseHandicapFor(round, p) : undefined;
  };

  // Compute settlement once per round change and share it between HoleTicker
  // and visibleSwing so scoring a chip never runs the engine 4–5 times per tap.
  const liveSettlement = useMemo(
    () => (round.options.league ? undefined : computeSettlement(round)),
    [round]
  );

  // The most recently completed hole's money swing, gated exactly by
  // games/money.ts's visibleSwing — null falls back to the running ticker.
  const swing =
    mode === 'hole' && !round.options.league ? visibleSwing(round, hole, liveSettlement) : null;

  return (
    <div className="screen play">
      <header className="bar">
        <button className="btn-ghost icon back" onClick={onExit} aria-label="Back to rounds">
          ‹
        </button>
        <h1 ref={titleRef} tabIndex={-1}>{round.course || 'Round'}</h1>
        {/* A finished round goes straight back to its results, as the foot's
            "Back to results" does: "Finish" here asked to finish it again. */}
        {round.status === 'finished' ? (
          <button className="btn-ghost" onClick={onFinish}>
            Results
          </button>
        ) : (
          <div className="play-bar-actions">
            {round.event && onEvent && (
              <button
                type="button"
                className={`live-pill event-pill${round.event.code ? ' active' : linkingEvent ? '' : ' offline'}`}
                aria-busy={linkingEvent || undefined}
                onClick={onEvent}
                aria-label={
                  round.event.code
                    ? `${round.event.name} event board`
                    : linkingEvent
                      ? `${round.event.name}: connecting to the event board`
                      : `${round.event.name}: not on the event board yet. Try again`
                }
              >
                Event
              </button>
            )}
            <button
              type="button"
              className={`live-pill${
                round.live?.code
                  ? liveStatus === 'offline'
                    ? ' active offline'
                    : liveStatus === 'expired'
                      ? ' expired'
                      : ' active'
                  : ''
              }`}
              onClick={() => setShowLive(true)}
              aria-label={
                round.live?.code
                  ? liveStatus === 'offline'
                    ? 'Live link (offline, queued)'
                    : liveStatus === 'expired'
                      ? 'Live link expired'
                      : 'Live link active'
                  : 'Share live link'
              }
            >
              <span className="live-dot" aria-hidden="true" />
              {round.live?.code && liveStatus === 'expired' ? 'Expired' : 'Live'}
            </button>
            <button className="btn-ghost" onClick={tryFinish}>
              Finish
            </button>
          </div>
        )}
      </header>

      <div className="seg view-toggle">
        {/* Grouped for the same reason the icons are, and for one more: a flex
            item's line break is decided from its flex-basis, and `flex: 1`
            makes that 0 — so three tabs that cannot actually shrink below
            "BOARD" never force the row to wrap, and whatever is last in it
            hangs off the edge of the phone instead. As one item the group
            carries its real width, and a grid inside keeps the three equal. */}
        <div className="view-tabs">
          {(['hole', 'board', 'card'] as const).map((m) => (
            <button
              key={m}
              className={`seg-btn${mode === m ? ' active' : ''}`}
              // The fill was the only sign of which view is open; a screen
              // reader heard three identical buttons. Pressed, as the Card's
              // Front 9 / Back 9 / All 18 already are.
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setLastEdit(null);
              }}
            >
              {m === 'hole' ? 'Hole' : m === 'board' ? 'Board' : 'Card'}
            </button>
          ))}
        </div>
        {/* Settings, and nothing else. Glare and Keep screen awake used to sit
            here too, and both are in the sheet this opens — so the row carried
            three icons to save a tap on two settings that are set once and left
            alone. Three tabs and one button fit any phone with room over. */}
        <button
          className="view-tool"
          onClick={() => setShowSettings(true)}
          aria-label="Settings"
          title="Settings"
        >
          <GearIcon size={20} />
        </button>
      </div>

      {mode === 'hole' && !round.options.league && (
        <HoleTicker
          round={round}
          hole={hole}
          swing={null}
          settlement={liveSettlement}
          onOpenMoney={() => {
            setMode('board');
            setLastEdit(null);
            if (window.scrollY > 0) window.scrollTo({ top: 0 });
          }}
        />
      )}

      {mode === 'hole' && (
        <HoleView
          round={round}
          hole={hole}
          idx={idx}
          dir={dir}
          swing={swing}
          highlightId={highlightId}
          holeComplete={holeComplete}
          holePartial={holePartial}
          onGo={go}
          onNext={tryNext}
          onScore={setScore}
          onPickup={togglePickup}
          onWolf={setWolf}
          onPresses={setPresses}
          onJunk={setJunk}
          onBbb={setBbb}
          onPar={setPar}
          onShot={(teamId, shot, member) =>
            commitChange(creditShot(round, hole.number, teamId, shot, member))
          }
          onOpenBoard={() => {
            setMode('board');
            setLastEdit(null);
            if (window.scrollY > 0) window.scrollTo({ top: 0 });
          }}
        />
      )}

      {mode === 'board' && (
        <>
          {/* Only worth a row once there are three cards to choose between. */}
          {jumpTargets.length >= 3 && <BoardJump targets={jumpTargets} />}
          {showMoney && (
            <MoneyBoard
              round={round}
              onChange={commitChange}
              onEditHandicaps={() => setShowHcp(true)}
            />
          )}
          <section className="boards">
            {round.options.league ? (
              <LeagueBoard
                round={round}
                onEditHandicaps={() => setShowHcp(true)}
                onSetHandicap={(id, n) => commitChange(setFirstNightHandicap(round, id, n))}
                onSetEnded={(ended) => {
                  const league = { ...round.options.league! };
                  if (ended) league.ended = true;
                  else delete league.ended;
                  commitChange({ ...round, options: { ...round.options, league } });
                }}
              />
            ) : (
              results.map((r) => (
                <Leaderboard
                  key={r.gameType}
                  id={`board-${r.gameType}`}
                  result={r}
                  colorOf={(id) => colors[id]}
                  hcpOf={hcpOf}
                />
              ))
            )}
            {scramble && <ScrambleBoard round={round} />}
          </section>
          {(!showMoney && !round.options.league) || canEditGames(round) ? (
            <div className="board-footer-edits">
              {!showMoney && !round.options.league && (
                <button className="btn-ghost edit-hcp" onClick={() => setShowHcp(true)}>
                  <PencilIcon size={16} /> Edit handicaps
                </button>
              )}
              {canEditGames(round) && (
                <button className="btn-ghost edit-hcp" onClick={() => setShowGames(true)}>
                  <PencilIcon size={16} /> Edit games
                </button>
              )}
            </div>
          ) : null}
        </>
      )}

      {mode === 'card' && (
        <Scorecard
          round={round}
          currentHole={hole.number}
          onJumpToHole={(i) => {
            setIdx(i);
            setMode('hole');
          }}
          onScore={(h, p, v) => editFromCard(scoredAt(h, p, v), h, p)}
          onPickup={
            !scramble ? (h, p) => editFromCard(pickupAt(h, p), h, p) : undefined
          }
        />
      )}

      <div className="screen-foot play-foot">
        {warn && (
          <div className="warn-banner" role="alert">
            <p>{warn === 'next' ? nextWarning : finishText}</p>
            {warn === 'finish' && hasMatchGames && incompleteHoles > 0 && (
              <div
                className="seg small warn-choice"
                role="group"
                aria-label="How to settle unfinished matches"
              >
                <button
                  type="button"
                  className={`seg-btn${incompleteChoice === 'standing' ? ' active' : ''}`}
                  aria-pressed={incompleteChoice === 'standing'}
                  onClick={() => setIncompleteChoice('standing')}
                >
                  Settle standing
                </button>
                <button
                  type="button"
                  className={`seg-btn${incompleteChoice === 'push' ? ' active' : ''}`}
                  aria-pressed={incompleteChoice === 'push'}
                  onClick={() => setIncompleteChoice('push')}
                >
                  Push unfinished
                </button>
              </div>
            )}
            <div className="warn-actions">
              <button className="warn-keep" onClick={keepScoring}>
                Keep scoring
              </button>
              <button className="btn-primary" onClick={confirmProceed}>
                {warn === 'next' ? 'Skip anyway' : 'Finish anyway'}
              </button>
            </div>
          </div>
        )}
        {/* Mounted always, so the change is heard on the first edit too. */}
        <p role="status" className="sr-only">
          {lastEdit && lastEdit.source === mode ? editSaid : ''}
        </p>
        {lastEdit && lastEdit.source === mode && (
          // A row in the foot, not a floating toast: it must never cover the
          // button under it (see 14-new-round.css).
          <div className="edit-toast" ref={toastRef} tabIndex={-1}>
            <span aria-hidden="true">
              {lastEdit.undone
                ? undoneText(editName, lastEdit.holeNumber, lastEdit.before)
                : editText(editName, lastEdit.holeNumber, lastEdit.before, lastEdit.after)}
            </span>
            {!lastEdit.undone && (
              <button
                className="edit-toast-undo"
                onClick={undoEdit}
                aria-label={undoLabel(editName, lastEdit.holeNumber, lastEdit.before)}
              >
                Undo
              </button>
            )}
          </div>
        )}
        {round.status === 'finished' ? (
          // Reopened from Results to fix a score: it is not being finished
          // again, and "Finish Round" on a finished round asked a question
          // that had been answered.
          <button className="btn-primary big" onClick={() => justEdited() || onFinish()}>
            Back to results →
          </button>
        ) : (() => {
          const totalPlayers = round.players.length;
          const scoredHere = totalPlayers - missing.length;
          const holeReady =
            mode === 'hole' &&
            missing.length === 0 &&
            !noCallHere &&
            noTeeHere.length === 0;
          const partialCount =
            mode === 'hole' && scoredHere > 0 && scoredHere < totalPlayers;
          return last ? (
            <button
              type="button"
              className={`btn-primary big${holeReady ? ' cta-ready' : ''}`}
              onClick={() => justEdited() || tryFinish()}
            >
              Finish Round →
              {partialCount && (
                <span className="cta-progress" aria-hidden="true">
                  {scoredHere}/{totalPlayers}
                </span>
              )}
            </button>
          ) : (
            <button
              type="button"
              className={`btn-primary big${holeReady ? ' cta-ready' : ''}`}
              onClick={() => justEdited() || tryNext()}
            >
              Next Hole →
              {partialCount && (
                <span className="cta-progress" aria-hidden="true">
                  {scoredHere}/{totalPlayers}
                </span>
              )}
            </button>
          );
        })()}
      </div>

      {showSettings && (
        <SettingsSheet
          onClose={closeSettings}
          screen="play"
          round={round}
          // Only while the round is live: handing over a finished card is what
          // the Send button on Results is for, and it says something different.
          onHandOver={
            round.status === 'finished'
              ? undefined
              : () => {
                  closeSettings();
                  setHandingOver(true);
                }
          }
        />
      )}

      {showLive && (
        <Suspense fallback={null}>
          <LiveRoomSheet
            round={round}
            syncStatus={liveStatus}
            lastSyncedAt={lastSyncedAt}
            onSyncNow={syncNow}
            onChange={onChange}
            onClose={() => setShowLive(false)}
          />
        </Suspense>
      )}
      {handingOver && (
        <Suspense fallback={null}>
          <SendRound round={round} onClose={() => setHandingOver(false)} />
        </Suspense>
      )}
      {showHcp && (
        <EditHandicaps round={round} onChange={commitChange} onClose={() => setShowHcp(false)} />
      )}
      {showGames && (
        <EditGames round={round} onChange={commitChange} onClose={() => setShowGames(false)} />
      )}
    </div>
  );
}
