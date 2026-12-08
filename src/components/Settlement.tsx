import { useState } from 'react';
import type { Round } from '../types';
import {
  computeSettlement,
  formatMoney,
  formatSignedMoney,
  settlesUp,
  togglePaid,
  type Transaction,
} from '../games/settlement';
import { colorMap } from '../player';
import { CoinIcon } from '../icons';
import { PlayerAvatar } from './PlayerAvatar';
import { StakesEditor } from './StakesEditor';
import { PaymentList } from './PaymentList';

const tone = (n: number) => (n > 0 ? ' up' : n < 0 ? ' down' : '');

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
  const mode = round.options.stakeMode ?? 'cash';
  const [editing, setEditing] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);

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
          <CoinIcon size={16} />{' '}
          {mode === 'points' ? 'Points' : mode === 'drinks' ? 'Drinks' : 'Settlement'}
        </span>
        <span className="board-edits">
          {onEditHandicaps && (
            <button className="link-btn" onClick={onEditHandicaps}>
              Edit handicaps
            </button>
          )}
          {onChange && (
            <button className="link-btn" onClick={() => setEditing((e) => !e)}>
              {editing ? 'Done' : settlement.active ? 'Edit stakes' : 'Add stakes'}
            </button>
          )}
        </span>
      </div>

      {editing && onChange && (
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
        <div className="board-note">
          {mode === 'points'
            ? 'Set point values above to keep a tally.'
            : 'Set a stake above to tally who owes what.'}
        </div>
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
                  {p.net === 0
                    ? '—'
                    : mode === 'points'
                      ? formatSignedMoney(p.net, mode)
                      : formatMoney(p.net, mode)}
                </span>
              </li>
            ))}
          </ol>

          {settlement.perGame.length > 0 && (
            <div className="settlement-breakdown">
              <button
                type="button"
                className="breakdown-toggle"
                aria-expanded={showBreakdown}
                onClick={() => setShowBreakdown((b) => !b)}
              >
                <span>{showBreakdown ? 'Hide breakdown' : 'By game'}</span>
                <span aria-hidden="true">{showBreakdown ? '▾' : '▸'}</span>
              </button>
              {showBreakdown && (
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
              )}
            </div>
          )}

          {settlesUp(round) && (
            <PaymentList
              transactions={settlement.transactions}
              paid={round.paid}
              onTogglePaid={handleTogglePaid}
              label={round.course}
              stakeMode={mode}
              netByName={Object.fromEntries(
                round.players.map((p) => [p.name, settlement.totals[p.id] ?? 0])
              )}
            />
          )}
        </>
      )}
    </section>
  );
}
