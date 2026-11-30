import { useMemo, useRef, useState } from 'react';
import { gameMeta } from '../games';
import { formatMoney } from '../games/settlement';
import { hasParsedContent, parseQuickSetup, type ParsedRoundSetup } from '../setupParser';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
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
}

/**
 * Compact 1-line natural-language (and optional voice dictation) round builder
 * at the top of New Round. Parses players, course, holes, games, and stakes
 * locally with zero network calls and previews pills before applying.
 */
export function QuickSetupBar({ onApply }: Props) {
  const [text, setText] = useState('');
  const [appliedNote, setAppliedNote] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  const canVoice = useMemo(() => speechCtor() !== null, []);
  const parsed = useMemo(() => parseQuickSetup(text), [text]);
  const ready = hasParsedContent(parsed);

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

  const apply = () => {
    if (!ready) return;
    const summary = previewChips.join(' · ');
    onApply(parsed);
    setText('');
    setAppliedNote(`Filled: ${summary}`);
  };

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setText(transcript);
          setAppliedNote(null);
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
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
            if (appliedNote) setAppliedNote(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && ready) {
              e.preventDefault();
              apply();
            }
          }}
          placeholder='Quick fill: "Me, Alex, Ben at Pebble, $5 skins"'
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
            title={listening ? 'Stop listening' : 'Speak round setup'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10a7 7 0 0 0 14 0" />
              <line x1="12" y1="19" x2="12" y2="22" />
            </svg>
          </button>
        )}
      </div>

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

      {!ready && appliedNote && (
        <p className="quick-setup-note" role="status">
          {appliedNote}
        </p>
      )}
    </div>
  );
}
