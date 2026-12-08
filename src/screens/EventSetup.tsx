import { useState, type FormEvent } from 'react';
import type { EventFormat, RoundEvent } from '../types';
import { StakeInput } from '../components/StakeInput';
import { payoutPlaces } from '../event';
import { parseEventCode } from '../eventSync';
import { MAX_EVENT_BUY_IN } from '../numberInput';

interface Props {
  /** Preserved draft when returning here from Step 2 (New Round or Scramble). */
  initial?: RoundEvent | null;
  onCancel: () => void;
  /** The event as named here; the round and its live rooms are made next. */
  onNext: (event: RoundEvent) => void;
  /** Opens an existing event's board from its code. */
  onOpenCode: (code: string) => void;
}

/**
 * Starting an event: a name, format (individual or scramble), and what the
 * whole field plays for.
 *
 * Deliberately short. The course, the players/teams and each group's own games
 * are New Round's or Scramble's job; this screen only asks what those screens
 * have no place for, then hands over. The other groups never see this screen —
 * they open the event's link and go straight to setup with the course filled in.
 */
export function EventSetup({ initial = null, onCancel, onNext, onOpenCode }: Props) {
  const [name, setName] = useState(() => initial?.name ?? '');
  const [format, setFormat] = useState<EventFormat>(() => initial?.format ?? 'individual');
  const [skins, setSkins] = useState<number | undefined>(() => initial?.pots.skins);
  const [low, setLow] = useState<number | undefined>(() => initial?.pots.low);
  const [net, setNet] = useState(() => Boolean(initial?.pots.net));
  const [createError, setCreateError] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');

  const scramble = format === 'scramble';
  const unit = scramble ? 'team' : 'player';
  const units = scramble ? 'teams' : 'players';

  const next = (e?: FormEvent) => {
    e?.preventDefault();
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) return setCreateError('Give the event a name.');
    onNext({
      name: clean.slice(0, 60),
      ...(scramble ? { format: 'scramble' } : {}),
      ...(scramble && initial?.minDrives ? { minDrives: initial.minDrives } : {}),
      pots: {
        ...(skins && skins > 0 ? { skins } : {}),
        ...(low && low > 0 ? { low } : {}),
        ...(!scramble && net ? { net: true } : {}),
      },
    });
  };

  const openCode = (e?: FormEvent) => {
    e?.preventDefault();
    const parsed = parseEventCode(code);
    if (!parsed) {
      return setCodeError('Enter a 6–12 character event code, or paste the invite link.');
    }
    onOpenCode(parsed);
  };

  return (
    <div className="screen setup event-setup">
      <header className="bar">
        <button className="btn-ghost icon back" onClick={onCancel} aria-label="Back">
          ‹
        </button>
        <h1 tabIndex={-1}>New Event</h1>
        <span className="bar-spacer" aria-hidden="true" />
      </header>

      <p className="hint-inline">
        {scramble
          ? 'A multi-group scramble or outing. Each team keeps its own card on its own phone, and everyone shares one leaderboard and one skins pot.'
          : 'A big game across several groups. Each group keeps its own card on its own phone, and everyone shares one leaderboard and one skins pot.'}
      </p>

      <form id="event-create-form" className="event-create-form" onSubmit={next} noValidate>
        <section className="card">
          <label className="field">
            <span>Event name</span>
            <input
              type="text"
              value={name}
              maxLength={60}
              placeholder={scramble ? 'Charity Scramble' : 'Saturday Game'}
              autoComplete="off"
              onChange={(e) => {
                setName(e.target.value);
                setCreateError('');
              }}
            />
          </label>
          <div className="event-format-field">
            <span className="event-format-label">Format</span>
            <div className="seg" role="group" aria-label="Event format">
              <button
                type="button"
                className={`seg-btn${!scramble ? ' active' : ''}`}
                aria-pressed={!scramble}
                onClick={() => setFormat('individual')}
              >
                Individual
              </button>
              <button
                type="button"
                className={`seg-btn${scramble ? ' active' : ''}`}
                aria-pressed={scramble}
                onClick={() => setFormat('scramble')}
              >
                Scramble
              </button>
            </div>
          </div>
        </section>

        <section className="card">
          <h2>The pots</h2>
          <p className="hint">
            A buy-in per {unit} (up to $1,000). Leave one at 0 to skip it. Trunk works out the
            payouts on the board; collecting the buy-ins is up to you.
          </p>
          <div className="stakes-editor">
            <label className="stake-row">
              <span className="stake-label">Skins across the field</span>
              <span className="stake-input">
                <span className="dollar" aria-hidden="true">$</span>
                <StakeInput
                  value={skins}
                  max={MAX_EVENT_BUY_IN}
                  onCommit={setSkins}
                  aria-label={`Skins buy-in per ${unit}`}
                />
              </span>
            </label>
            <label className="stake-row">
              <span className="stake-label">Low score</span>
              <span className="stake-input">
                <span className="dollar" aria-hidden="true">$</span>
                <StakeInput
                  value={low}
                  max={MAX_EVENT_BUY_IN}
                  onCommit={setLow}
                  aria-label={`Low score buy-in per ${unit}`}
                />
              </span>
            </label>
          </div>
          <p className="hint">
            Low score pays the winner with up to five {units}, the top two ({payoutPlaces(6).join('/')})
            from six, and the top three ({payoutPlaces(12).join('/')}) from twelve. Ties split.
          </p>
          {!scramble && (
            <label className="set-row">
              <span>
                <span className="set-label">Score net (using handicaps)</span>
                <span className="set-hint">Applies to the leaderboard and both pots using each group’s handicaps</span>
              </span>
              <input className="switch" type="checkbox" checked={net} onChange={(e) => setNet(e.target.checked)} />
            </label>
          )}
        </section>
      </form>

      <section className="card">
        <h2>Joining one?</h2>
        <p className="hint">Open the link the organizer sent, or paste the link or code here.</p>
        <form className="event-code-row" onSubmit={openCode} noValidate>
          <input
            type="text"
            value={code}
            placeholder="Code or invite link"
            aria-label="Event code"
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => {
              setCode(e.target.value);
              setCodeError('');
            }}
          />
          <button type="submit" className="btn-secondary">
            Open board
          </button>
        </form>
        {codeError && (
          <p className="error event-code-error" role="alert">
            {codeError}
          </p>
        )}
      </section>

      <div className="screen-foot">
        {createError && (
          <p className="error" role="alert">
            {createError}
          </p>
        )}
        <button type="submit" form="event-create-form" className="btn-primary big">
          {scramble ? 'Next: your team →' : 'Next: your group →'}
        </button>
      </div>
    </div>
  );
}
