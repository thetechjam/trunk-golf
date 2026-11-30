import { useEffect, useState } from 'react';
import type { Wrapped } from '../wrapped';
import { renderWrappedCard, wrappedRows, wrappedTotals } from '../wrappedCard';
import { sharePicture } from '../shareTarget';
import { Sheet } from './Sheet';
import { ShareIcon } from '../icons';

interface Props {
  wrapped: Wrapped;
  onClose: () => void;
}

/**
 * The year's Wrapped: the totals and superlatives on screen, and one button
 * that sends them to the group chat as a picture.
 *
 * The figures are drawn as text here and as a card by `wrappedCard.ts`, both
 * from the same rows, so a browser that cannot build the picture still shows
 * the year — and a screen reader reads it, which it cannot do with a PNG.
 */
export function WrappedSheet({ wrapped, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);

  // Built once the sheet is up, so Share has the picture ready when tapped.
  useEffect(() => {
    let alive = true;
    renderWrappedCard(wrapped)
      .then((b) => {
        if (alive && b instanceof Blob) setBlob(b);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [wrapped]);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const card = blob ?? (await renderWrappedCard(wrapped));
      const ok = await sharePicture(card, `trunk-${wrapped.year}-wrapped.png`);
      setFailed(!ok);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  const rows = wrappedRows(wrapped);

  return (
    <Sheet title={`${wrapped.year} Wrapped`} onClose={onClose}>
      <div className="wrapped">
        <ul className="wrapped-totals">
          {wrappedTotals(wrapped).map((t) => (
            <li key={t.label}>
              <span className="wrapped-n">{t.n}</span>
              <span className="wrapped-l">{t.label}</span>
            </li>
          ))}
        </ul>

        {wrapped.homeCourse && (
          <p className="wrapped-home">
            Home course: <strong>{wrapped.homeCourse.name}</strong>, {wrapped.homeCourse.rounds} rounds
          </p>
        )}

        {rows.length > 0 ? (
          <ul className="wrapped-rows">
            {rows.map((r) => (
              <li key={r.title}>
                <span className="wrapped-title">{r.title}</span>
                <span className="wrapped-who">{r.who}</span>
                <span className={`wrapped-fig ${r.tone}`}>{r.figure}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">Nobody played for anything this year. Next year.</p>
        )}

        <button
          type="button"
          className="btn-primary big"
          onClick={() => void share()}
          aria-disabled={busy}
          aria-busy={busy}
        >
          <ShareIcon size={18} /> {busy ? 'Building…' : 'Share to the group chat'}
        </button>
        {failed && (
          <p className="error" role="alert">
            This browser couldn’t share or save the picture.
          </p>
        )}
        <p className="send-note quiet">
          Made on this phone from the rounds saved here. Nothing is uploaded.
        </p>
      </div>
    </Sheet>
  );
}
