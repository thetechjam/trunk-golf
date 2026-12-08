import { useEffect, useMemo, useRef, useState } from 'react';
import { gameMeta } from '../games';
import { formatMoney } from '../games/settlement';
import { hasParsedContent, parseQuickSetup, type ParsedRoundSetup } from '../setupParser';
import { useCovered } from '../cover';

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: { transcript: string } | undefined;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechCtor = new () => SpeechRecognitionLike;

function speechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface Props {
  onApply: (parsed: ParsedRoundSetup) => void;
  /** Async course lookup status after applying Quick Setup, if a course was named. */
  courseStatus?: string | null;
  onEdit?: () => void;
}

/**
 * Compact 1-line natural-language (and optional voice dictation) round builder
 * at the top of New Round. Parses players, course, holes, games, and stakes
 * locally with zero network calls and previews pills before applying.
 */
export function QuickSetupBar({ onApply, courseStatus, onEdit }: Props) {
  const [text, setText] = useState('');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const stoppingRef = useRef(false);

  const canVoice = useMemo(() => speechCtor() !== null, []);
  const parsed = useMemo(() => parseQuickSetup(text), [text]);
  const ready = hasParsedContent(parsed);

  // Clean up any active speech recognition session on unmount.
  useEffect(() => {
    return () => {
      const rec = recRef.current;
      recRef.current = null;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const previewChips = useMemo(() => {
    if (!ready) return [];
    const chips: string[] = [];
    if (parsed.players.length) {
      chips.push(
        parsed.players.length <= 3
          ? parsed.players.join(', ')
          : `${parsed.players.length} players`
      );
    }
    if (parsed.course) chips.push(parsed.course);
    if (parsed.holeCount) {
      chips.push(
        parsed.nine === 'back'
          ? 'Back 9'
          : parsed.nine === 'front'
            ? 'Front 9'
            : `${parsed.holeCount} holes`
      );
    }
    const mode = parsed.stakeMode ?? 'cash';
    for (const g of parsed.games) {
      const label = gameMeta(g).label;
      const stake = parsed.stakes[g];
      chips.push(stake ? `${formatMoney(stake, mode)} ${label}` : label);
    }
    if (!parsed.games.length && parsed.stakeMode) {
      chips.push(
        parsed.stakeMode === 'points'
          ? 'Points'
          : parsed.stakeMode === 'drinks'
            ? 'Drinks'
            : 'Cash'
      );
    }
    return chips;
  }, [parsed, ready]);

  const stopVoice = () => {
    const rec = recRef.current;
    stoppingRef.current = true;
    setListening(false);
    if (!rec) return;
    try {
      rec.stop();
    } catch {
      try {
        rec.abort();
      } catch {
        // ignore
      }
      recRef.current = null;
    }
  };

  // A link laid over New Round: what is said now is not for this bar, and
  // its stop button is out of reach under the link.
  const covered = useCovered();
  useEffect(() => {
    if (covered && recRef.current) stopVoice();
    // stopVoice reads only refs and a state setter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [covered]);

  const apply = () => {
    if (!ready) return;
    if (listening) stopVoice();
    const summary = previewChips.join(' · ');
    onApply(parsed);
    setText('');
    setStatusNote(`Filled: ${summary}`);
  };

  const toggleVoice = () => {
    if (listening || recRef.current) {
      stopVoice();
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = 'en-US';
      // Keep listening across natural pauses between names/games and stream
      // interim words live so stopping early never drops what was already said.
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      stoppingRef.current = false;

      rec.onresult = (e) => {
        const parts: string[] = [];
        for (let i = 0; i < e.results.length; i++) {
          const piece = e.results[i]?.[0]?.transcript?.trim();
          if (piece) parts.push(piece);
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          setText(combined);
          setStatusNote(null);
        }
      };

      rec.onerror = (e) => {
        const code = e?.error;
        recRef.current = null;
        setListening(false);
        if (stoppingRef.current || code === 'aborted') return;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setStatusNote('Microphone permission denied — type or use your keyboard mic.');
        } else if (code === 'no-speech') {
          setStatusNote('Didn’t catch that — tap the mic and try again.');
        } else {
          setStatusNote('Voice input unavailable right now — type or use your keyboard mic.');
        }
      };

      rec.onend = () => {
        recRef.current = null;
        stoppingRef.current = false;
        setListening(false);
      };

      recRef.current = rec;
      setStatusNote(null);
      setListening(true);
      rec.start();
    } catch {
      recRef.current = null;
      setListening(false);
      setStatusNote('Voice input couldn’t start — type or use your keyboard mic.');
    }
  };

  return (
    <div className="quick-setup">
      <div className="quick-setup-row">
        <input
          type="text"
          className="quick-setup-input"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (statusNote) setStatusNote(null);
            onEdit?.();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && ready) {
              e.preventDefault();
              apply();
            }
          }}
          placeholder={
            listening
              ? 'Listening… say players, course & games'
              : 'Quick fill: "Me, Alex, Ben at Pebble, $5 skins"'
          }
          aria-label="Quick round setup"
          autoComplete="off"
        />
        {canVoice && (
          <button
            type="button"
            className={`quick-setup-mic${listening ? ' listening' : ''}`}
            onClick={toggleVoice}
            aria-label={listening ? 'Stop voice setup' : 'Voice round setup'}
            aria-pressed={listening}
            title={listening ? 'Tap to stop listening' : 'Speak round setup'}
          >
            {listening ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="4" y="4" width="16" height="16" rx="3" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </svg>
            )}
          </button>
        )}
      </div>

      {listening && (
        <p className="quick-setup-listening" role="status">
          Listening… tap the square to stop
        </p>
      )}

      {ready && (
        <div className="quick-setup-preview">
          <div className="quick-setup-chips" aria-label="Detected setup">
            {previewChips.map((chip) => (
              <span key={chip} className="quick-setup-chip">
                {chip}
              </span>
            ))}
          </div>
          <button type="button" className="quick-setup-apply" onClick={apply}>
            Apply
          </button>
        </div>
      )}

      {!ready && !listening && (statusNote || courseStatus) && (
        <p className="quick-setup-note" role="status">
          {[statusNote, courseStatus].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}
