import { useId, useMemo, useRef, useState, Suspense } from 'react';
import type { Round } from '../types';
import { Leaderboard } from '../components/Leaderboard';
import { Settlement } from '../components/Settlement';
import { LeagueBoard } from '../components/LeagueBoard';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { activeResults } from '../games';
import { computeAwards } from '../games/awards';
import { moneyTrajectory } from '../games/money';
import { asScrambleResult } from '../scrambleResult';
import {
  computeSettlement,
  formatMoney,
  formatSignedMoney,
  isPaid,
  settlesUp,
} from '../games/settlement';
import { computeLeague } from '../games/league';
import { colorMap } from '../player';
import { courseHandicapFor, usesHandicaps } from '../games/handicap';
import { WalkSettleArt, ShareIcon, PencilIcon, TrophyIcon } from '../icons';
import { EditHandicaps } from '../components/EditHandicaps';
import { EditGames } from '../components/EditGames';
import { canEditGames, setFirstNightHandicap } from '../games/roundEdits';
import { ShareSheet } from '../lazyScreens';
import { Awards } from '../components/Awards';
import { MoneySwingChart } from '../components/MoneySwingChart';
import { formatRoundDate, formatRoundDateAbsolute } from '../roundDate';
import { count } from '../plural';
import { KeepRoundsPrompt } from '../components/KeepRoundsPrompt';
import { holdHomeScreenCard } from '../homeScreenHold';
import { ScrambleBoard } from '../components/ScrambleBoard';
import { isScramble, scrambleSummaryLines } from '../games/scramble';
import { winnerHero } from '../winnerHero';
import { StartOwnCard } from '../components/StartOwnCard';

interface Props {
  round: Round;
  onChange: (round: Round) => void;
  onHome: () => void;
  onBackToPlay: () => void;
  /** True when this round arrived by link and is not on this device yet. */
  unkept?: boolean;
  onKeep?: () => void;
  /** Opens the trip this round is part of. */
  onTrip?: (tripId: string) => void;
  /** Opens league season standings from a league round's results. */
  onStandings?: () => void;
  /**
   * True only for the round finished on this visit. The backup card is asked
   * once, there, rather than on every finished round opened from the history.
   */
  justFinished?: boolean;
  /** Opens New Round, offered under a round that was sent here. */
  onStartOwn?: () => void;
  /** Opens the event board this round is part of. */
  onEvent?: () => void;
}

