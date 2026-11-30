import { useState } from 'react';
import type { RoundEvent } from '../types';
import { StakeInput } from '../components/StakeInput';
import { payoutPlaces } from '../event';

interface Props {
  onCancel: () => void;
  /** The event as named here; the round and its live rooms are made next. */
  onNext: (event: RoundEvent) => void;
  /** Opens an existing event's board from its code. */
  onOpenCode: (code: string) => void;
}

const CODE_RE = /^[A-Z0-9]{6,12}$/;

/**
 * Starting an event: a name and what the whole field plays for.
 *
 * Deliberately short. The course, the players and each group's own games are
 * New Round's job and it already does them; this screen only asks the two
 * things New Round has no place for, then hands over to it. The other groups
 * never see this screen — they open the event's link and go straight to New
 * Round with the course filled in.
 */
export function EventSetup({ onCancel, onNext, onOpenCode }: Props) {
  const [name, setName] = useState('');
  const [skins, setSkins] = useState<number | undefined>(undefined);
  const [low, setLow] = useState<number | undefined>(undefined);
  const [net, setNet] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');

  const next = () => {
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!clean) return setError('Give the event a name.');
    onNext({
      name: clean.slice(0, 60),
      pots: {
        ...(skins && skins > 0 ? { skins } : {}),
        ...(low && low > 0 ? { low } : {}),
        ...(net ? { net: true } : {}),
      },
    });
  };

  const openCode = () => {
    const clean = code.trim().toUpperCase();
    if (!CODE_RE.test(clean)) return setError('An event code is 8 letters and numbers.');
    onOpenCode(clean);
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
        A big game across several groups. Each group keeps its own card on its own phone, and
        everyone shares one leaderboard and one skins pot.
      </p>

      <section className="card">
        <label className="field">
          <span>Event name</span>
          <input
            type="text"
            value={name}
            maxLength={60}
            placeholder="Saturday Game"
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
          />
        </label>
      </section>

      <section className="card">
        <h2>The pots</h2>
        <p className="hint">
          A buy-in per player. Leave one at 0 to skip it. Trunk works out the payouts on the
          board; collecting the buy-ins is up to you.
        </p>
        <div className="stakes-editor">
        <label className="stake-row">
          <span className="stake-label">Skins across the field</span>
          <span className="stake-input">
            <span className="dollar" aria-hidden="true">$</span>
            <StakeInput value={skins} onCommit={setSkins} aria-label="Skins buy-in per player" />
          </span>
        </label>
        <label className="stake-row">
          <span className="stake-label">Low score</span>
          <span className="stake-input">
            <span className="dollar" aria-hidden="true">$</span>
            <StakeInput value={low} onCommit={setLow} aria-label="Low score buy-in per player" />
          </span>
        </label>
        </div>
        <p className="hint">
          Low score pays the winner with up to five players, the top two ({payoutPlaces(6).join('/')})
          from six, and the top three ({payoutPlaces(12).join('/')}) from twelve. Ties split.
        </p>
        <label className="set-row">
          <span>
            <span className="set-label">Score the pots net</span>
            <span className="set-hint">Uses the handicaps each group enters</span>
          </span>
          <input className="switch" type="checkbox" checked={net} onChange={(e) => setNet(e.target.checked)} />
        </label>
      </section>

      <section className="card">
        <h2>Joining one?</h2>
        <p className="hint">Open the link the organizer sent, or type the event code.</p>
        <div className="event-code-row">
          <input
            type="text"
            value={code}
            maxLength={12}
            placeholder="Event code"
            aria-label="Event code"
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => {
              setCode(e.target.value);
              setError('');
            }}
          />
          <button type="button" className="btn-secondary" onClick={openCode}>
            Open board
          </button>
        </div>
      </section>

      <div className="screen-foot">
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn-primary big" onClick={next}>
          Next: your group →
        </button>
      </div>
    </div>
  );
}
