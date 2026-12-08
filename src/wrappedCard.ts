import type { Wrapped } from './wrapped';
import { formatMoney } from './games/settlement';
import { formatToPar } from './stats';
import { count } from './plural';
import {
  BG,
  CREAM,
  MUTED,
  GOLD,
  BRIGHT,
  RED,
  HEADER_HEIGHT,
  disp,
  setLS,
  up,
  fit,
  dashedRule,
  loadDisplayFonts,
  drawHeader,
  finishCard,
} from './shareCanvas';

/** One superlative on the card: a title, who took it, and the number behind it. */
export interface WrappedRow {
  title: string;
  who: string;
  figure: string;
  tone: 'up' | 'down' | 'plain';
}

/**
 * The superlatives a year earned, in the order the card lists them. Shared
 * with the sheet, so the picture and the screen never disagree about what the
 * year was.
 */
export function wrappedRows(w: Wrapped): WrappedRow[] {
  const rows: WrappedRow[] = [];
  if (w.bank) {
    rows.push({ title: 'The Bank', who: w.bank.name, figure: `+${formatMoney(w.bank.value)}`, tone: 'up' });
  }
  if (w.atm) {
    rows.push({
      title: 'ATM of the Year',
      who: w.atm.name,
      figure: `−${formatMoney(Math.abs(w.atm.value))}`,
      tone: 'down',
    });
  }
  if (w.best) {
    rows.push({
      title: 'Round of the Year',
      who: w.best.course ? `${w.best.name} · ${w.best.course}` : w.best.name,
      figure: formatToPar(w.best.value),
      tone: 'plain',
    });
  }
  if (w.skins) {
    rows.push({ title: 'Skin Collector', who: w.skins.name, figure: count(w.skins.value, 'skin'), tone: 'plain' });
  }
  if (w.rivalry) {
    const r = w.rivalry;
    rows.push({
      title: 'The Rivalry',
      who: `${r.a} v ${r.b}`,
      figure: `${r.aWins}–${r.bWins}`,
      tone: 'plain',
    });
  }
  return rows;
}

/** The headline figures across the top of the card, biggest first. */
export function wrappedTotals(w: Wrapped): { n: string; label: string }[] {
  const out = [
    { n: String(w.rounds), label: w.rounds === 1 ? 'Round' : 'Rounds' },
    { n: String(w.holes), label: 'Holes' },
  ];
  if (w.moneyMoved > 0) out.push({ n: formatMoney(w.moneyMoved), label: 'Moved' });
  else if (w.birdies > 0) out.push({ n: String(w.birdies), label: w.birdies === 1 ? 'Birdie' : 'Birdies' });
  return out;
}

/**
 * Renders the year as a dark-felt PNG in the same hand as the scoreboard and
 * trip cards: wordmark, the year, three big totals, then the superlatives.
 */
export async function renderWrappedCard(w: Wrapped): Promise<Blob> {
  await loadDisplayFonts();

  const W = 1080;
  const PAD = 72;
  const MAXW = W - PAD * 2;
  const rows = wrappedRows(w);
  const height =
    PAD +
    36 +
    HEADER_HEIGHT +
    34 +
    176 +
    (rows.length > 0 ? rows.length * 150 : 90) +
    (10 + 56 + (PAD - 20));

  const work = document.createElement('canvas');
  work.width = W;
  work.height = height;
  const ctx = work.getContext('2d')!;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, height);

  const meta = [
    w.homeCourse ? `Home course: ${w.homeCourse.name}` : w.courses > 1 ? count(w.courses, 'course') : '',
    w.moneyMoved > 0 && w.birdies > 0 ? count(w.birdies, 'birdie') : '',
  ]
    .filter(Boolean)
    .join(' · ');

  let y = drawHeader({
    ctx,
    width: W,
    pad: PAD,
    title: `${w.year} Wrapped`,
    meta: meta || 'The year at the trunk',
    y: PAD + 36,
  });

  // Three totals side by side.
  const totals = wrappedTotals(w);
  const colW = MAXW / totals.length;
  y += 34;
  totals.forEach((t, i) => {
    const cx = PAD + colW * i + colW / 2;
    ctx.textAlign = 'center';
    ctx.font = disp(600, 92);
    ctx.fillStyle = CREAM;
    setLS(ctx, 1);
    ctx.fillText(fit(ctx, t.n, colW - 24), cx, y + 84);
    ctx.font = disp(500, 28);
    ctx.fillStyle = GOLD;
    setLS(ctx, 6);
    ctx.fillText(up(t.label), cx, y + 132);
    setLS(ctx, 0);
  });
  ctx.textAlign = 'left';
  y += 176;

  for (const row of rows) {
    dashedRule(ctx, y, PAD, W - PAD);
    y += 30;
    ctx.font = disp(500, 28);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText(up(row.title), PAD, y + 28);
    setLS(ctx, 0);

    ctx.font = disp(600, 52);
    ctx.textAlign = 'right';
    ctx.fillStyle = row.tone === 'up' ? BRIGHT : row.tone === 'down' ? RED : CREAM;
    const figure = up(row.figure);
    const figW = ctx.measureText(figure).width;
    ctx.fillText(figure, W - PAD, y + 88);

    ctx.textAlign = 'left';
    ctx.font = disp(500, 46);
    ctx.fillStyle = CREAM;
    setLS(ctx, 1.5);
    ctx.fillText(fit(ctx, up(row.who), MAXW - figW - 40), PAD, y + 88);
    setLS(ctx, 0);
    y += 120;
  }

  if (rows.length === 0) {
    ctx.font = disp(500, 34);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'center';
    setLS(ctx, 3);
    ctx.fillText('NOBODY PLAYED FOR ANYTHING. NEXT YEAR.', W / 2, y + 40);
    setLS(ctx, 0);
    ctx.textAlign = 'left';
    y += 90;
  }

  y += 10;
  dashedRule(ctx, y, PAD, W - PAD);
  y += 56;
  ctx.font = disp(500, 25);
  ctx.fillStyle = GOLD;
  setLS(ctx, 7);
  ctx.textAlign = 'center';
  ctx.fillText('SCORED WITH TRUNK · TRUNK.GOLF', W / 2, y);
  setLS(ctx, 0);
  y += PAD - 20;

  return finishCard(work, W, y);
}