function buildSummary(round: Round): string {
  const lines: string[] = [];
  lines.push(`⛳ ${round.course || 'Golf round'} — ${formatRoundDateAbsolute(round.date)}`);

  if (round.options.league) {
    const league = computeLeague(round);
    lines.push('');
    for (const m of league.matches) {
      lines.push(`${m.label} (${m.matchup}): ${m.status}`);
      if (m.strokes.length)
        lines.push(`   strokes: ${m.strokes.map((s) => `${s.name} +${s.strokes}`).join(', ')}`);
    }
    lines.push('');
    lines.push('🏆 Points');
    for (const t of league.teams) {
      lines.push(`  ${t.name} — ${t.points}`);
    }
    lines.push('');
    lines.push('via Trunk · trunk.golf');
    return lines.join('\n');
  }

  const results = activeResults(round).map((r) => asScrambleResult(round, r));
  // A scramble team's default name has a comma in it ("Jesse, Sam & 2 more"), so
  // its teams are set apart with a dot — commas would run two teams together.
  lines.push(`${round.players.map((p) => p.name).join(isScramble(round) ? ' · ' : ', ')}`);
  lines.push('');
  for (const r of results) {
    lines.push(`${r.title}: ${r.status}`);
    for (const s of r.standings) {
      lines.push(`  ${s.playerId ? `${s.rank}.` : '·'} ${s.label} — ${s.detail}`);
    }
    lines.push('');
  }
  // Whose drives were used is the part of a scramble the card cannot carry,
  // and the part the group chat will argue about.
  const shotLines = scrambleSummaryLines(round);
  if (shotLines.length) {
    lines.push(...shotLines);
    lines.push('');
  }

  const settlement = computeSettlement(round);
  const mode = round.options.stakeMode ?? 'cash';
  if (settlement.active) {
    lines.push(mode === 'cash' ? '💰 Settlement' : mode === 'points' ? '🏆 Points' : '🍺 Tab');
    if (mode === 'points') {
      const sorted = [...round.players].sort(
        (a, b) => (settlement.totals[b.id] ?? 0) - (settlement.totals[a.id] ?? 0)
      );
      for (const p of sorted) {
        const net = settlement.totals[p.id] ?? 0;
        lines.push(`  ${p.name} — ${net === 0 ? '0 pts' : formatSignedMoney(net, mode)}`);
      }
    } else if (settlement.transactions.length === 0) {
      lines.push("  Everyone's even");
    } else {
      const verb = mode === 'cash' ? 'pays' : 'owes';
      for (const t of settlement.transactions) {
        const done = isPaid(round.paid, t) ? (mode === 'cash' ? ' ✓ paid' : ' ✓ settled') : '';
        lines.push(`  ${t.from} ${verb} ${t.to} ${formatMoney(t.amount, mode)}${done}`);
      }
    }
    // The screen says these are not the payments to make; the text that goes
    // to the group chat has to say so too.
    if (round.trip && mode !== 'points') {
      lines.push(`  Part of ${round.trip.name} — settles up at the end of the trip`);
    }
    lines.push('');
  }

  lines.push('via Trunk · trunk.golf');
  return lines.join('\n');
}

type ResultsTab = 'settle' | 'boards' | 'swing' | 'awards';

