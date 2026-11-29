import { useState } from 'react';
import type { MoneyPoint, PlayerStats, RoundPoint } from '../stats';
import { formatToPar } from '../stats';
import { formatSignedMoney } from '../games/settlement';
import { formatRoundDate } from '../roundDate';

/**
 * Scoring mix as one bar, eagles to worse, each part as wide as its count.
 *
 * Colour runs out from par in both directions — greens under, reds over, a
 * grey at the middle — so the bar reads as "which side of par" before it reads
 * as five things. It carries no numbers: the chips under it do, and each chip
 * wears its segment's swatch, so nothing here is colour alone.
 */
export function MixBar({ tally }: { tally: PlayerStats['tally'] }) {
  const parts: [keyof PlayerStats['tally'], number][] = [
    ['eagles', tally.eagles],
    ['birdies', tally.birdies],
    ['pars', tally.pars],
    ['bogeys', tally.bogeys],
    ['others', tally.others],
  ];
  const shown = parts.filter(([, n]) => n > 0);
  if (shown.length < 2) return null;
  return (
    <div className="mix-bar" aria-hidden="true">
      {shown.map(([k, n]) => (
        <span key={k} className={`mix-seg mix-${k}`} style={{ flexGrow: n }} />
      ))}
    </div>
  );
}

const W = 300;
const H = 72;
const PAD = 8;

/** A round's score scaled to 18 holes, so a nine sits on the same axis. */
const per18 = (p: RoundPoint) => (p.toPar / p.holes) * 18;

/**
 * Score against par, one point per fully scored round, oldest on the left.
 *
 * Up is more strokes, as on a card. Tapping (or arrowing along) picks a round
 * and the line under the chart names it — the phone has no hover, so the
 * caption is the tooltip. It opens on the latest round, the one people look
 * for first.
 */
