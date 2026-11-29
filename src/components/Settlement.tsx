import { useState } from 'react';
import type { Round } from '../types';
import { computeSettlement, formatMoney, togglePaid, type Transaction } from '../games/settlement';
import { colorMap } from '../player';
import { CoinIcon } from '../icons';
import { PlayerAvatar } from './PlayerAvatar';
import { StakesEditor } from './StakesEditor';
import { PaymentList } from './PaymentList';

interface Props {
  round: Round;
  onChange?: (round: Round) => void;
  /**
   * Opens the handicap editor. It lives here rather than at the foot of the
   * screen because it is the same kind of act as editing the stakes — fixing a
   * number that decides the money — and the two belong within reach of each
   * other and of the figures they change.
   */
  onEditHandicaps?: () => void;
}

export function Settlement({ round, onChange, onEditHandicaps }: Props) {
  const settlement = computeSettlement(round);
  const [editing, setEditing] = useState(!settlement.active);

  const colors = colorMap(round);
  const netSorted = round.players
    .map((p) => ({ name: p.name, id: p.id, net: settlement.totals[p.id] ?? 0 }))
    .sort((a, b) => b.net - a.net);

  const handleTogglePaid = onChange
    ? (tx: Transaction) => {
        const nextPaid = togglePaid(round.paid, tx);
        const { paid: _old, ...rest } = round;
        onChange(nextPaid ? { ...rest, paid: nextPaid } : rest);
      }
    : undefined;

  return (
    <section className="board settlement">
      <div className="board-head">
        <span className="board-title">
          <CoinIcon size={16} /> Settlement
        </span>
        <span className="board-edits">
          {onEditHandicaps && (
            <button className="link-btn" onClick={onEditHandicaps}>
              Edit handicaps
            </button>
          )}
          {onChange && (
            <button className="link-btn" onClick={() => setEditing((e) => !e)}>
              {editing ? 'Done' : 'Edit stakes'}
            </button>
          )}
        </span>
      </div>

      {editing && onChange && (
        <StakesEditor
          round={round}
          games={round.games}
          stakes={round.options.stakes ?? {}}
          onChange={(stakes) => onChange({ ...round, options: { ...round.options, stakes } })}
        />
      )}

      {!settlement.active ? (
        <div className="board-note">Set a stake above to tally who owes what.</div>
      ) : (
        <>
          <ol className="board-list net-list">
            {netSorted.map((p) => (
              <li key={p.id} className="net-row">
                <PlayerAvatar name={p.name} color={colors[p.id]} size={22} />
                <span className="net-name">{p.name}</span>
                <span
                  className={`net-amount ${p.net > 0 ? 'up' : p.net < 0 ? 'down' : ''}`}
                >
                  {p.net === 0 ? '—' : formatMoney(p.net)}
                </span>
              </li>
            ))}
          </ol>

          <PaymentList
            transactions={settlement.transactions}
            paid={round.paid}
            onTogglePaid={handleTogglePaid}
            label={round.course}
          />
        </>
      )}
    </section>
  );
}