export function Results({
  round,
  onChange,
  onHome,
  onBackToPlay,
  unkept,
  onKeep,
  onTrip,
  onStandings,
  justFinished,
  onStartOwn,
  onEvent,
}: Props) {
  const [showHcp, setShowHcp] = useState(false);
  const [showGames, setShowGames] = useState(false);
  const [sharing, setSharing] = useState(false);
  const settlement = useMemo(() => computeSettlement(round), [round]);
  const [tab, setTab] = useState<ResultsTab>(() => (settlement.active ? 'settle' : 'boards'));
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const results = useMemo(
    () => activeResults(round).map((r) => asScrambleResult(round, r)),
    [round]
  );
  const hero = useMemo(() => (round.options.league ? null : winnerHero(round)), [round]);
  const colors = useMemo(() => colorMap(round), [round]);
  const scramble = isScramble(round);
  const mode = round.options.stakeMode ?? 'cash';
  const awardsCount = useMemo(
    () => (round.options.league ? 0 : computeAwards(round).length),
    [round]
  );
  const hasSwing = useMemo(() => {
    if (round.options.league || round.status !== 'finished') return false;
    const t = moneyTrajectory(round);
    return t.points.length >= 2 && t.maxAbs > 0;
  }, [round]);
  // The course handicap, not the stored stroke count: an Index player's
  // badge read "0" while they were getting strokes.
  const hcpOf = (id: string) => {
    const p = round.players.find((q) => q.id === id);
    return usesHandicaps(round) && p ? courseHandicapFor(round, p) : undefined;
  };
  // Nothing sits above the result: the backup question comes after who pays
  // whom, which is what the screen is opened for. Once it is answered, Home
  // holds the Home Screen card back until the next launch — two asks in a
  // minute is one too many.
  const keepPrompt =
    justFinished && !unkept && round.status === 'finished' ? (
      <KeepRoundsPrompt onAnswered={holdHomeScreenCard} />
    ) : null;
  // One scramble team has no one to settle with, so there is no settle-up for
  // the card to follow. A scramble has no awards either (see awards.ts), so
  // "below the awards" would still be straight under the hero: it goes after
  // the boards instead, before Share, as on a league night.
  const settles = !(scramble && round.players.length < 2);

  const settleLabel = mode === 'points' ? 'Points' : mode === 'drinks' ? 'Drinks' : 'Settle';
  const tabs: { id: ResultsTab; label: string; count?: number }[] = settles
    ? [
        { id: 'settle', label: settleLabel },
        { id: 'boards', label: 'Boards' },
        ...(hasSwing ? [{ id: 'swing' as const, label: 'Swing' }] : []),
        ...(awardsCount > 0 ? [{ id: 'awards' as const, label: 'Awards', count: awardsCount }] : []),
      ]
    : [];
  const activeTab: ResultsTab = tabs.some((t) => t.id === tab)
    ? tab
    : settlement.active
      ? 'settle'
      : 'boards';

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (tabs.length === 0) return;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next == null) return;
    e.preventDefault();
    setTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="screen results">
      <header className="bar">
        {/* "Card" matches Play's tab name, and keeps this distinct from the
            Share scorecard button further down. */}
        <button className="btn-ghost icon back" onClick={onBackToPlay} aria-label="Back to the scorecard">
          ‹
        </button>
        <h1 tabIndex={-1}>Results</h1>
        <button className="btn-ghost" onClick={onHome}>
          Home
        </button>
      </header>

      {unkept && (
        <div className="unkept" role="status">
          <div className="unkept-text">
            <strong>Sent to you</strong>
            <span>
              {round.status === 'finished'
                ? 'Not saved on this phone yet.'
                : 'Still being played. Take it on to keep scoring.'}
            </span>
          </div>
          <button className="btn-secondary" onClick={onKeep}>
            {round.status === 'finished' ? 'Keep it' : 'Take it on'}
          </button>
        </div>
      )}

      <div className="results-meta">
        <div className="results-course">{round.course || 'Golf round'}</div>
        <div className="results-sub">
          {formatRoundDate(round.date)} · {count(round.players.length, scramble ? 'team' : 'player')} ·{' '}
          {count(round.holes.length, 'hole')}
        </div>
      </div>

      {hero && (
        <div className="winner-hero">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="confetti" style={{ '--i': i } as React.CSSProperties} />
          ))}
          <div className="winner-avatars">
            {hero.players.length === 0 ? (
              <span className="winner-emoji">
                <WalkSettleArt size={64} className="art-lift" />
              </span>
            ) : (
              hero.players.map((p, i) => (
                <PlayerAvatar key={i} name={p.name} color={p.color} size={60} />
              ))
            )}
          </div>
          <div className="winner-line">{hero.line}</div>
          <div className="winner-sub">{hero.sub}</div>
        </div>
      )}

      {round.options.league ? (
        <>
          <section className="boards">
            <LeagueBoard
              round={round}
              onEditHandicaps={() => setShowHcp(true)}
              onSetHandicap={(id, n) => onChange(setFirstNightHandicap(round, id, n))}
            />
          </section>
          {onStandings && !unkept && (
            <button type="button" className="standings-link" onClick={onStandings}>
              <TrophyIcon size={18} />
              <span className="standings-link-label">Season standings</span>
              <span className="standings-link-summary">View table</span>
              <span className="setup-row-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          )}
          <Awards round={round} />
          <div className="results-links">
            <button type="button" className="btn-ghost edit-hcp" onClick={onBackToPlay}>
              View scorecard
            </button>
          </div>
          {keepPrompt}
        </>
      ) : (
        <>
          {settles ? (
            <>
              <div className="seg results-tabs" role="tablist" aria-label="Results sections">
                {tabs.map((t, idx) => (
                  <button
                    key={t.id}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    id={`${tabsId}-tab-${t.id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === t.id}
                    aria-controls={`${tabsId}-panel-${t.id}`}
                    tabIndex={activeTab === t.id ? 0 : -1}
                    className={`seg-btn${activeTab === t.id ? ' active' : ''}`}
                    onClick={() => setTab(t.id)}
                    onKeyDown={(e) => onTabKeyDown(e, idx)}
                  >
                    <span>{t.label}</span>
                    {t.count != null && <span className="results-tab-count">{t.count}</span>}
                  </button>
                ))}
              </div>

              <div
                role="tabpanel"
                id={`${tabsId}-panel-${activeTab}`}
                aria-labelledby={`${tabsId}-tab-${activeTab}`}
              >
                {activeTab === 'settle' && (
                  <>
                    <Settlement
                      round={round}
                      onChange={onChange}
                      onEditHandicaps={() => setShowHcp(true)}
                    />
                    {/* On a trip, this round's payments are not the ones to make: the
                        trip settles once, across every round. Said right under them.
                        A points round is not in the trip's money, so its link only
                        names the trip. */}
                    {round.trip && onTrip && !unkept && (
                      <button className="trip-link" onClick={() => onTrip(round.trip!.id)}>
                        <span>
                          Part of <strong>{round.trip.name}</strong>
                          {settlesUp(round) && ' — settle up across the trip'}
                        </span>
                        <span aria-hidden="true">›</span>
                      </button>
                    )}
                    {keepPrompt}
                  </>
                )}

                {activeTab === 'boards' && (
                  <>
                    <section className="boards">
                      {results.map((r) => (
                        <Leaderboard
                          key={r.gameType}
                          result={r}
                          colorOf={(id) => colors[id]}
                          hcpOf={hcpOf}
                        />
                      ))}
                      {scramble && <ScrambleBoard round={round} />}
                    </section>
                    {!settlement.active && keepPrompt}
                  </>
                )}

                {activeTab === 'swing' && <MoneySwingChart round={round} />}

                {activeTab === 'awards' && <Awards round={round} />}
              </div>
            </>
          ) : (
            <>
              <section className="boards">
                {results.map((r) => (
                  <Leaderboard
                    key={r.gameType}
                    result={r}
                    colorOf={(id) => colors[id]}
                    hcpOf={hcpOf}
                  />
                ))}
                {scramble && <ScrambleBoard round={round} />}
              </section>
              {keepPrompt}
            </>
          )}
          <div className="results-links">
            <button type="button" className="btn-ghost edit-hcp" onClick={onBackToPlay}>
              View scorecard
            </button>
            {canEditGames(round) && (
              <button type="button" className="btn-ghost edit-hcp" onClick={() => setShowGames(true)}>
                <PencilIcon size={16} /> Edit games
              </button>
            )}
          </div>
        </>
      )}

      {/* One way out of this screen, not five. Everything that was stacked
          here — two picture buttons, a text fallback and the round's own
          link — is grouped in the sheet, where the difference between sending
          a picture of the result and sending the round can actually be shown.
          Editing handicaps was never sharing and has gone to sit beside
          Edit stakes, which is the same kind of act. */}
      <button className="btn-primary big share-open" onClick={() => setSharing(true)}>
        <ShareIcon size={18} /> Share
      </button>

      {round.event?.code && onEvent && (
        <button type="button" className="btn-secondary big" onClick={onEvent}>
          {round.event.name} event board
        </button>
      )}

      {/* Somebody else's round, opened from a link: under it, a round of their own. */}
      {unkept && onStartOwn && (
        <StartOwnCard
          onStart={onStartOwn}
          text="Trunk kept this score and worked out who pays who. It does the same for your group, free, with no account and nothing to install."
        />
      )}

      {showHcp && (
        <EditHandicaps round={round} onChange={onChange} onClose={() => setShowHcp(false)} />
      )}
      {showGames && (
        <EditGames round={round} onChange={onChange} onClose={() => setShowGames(false)} />
      )}

      {sharing && (
        <Suspense fallback={null}>
          <ShareSheet round={round} summary={buildSummary(round)} onClose={() => setSharing(false)} />
        </Suspense>
      )}
    </div>
  );
}
