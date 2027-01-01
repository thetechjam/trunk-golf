import { useEffect, useMemo, useRef, useState } from 'react';
import { useCovered } from '../cover';
import type { Round } from '../types';
import { getEventAdminToken } from '../storage';
import { changeEvent, fetchEvent, eventShareUrl, type EventChange } from '../eventSync';
import { computeEventBoard, eventSummary, groupProgress, type EventInfo } from '../event';
import { formatMoney, formatSignedMoney } from '../games/settlement';
import { formatToPar } from '../stats';
import { count } from '../plural';
import { encodeQR, qrPath } from '../qr';
import { shareBase } from '../oldHost';
import { sendLink } from '../shareTarget';
import { ShareQr } from '../components/ShareQr';
import { StartOwnCard } from '../components/StartOwnCard';
import { ShareIcon } from '../icons';

interface Props {
  code: string;
  onExit: () => void;
  /** This phone's own round in the event, if it is scoring one. */
  mine?: Round | null;
  /** Back to this phone's card. */
  onOpenMine?: () => void;
  /** Opens New Round on the event's course, to score a group in it. */
  onJoin: (event: EventInfo) => void;
  /** Opens an ordinary New Round — for somebody only watching. */
  onStartOwn?: () => void;
  /** Tries again to put this phone's round on the board. */
  onLinkMine?: () => void;
}

/** Slower than a single live round: one read here fetches every group's room. */
const POLL_MS = 12_000;
const MAX_BACKOFF_MS = 60_000;

/**
 * An event's board, opened from `#event=CODE` or from a round that is in one.
 *
 * One screen for three people: the organizer, who wants the invite link and
 * the payouts; a group about to tee off, who wants "Score my group"; and
 * somebody at home, who wants the leaderboard. So the board leads, and what
 * each of them might press sits under it.
 */
export function EventBoard(props: Props) {
  return <Board key={props.code} {...props} />;
}

