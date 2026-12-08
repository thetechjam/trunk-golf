import type { Trip, TripLedger } from './trips';
import { formatMoney, isPaid } from './games/settlement';
import { formatRoundDateAbsolute } from './roundDate';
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
  mono,
  setLS,
  up,
  fit,
  dashedRule,
  loadDisplayFonts,
  drawHeader,
  finishCard,
} from './shareCanvas';

/**
 * Renders a multi-round trip's settle-up as a dark-felt clubhouse PNG matching
 * the single-round scoreboard image (`shareCard.ts`).
 *
 * Keeps the same top-down chat-preview priority: trip winner and net standings
 * first, then who pays whom (with ✓ PAID markers), then the rounds played.
 * Money is the cash rounds' alone; drinks owed get their own section, in
 * drinks, and a trip played only for drinks shows no dollars at all.
 */
export async function renderTripCard(
  trip: Trip,
  ledger: TripLedger,
  dateLabel: string
): Promise<Blob> {
  await loadDisplayFonts();

  const W = 1080;
  const PAD = 72;
  const MAXW = W - PAD * 2;
  const top = ledger.players[0];
  const hasWinner = Boolean(top && top.total > 0);
  const hasMoney = ledger.players.length > 0;
  const hasDrinks = ledger.drinks.players.length > 0;
  const height =
    PAD +
    36 +
    HEADER_HEIGHT +
    (hasWinner ? 126 : 0) +
    (hasMoney
      ? 62 +
        (ledger.transactions.length === 0 ? 70 : ledger.transactions.length * 66) +
        114 +
        ledger.players.length * 64
      : 0) +
    (hasDrinks
      ? (hasMoney ? 50 : 0) +
        62 +
        (ledger.drinks.transactions.length === 0 ? 70 : ledger.drinks.transactions.length * 66)
      : 0) +
    (trip.rounds.length > 0 ? 110 + trip.rounds.length * 54 : 0) +
    (30 + 56 + (PAD - 20));

  const work = document.createElement('canvas');
  work.width = W;
  work.height = height;
  const ctx = work.getContext('2d')!;

  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, height);

  const metaParts = [dateLabel, count(trip.rounds.length, 'round')];
  if (ledger.unfinished > 0) metaParts.push(`${ledger.unfinished} in play`);

  let y = drawHeader({
    ctx,
    width: W,
    pad: PAD,
    title: trip.name || 'Golf Trip',
    meta: metaParts.join(' · '),
    y: PAD + 36,
  });

  // Top winner highlight band when money moved.
  if (hasWinner) {
    const winners = ledger.players.filter((p) => p.total === top.total);
    const label =
      winners.length === 1
        ? `${winners[0].name} wins ${formatMoney(top.total)}`
        : `${winners.map((w) => w.name).join(' & ')} +${formatMoney(top.total).replace(/^\+/, '')}`;
    const rowTop = y;
    const rowH = 104;
    ctx.fillStyle = 'rgba(231, 181, 60, 0.13)';
    ctx.beginPath();
    ctx.roundRect(PAD - 20, rowTop, MAXW + 40, rowH, 14);
    ctx.fill();
    ctx.fillStyle = GOLD;
    ctx.fillRect(PAD - 20, rowTop + 14, 6, rowH - 28);
    const base = rowTop + rowH / 2 + 18;
    ctx.font = disp(500, 27);
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'right';
    setLS(ctx, 3);
    const sub = 'TRIP LEADER';
    const subW = ctx.measureText(sub).width;
    ctx.fillText(sub, W - PAD, base - 4);
    ctx.textAlign = 'left';
    ctx.font = disp(600, 50);
    ctx.fillStyle = GOLD;
    setLS(ctx, 2);
    ctx.fillText(fit(ctx, up(label), MAXW - subW - 48), PAD + 8, base);
    setLS(ctx, 0);
    y += rowH + 22;
  }

  // Settlement transfers right near the top for chat-preview legibility.
  // Only when cash rounds put money on the trip: a drinks-only, points-only
  // or unstaked trip is not "all square" in dollars, it has no dollars.
  // Drinks owed below the money: their own section, and the money's even
  // line must not call everyone even while drinks are still owed.
  if (hasMoney) {
    ctx.font = disp(500, 32);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText('SETTLEMENT', PAD, y + 30);
    setLS(ctx, 0);
    y += 62;

    if (ledger.transactions.length === 0) {
      ctx.font = disp(500, 36);
      ctx.fillStyle = BRIGHT;
      setLS(ctx, 4);
      ctx.textAlign = 'center';
      // With drinks still to come below, "everyone's even" would be untrue.
      ctx.fillText(
        hasDrinks ? 'MONEY ALL SQUARE' : 'ALL SQUARE — EVERYONE’S EVEN',
        W / 2,
        y + 36
      );
      ctx.textAlign = 'left';
      setLS(ctx, 0);
      y += 70;
    } else {
      for (const t of ledger.transactions) {
        const paid = isPaid(trip.paid, t);
        const base = y + 40;
        const rightText = paid ? `${formatMoney(t.amount)} ✓ PAID` : formatMoney(t.amount);
        ctx.font = mono(36);
        ctx.textAlign = 'right';
        const rightW = ctx.measureText(rightText).width;
        ctx.fillStyle = paid ? BRIGHT : GOLD;
        ctx.fillText(rightText, W - PAD, base);
        ctx.textAlign = 'left';
        ctx.font = disp(500, 38);
        ctx.fillStyle = paid ? MUTED : CREAM;
        setLS(ctx, 2);
        ctx.fillText(
          fit(ctx, up(`${t.from} pays ${t.to}`), MAXW - rightW - 36),
          PAD,
          base
        );
        setLS(ctx, 0);
        y += 66;
      }
    }
  }

  // Net standings across all trip rounds.
  if (ledger.players.length > 0) {
    y += 18;
    dashedRule(ctx, y, PAD, W - PAD);
    y += 32;
    ctx.font = disp(500, 32);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText('NET STANDINGS', PAD, y + 30);
    setLS(ctx, 0);
    y += 64;

    ledger.players.forEach((p, idx) => {
      const base = y + 40;
      ctx.font = disp(600, 32);
      ctx.fillStyle = idx === 0 && p.total > 0 ? GOLD : MUTED;
      ctx.fillText(`${idx + 1}`, PAD, base);

      const amtText = p.total === 0 ? 'EVEN' : formatMoney(p.total);
      ctx.font = mono(36);
      ctx.textAlign = 'right';
      const amtW = ctx.measureText(amtText).width;
      ctx.fillStyle = p.total > 0 ? BRIGHT : p.total < 0 ? RED : MUTED;
      ctx.fillText(amtText, W - PAD, base);

      ctx.textAlign = 'left';
      ctx.font = disp(500, 40);
      ctx.fillStyle = CREAM;
      setLS(ctx, 2);
      ctx.fillText(fit(ctx, up(p.name), MAXW - amtW - 100), PAD + 52, base);
      setLS(ctx, 0);
      y += 64;
    });
  }

  // Drinks owed, apart from the money and counted in drinks.
  if (hasDrinks) {
    if (hasMoney) {
      y += 18;
      dashedRule(ctx, y, PAD, W - PAD);
      y += 32;
    }
    ctx.font = disp(500, 32);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText('DRINKS OWED', PAD, y + 30);
    setLS(ctx, 0);
    y += 62;
    if (ledger.drinks.transactions.length === 0) {
      ctx.font = disp(500, 36);
      ctx.fillStyle = BRIGHT;
      setLS(ctx, 4);
      ctx.textAlign = 'center';
      ctx.fillText('DRINKS ALL SQUARE', W / 2, y + 36);
      ctx.textAlign = 'left';
      setLS(ctx, 0);
      y += 70;
    } else {
      for (const t of ledger.drinks.transactions) {
        const settled = isPaid(trip.paid, t, 'drinks');
        const base = y + 40;
        const amount = formatMoney(t.amount, 'drinks');
        const rightText = settled ? `${amount} ✓ SETTLED` : amount;
        ctx.font = mono(36);
        ctx.textAlign = 'right';
        const rightW = ctx.measureText(rightText).width;
        ctx.fillStyle = settled ? BRIGHT : GOLD;
        ctx.fillText(rightText, W - PAD, base);
        ctx.textAlign = 'left';
        ctx.font = disp(500, 38);
        ctx.fillStyle = settled ? MUTED : CREAM;
        setLS(ctx, 2);
        ctx.fillText(fit(ctx, up(`${t.from} owes ${t.to}`), MAXW - rightW - 36), PAD, base);
        setLS(ctx, 0);
        y += 66;
      }
    }
  }

  // Rounds list.
  if (trip.rounds.length > 0) {
    y += 18;
    dashedRule(ctx, y, PAD, W - PAD);
    y += 32;
    ctx.font = disp(500, 32);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText('ROUNDS', PAD, y + 30);
    setLS(ctx, 0);
    y += 60;

    for (const r of trip.rounds) {
      const base = y + 34;
      const dateStr = up(formatRoundDateAbsolute(r.date));
      ctx.font = mono(26);
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'right';
      const dateW = ctx.measureText(dateStr).width;
      ctx.fillText(dateStr, W - PAD, base);

      ctx.textAlign = 'left';
      ctx.font = disp(500, 34);
      ctx.fillStyle = CREAM;
      setLS(ctx, 1.5);
      ctx.fillText(fit(ctx, up(r.course || 'Golf Round'), MAXW - dateW - 32), PAD, base);
      setLS(ctx, 0);
      y += 54;
    }
  }

  // Footer
  y += 30;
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
