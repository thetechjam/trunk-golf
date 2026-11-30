import { useState } from 'react';
import type { Round } from '../types';
import { moneyTrajectory } from '../games/money';
import { formatMoney, formatSignedMoney } from '../games/settlement';
import { colorMap } from '../player';
import { ChartIcon } from '../icons';

interface Props {
  round: Round;
}

const W = 320;
const H = 152;
const PAD_L = 36;
const PAD_R = 12;
const PAD_T = 14;
const PAD_B = 24;

/**
 * Interactive hole-by-hole cumulative money chart on finished money rounds.
 * Shows how each player's net moved across the round and highlights the
 * biggest single-hole turning point.
 */
export function MoneySwingChart({ round }: Props) {
  const trajectory = moneyTrajectory(round);
  const { points, turningPoint, maxAbs } = trajectory;

  const defaultIndex = turningPoint
    ? Math.max(
        0,
        points.findIndex((pt) => pt.hole === turningPoint.hole)
      )
    : Math.max(0, points.length - 1);
  const [selectedIdx, setSelectedIdx] = useState<number>(defaultIndex);

  if (points.length < 2 || maxAbs <= 0) return null;

  const safeIdx = Math.min(selectedIdx, points.length - 1);
  const active = points[safeIdx];
  const colors = colorMap(round);
  const bound = Math.max(5, Math.ceil(maxAbs / 5) * 5);

  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const xOf = (idx: number) => PAD_L + (idx / (points.length - 1)) * plotW;
  const yOf = (val: number) => PAD_T + ((bound - val) / (bound * 2)) * plotH;
  const zeroY = yOf(0);

  const turningName = turningPoint
    ? (round.players.find((p) => p.id === turningPoint.playerId)?.name ?? '')
    : '';

  const tickIndices = Array.from(
    new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])
  );

  const mode = round.options.stakeMode ?? 'cash';

  return (
    <section className="board swing-chart" aria-label="Hole-by-hole swing">
      <div className="board-head">
        <span className="board-title">
          <ChartIcon size={16} />{' '}
          {mode === 'cash' ? 'Money Swing' : mode === 'points' ? 'Points Swing' : 'Tab Swing'}
        </span>
        <span className="swing-hole-pill">Hole {active.hole}</span>
      </div>

      {turningPoint && turningName && (
        <p className="swing-turning">
          Turning point: <strong>{turningName}</strong> +{formatMoney(turningPoint.delta, mode)} on hole{' '}
          {turningPoint.hole}
        </p>
      )}

      <div className="swing-svg-wrap">
        <svg
          className="swing-svg"
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Cumulative net across ${points.length} holes`}
        >
          <line
            x1={PAD_L}
            y1={zeroY}
            x2={W - PAD_R}
            y2={zeroY}
            className="swing-zero"
            strokeDasharray="4 4"
          />
          <text x={PAD_L - 6} y={yOf(bound) + 3} textAnchor="end" className="swing-axis">
            +{formatMoney(bound, mode)}
          </text>
          <text x={PAD_L - 6} y={zeroY + 3} textAnchor="end" className="swing-axis">
            {mode === 'cash' ? '$0' : '0'}
          </text>
          <text x={PAD_L - 6} y={yOf(-bound) + 3} textAnchor="end" className="swing-axis">
            −{formatMoney(bound, mode)}
          </text>

          <line
            x1={xOf(safeIdx)}
            y1={PAD_T}
            x2={xOf(safeIdx)}
            y2={H - PAD_B}
            className="swing-cursor"
            strokeDasharray="2 3"
          />

          {round.players.map((p) => {
            const pts = points
              .map((pt, i) => `${xOf(i).toFixed(1)},${yOf(pt.totals[p.id] ?? 0).toFixed(1)}`)
              .join(' ');
            const curVal = active.totals[p.id] ?? 0;
            return (
              <g key={p.id}>
                <polyline
                  fill="none"
                  stroke={colors[p.id]}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pts}
                />
                <circle
                  cx={xOf(safeIdx)}
                  cy={yOf(curVal)}
                  r={4.2}
                  fill={colors[p.id]}
                  className="swing-dot"
                />
              </g>
            );
          })}

          {tickIndices.map((idx) => (
            <text
              key={points[idx].hole}
              x={xOf(idx)}
              y={H - 6}
              textAnchor="middle"
              className="swing-axis"
            >
              H{points[idx].hole}
            </text>
          ))}
        </svg>
      </div>

      <div className="swing-scrub">
        <label className="sr-only" htmlFor="money-swing-hole">
          Inspect hole
        </label>
        <input
          id="money-swing-hole"
          className="swing-range"
          type="range"
          min={0}
          max={points.length - 1}
          value={safeIdx}
          onChange={(e) => setSelectedIdx(Number(e.target.value))}
          aria-label="Inspect hole money swing"
          aria-valuetext={`Hole ${active.hole}`}
        />
      </div>

      <div className="swing-legend">
        {round.players.map((p) => {
          const val = active.totals[p.id] ?? 0;
          const delta = active.deltas[p.id] ?? 0;
          return (
            <div key={p.id} className="swing-legend-item">
              <span className="swing-legend-name">
                <span
                  className="swing-swatch"
                  style={{ background: colors[p.id] }}
                  aria-hidden="true"
                />
                {p.name}
              </span>
              <span
                className={`swing-legend-val${val > 0 ? ' up' : val < 0 ? ' down' : ''}`}
              >
                {val === 0 ? (mode === 'cash' ? '$0' : '0') : formatSignedMoney(val, mode)}
                {delta !== 0 && (
                  <span className="swing-legend-delta">
                    {' '}
                    ({formatSignedMoney(delta, mode)})
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
