import { useEffect, useState } from 'react';
import type { Round, SavedCourse, SavedLeaguePreset } from './types';
import {
  COURSE_KEY,
  LEAGUE_KEY,
  SHARE_KEY,
  encodeRound,
  linksSupported,
  shareUrl,
  shareUrlQR,
} from './shareLink';
import { encodeCourse } from './shareCourse';
import { encodeLeaguePreset } from './shareLeague';
import { encodeQR, qrPath } from './qr';
import { shareBase } from './oldHost';

/**
 * Building the link and the code for whatever is being handed over.
 *
 * Extracted because two sheets need exactly this and neither should own it:
 * the Share sheet on Results, and the one that hands a live round — or a saved
 * course — to another phone. Encoding is asynchronous and the QR can fail on
 * size alone, so the states are worth naming once rather than twice.
 */

export type ShareState =
  | { kind: 'working' }
  /** Encoded, and small enough to draw. */
  | { kind: 'ready'; url: string; path: string; side: number; tooBig: false }
  /** Encoded, but past what a QR code can hold. The link still carries it. */
  | { kind: 'ready'; url: string; tooBig: true }
  /** Holds something the format cannot carry at all. */
  | { kind: 'failed' }
  /** This browser has no `CompressionStream` — Safari before 16.4 — so no link can be built. */
  | { kind: 'unsupported' };

export function useShareLink(
  round?: Round,
  course?: SavedCourse,
  leaguePreset?: SavedLeaguePreset
): ShareState {
  const [state, setState] = useState<ShareState>({ kind: 'working' });

  useEffect(() => {
    let alive = true;
    // Checked before encoding rather than caught after: the encoder would
    // throw a ReferenceError inside this promise, nothing would catch it, and
    // the sheet would sit on "Building the link…" for good.
    if (!linksSupported()) {
      setState({ kind: 'unsupported' });
      return;
    }
    void (async () => {
      const key = leaguePreset ? LEAGUE_KEY : course ? COURSE_KEY : SHARE_KEY;
      const payload = leaguePreset
        ? await encodeLeaguePreset(leaguePreset)
        : course
          ? await encodeCourse(course)
          : round
            ? await encodeRound(round)
            : null;
      if (!alive) return;
      if (!payload) return setState({ kind: 'failed' });

      // The page this was made on, except that a link made on the old
      // address points at trunk.golf — see `shareBase`.
      const base = shareBase(window.location.href);
      const url = shareUrl(base, payload, key);
      const code = encodeQR(shareUrlQR(base, payload, key));
      if (!code) return setState({ kind: 'ready', url, tooBig: true });
      const { path, side } = qrPath(code);
      setState({ kind: 'ready', url, path, side, tooBig: false });
    })();
    return () => {
      alive = false;
    };
  }, [round, course, leaguePreset]);

  return state;
}

/**
 * Hands a URL to the system share sheet, falling back to the clipboard.
 *
 * Passes only `{ url }` — omitting `title` and `text` stops iOS Messages and
 * other chat apps from prepending extra boilerplate text beside the link.
 *
 * Returns true when it went to the clipboard, so the caller can say so — a
 * share sheet announces itself, and a silent copy does not.
 */
export async function sendLink(url: string): Promise<boolean> {
  try {
    if (navigator.share) {
      await navigator.share({ url });
      return false;
    }
  } catch (err) {
    // Dismissing the share sheet is a decision, not a failure to recover from.
    if ((err as Error)?.name === 'AbortError') return false;
  }
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

/** Sent beside a shared picture, so there is something in the chat to tap. */
export const SHARE_LINE = 'Scored with Trunk · https://trunk.golf';

/**
 * Shares a rendered card as a picture, with the Trunk line beside it where the
 * share target takes text, and falls back to a download where the browser
 * cannot share files. Resolves false only when nothing could be done with it.
 */
export async function sharePicture(blob: Blob, filename: string): Promise<boolean> {
  const file = new File([blob], filename, { type: 'image/png' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      const withLink = { files: [file], text: SHARE_LINE };
      await navigator.share(navigator.canShare(withLink) ? withLink : { files: [file] });
      return true;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch (err) {
    // Closing the share sheet is an answer, not a failure.
    return (err as Error)?.name === 'AbortError';
  }
}
