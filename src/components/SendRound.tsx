import { useState } from 'react';
import type { Round, SavedCourse, SavedLeaguePreset } from '../types';
import { Sheet } from './Sheet';
import { ShareQr } from './ShareQr';
import { useShareLink, sendLink } from '../shareTarget';

interface Props {
  /** Exactly one of these: a live round, a saved course, or a league preset. */
  round?: Round;
  course?: SavedCourse;
  leaguePreset?: SavedLeaguePreset;
  onClose: () => void;
}

/**
 * The sheet that hands a live round, a saved course, or a league preset to
 * another phone.
 *
 * Everything travels inside the URL fragment, so this works with no signal and
 * nothing is uploaded anywhere.
 */
export function SendRound({ round, course, leaguePreset, onClose }: Props) {
  const state = useShareLink(round, course, leaguePreset);
  const [copied, setCopied] = useState(false);
  const live = !!round && round.status !== 'finished';
  const noun = leaguePreset ? 'league setup' : course ? 'course' : 'round';
  const title = leaguePreset
    ? `Share ${leaguePreset.name}`
    : course
      ? 'Send this course'
      : 'Hand over scoring';

  const send = async (url: string) => {
    const wasCopied = await sendLink(url);
    setCopied(wasCopied);
    if (wasCopied) setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Sheet title={title} onClose={onClose}>
      {state.kind === 'working' && <p className="send-note">Building the link…</p>}

      {state.kind === 'failed' && (
        <p className="send-note">
          This {noun} can’t be sent as a link. Use Backup in Settings to move it instead.
        </p>
      )}
      {state.kind === 'unsupported' && (
        <p className="send-note">
          This browser can’t make Trunk links — update it (Safari 16.4 or later) or use
          Backup in Settings to move the {noun} instead.
        </p>
      )}

      {state.kind === 'ready' && (
        <>
          {!state.tooBig && <ShareQr path={state.path} side={state.side} />}

          <p className="send-note">
            {state.tooBig
              ? `This ${noun} is too big for a QR code, but the link still carries it.`
              : leaguePreset
                ? 'Point their camera at this, or print it on a pro-shop flyer. They get your league’s course and rules ready to play.'
                : course
                  ? 'Point their camera at this. They get the pars and stroke indexes you checked.'
                  : 'Point their camera at this. They can take over scoring from here.'}
          </p>

          <button className="btn-primary big" onClick={() => void send(state.url)}>
            {copied ? 'Copied to clipboard' : 'Send the link'}
          </button>

          <p className="send-note quiet">
            The whole {leaguePreset ? 'league setup' : course ? 'scorecard' : 'round'} is inside
            the link — nothing is uploaded, and it opens with no signal. The link is compressed,
            not encrypted: anyone who has it can read the{' '}
            {leaguePreset ? 'course and rules' : course ? 'card' : 'names, scores and stakes'}{' '}
            inside.
            {live &&
              ' Your copy stays as it is, so if you both keep scoring, Trunk will ask which card is the real one.'}
            {(course || leaguePreset) && ' They review it before saving anything.'}
          </p>
        </>
      )}
    </Sheet>
  );
}
