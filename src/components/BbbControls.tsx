import { useState } from 'react';
import type { Round, Hole, BbbClaims } from '../types';
import { BBB, bbbOnHole, setBbb } from '../games/bbb';
import { PlayerAvatar } from './PlayerAvatar';
import { TrophyIcon } from '../icons';
import { colorMap } from '../player';

interface Props {
  round: Round;
  hole: Hole;
  onChange: (bbb: BbbClaims) => void;
}

/**
 * Collapsible Hole-tab panel for Bingo Bango Bongo.
 * Collapsed: shows who took Bingo / Bango / Bongo on this hole in one line.
 * Expanded: three clean rows (Bingo, Bango, Bongo) with 1-tap player chips.
 */
export function BbbControls({ round, hole, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const colors = colorMap(round);

  if (round.players.length < 2) return null;

  const winners = bbbOnHole(round, hole.number);
  const nameOf = (id?: string) => round.players.find((p) => p.id === id)?.name ?? '';

  const parts = BBB.flatMap((b) => {
    const id = winners[b.id];
    return id ? [`${b.label}: ${nameOf(id)}`] : [];
  });

  if (!open) {
    return (
      <button
        type="button"
        className="bbb collapsed"
        onClick={() => setOpen(true)}
        aria-expanded={false}
      >
        <TrophyIcon size={14} />
        <span className="collapsed-text">{parts.join(' · ') || 'Bingo · Bango · Bongo'}</span>
        <span className="collapsed-hint">{parts.length ? `${parts.length}/3` : 'Tap pts'}</span>
      </button>
    );
  }

  return (
    <div className="bbb">
      <div className="junk-head">
        <TrophyIcon size={16} /> Bingo Bango Bongo · Hole {hole.number}
        <button type="button" className="junk-done" onClick={() => setOpen(false)}>
          Done
        </button>
      </div>

      <div className="bbb-rows">
        {BBB.map((b) => {
          const holder = winners[b.id];
          return (
            <div key={b.id} className="bbb-row" role="group" aria-label={`${b.label}: ${b.blurb}`}>
              <div className="bbb-row-label">
                <strong>{b.label}</strong>
                <span>{b.blurb}</span>
              </div>
              <div className="bbb-row-players">
                {round.players.map((p) => {
                  const active = holder === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`junk-chip bbb-chip${active ? ' active' : ''}`}
                      aria-pressed={active}
                      onClick={() => onChange(setBbb(round, hole.number, b.id, p.id))}
                    >
                      <PlayerAvatar name={p.name} color={colors[p.id]} size={18} />
                      {p.name}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
