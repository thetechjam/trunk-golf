import type { Round } from './types';
import { activeResults } from './games';
import { computeLeague } from './games/league';
import { computeSettlement, formatMoney, formatSignedMoney } from './games/settlement';
import { formatRoundDateAbsolute } from './roundDate';
import { count } from './plural';
import { computeAwards } from './games/awards';
import {
  CREAM, MUTED, GOLD, BRIGHT, BG, HEADER_HEIGHT,
  disp, mono, setLS, up, fit, dashedRule,
  loadDisplayFonts, drawHeader, finishCard,
} from './shareCanvas';
import { entrantWord } from './games/scramble';
import { winnerHero } from './winnerHero';

/**
 * Renders round results as a clubhouse-scoreboard PNG for sharing.
 * Computes the exact canvas height before allocation so no oversized scratch
 * buffer is needed.
 */

const W = 1080;
const PAD = 84;
const MAXW = W - PAD * 2;

const fmtPts = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));

export type ShareCardStyle = 'scoreboard' | 'receipt';

const RECEIPT_BG = '#faf8f2';
const RECEIPT_INK = '#13201a';
const RECEIPT_MUTED = '#52635a';
const RECEIPT_PINE = '#0f5c43';
const RECEIPT_RED = '#bd392c';
const RECEIPT_RULE = 'rgba(19, 32, 26, 0.24)';

function receiptRule(ctx: CanvasRenderingContext2D, y: number, x0: number, x1: number) {
  ctx.save();
  ctx.strokeStyle = RECEIPT_RULE;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.restore();
}

function finishReceiptCard(work: HTMLCanvasElement, width: number, height: number): Promise<Blob> {
  let target = work;
  if (work.width !== width || work.height !== height) {
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    out.getContext('2d')!.drawImage(work, 0, 0);
    work.width = 0;
    work.height = 0;
    target = out;
  }
  const octx = target.getContext('2d')!;

  // Subtle thermal-paper serrated edge marks top and bottom.
  octx.fillStyle = 'rgba(19, 32, 26, 0.08)';
  const tooth = 24;
  for (let x = 0; x < width; x += tooth) {
    octx.beginPath();
    octx.moveTo(x, 0);
    octx.lineTo(x + tooth / 2, 10);
    octx.lineTo(x + tooth, 0);
    octx.closePath();
    octx.fill();

    octx.beginPath();
    octx.moveTo(x, height);
    octx.lineTo(x + tooth / 2, height - 10);
    octx.lineTo(x + tooth, height);
    octx.closePath();
    octx.fill();
  }

  return new Promise<Blob>((resolve, reject) => {
    target.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('canvas toBlob failed'))),
      'image/png'
    );
  });
}

