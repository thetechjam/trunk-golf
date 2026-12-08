import { useState } from 'react';
import type { Round } from '../types';
import { computeSettlement, formatMoney, formatSignedMoney } from '../games/settlement';
import { colorMap } from '../player';
import { PlayerAvatar } from './PlayerAvatar';
import { StakesEditor } from './StakesEditor';
import { CoinIcon } from '../icons';

interface Props {
  round: Round;
  onChange: (round: Round) => void;
  onEditHandicaps?: () => void;
}

const tone = (n: number) => (n > 0 ? ' up' : n < 0 ? ' down' : '');

/** Live money for the Board tab: net per player, then the per-game breakdown. */
export function MoneyBoard({ round, onChange, onEditHandicaps }: Props) {
  const settlement = computeSettlement(round);
  const mode = round.options.stakeMode ?? 'cash';
  const [editing, setEditing] = useState(false);
  const colors = colorMap(round);

  const netSorted = round.players
    .map((p) => ({ id: p.id, name: p.name, net: settlement.totals[p.id] ?? 0 }))
    .sort((a, b) => b.net - a.net);

  return (
    <section className="board money-board" id="board-money">
      <div className="board-head">
        <span className="board-title">
          <CoinIcon size={16} /> {mode === 'cash' ? 'Money' : mode === 'points' ? 'Points' : 'Drinks'}
        </span>
        <span className="board-edits">
          {onEditHandicaps && (
            <button className="link-btn" onClick={onEditHandicaps}>
              Edit handicaps
            </button>
          )}
          <button className="link-btn" onClick={() => setEditing((e) => !e)}>
            {editing ? 'Done' : settlement.active ? 'Edit stakes' : 'Add stakes'}
          </button>
        </span>
      </div>

      {editing && (
        <StakesEditor
          round={round}
          games={round.games}
          stakes={round.options.stakes ?? {}}
          stakeMode={mode}
          onStakeMode={(stakeMode) => onChange({ ...round, options: { ...round.options, stakeMode } })}
          onChange={(stakes) => onChange({ ...round, options: { ...round.options, stakes } })}
        />
      )}

      {!settlement.active ? (
        <div className="board-note">No stakes on this round. Set a stake above to keep a tally.</div>
      ) : (
        <>
          <ol className="board-list net-list">
            {netSorted.map((p) => (
              <li key={p.id} className="net-row">
                <PlayerAvatar name={p.name} color={colors[p.id]} size={22} />
                <span className="net-name">{p.name}</span>
                <span className={`net-amount${tone(p.net)}`}>
                  {p.net === 0 ? '—' : formatSignedMoney(p.net, mode)}
                </span>
              </li>
            ))}
          </ol>

          <div className="pergame-list">
            {settlement.perGame.map((g) => (
              <div key={g.gameType} className="pergame">
                <div className="pergame-head">
                  <span className="pergame-label">{g.label}</span>
                  <span className="pergame-stake">
                    {formatMoney(g.stake, mode)} per {g.unit}
                  </span>
                </div>
                <div className="pergame-nets">
                  {round.players.map((p) => {
                    const n = g.net[p.id] ?? 0;
                    return (
                      <span key={p.id} className={`pg-net${tone(n)}`}>
                        <span className="pg-name">{p.name}</span>
                        {n === 0 ? '—' : formatSignedMoney(n, mode)}
                      </span>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