function Board({
  code,
  onExit,
  mine,
  onOpenMine,
  onJoin,
  onStartOwn,
  onLinkMine,
}: Props) {
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [state, setState] = useState<'loading' | 'live' | 'offline' | 'expired'>('loading');
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState<'link' | 'text' | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const admin = !!getEventAdminToken(code);
  const controller = useRef<((change: EventChange) => Promise<void>) | null>(null);
  const busyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const sinceRef = useRef<string | undefined>(undefined);
  const stoppedRef = useRef(false);
  const inFlightCtrlRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!confirm) return;
    const timer = setTimeout(() => setConfirm(null), 3000);
    return () => clearTimeout(timer);
  }, [confirm]);

  // Under an arriving link nobody sees the board: no polling until it goes.
  const covered = useCovered();

  useEffect(() => {
    if (covered) return;
    let alive = true;
    let failCount = 0;

    const clearTimer = () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const schedule = (delayMs: number) => {
      if (!alive || stoppedRef.current) return;
      clearTimer();
      timerRef.current = setTimeout(() => {
        if (!alive || stoppedRef.current) return;
        if (document.visibilityState === 'visible') void load();
        else schedule(POLL_MS);
      }, delayMs);
    };

    const load = async () => {
      if (!alive || stoppedRef.current) return;
      const mySeq = ++seqRef.current;
      inFlightCtrlRef.current?.abort();
      const ctrl = new AbortController();
      inFlightCtrlRef.current = ctrl;

      const res = await fetchEvent(code, sinceRef.current, ctrl.signal);
      if (!alive || mySeq !== seqRef.current) return;

      if (res.status === 'ok') {
        failCount = 0;
        sinceRef.current = res.event.syncTag;
        setEvent(res.event);
        setState('live');
        schedule(POLL_MS);
      } else if (res.status === 'unchanged') {
        failCount = 0;
        setState('live');
        schedule(POLL_MS);
      } else if (res.status === 'expired') {
        stoppedRef.current = true;
        clearTimer();
        setState('expired');
      } else {
        failCount += 1;
        setState('offline');
        const delay = res.rateLimited
          ? Math.max(15_000, res.retryAfterMs ?? 0)
          : Math.min(MAX_BACKOFF_MS, POLL_MS * 2 ** Math.min(failCount, 4));
        schedule(delay);
      }
    };

    // Polls and organizer writes share a sequence and a single timer. A
    // completed mutation supersedes every GET started before its response.
    controller.current = async (change) => {
      if (busyRef.current || !alive || stoppedRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setAdminError(null);
      setConfirm(null);
      const result = await changeEvent(code, change);
      busyRef.current = false;
      setBusy(false);
      if (!alive) return;
      seqRef.current++;
      inFlightCtrlRef.current?.abort();
      if (result.ok) {
        stoppedRef.current = false;
        failCount = 0;
        sinceRef.current = result.event.syncTag;
        setEvent(result.event);
        setState('live');
      } else {
        setAdminError(result.error);
      }
      schedule(POLL_MS);
    };
    void load();
    const onOnline = () => {
      if (stoppedRef.current) return;
      failCount = 0;
      void load();
    };
    const onVis = () => {
      if (stoppedRef.current) return;
      if (document.visibilityState === 'visible') {
        failCount = 0;
        void load();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      controller.current = null;
      inFlightCtrlRef.current?.abort();
      clearTimer();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [code, covered]);

  const board = useMemo(() => (event ? computeEventBoard(event) : null), [event]);
  const url = eventShareUrl(shareBase(window.location.href), code);
  const qr = useMemo(() => {
    if (!showQr) return null;
    const m = encodeQR(url);
    return m ? qrPath(m) : null;
  }, [showQr, url]);

  const flash = (what: 'link' | 'text') => {
    setCopyError(null);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };

  const bar = (title: string) => (
    <header className="bar">
      <button className="btn-ghost icon back" onClick={onExit} aria-label="Back to Home">
        ‹
      </button>
      <h1 tabIndex={-1}>{title}</h1>
      <span className="bar-spacer" aria-hidden="true" />
    </header>
  );

  if (state === 'expired' || !event || !board) {
    return (
      <div className="screen event-board">
        {bar('Event')}
        {state === 'loading' ? (
          <p className="history-empty">Opening event {code}…</p>
        ) : (
          <div className="card live-ended-card">
            <h2>{state === 'expired' ? 'Event ended' : 'Can’t reach the event'}</h2>
            <p className="hint">
              {state === 'expired'
                ? `Event ${code} has ended. Event boards last 24 hours after the last group joins.`
                : 'Check your connection. Trunk keeps trying while this screen is open.'}
            </p>
            {mine && onOpenMine && (
              <button type="button" className="btn-primary" onClick={onOpenMine}>
                Back to my card
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={onExit}>
              Back to Trunk
            </button>
          </div>
        )}
      </div>
    );
  }

  // This phone is scoring a group the board does not list: the join was cut
  // off (no signal on the first tee), or its live link was ended.
  const mineMissing = !!mine && !event.groups.some((g) => g.room === mine.live?.code);
  const ranked = board.rows.filter((r) => r.thru > 0);
  const waiting = board.rows.filter((r) => r.thru === 0);
  const skinWinners = board.rows.filter((r) => r.skins > 0).sort((a, b) => b.skins - a.skins);
  const money = board.lowPot > 0 || board.skinsPot > 0;
  const projected = board.final ? '' : ' if it ended now';
  const scramble = board.scramble;
  const unit = scramble ? 'team' : 'group';

  return (
    <div className="screen event-board">
      {bar(event.name)}

      <div className="live-viewer-banner" role="status">
        <span className={`live-badge ${state === 'offline' ? 'offline' : 'synced'}`}>
          <span className="live-dot" aria-hidden="true" />
          {board.final ? 'Final' : state === 'offline' ? 'Reconnecting…' : 'Live'}
        </span>
        <span className="live-viewer-meta">
          {(scramble
            ? [
                event.course,
                'Scramble',
                count(board.players, 'team'),
                event.minDrives ? `${event.minDrives} drive${event.minDrives > 1 ? 's' : ''} each` : '',
              ]
            : [event.course, count(board.players, 'player'), count(event.groups.length, 'group')]
          )
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>

      {event.locked && (
        <div className="unkept" role="status">
          {mineMissing
            ? `Your ${unit} isn’t on the board yet because this event is locked. Ask the organizer to unlock it.`
            : `This event is locked to new ${unit}s.`}
        </div>
      )}
      {admin && (
        <label className="set-row">
          <span>
            <span className="set-label">Lock event</span>
            <span className="set-hint">Keep new {unit}s from joining. Current {unit}s can still score.</span>
          </span>
          <input className="switch" type="checkbox" disabled={busy} checked={!!event.locked}
            onChange={(e) => void controller.current?.({ locked: e.target.checked })} />
        </label>
      )}
      {adminError && <p role="alert" className="error">{adminError}</p>}

      {mine && onOpenMine ? (
        <button type="button" className="btn-primary big" onClick={onOpenMine}>
          Back to my card
        </button>
      ) : !event.locked && (
        <button type="button" className="btn-primary big" onClick={() => onJoin(event)}>
          Score my {unit}
        </button>
      )}

      {!event.locked && mineMissing && onLinkMine && (
        <div className="unkept" role="status">
          <div className="unkept-text">
            <strong>Your {unit} isn’t on the board yet</strong>
            <span>It needs signal once to join.</span>
          </div>
          <button type="button" className="btn-secondary" onClick={onLinkMine}>
            Add my {unit}
          </button>
        </div>
      )}

      <section className="board event-leaders" aria-labelledby="event-leaders-h">
        <div className="board-head">
          <h2 className="board-title" id="event-leaders-h">
            Leaderboard{board.net ? ' · net' : ''}
          </h2>
          {board.lowPot > 0 && <span className="event-pot">{formatMoney(board.lowPot)} pot</span>}
        </div>
        {ranked.length === 0 ? (
          <p className="hint">
            {board.players === 0
              ? `No ${unit}s yet. Share the link below and each ${unit} adds itself.`
              : 'Nobody has scored a hole yet.'}
          </p>
        ) : (
          <ol className="event-rows">
            {ranked.map((r) => (
              <li key={r.id} className="event-row">
                <span className="event-pos">{r.pos}</span>
                <span className="event-who">
                  <span className="event-name">{r.name}</span>
                  <span className="event-group">{r.group}</span>
                </span>
                <span className="event-thru">
                  {r.thru === board.holes ? r.gross : `thru ${r.thru}`}
                </span>
                <span className="event-score">{formatToPar(r.toPar)}</span>
                {board.lowPot > 0 && (
                  <span className="event-pay">{r.lowPay > 0 ? formatMoney(r.lowPay) : ''}</span>
                )}
              </li>
            ))}
          </ol>
        )}
        {waiting.length > 0 && ranked.length > 0 && (
          <p className="hint">Yet to start: {waiting.map((r) => r.name).join(', ')}.</p>
        )}
        {board.lowPot > 0 && ranked.length > 0 && (
          <p className="hint">
            Pays {board.places.map((p) => `${p}%`).join(' / ')}
            {projected}. Ties split.
          </p>
        )}
      </section>

      <section className="board event-skins" aria-labelledby="event-skins-h">
        <div className="board-head">
          <h2 className="board-title" id="event-skins-h">
            Skins{board.net ? ' · net' : ''}
          </h2>
          {board.skinsPot > 0 && <span className="event-pot">{formatMoney(board.skinsPot)} pot</span>}
        </div>
        {skinWinners.length === 0 ? (
          <p className="hint">
            {board.final
              ? board.skinsPot > 0
                ? 'No skins were won — skins buy-ins return.'
                : 'No skins were won.'
              : scramble
                ? 'No skins yet. A hole pays once every team has played it and one team has it alone.'
                : 'No skins yet. A hole pays once every group has played it and one player has it alone.'}
          </p>
        ) : (
          <>
            <ol className="event-rows">
              {skinWinners.map((r) => (
                <li key={r.id} className="event-row">
                  <span className="event-who">
                    <span className="event-name">{r.name}</span>
                    <span className="event-group">{r.group}</span>
                  </span>
                  <span className="event-thru">{count(r.skins, 'skin')}</span>
                  {board.skinsPot > 0 && <span className="event-pay">{formatMoney(r.skinsPay)}</span>}
                </li>
              ))}
            </ol>
            <p className="hint">
              {board.skinsStatus}. A hole counts once every {unit} has played it.
            </p>
          </>
        )}
      </section>

      {money && ranked.length > 0 && (
        <section className="board event-net" aria-labelledby="event-net-h">
          <div className="board-head">
            <h2 className="board-title" id="event-net-h">
              After buy-ins
            </h2>
          </div>
          <ol className="event-rows">
            {[...board.rows]
              .sort((a, b) => b.net - a.net)
              .map((r) => (
                <li key={r.id} className="event-row">
                  <span className="event-who">
                    <span className="event-name">{r.name}</span>
                  </span>
                  <span className={`net-amount${r.net > 0 ? ' up' : r.net < 0 ? ' down' : ''}`}>
                    {r.net === 0 ? 'Even' : formatSignedMoney(r.net)}
                  </span>
                </li>
              ))}
          </ol>
          <p className="hint">
            {board.final ? 'Final.' : 'As it stands.'}
            {board.skinsPot > 0 && board.skinsWon === 0
              ? board.final
                ? ' No skins were won, so skins buy-ins return.'
                : ' Skins buy-ins are held out until a skin is won.'
              : ''}
            {!scramble && ' Each group’s own games are settled on its own card and are not in these figures.'}
          </p>
        </section>
      )}

      <section className="card event-groups" aria-labelledby="event-groups-h">
        <h2 id="event-groups-h">{scramble ? 'Teams' : 'Groups'}</h2>
        {event.groups.length === 0 ? (
          <p className="hint">None yet.</p>
        ) : (
          <ul className="event-group-list">
            {event.groups.map((g) => (
              <li key={g.room}>
                <span className="event-name">{g.label}</span>
                <span className="event-group">
                  {g.round
                    ? scramble && g.round.options.scramble?.teams.length
                      ? g.round.options.scramble.teams.flatMap((t) => t.members).join(', ')
                      : g.round.players.map((p) => p.name).join(', ')
                    : ''}
                </span>
                <span className="event-thru">{groupProgress(g.round, event.holes)}</span>
                {admin && (
                  <button
                    type="button"
                    className={confirm === g.room ? 'btn-ghost event-remove armed' : 'btn-ghost event-remove'}
                    aria-label={confirm === g.room ? `Tap again to remove ${g.label}` : `Remove ${g.label}`}
                    disabled={busy}
                    onBlur={() => setConfirm(null)}
                    onClick={() => {
                      if (confirm === g.room) void controller.current?.({ remove: g.room });
                      else setConfirm(g.room);
                    }}
                  >
                    {confirm === g.room ? 'Tap again to remove' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        <h3>{event.locked ? 'Share the board' : `Invite a ${unit}`}</h3>
        <p className="hint">
          {event.locked ? `Anyone with this link can watch. Code ${code}.` : scramble
            ? `Send this link to one person on each team. They tap “Score my team” and their card joins this board. Anyone else with it can watch. Code ${code}.`
            : `Send this link to one person in each group. They tap “Score my group” and their card joins this board. Anyone else with it can watch. Code ${code}.`}
        </p>
        <div className="live-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={() =>
              void sendLink(url).then((c) => c && flash('link'))
            }
          >
            <ShareIcon size={16} /> {copied === 'link' ? 'Copied!' : 'Share link'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            aria-expanded={showQr}
            onClick={() => setShowQr((v) => !v)}
          >
            {showQr ? 'Hide QR' : 'Show QR'}
          </button>
        </div>
        {qr && <ShareQr path={qr.path} side={qr.side} />}

        <button
          type="button"
          className="btn-ghost"
          onClick={() => {
            if (!navigator.clipboard?.writeText) {
              setCopyError('Clipboard unavailable — share the link or take a screenshot.');
              return;
            }
            void navigator.clipboard
              .writeText(eventSummary(event, board))
              .then(() => flash('text'))
              .catch(() => setCopyError('Could not copy results — clipboard permission denied.'));
          }}
        >
          {copied === 'text' ? 'Copied results' : 'Copy results as text'}
        </button>
        {copyError && (
          <p className="error" role="alert">
            {copyError}
          </p>
        )}
      </section>

      {!mine && onStartOwn && (
        <StartOwnCard
          onStart={onStartOwn}
          text="Trunk keeps score and settles the money for one group or a whole field. Free, with no account and nothing to install."
        />
      )}
    </div>
  );
}
