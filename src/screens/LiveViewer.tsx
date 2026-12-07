import { useEffect, useState } from 'react';
import { useCovered } from '../cover';
import type { Round } from '../types';
import { fetchLiveRoom, type PublicLiveRoom } from '../liveSync';
import { activeResults } from '../games';
import { asScrambleResult } from '../scrambleResult';
import { computeSettlement, formatSignedMoney } from '../games/settlement';
import { completedHoleCount } from '../games/util';
import { courseHandicapFor, usesHandicaps } from '../games/handicap';
import { colorMap } from '../player';
import { MoneyTicker } from '../components/MoneyTicker';
import { Leaderboard } from '../components/Leaderboard';
import { LeagueBoard } from '../components/LeagueBoard';
import { ScrambleBoard } from '../components/ScrambleBoard';
import { Scorecard } from '../components/Scorecard';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { CoinIcon } from '../icons';
import { StartOwnCard } from '../components/StartOwnCard';
import { isScramble } from '../games/scramble';

interface Props {
  code: string;
  onExit: () => void;
  /** Saves a snapshot of the live round onto this phone. */
  onKeepCopy: (round: Round) => void;
  /** Opens New Round. Absent, the screen offers no way to start one. */
  onStartOwn?: () => void;
}

const POLL_MS = 4000;

/**
 * Zero-app read-only spectator screen opened via `#live=CODE`.
 * Polls the ephemeral Netlify Blobs room every 4s while visible.
 */
export function LiveViewer({ code, onExit, onKeepCopy, onStartOwn }: Props) {
  const [room, setRoom] = useState<PublicLiveRoom | null>(null);
  const [state, setState] = useState<'loading' | 'live' | 'offline' | 'expired'>('loading');
  const [tab, setTab] = useState<'board' | 'card'>('board');
  // Under an arriving link nobody sees the board: no polling until it goes.
  const covered = useCovered();

  useEffect(() => {
    if (covered) return;
    let alive = true;
    let version: number | undefined;

    const load = async () => {
      const res = await fetchLiveRoom(code, version);
      if (!alive) return;
      if (res.status === 'ok') {
        version = res.room.version;
        setRoom(res.room);
        setState('live');
      } else if (res.status === 'unchanged') {
        setState('live');
      } else if (res.status === 'expired') {
        setState('expired');
      } else {
        setState((cur) => (cur === 'loading' ? 'offline' : 'offline'));
      }
    };

    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [code, covered]);

  if (state === 'loading' && !room) {
    return (
      <div className="screen live-viewer">
        <header className="bar">
          <button className="btn-ghost icon back" onClick={onExit} aria-label="Back to Home">
            ‹
          </button>
          <h1>Live Round</h1>
          <span className="bar-spacer" aria-hidden="true" />
        </header>
        <p className="history-empty">Connecting to live room {code}…</p>
      </div>
    );
  }

  if (state === 'expired' || !room) {
    return (
      <div className="screen live-viewer">
        <header className="bar">
          <button className="btn-ghost icon back" onClick={onExit} aria-label="Back to Home">
            ‹
          </button>
          <h1>Live Round</h1>
          <span className="bar-spacer" aria-hidden="true" />
        </header>
        <div className="card live-ended-card">
          <h2>{state === 'expired' ? 'Live room ended' : 'Can’t reach live room'}</h2>
          <p className="hint">
            {state === 'expired'
              ? `Room ${code} has ended or expired (live links last 24 hours).`
              : 'Check your connection — Trunk will keep trying when signal returns.'}
          </p>
          {/* A room that has ended is the last thing a spectator sees of
              Trunk, so the way on is a round of their own, not only Back. */}
          {onStartOwn && (
            <button type="button" className="btn-primary" onClick={onStartOwn}>
              Start your own round
            </button>
          )}
          <button type="button" className={onStartOwn ? 'btn-ghost' : 'btn-secondary'} onClick={onExit}>
            Back to Trunk
          </button>
        </div>
      </div>
    );
  }

  const round = room.round;
  const done = completedHoleCount(round);
  const results = activeResults(round).map((r) => asScrambleResult(round, r));
  const settlement = computeSettlement(round);
  const mode = round.options.stakeMode ?? 'cash';
  const colors = colorMap(round);
  const hcpOf = (id: string) => {
    const p = round.players.find((q) => q.id === id);
    return usesHandicaps(round) && p ? courseHandicapFor(round, p) : undefined;
  };

  return (
    <div className="screen live-viewer">
      <header className="bar">
        <button className="btn-ghost icon back" onClick={onExit} aria-label="Back to Home">
          ‹
        </button>
        <h1 tabIndex={-1}>{round.course || 'Live Round'}</h1>
        <button type="button" className="btn-ghost" onClick={() => onKeepCopy(round)}>
          Save copy
        </button>
      </header>

      <div className="live-viewer-banner" role="status">
        <span className={`live-badge ${state === 'offline' ? 'offline' : 'synced'}`}>
          <span className="live-dot" aria-hidden="true" />
          {round.status === 'finished'
            ? 'Final'
            : state === 'offline'
              ? 'Reconnecting…'
              : 'Live'}
        </span>
        <span className="live-viewer-meta">
          Thru {done} of {round.holes.length} · Room {code}
        </span>
      </div>

      {!round.options.league && settlement.active && <MoneyTicker round={round} />}

      <div className="seg" role="group" aria-label="Live view">
        <button
          type="button"
          className={`seg-btn${tab === 'board' ? ' active' : ''}`}
          aria-pressed={tab === 'board'}
          onClick={() => setTab('board')}
        >
          Board
        </button>
        <button
          type="button"
          className={`seg-btn${tab === 'card' ? ' active' : ''}`}
          aria-pressed={tab === 'card'}
          onClick={() => setTab('card')}
        >
          Card
        </button>
      </div>

      {tab === 'board' ? (
        <section className="boards">
          {round.options.league ? (
            <LeagueBoard round={round} />
          ) : (
            <>
              {settlement.active && (
                <section className="board money-board">
                  <div className="board-head">
                    <span className="board-title">
                      <CoinIcon size={16} /> {mode === 'cash' ? 'Money' : mode === 'points' ? 'Points' : 'Drinks'}
                    </span>
                  </div>
                  <ol className="board-list net-list">
                    {[...round.players]
                      .sort((a, b) => (settlement.totals[b.id] ?? 0) - (settlement.totals[a.id] ?? 0))
                      .map((p) => {
                        const net = settlement.totals[p.id] ?? 0;
                        return (
                          <li key={p.id} className="net-row">
                            <PlayerAvatar name={p.name} color={colors[p.id]} size={22} />
                            <span className="net-name">{p.name}</span>
                            <span className={`net-amount${net > 0 ? ' up' : net < 0 ? ' down' : ''}`}>
                              {net === 0 ? '—' : formatSignedMoney(net, mode)}
                            </span>
                          </li>
                        );
                      })}
                  </ol>
                </section>
              )}
              {results.map((r) => (
                <Leaderboard
                  key={r.gameType}
                  result={r}
                  colorOf={(id) => colors[id]}
                  hcpOf={hcpOf}
                />
              ))}
              {isScramble(round) && <ScrambleBoard round={round} />}
            </>
          )}
        </section>
      ) : (
        <Scorecard round={round} />
      )}

      {onStartOwn && <StartOwnCard onStart={onStartOwn} />}
    </div>
  );
}
