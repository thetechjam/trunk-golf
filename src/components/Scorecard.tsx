import { Fragment, useState } from 'react';
import type { Round } from '../types';
import { buildScorecard, formatToPar } from '../scorecardModel';
import { leagueMaxScoreFor, pickedUp } from '../games/league';
import { isScramble } from '../games/scramble';
import { playerColor } from '../player';
import { formatHandicap } from '../games/handicap';
import { PlayerAvatar } from './PlayerAvatar';
import { ScoreEditSheet } from './ScoreEditSheet';

interface Props {
  round: Round;
  currentHole?: number;
  onJumpToHole?: (index: number) => void;
  onScore?: (holeNumber: number, playerId: string, value: number | null) => void;
  /** League only: toggle a pick-up (X) on this hole for this player. */
  onPickup?: (holeNumber: number, playerId: string) => void;
}

/**
 * Full-round grid: holes across, players down. With `onScore`, tapping a cell
 * opens a sheet with the Hole tab's score chips to fix that one score.
 */
export function Scorecard({ round, currentHole, onJumpToHole, onScore, onPickup }: Props) {
  const model = buildScorecard(round);
  const scramble = isScramble(round);
  const [editing, setEditing] = useState<{ playerId: string; holeNumber: number } | null>(null);

  /**
   * Which holes the grid draws. An eighteen-hole card at phone width showed
   * holes 1–5 and a sideways scroll; one nine at a time fits, and the Out/In
   * column after it still totals the nine. Opens on the nine being played, or
   * on the whole card once the round is over and it is being read, not kept.
   */
  const splits = model.nines.length === 2;
  const [view, setView] = useState<'front' | 'back' | 'all'>(() =>
    !splits || round.status === 'finished'
      ? 'all'
      : (currentHole ?? 1) > model.holes.length / 2
        ? 'back'
        : 'front'
  );
  const half = model.nines[0]?.afterIndex ?? model.holes.length - 1;
  const shown = (i: number) =>
    !splits || view === 'all' || (view === 'front' ? i <= half : i > half);

  /**
   * Nine holes or fewer on screen. A nine still scrolled sideways at phone
   * width — the name column alone took half the card — so a nine trades the
   * written name for the player's badge and folds +/− under Tot, and the nine
   * fits without a swipe. All 18 keeps the full layout; it scrolls anyway.
   */
  const compact = model.holes.filter((_, i) => shown(i)).length <= 9;

  /** The subtotal column that follows hole-column `i`, if any. */
  const nineAfter = (i: number) => model.nines.find((n) => n.afterIndex === i);

  /**
   * The cell being fixed, looked up fresh from the model each render. Opening
   * one and closing it is not an entry: it used to be committed anyway, and on
   * a league card that turned a pick-up — stored as a 9 — into a real 9 that
   * could halve the hole. The sheet commits only on a tap that changes it.
   */
  const league = !!round.options.league;
  const editRow = editing && model.rows.find((r) => r.playerId === editing.playerId);
  const editCell = editRow && editRow.cells.find((c) => c.holeNumber === editing.holeNumber);
  const editHole = editCell && model.holes.find((h) => h.number === editCell.holeNumber);

  const holeLabel = (holeNumber: number, pressStart?: boolean) =>
    `Go to hole ${holeNumber}${pressStart ? ', press starts' : ''}`;

  return (
    <>
    {splits && (
      <div className="seg sc-view" role="group" aria-label="Holes shown">
        {(
          [
            ['front', 'Front 9'],
            ['back', 'Back 9'],
            ['all', 'All 18'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={`seg-btn${view === id ? ' active' : ''}`}
            aria-pressed={view === id}
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </div>
    )}
    {/* Placed near the top so players know cells can be tapped before scrolling. */}
    {onScore && <p className="sc-hint">Tap a score to edit</p>}
    <div className="card-scroll">
      <table className={`scorecard${compact ? ' compact' : ''}`}>
        <thead>
          <tr>
            <th className="sc-corner">Hole</th>
            {model.holes.map((h, i) => shown(i) && (
              <Fragment key={h.number}>
                <th
                  className={`sc-hole${h.number === currentHole ? ' current' : ''}${h.pressStart ? ' press-start' : ''}`}
                  aria-label={onJumpToHole ? holeLabel(h.number, h.pressStart) : undefined}
                >
                  {onJumpToHole ? (
                    <button
                      type="button"
                      className="sc-hole-btn"
                      aria-label={holeLabel(h.number, h.pressStart)}
                      onClick={() => onJumpToHole(i)}
                    >
                      {h.number}
                      {h.pressStart && (
                        <span className="sc-press" aria-hidden="true" title="Press starts here">
                          P
                        </span>
                      )}
                    </button>
                  ) : (
                    <>
                      {h.number}
                      {h.pressStart && (
                        <span className="sc-press" aria-hidden="true" title="Press starts here">
                          P
                        </span>
                      )}
                    </>
                  )}
                </th>
                {nineAfter(i) && <th className="sc-nine">{nineAfter(i)!.label}</th>}
              </Fragment>
            ))}
            <th className="sc-total">
              Tot
              {model.showNet && (
                <span className="sc-net" aria-hidden="true">
                  net
                </span>
              )}
            </th>
            {!compact && <th className="sc-total">+/−</th>}
          </tr>
          <tr className="sc-par-row">
            <th className="sc-corner">Par</th>
            {model.holes.map((h, i) => shown(i) && (
              <Fragment key={h.number}>
                <td>{h.par}</td>
                {nineAfter(i) && <td className="sc-nine">{nineAfter(i)!.par}</td>}
              </Fragment>
            ))}
            <td className="sc-total">{model.parTotal}</td>
            {!compact && <td className="sc-total" />}
          </tr>
          {/* Stroke index is a fact about the course, so it shows in gross play too. */}
          <tr className="sc-si-row">
            <th className="sc-corner" title="Stroke index — hole difficulty rank">
              {compact ? (
                <>
                  <span aria-hidden="true">SI</span>
                  <span className="sr-only">Stroke Index</span>
                </>
              ) : (
                'Stroke Index'
              )}
            </th>
            {model.holes.map((h, i) => shown(i) && (
              <Fragment key={h.number}>
                <td>{h.strokeIndex}</td>
                {/* A stroke index is a rank, so it has no subtotal to show. */}
                {nineAfter(i) && <td className="sc-nine" />}
              </Fragment>
            ))}
            <td className="sc-total" />
            {!compact && <td className="sc-total" />}
          </tr>
        </thead>
        <tbody>
          {model.rows.map((row, rowIndex) => (
            <tr key={row.playerId}>
              <th className="sc-name">
                {compact ? (
                  <>
                    <PlayerAvatar name={row.name} color={playerColor(rowIndex)} size={26} />
                    <span className="sr-only">{row.name}</span>
                  </>
                ) : (
                  <span className="sc-name-text">{row.name}</span>
                )}
                {model.showHandicap && (
                  <span className="sc-hcp" aria-label={`Handicap ${formatHandicap(row.handicap)}`}>
                    {formatHandicap(row.handicap)}
                  </span>
                )}
              </th>
              {row.cells.map((cell, cellIndex) => {
                if (!shown(cellIndex)) return null;
                const tone =
                  cell.score == null
                    ? ''
                    : cell.toPar < 0
                      ? ' under'
                      : cell.toPar > 0
                        ? ' over'
                        : ' even';
                const x = !scramble && pickedUp(round, cell.holeNumber, row.playerId);
                const nine = nineAfter(cellIndex);
                const nineTotal =
                  nine == null
                    ? null
                    : row.nineTotals[model.nines.indexOf(nine)];
                return (
                  <Fragment key={cell.holeNumber}>
                  <td
                    className={`sc-cell${tone}${cell.holeNumber === currentHole ? ' current' : ''}`}
                  >
                    {(() => {
                      const cellAriaLabel = `${row.name}, hole ${cell.holeNumber}${
                        x ? ', picked up' : cell.score != null ? `, ${cell.score}` : ', no score'
                      }${
                        cell.dots > 0
                          ? `, ${cell.dots} handicap stroke${cell.dots === 1 ? '' : 's'}`
                          : cell.dots < 0
                            ? `, gives back ${-cell.dots} stroke${cell.dots === -1 ? '' : 's'}`
                            : ''
                      }${
                        cell.chips.length > 0
                          ? `, gets a stroke in ${cell.chips.join(', ')}`
                          : ''
                      }${
                        cell.skinsWon
                          ? `, won ${cell.skinsWon} ${cell.skinsWon === 1 ? 'skin' : 'skins'}`
                          : ''
                      }`;
                      const cellContent = (
                        <>
                          {cell.skinsWon && (
                            <span className="sc-skin" aria-hidden="true">
                              ★{cell.skinsWon > 1 ? cell.skinsWon : ''}
                            </span>
                          )}
                          {x ? (
                            <span className="sc-x">X</span>
                          ) : (
                            cell.score != null && <span className={cell.markClass}>{cell.score}</span>
                          )}
                          {/* A plus player's stroke given back is a hollow dot. */}
                          {cell.dots !== 0 && (
                            <span className="sc-dots" aria-hidden="true">
                              {(cell.dots > 0 ? '•' : '◦').repeat(Math.abs(cell.dots))}
                            </span>
                          )}
                          {cell.chips.length > 0 && (
                            <span className="sc-chips" aria-hidden="true">
                              {cell.chips.map((k) => (
                                <span key={k} className="sc-chip">
                                  {k}
                                </span>
                              ))}
                            </span>
                          )}
                        </>
                      );
                      return onScore ? (
                        <button
                          type="button"
                          className="sc-cell-btn"
                          onClick={() =>
                            setEditing({ playerId: row.playerId, holeNumber: cell.holeNumber })
                          }
                          aria-label={cellAriaLabel}
                        >
                          {cellContent}
                        </button>
                      ) : (
                        <span
                          className="sc-cell-btn"
                          style={{ display: 'block', cursor: 'default' }}
                        >
                          <span className="sr-only">{cellAriaLabel}</span>
                          <span aria-hidden="true">{cellContent}</span>
                        </span>
                      );
                    })()}
                  </td>
                  {nine && (
                    <td className="sc-nine">{nineTotal ?? ''}</td>
                  )}
                  </Fragment>
                );
              })}
              {compact ? (
                <td className="sc-total">
                  {row.gross ?? ''}
                  {row.toPar != null && (
                    <span className="sc-topar">
                      <span className="sr-only">, </span>
                      {formatToPar(row.toPar)}
                      <span className="sr-only"> to par</span>
                    </span>
                  )}
                  {model.showNet && row.net != null && (
                    <span className="sc-net">
                      <span className="sr-only">, </span>
                      {row.net}
                      <span className="sr-only"> net</span>
                    </span>
                  )}
                </td>
              ) : (
                <>
                  <td className="sc-total">
                    {row.gross ?? ''}
                    {/* Under the gross rather than in a column of its own:
                        the two pinned columns are laid out as a pair, and
                        the dots on the card are what this is the sum of. */}
                    {model.showNet && row.net != null && (
                      <span className="sc-net">
                        <span className="sr-only">, </span>
                        {row.net}
                        <span className="sr-only"> net</span>
                      </span>
                    )}
                  </td>
                  <td className="sc-total">{row.toPar == null ? '' : formatToPar(row.toPar)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {model.junk.length > 0 && (
      <section className="sc-junk">
        <h2>Junk</h2>
        <ul>
          {model.junk.map((entry) => (
            <li key={entry.playerId}>
              <span className="sc-junk-who">{entry.name}</span>
              <span className="sc-junk-what">{entry.detail}</span>
            </li>
          ))}
        </ul>
      </section>
    )}
    {/* The circle/square convention and the gold stroke dot were drawn all
        over this grid and explained nowhere — the aria-labels carried the
        meaning for screen-reader users while sighted users had to guess. */}
    <ul className="sc-legend">
      <li>
        <span className="mark mark-circle" aria-hidden="true" />
        Under par
      </li>
      <li>
        <span className="mark mark-square" aria-hidden="true" />
        Over par
      </li>
      <li>
        <span className="mark mark-square mark-double" aria-hidden="true" />
        By two or more
      </li>
      {model.showHandicap && (
        <li>
          <span className="sc-legend-dot" aria-hidden="true">
            •
          </span>
          Handicap stroke
        </li>
      )}
      {model.hasSkinWins && (
        <li>
          <span className="sc-legend-skin" aria-hidden="true">
            ★
          </span>
          Skin won
        </li>
      )}
      {model.hasPresses && (
        <li>
          <span className="sc-legend-press" aria-hidden="true">
            P
          </span>
          Press starts
        </li>
      )}
    </ul>
    {onScore && editRow && editCell && editHole && (
      <ScoreEditSheet
        name={editRow.name}
        holeNumber={editCell.holeNumber}
        par={editHole.par}
        score={editCell.score}
        pickedUp={!scramble && pickedUp(round, editCell.holeNumber, editRow.playerId)}
        max={league ? leagueMaxScoreFor(round) : undefined}
        onScore={(v) => onScore(editCell.holeNumber, editRow.playerId, v)}
        onPickup={
          !scramble && onPickup
            ? () => onPickup(editCell.holeNumber, editRow.playerId)
            : undefined
        }
        onClose={() => setEditing(null)}
      />
    )}
    </>
  );
}
