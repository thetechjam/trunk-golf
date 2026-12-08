import { useEffect, useMemo, useState } from 'react';
import type { Round } from '../types';
import {
  createLiveRoom,
  endLiveRoom,
  initialScoreTimestamps,
  liveShareUrl,
  type SyncStatus,
} from '../liveSync';
import { encodeQR, qrPath } from '../qr';
import { Sheet } from './Sheet';
import { ShareIcon } from '../icons';

interface Props {
  round: Round;
  syncStatus: SyncStatus;
  lastSyncedAt: number | null;
  onSyncNow: () => void;
  onChange: (round: Round) => void;
  onClose: () => void;
  /** Optional callback to restart an expired live link. */
  onRestart?: () => void;
}

/**
 * Dialog sheet for starting, sharing, and ending a 24-hour zero-app Live Link.
 * Supports read-only Spectator links and Cart 2 co-scoring links with inline QR.
 */
export function LiveRoomSheet({
  round,
  syncStatus,
  lastSyncedAt,
  onSyncNow,
  onChange,
  onClose,
  onRestart,
}: Props) {
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [linkMode, setLinkMode] = useState<'spectator' | 'cart2'>('spectator');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!confirmEnd) return;
    const t = setTimeout(() => setConfirmEnd(false), 3000);
    return () => clearTimeout(t);
  }, [confirmEnd]);

  const code = round.live?.code;
  const token = round.live?.token;
  const activeUrl = code
    ? liveShareUrl(
        window.location.href,
        code,
        linkMode === 'cart2' && token ? token : undefined
      )
    : '';

  const qr = useMemo(() => {
    if (!activeUrl) return null;
    try {
      const m = encodeQR(activeUrl);
      return m ? qrPath(m) : null;
    } catch {
      return null;
    }
  }, [activeUrl]);

  const startLive = async () => {
    if (starting) return;
    setStarting(true);
    setError(null);
    const res = await createLiveRoom(round);
    setStarting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onChange({
      ...round,
      live: {
        code: res.code,
        token: res.writeToken,
        scoreTs: initialScoreTimestamps(round),
      },
    });
  };

  const stopLive = async () => {
    if (!code || ending) return;
    setEnding(true);
    if (token) await endLiveRoom(code, token);
    const { live: _drop, ...rest } = round;
    onChange(rest);
    setEnding(false);
    onClose();
  };

  const copyLink = async () => {
    if (!activeUrl) return;
    setCopyError(null);
    if (!navigator.clipboard?.writeText) {
      setCopyError('Clipboard unavailable — share the link or scan the QR code above.');
      return;
    }
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Could not copy link — share the link or scan the QR code above.');
    }
  };

  const shareLink = async () => {
    if (!activeUrl) return;
    const title = `${round.course || 'Golf round'} — Live on Trunk`;
    const text =
      linkMode === 'cart2'
        ? `Join Cart 2 co-scoring for ${round.course || 'our round'} on Trunk:`
        : `Follow ${round.course || 'our round'} live on Trunk:`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text, url: activeUrl });
        return;
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
    }
    await copyLink();
  };

  const syncLabel =
    syncStatus === 'syncing'
      ? 'Syncing…'
      : syncStatus === 'offline'
        ? 'Offline — changes queued'
        : syncStatus === 'expired'
          ? 'Room expired'
          : lastSyncedAt
            ? 'Synced just now'
            : 'Live · 24h room';

  return (
    <Sheet title="Live Link" onClose={onClose}>
      {!code ? (
        <div className="live-intro">
          <p className="live-desc">
            Share a live leaderboard link with Cart 2 or buddies back at the clubhouse — no app
            download or account needed. Scores stay local on your phone even in dead zones and sync
            automatically when signal returns.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="btn-primary big"
            disabled={starting}
            onClick={() => void startLive()}
          >
            {starting ? 'Starting live room…' : 'Start Live Link (24h)'}
          </button>
        </div>
      ) : (
        <div className="live-active">
          <div className="live-status-row">
            <span className={`live-badge ${syncStatus}`}>
              <span className="live-dot" aria-hidden="true" />
              {syncLabel}
            </span>
            <span className="live-code">Code {code}</span>
          </div>

          {syncStatus === 'offline' && (
            <button type="button" className="btn-secondary small" onClick={onSyncNow}>
              Retry sync now
            </button>
          )}

          {syncStatus === 'expired' && (
            <>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={starting}
                onClick={() => {
                  if (onRestart) onRestart();
                  else void startLive();
                }}
              >
                {starting ? 'Starting live room…' : 'Restart live link'}
              </button>
            </>
          )}

          {token && (
            <div className="seg small" role="group" aria-label="Live link permission">
              <button
                type="button"
                className={`seg-btn${linkMode === 'spectator' ? ' active' : ''}`}
                aria-pressed={linkMode === 'spectator'}
                onClick={() => {
                  setLinkMode('spectator');
                  setCopied(false);
                  setCopyError(null);
                }}
              >
                Spectator (read-only)
              </button>
              <button
                type="button"
                className={`seg-btn${linkMode === 'cart2' ? ' active' : ''}`}
                aria-pressed={linkMode === 'cart2'}
                onClick={() => {
                  setLinkMode('cart2');
                  setCopied(false);
                  setCopyError(null);
                }}
              >
                Cart 2 (can score)
              </button>
            </div>
          )}

          <p className="live-mode-note">
            {linkMode === 'cart2'
              ? 'Cart 2 can enter scores on their own phone; Trunk merges both carts automatically.'
              : 'Read-only live leaderboard, carried skins, and scorecard. Auto-updates every few seconds.'}
          </p>

          {qr && (
            <div className="live-qr" aria-label="QR code for live link">
              <svg
                viewBox={`0 0 ${qr.side} ${qr.side}`}
                width={172}
                height={172}
                role="img"
                aria-label="Scan to open live round"
              >
                <rect width={qr.side} height={qr.side} fill="#fff" rx={3} />
                <path d={qr.path} fill="#0d261d" />
              </svg>
            </div>
          )}

          <div className="live-actions">
            <button type="button" className="btn-primary" onClick={() => void shareLink()}>
              <ShareIcon size={16} /> Share link
            </button>
            <button type="button" className="btn-secondary" onClick={() => void copyLink()}>
              {copied ? 'Copied!' : 'Copy link'}
            </button>
          </div>
          {copyError && (
            <p className="error" role="alert">
              {copyError}
            </p>
          )}

          {confirmEnd && round.event ? (
            <div className="live-end-confirm" role="alert">
              <p>
                This group’s card is feeding <strong>{round.event.name}</strong>. Ending the live
                link removes your group from the event board.
              </p>
              <div className="live-end-confirm-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={ending}
                  onClick={() => setConfirmEnd(false)}
                >
                  Keep link
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={ending}
                  onClick={() => void stopLive()}
                >
                  {ending ? 'Ending…' : 'End link anyway'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="btn-ghost live-end-btn"
              disabled={ending}
              onBlur={() => setConfirmEnd(false)}
              onClick={() => {
                if (confirmEnd) {
                  setConfirmEnd(false);
                  void stopLive();
                } else {
                  setConfirmEnd(true);
                }
              }}
            >
              {ending ? 'Ending…' : confirmEnd ? 'Tap again to end live link' : 'End live link'}
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}
