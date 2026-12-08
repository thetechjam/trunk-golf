import { useEffect, useId, useRef, useState } from 'react';
import type { Round } from '../types';
import { Sheet } from './Sheet';
import { ShareQr } from './ShareQr';
import { useShareLink, sendLink, SHARE_LINE } from '../shareTarget';
import { ShareIcon } from '../icons';
import { renderShareCard } from '../shareCard';
import { renderScorecardCard } from '../scorecardCard';

type ShareTab = 'recap' | 'link';
type ImageFormat = 'scoreboard' | 'receipt' | 'scorecard';

interface FormatMeta {
  id: ImageFormat;
  label: string;
  filename: string;
  hint: string;
}

const FORMATS: FormatMeta[] = [
  {
    id: 'scoreboard',
    label: 'Scoreboard',
    filename: 'trunk-results.png',
    hint: 'Standings and payout summary as a scoreboard image.',
  },
  {
    id: 'receipt',
    label: 'Receipt',
    filename: 'trunk-receipt.png',
    hint: 'Clubhouse thermal receipt sized for group chats.',
  },
  {
    id: 'scorecard',
    label: 'Scorecard',
    filename: 'trunk-scorecard.png',
    hint: 'Every hole and player total on one scorecard image.',
  },
];

interface Props {
  round: Round;
  /** Plain-text summary, used for Copy text and when an image cannot be rendered. */
  summary: string;
  onClose: () => void;
}

/**
 * Clean 2-tab Share sheet:
 * - "Image & Text": pick Scoreboard, Receipt, or Scorecard with a live preview,
 *   one primary Share CTA, and a quiet Copy text summary button.
 * - "Send Round": QR code + offline round link above the fold so another phone
 *   can open, keep, and settle from the full round.
 */