async function renderReceiptCard(round: Round): Promise<Blob> {
  await loadDisplayFonts();

  const awards = computeAwards(round);
  const league = round.options.league ? computeLeague(round) : null;
  const hero = league ? null : winnerHero(round);
  const settlement = league ? null : computeSettlement(round);
  const results = league ? [] : activeResults(round);
  const mode = round.options.stakeMode ?? 'cash';

  let height = PAD + 36 + 224;
  if (league) {
    height += league.teams.length * 58 + 52 + league.matches.length * 90;
  } else {
    if (hero) height += 76;
    if (settlement?.active) {
      height += 44 + round.players.length * 52;
      if (mode !== 'points') {
        height += 102 + (settlement.transactions.length === 0 ? 54 : settlement.transactions.length * 56);
      }
      height += 8;
    }
    if (results.length) {
      height += 42;
      for (const r of results) height += 44 + r.standings.length * 44 + 22;
    }
  }
  if (awards.length) height += 88 + awards.length * 88;
  height += 14 + 52 + (PAD - 16);

  const work = document.createElement('canvas');
  work.width = W;
  work.height = height;
  const ctx = work.getContext('2d')!;
  ctx.fillStyle = RECEIPT_BG;
  ctx.fillRect(0, 0, work.width, work.height);
  ctx.textBaseline = 'alphabetic';

  let y = PAD + 36;

  // Header
  ctx.fillStyle = RECEIPT_PINE;
  ctx.font = disp(600, 42);
  setLS(ctx, 10);
  ctx.textAlign = 'center';
  ctx.fillText('TRUNK', W / 2, y);
  setLS(ctx, 0);
  y += 44;

  ctx.fillStyle = RECEIPT_MUTED;
  ctx.font = mono(24);
  ctx.fillText('CLUBHOUSE RECEIPT', W / 2, y);
  y += 52;

  const courseTitle = up(round.course || 'Golf round');
  let titleSize = 54;
  ctx.font = disp(600, titleSize);
  setLS(ctx, 2);
  while (titleSize > 34 && ctx.measureText(courseTitle).width > MAXW) {
    titleSize -= 4;
    ctx.font = disp(600, titleSize);
  }
  ctx.fillStyle = RECEIPT_INK;
  ctx.fillText(courseTitle, W / 2, y);
  setLS(ctx, 0);
  y += 42;

  ctx.fillStyle = RECEIPT_MUTED;
  ctx.font = mono(26);
  const meta = up(
    `${formatRoundDateAbsolute(round.date)} · ${count(round.players.length, entrantWord(round))} · ${count(round.holes.length, 'hole')}`
  );
  ctx.fillText(fit(ctx, meta, MAXW), W / 2, y);
  ctx.textAlign = 'left';
  y += 40;

  receiptRule(ctx, y, PAD, W - PAD);
  y += 46;

  if (league) {
    for (const t of league.teams) {
      ctx.font = mono(34);
      ctx.fillStyle = RECEIPT_INK;
      ctx.textAlign = 'right';
      const pts = `${fmtPts(t.points)} PTS`;
      const ptsW = ctx.measureText(pts).width;
      ctx.fillText(pts, W - PAD, y);
      ctx.textAlign = 'left';
      ctx.font = disp(600, 42);
      ctx.fillText(fit(ctx, up(t.name), MAXW - ptsW - 36), PAD, y);
      y += 58;
    }
    y += 10;
    receiptRule(ctx, y, PAD, W - PAD);
    y += 42;
    for (const m of league.matches) {
      ctx.font = mono(28);
      ctx.fillStyle = RECEIPT_INK;
      ctx.fillText(fit(ctx, `${up(m.label)} · ${up(m.matchup)}`, MAXW), PAD, y);
      y += 38;
      ctx.fillStyle = RECEIPT_PINE;
      ctx.fillText(fit(ctx, up(m.status), MAXW), PAD, y);
      y += 52;
    }
  } else {
    if (hero) {
      ctx.fillStyle = 'rgba(15, 92, 67, 0.08)';
      ctx.beginPath();
      ctx.roundRect(PAD - 16, y - 42, MAXW + 32, 86, 12);
      ctx.fill();

      ctx.font = disp(600, 46);
      ctx.fillStyle = RECEIPT_PINE;
      setLS(ctx, 2);
      ctx.textAlign = 'center';
      ctx.fillText(fit(ctx, up(hero.line), MAXW), W / 2, y + 14);
      setLS(ctx, 0);
      ctx.textAlign = 'left';
      y += 76;
    }

    if (settlement?.active) {
      ctx.font = mono(26);
      ctx.fillStyle = RECEIPT_MUTED;
      ctx.fillText(mode === 'points' ? 'POINTS' : 'LEDGER', PAD, y);
      y += 44;

      const sortedPlayers = [...round.players].sort(
        (a, b) => (settlement.totals[b.id] ?? 0) - (settlement.totals[a.id] ?? 0)
      );
      for (const p of sortedPlayers) {
        const net = settlement.totals[p.id] ?? 0;
        const amtText = net === 0 ? (mode === 'cash' ? '$0' : '0') : formatSignedMoney(net, mode);
        ctx.font = mono(34);
        ctx.textAlign = 'right';
        const amtW = ctx.measureText(amtText).width;
        ctx.fillStyle = net > 0 ? RECEIPT_PINE : net < 0 ? RECEIPT_RED : RECEIPT_MUTED;
        ctx.fillText(amtText, W - PAD, y);
        ctx.textAlign = 'left';
        ctx.fillStyle = RECEIPT_INK;
        ctx.fillText(fit(ctx, up(p.name), MAXW - amtW - 32), PAD, y);
        y += 52;
      }

      if (mode !== 'points') {
        y += 12;
        receiptRule(ctx, y, PAD, W - PAD);
        y += 44;

        ctx.font = mono(26);
        ctx.fillStyle = RECEIPT_MUTED;
        ctx.fillText(mode === 'drinks' ? 'TAB' : 'SETTLEMENT', PAD, y);
        y += 46;

        if (settlement.transactions.length === 0) {
          ctx.font = mono(32);
          ctx.fillStyle = RECEIPT_PINE;
          ctx.textAlign = 'center';
          ctx.fillText('ALL SQUARE — EVERYONE EVEN', W / 2, y);
          ctx.textAlign = 'left';
          y += 54;
        } else {
          const verb = mode === 'cash' ? 'pays' : 'owes';
          for (const t of settlement.transactions) {
            const amtText = formatMoney(t.amount, mode);
            ctx.font = mono(36);
            ctx.textAlign = 'right';
            const amtW = ctx.measureText(amtText).width;
            ctx.fillStyle = RECEIPT_INK;
            ctx.fillText(amtText, W - PAD, y);
            ctx.textAlign = 'left';
            ctx.fillText(fit(ctx, up(`${t.from} ${verb} ${t.to}`), MAXW - amtW - 32), PAD, y);
            y += 56;
          }
        }
      }
      y += 8;
    }

    if (results.length) {
      receiptRule(ctx, y, PAD, W - PAD);
      y += 42;
      for (const r of results) {
        ctx.font = disp(600, 34);
        ctx.fillStyle = RECEIPT_PINE;
        setLS(ctx, 2);
        ctx.fillText(up(r.title), PAD, y);
        setLS(ctx, 0);
        ctx.font = mono(24);
        ctx.fillStyle = RECEIPT_MUTED;
        ctx.textAlign = 'right';
        ctx.fillText(fit(ctx, up(r.status), MAXW * 0.52), W - PAD, y);
        ctx.textAlign = 'left';
        y += 44;

        for (const s of r.standings) {
          ctx.font = mono(28);
          ctx.textAlign = 'right';
          const detW = ctx.measureText(s.detail).width;
          ctx.fillStyle = s.isLeader ? RECEIPT_PINE : RECEIPT_INK;
          ctx.fillText(s.detail, W - PAD, y);
          ctx.textAlign = 'left';
          ctx.fillStyle = RECEIPT_INK;
          const prefix = s.playerId ? `${s.rank}. ` : '· ';
          ctx.fillText(fit(ctx, `${prefix}${up(s.label)}`, MAXW - detW - 36), PAD, y);
          y += 44;
        }
        y += 22;
      }
    }
  }

  if (awards.length) {
    receiptRule(ctx, y, PAD, W - PAD);
    y += 44;
    ctx.font = mono(26);
    ctx.fillStyle = RECEIPT_MUTED;
    ctx.fillText('AWARDS', PAD, y);
    y += 44;
    for (const a of awards) {
      ctx.font = disp(600, 30);
      ctx.fillStyle = RECEIPT_PINE;
      ctx.fillText(up(a.title), PAD, y);
      ctx.font = mono(24);
      ctx.fillStyle = RECEIPT_MUTED;
      ctx.textAlign = 'right';
      ctx.fillText(fit(ctx, a.detail, MAXW * 0.48), W - PAD, y);
      ctx.textAlign = 'left';
      y += 38;
      ctx.font = mono(28);
      ctx.fillStyle = RECEIPT_INK;
      ctx.fillText(fit(ctx, a.line, MAXW), PAD, y);
      y += 50;
    }
  }

  y += 14;
  receiptRule(ctx, y, PAD, W - PAD);
  y += 52;
  ctx.font = disp(600, 26);
  ctx.fillStyle = RECEIPT_PINE;
  setLS(ctx, 6);
  ctx.textAlign = 'center';
  ctx.fillText('SCORED WITH TRUNK · TRUNK.GOLF', W / 2, y);
  setLS(ctx, 0);
  y += PAD - 16;

  return finishReceiptCard(work, W, y);
}