export function TrendLine({
  points,
  moneyPoints = [],
  color,
}: {
  points: RoundPoint[];
  moneyPoints?: MoneyPoint[];
  color: string;
}) {
  const hasScore = points.length >= 3;
  const hasMoney = moneyPoints.length >= 2;
  const [mode, setMode] = useState<'score' | 'money'>('score');
  const [scoreSel, setScoreSel] = useState(points.length - 1);
  const [moneySel, setMoneySel] = useState(moneyPoints.length - 1);

  if (!hasScore && !hasMoney) return null;

  const activeMode: 'score' | 'money' =
    mode === 'money' && hasMoney ? 'money' : hasScore ? 'score' : 'money';

  const modeSwitch =
    hasScore && hasMoney ? (
      <div className="trend-modes" role="group" aria-label="Trend view">
        <button
          type="button"
          className={`trend-mode${activeMode === 'score' ? ' active' : ''}`}
          aria-pressed={activeMode === 'score'}
          onClick={() => setMode('score')}
        >
          Score
        </button>
        <button
          type="button"
          className={`trend-mode${activeMode === 'money' ? ' active' : ''}`}
          aria-pressed={activeMode === 'money'}
          onClick={() => setMode('money')}
        >
          Money
        </button>
      </div>
    ) : null;

  if (activeMode === 'money') {
    const i = Math.min(moneySel, moneyPoints.length - 1);
    const ys = moneyPoints.map((p) => p.cumulative);
    const lo = Math.min(...ys, 0);
    const hi = Math.max(...ys, 0);
    const span = Math.max(hi - lo, 2);
    const padSpan = span * 0.12;
    const minY = lo - padSpan;
    const maxY = hi + padSpan;
    const x = (k: number) => PAD + (k * (W - 2 * PAD)) / (moneyPoints.length - 1);
    // Up is winning money, down is losing money.
    const y = (v: number) => PAD + ((maxY - v) / (maxY - minY)) * (H - 2 * PAD);
    const path = ys.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const step = (W - 2 * PAD) / (moneyPoints.length - 1);
    const cur = moneyPoints[i];
    const peak = Math.max(...ys);
    const trough = Math.min(...ys);

    return (
      <div className="trend">
        <div className="trend-head">
          <span className="stat-cap">Cumulative money</span>
          {modeSwitch}
          <span className="stat-cap">
            {peak === 0 && trough === 0
              ? 'Break even'
              : `${formatSignedMoney(peak)} high · ${formatSignedMoney(trough)} low`}
          </span>
        </div>
        <div
          className="trend-plot"
          tabIndex={0}
          role="group"
          aria-label={`Cumulative money over ${moneyPoints.length} rounds. Arrow keys pick a round.`}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setMoneySel(Math.max(0, i - 1));
            else if (e.key === 'ArrowRight') setMoneySel(Math.min(moneyPoints.length - 1, i + 1));
            else return;
            e.preventDefault();
          }}
        >
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            <line className="trend-avg" x1={PAD} x2={W - PAD} y1={y(0)} y2={y(0)} />
            <line className="trend-guide" x1={x(i)} x2={x(i)} y1={0} y2={H} />
            <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
            {moneyPoints.length <= 20 &&
              ys.map((v, k) => <circle key={k} cx={x(k)} cy={y(v)} r={2} fill={color} />)}
            <circle className="trend-dot" cx={x(i)} cy={y(ys[i])} r={5} fill={color} />
            {moneyPoints.map((_, k) => (
              <rect
                key={k}
                className="trend-hit"
                x={x(k) - step / 2}
                y={0}
                width={step}
                height={H}
                onClick={() => setMoneySel(k)}
              />
            ))}
          </svg>
        </div>
        <p className="trend-caption" aria-live="polite">
          <strong>{cur.cumulative === 0 ? 'Even' : formatSignedMoney(cur.cumulative)}</strong> total
          {' '}({cur.delta === 0 ? 'even' : formatSignedMoney(cur.delta)}
          {cur.course ? ` at ${cur.course}` : ''} · {formatRoundDate(cur.date)})
        </p>
      </div>
    );
  }

  const i = Math.min(scoreSel, points.length - 1);

  const ys = points.map(per18);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);

  // The same number every time is a fact, not a trend: a flat line under a
  // "+18 best · +18 worst" heading took a chart's room to say one thing.
  if (hi - lo < 0.5) {
    return (
      <div className="trend">
        <div className="trend-head">
          <span className="stat-cap">Vs par by round{points.some((q) => q.holes !== 18) ? ' · per 18' : ''}</span>
          {modeSwitch}
        </div>
        <p className="trend-caption">
          <strong>{formatToPar(lo)}</strong> in each of {points.length} rounds
        </p>
      </div>
    );
  }

  // At least four strokes of height, so 81-82-81 reads as steady rather than
  // as a line swinging from the top edge to the bottom.
  const mid = (hi + lo) / 2;
  const span = Math.max(hi - lo, 4);
  const top = mid - span / 2;
  const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
  const x = (k: number) => PAD + (k * (W - 2 * PAD)) / (points.length - 1);
  const y = (v: number) => PAD + ((v - top) / span) * (H - 2 * PAD);
  const path = ys.map((v, k) => `${k ? 'L' : 'M'}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const mixed = points.some((p) => p.holes !== 18);
  const step = (W - 2 * PAD) / (points.length - 1);

  const p = points[i];
  const bestK = ys.indexOf(lo);

  return (
    <div className="trend">
      <div className="trend-head">
        <span className="stat-cap">Vs par by round{mixed ? ' · per 18' : ''}</span>
        {modeSwitch}
        <span className="stat-cap">
          {formatToPar(lo)} best · {formatToPar(hi)} worst
        </span>
      </div>
      <div
        className="trend-plot"
        tabIndex={0}
        role="group"
        aria-label={`Score against par over ${points.length} rounds. Arrow keys pick a round.`}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setScoreSel(Math.max(0, i - 1));
          else if (e.key === 'ArrowRight') setScoreSel(Math.min(points.length - 1, i + 1));
          else return;
          e.preventDefault();
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          {/* The player's average, so each round reads as a good or bad day
              for them rather than only as higher or lower than the last. */}
          <line className="trend-avg" x1={PAD} x2={W - PAD} y1={y(avg)} y2={y(avg)} />
          <line className="trend-guide" x1={x(i)} x2={x(i)} y1={0} y2={H} />
          <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          {/* A dot per round while there is room for one; past twenty they
              merge into the line and only add noise. */}
          {points.length <= 20 &&
            ys.map((v, k) => <circle key={k} cx={x(k)} cy={y(v)} r={2} fill={color} />)}
          <circle className="trend-best" cx={x(bestK)} cy={y(lo)} r={3} />
          <circle className="trend-dot" cx={x(i)} cy={y(ys[i])} r={5} fill={color} />
          {points.map((_, k) => (
            <rect
              key={k}
              className="trend-hit"
              x={x(k) - step / 2}
              y={0}
              width={step}
              height={H}
              onClick={() => setScoreSel(k)}
            />
          ))}
        </svg>
      </div>
      <p className="trend-caption" aria-live="polite">
        <strong>{formatToPar(p.toPar)}</strong>
        {p.holes !== 18 ? ` over ${p.holes}` : ''}
        {p.course ? ` at ${p.course}` : ''} · {formatRoundDate(p.date)}
      </p>
    </div>
  );
}