export function ShareSheet({ round, summary, onClose }: Props) {
  const state = useShareLink(round);
  const [tab, setTab] = useState<ShareTab>('recap');
  const [format, setFormat] = useState<ImageFormat>('scoreboard');
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Cache rendered PNG blobs + object URLs per format so switching tabs/formats
  // is instant and tapping Share reuses the preview with zero delay.
  const [previews, setPreviews] = useState<
    Partial<Record<ImageFormat, { blob: Blob; url: string } | 'unavailable'>>
  >({});
  const urlsRef = useRef<string[]>([]);

  const renderFor = (fmt: ImageFormat): Promise<Blob> => {
    if (fmt === 'scorecard') return renderScorecardCard(round);
    return renderShareCard(round, fmt);
  };

  // Revoke any created object URLs on unmount.
  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

  const currentPreview = previews[format];

  // Build the miniature preview lazily for the active format on Tab 1.
  useEffect(() => {
    if (tab !== 'recap' || currentPreview !== undefined) return;
    let alive = true;

    void (async () => {
      try {
        const blob = await (format === 'scorecard'
          ? renderScorecardCard(round)
          : renderShareCard(round, format));
        if (!alive) return;
        if (!(blob instanceof Blob)) {
          setPreviews((prev) => ({ ...prev, [format]: 'unavailable' }));
          return;
        }
        const url = URL.createObjectURL(blob);
        urlsRef.current.push(url);
        setPreviews((prev) => ({ ...prev, [format]: { blob, url } }));
      } catch {
        if (!alive) return;
        setPreviews((prev) => ({ ...prev, [format]: 'unavailable' }));
      }
    })();

    return () => {
      alive = false;
    };
  }, [tab, format, round, currentPreview]);

  const activeMeta = FORMATS.find((f) => f.id === format)!;

  /** Falls back to the text summary when image rendering or sharing is unavailable. */
  const shareText = async () => {
    try {
      // Omit `title`: iOS Messages and other share targets append `title` as
      // extra text alongside the payload.
      if (navigator.share) {
        await navigator.share({ text: summary });
        setCopyError(null);
        return;
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      /* fall through to clipboard */
    }
    try {
      await navigator.clipboard.writeText(summary);
      setCopyError(null);
    } catch {
      setCopyError('Couldn’t copy to clipboard — check browser permissions.');
    }
  };

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setCopyError(null);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      await shareText();
    }
  };

  const shareCurrentImage = async () => {
    if (busy) return;
    setBusy(true);
    let blob: Blob;
    let blobUrl: string;
    let ownsUrl = false;

    try {
      const cached = previews[format];
      if (cached && cached !== 'unavailable') {
        blob = cached.blob;
        blobUrl = cached.url;
      } else {
        const rendered = await renderFor(format);
        if (!(rendered instanceof Blob)) throw new Error('Image unavailable');
        blob = rendered;
        blobUrl = URL.createObjectURL(blob);
        ownsUrl = true;
      }
    } catch {
      setBusy(false);
      await shareText();
      return;
    }

    setBusy(false);
    const file = new File([blob], activeMeta.filename, { type: 'image/png' });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        // No `title`: iOS pastes it as an extra message beside the picture.
        // `text` is sent on purpose where the target takes it. The picture's
        // own "TRUNK.GOLF" line cannot be tapped, and the group chat is where
        // the other three find out what kept the score.
        const withLink = { files: [file], text: SHARE_LINE };
        await navigator.share(navigator.canShare(withLink) ? withLink : { files: [file] });
      } else {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = activeMeta.filename;
        a.click();
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') await shareText();
    } finally {
      if (ownsUrl) URL.revokeObjectURL(blobUrl);
    }
  };

  const send = async (url: string) => {
    const wasCopied = await sendLink(url);
    setCopiedLink(wasCopied);
    if (wasCopied) {
      setCopyError(null);
      setTimeout(() => setCopiedLink(false), 2000);
    } else if (typeof navigator.share !== 'function') {
      setCopyError('Couldn’t copy the link to clipboard — check browser permissions.');
    }
  };

  const tabs: { id: ShareTab; label: string }[] = [
    { id: 'recap', label: 'Image & Text' },
    { id: 'link', label: 'Send Round' },
  ];

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next == null) return;
    e.preventDefault();
    setCopyError(null);
    setTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <Sheet title="Share" onClose={onClose}>
      <div className="seg share-mode-tabs" role="tablist" aria-label="Share mode">
        {tabs.map((t, idx) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            id={`${tabsId}-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`${tabsId}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className={`seg-btn${tab === t.id ? ' active' : ''}`}
            onClick={() => {
              setCopyError(null);
              setTab(t.id);
            }}
            onKeyDown={(e) => onTabKeyDown(e, idx)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'recap' ? (
        <div
          className="share-panel"
          role="tabpanel"
          id={`${tabsId}-panel-recap`}
          aria-labelledby={`${tabsId}-tab-recap`}
        >
          <div className="seg small share-format-seg" role="group" aria-label="Image format">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={`seg-btn${format === f.id ? ' active' : ''}`}
                aria-pressed={format === f.id}
                onClick={() => setFormat(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="share-preview-stage" aria-live="polite">
            {currentPreview && currentPreview !== 'unavailable' ? (
              <img
                src={currentPreview.url}
                alt={`${activeMeta.label} preview`}
                className="share-preview-img"
              />
            ) : (
              <p className="share-preview-fallback">
                {currentPreview === undefined ? 'Building preview…' : activeMeta.hint}
              </p>
            )}
          </div>

          <div className="share-picture">
            <button
              type="button"
              className="btn-primary big"
              onClick={() => void shareCurrentImage()}
              aria-disabled={busy}
              aria-busy={busy}
              aria-label={
                busy ? `Building ${activeMeta.label.toLowerCase()}…` : `Share ${activeMeta.label}`
              }
            >
              <span className={`share-face${busy ? ' out' : ''}`}>
                <ShareIcon size={18} /> Share {activeMeta.label}
              </span>
              <span className={`share-face share-busy${busy ? '' : ' out'}`}>Building…</span>
            </button>
          </div>

          <button
            type="button"
            className="btn-ghost share-copy-text"
            onClick={() => void copySummary()}
          >
            {copiedText ? 'Copied text summary' : 'Copy text summary'}
          </button>
          {copyError && (
            <p className="warn-banner" role="alert">
              {copyError}
            </p>
          )}
        </div>
      ) : (
        <div
          className="share-panel share-link-panel"
          role="tabpanel"
          id={`${tabsId}-panel-link`}
          aria-labelledby={`${tabsId}-tab-link`}
        >
          {state.kind === 'working' && <p className="send-note">Building the link…</p>}
          {state.kind === 'failed' && (
            <p className="send-note">
              This round can’t be sent as a link. Use Backup in Settings to move it instead.
            </p>
          )}
          {state.kind === 'unsupported' && (
            <p className="send-note">
              This browser can’t make Trunk links — update it (Safari 16.4 or later) or use Backup
              in Settings to move the round instead.
            </p>
          )}

          {state.kind === 'ready' && (
            <>
              {!state.tooBig && <ShareQr path={state.path} side={state.side} />}
              <p className="send-note">
                {state.tooBig
                  ? 'This round is too big for a QR code, but the link still carries it.'
                  : 'Point another phone’s camera at this to open the round in Trunk.'}
              </p>
              <button
                type="button"
                className="btn-primary big"
                onClick={() => void send(state.url)}
              >
                {copiedLink ? 'Copied to clipboard' : 'Send round link'}
              </button>
              {copyError && (
                <p className="warn-banner" role="alert">
                  {copyError}
                </p>
              )}
              <p className="send-note quiet">
                The whole round is inside the link — nothing is uploaded, and it opens with no
                signal. They can keep it and settle from it. The link is compressed, not encrypted:
                anyone who has it can read the names, scores and stakes inside.
              </p>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}