export async function renderShareCard(
  round: Round,
  style: ShareCardStyle = 'scoreboard'
): Promise<Blob> {
  if (style === 'receipt') return renderReceiptCard(round);
  await loadDisplayFonts();

  const awards = computeAwards(round);
  const league = round.options.league ? computeLeague(round) : null;
  const hero = league ? null : winnerHero(round);
  const settlement = league ? null : computeSettlement(round);
  const results = league ? [] : activeResults(round);
  const mode = round.options.stakeMode ?? 'cash';

  let height = PAD + 36 + HEADER_HEIGHT;
  if (league) {
    height += league.teams.length * 102 + 48 + league.matches.length * 116;
  } else {
    if (hero) height += 122;
    if (settlement?.active) {
      height += 62;
      if (mode === 'points') height += round.players.length * 66;
      else if (settlement.transactions.length === 0) height += 70;
      else height += settlement.transactions.length * 66;
      height += 16;
    }
    if ((hero || settlement?.active) && results.length) height += 16;
    for (const r of results) height += 66 + r.standings.length * 66 + 26;
  }
  if (awards.length) height += 108 + awards.length * 100;
  height += 30 + 56 + (PAD - 20);

  const work = document.createElement('canvas');
  work.width = W;
  work.height = height;
  const ctx = work.getContext('2d')!;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, work.width, work.height);
  ctx.textBaseline = 'alphabetic';

  let y = drawHeader({
    ctx,
    width: W,
    pad: PAD,
    title: round.course || 'Golf round',
    meta: `${formatRoundDateAbsolute(round.date)} · ${count(round.players.length, entrantWord(round))} · ${count(round.holes.length, 'hole')}`,
    y: PAD + 36,
  });

  if (league) {
    const [a, b] = league.teams;
    const lead = a.points === b.points ? -1 : a.points > b.points ? 0 : 1;

    league.teams.forEach((t, i) => {
      const rowTop = y;
      const rowH = 96;
      if (i === lead) {
        ctx.fillStyle = 'rgba(231, 181, 60, 0.13)';
        ctx.beginPath();
        ctx.roundRect(PAD - 20, rowTop, MAXW + 40, rowH, 14);
        ctx.fill();
        ctx.fillStyle = GOLD;
        ctx.fillRect(PAD - 20, rowTop + 14, 6, rowH - 28);
      }
      const base = rowTop + rowH / 2 + 18;
      ctx.font = disp(600, 44);
      ctx.textAlign = 'right';
      const ptsText = `${fmtPts(t.points)} PTS`;
      const ptsW = ctx.measureText(ptsText).width;
      ctx.fillStyle = i === lead ? GOLD : CREAM;
      ctx.fillText(ptsText, W - PAD, base);
      ctx.textAlign = 'left';
      ctx.font = disp(500, 50);
      ctx.fillStyle = CREAM;
      setLS(ctx, 2);
      ctx.fillText(fit(ctx, up(t.name), MAXW - ptsW - 40), PAD + 8, base);
      setLS(ctx, 0);
      y += rowH + 6;
    });

    y += 18;
    dashedRule(ctx, y, PAD, W - PAD);
    y += 30;

    for (const m of league.matches) {
      const base = y + 40;
      ctx.font = disp(500, 38);
      ctx.fillStyle = CREAM;
      setLS(ctx, 2);
      ctx.fillText(up(m.label), PAD, base);
      setLS(ctx, 0);
      ctx.font = disp(500, 27);
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'right';
      ctx.fillText(fit(ctx, up(m.matchup), MAXW * 0.55), W - PAD, base);
      ctx.textAlign = 'left';
      ctx.font = disp(500, 33);
      ctx.fillStyle = BRIGHT;
      ctx.fillText(up(m.status), PAD, base + 44);
      y += 116;
    }
  } else {
    // The money first: a chat preview crops a tall image from the top, and
    // who won and who pays whom is what the group opens it for. The boards
    // that explain it follow, then the awards.
    if (hero) {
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
      const sub = fit(ctx, up(hero.sub), MAXW * 0.4);
      const subW = ctx.measureText(sub).width;
      ctx.fillText(sub, W - PAD, base - 4);
      ctx.textAlign = 'left';
      ctx.font = disp(600, 50);
      ctx.fillStyle = GOLD;
      setLS(ctx, 2);
      ctx.fillText(fit(ctx, up(hero.line), MAXW - subW - 48), PAD + 8, base);
      setLS(ctx, 0);
      y += rowH + 18;
    }

    if (settlement?.active) {
      ctx.font = disp(500, 32);
      ctx.fillStyle = GOLD;
      setLS(ctx, 5);
      ctx.fillText(mode === 'points' ? 'POINTS' : mode === 'drinks' ? 'TAB' : 'SETTLEMENT', PAD, y + 30);
      setLS(ctx, 0);
      y += 62;

      if (mode === 'points') {
        const sortedPlayers = [...round.players].sort(
          (a, b) => (settlement.totals[b.id] ?? 0) - (settlement.totals[a.id] ?? 0)
        );
        for (const p of sortedPlayers) {
          const base = y + 40;
          const net = settlement.totals[p.id] ?? 0;
          const amtText = net === 0 ? '0 pts' : formatSignedMoney(net, mode);
          ctx.font = mono(40);
          ctx.textAlign = 'right';
          const amtW = ctx.measureText(amtText).width;
          ctx.fillStyle = GOLD;
          ctx.fillText(amtText, W - PAD, base);
          ctx.textAlign = 'left';
          ctx.font = disp(500, 38);
          ctx.fillStyle = CREAM;
          setLS(ctx, 2);
          ctx.fillText(fit(ctx, up(p.name), MAXW - amtW - 40), PAD, base);
          setLS(ctx, 0);
          y += 66;
        }
      } else if (settlement.transactions.length === 0) {
        ctx.font = disp(500, 36);
        ctx.fillStyle = BRIGHT;
        setLS(ctx, 4);
        ctx.textAlign = 'center';
        ctx.fillText('ALL SQUARE — EVERYONE’S EVEN', W / 2, y + 36);
        ctx.textAlign = 'left';
        setLS(ctx, 0);
        y += 70;
      } else {
        const verb = mode === 'cash' ? 'pays' : 'owes';
        for (const t of settlement.transactions) {
          const base = y + 40;
          const amtText = formatMoney(t.amount, mode);
          ctx.font = mono(40);
          ctx.textAlign = 'right';
          const amtW = ctx.measureText(amtText).width;
          ctx.fillStyle = GOLD;
          ctx.fillText(amtText, W - PAD, base);
          ctx.textAlign = 'left';
          ctx.font = disp(500, 38);
          ctx.fillStyle = CREAM;
          setLS(ctx, 2);
          ctx.fillText(
            fit(ctx, up(`${t.from} ${verb} ${t.to}`), MAXW - amtW - 40),
            PAD,
            base
          );
          setLS(ctx, 0);
          y += 66;
        }
      }
      y += 16;
    }

    if ((hero || settlement?.active) && results.length) {
      dashedRule(ctx, y, PAD, W - PAD);
      y += 16;
    }
    for (const r of results) {
      const head = y + 42;
      ctx.font = disp(500, 38);
      ctx.fillStyle = GOLD;
      setLS(ctx, 3);
      ctx.fillText(up(r.title), PAD, head);
      setLS(ctx, 0);
      ctx.font = disp(500, 27);
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'right';
      ctx.fillText(fit(ctx, up(r.status), MAXW * 0.5), W - PAD, head);
      ctx.textAlign = 'left';
      y += 66;

      for (const s of r.standings) {
        const base = y + 40;
        ctx.font = disp(500, 30);
        ctx.fillStyle = MUTED;
        ctx.fillText(s.playerId ? `${s.rank}` : '·', PAD, base);
        ctx.font = mono(34);
        ctx.textAlign = 'right';
        const detW = ctx.measureText(s.detail).width;
        ctx.fillStyle = s.isLeader ? GOLD : CREAM;
        ctx.fillText(s.detail, W - PAD, base);
        ctx.textAlign = 'left';
        ctx.font = disp(500, 42);
        ctx.fillStyle = CREAM;
        setLS(ctx, 2);
        ctx.fillText(fit(ctx, up(s.label), MAXW - detW - 110), PAD + 56, base);
        setLS(ctx, 0);
        y += 66;
      }
      y += 26;
    }
  }

  // Awards — the round's superlatives, drawn for league nights too.
  if (awards.length) {
    dashedRule(ctx, y, PAD, W - PAD);
    y += 32;
    ctx.font = disp(500, 32);
    ctx.fillStyle = GOLD;
    setLS(ctx, 5);
    ctx.fillText('AWARDS', PAD, y + 30);
    setLS(ctx, 0);
    y += 66;

    for (const a of awards) {
      const head = y + 34;
      ctx.font = disp(500, 32);
      ctx.fillStyle = GOLD;
      setLS(ctx, 3);
      const titleText = up(a.title);
      const titleW = ctx.measureText(titleText).width;
      ctx.fillText(titleText, PAD, head);
      setLS(ctx, 0);

      ctx.font = mono(30);
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'right';
      ctx.fillText(fit(ctx, a.detail, Math.max(MAXW * 0.45, MAXW - titleW - 36)), W - PAD, head);
      ctx.textAlign = 'left';

      ctx.font = disp(500, 38);
      ctx.fillStyle = CREAM;
      ctx.fillText(fit(ctx, a.line, MAXW), PAD, head + 46);
      y += 100;
    }
    y += 10;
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
