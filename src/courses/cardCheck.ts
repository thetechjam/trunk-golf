/**
 * Whether a scorecard from OpenGolfAPI can be trusted with its stroke index.
 *
 * Two places ask: the app, about a card fetched live (openGolfApi.ts), and
 * the build of the offline course list (scripts/course-snapshot.mjs), about
 * every card in the crawl. They have to give the same answer, or a course
 * would carry a stroke index offline that it loses online, so there is one
 * check and both import it.
 *
 * That is why this file imports nothing. Node runs the build script and
 * strips the types from this file as it loads it, which it can only do for
 * erasable syntax and explicit `.ts` paths; with no imports at all there is
 * nothing for either side to resolve differently.
 *
 * Why the stroke index is the thing at stake: a wrong par is on screen, and
 * whoever is holding the real card corrects it. A wrong stroke index is
 * silent — it moves handicap strokes, and with them the money — and with no
 * stroke index at all the app ranks the holes in order (`strokeIndexMap` in
 * src/games/handicap.ts), which is a known, visible floor the golfer can
 * replace by typing the real ones in. So a doubtful index is better left out.
 */

/**
 * Why a stroke index the source did have was left out.
 *
 * - `P`: the pars don't check out (outside 3–6, or not adding up to any par
 *   listed for the course), so the card may be another course's
 *   (opengolfapi/data#8), and its stroke index with it.
 * - `S`: the stroke index itself is not a clean ranking: partial, a rank
 *   used twice or out of range, or a sequence that looks generated.
 *
 * One letter each because they travel in every row of the offline list.
 */
export type CardNote = 'P' | 'S';

export interface CardHole {
  number: number;
  /** null when the source has the hole but no par for it. */
  par: number | null;
  strokeIndex?: number | null;
}

export interface CardCheck<H extends CardHole = CardHole> {
  /** The card sorted by hole number, with padding past the listed hole count trimmed off. */
  holes: H[];
  /** `none`: no holes. `bad`: not exactly holes 1..n with n 9 or 18. */
  shape: 'ok' | 'none' | 'bad';
  /** Whether padding was trimmed off the end (see `trimPadding`). */
  trimmed: boolean;
  /** Every par the card does have is a whole number from 3 to 6. */
  parsInRange: boolean;
  /**
   * Whether the pars add up to a par listed for the course: the course's own
   * or any tee's. null when that can't be judged — no listed par, a hole with
   * no par, or a card the wrong shape to add up.
   */
  parsAddUp: boolean | null;
  /** The listed par the card adds up to, when it does. */
  matchedPar: number | null;
  strokeIndex: 'ok' | 'none' | 'partial' | 'not-ranking' | 'looks-generated';
  /** True only for a whole card whose pars check out and whose stroke index is a real-looking ranking. */
  shipStrokeIndex: boolean;
  /**
   * Why a stroke index the card does carry is not being trusted. Empty when
   * there is none to trust (`strokeIndex` is 'none') or the card is the wrong
   * shape to be used at all.
   */
  notes: CardNote[];
}

/** Pars outside this are possible but vanishingly rare, and usually bad data. */
export const MIN_PAR = 3;
export const MAX_PAR = 6;

/**
 * How many of a nine may sit on the wrong parity before the allocation stops
 * looking like an allocation.
 *
 * Real cards deviate: a hole swaps nines after a redesign and nobody re-ranks
 * the whole card. Two such holes is still recognisably the convention; four is
 * a coin toss, which is what an invented sequence produces. (`nineSplit` in
 * src/games/strokeIndex.ts measures it.)
 */
export const MIN_NINE_SPLIT = 7;

const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isPar = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

/**
 * Holes past the listed hole count, dropped when they are plainly filler.
 *
 * Seen on four Delaware courses: listed as 18 holes, carrying holes 19 and 20
 * at par 4 with no stroke index, and holes 1–18 adding up to the listed par.
 * Extra holes that do carry a stroke index are left alone — that is a longer
 * card (27 holes, say), not padding, and the shape check turns it away.
 */
function trimPadding<H extends CardHole>(
  sorted: H[],
  listedHoleCount: number | null | undefined
): H[] | null {
  if (listedHoleCount !== 9 && listedHoleCount !== 18) return null;
  if (sorted.length <= listedHoleCount) return null;
  // Only the plain case: holes 1..L exactly once each, and every extra a
  // whole hole number past L. A hole 0, a fractional hole or a hole listed
  // twice inside the range is a card that is wrong in some other way, and
  // trimming would hide it from the shape check.
  const inRange = (h: H) => Number.isInteger(h.number) && h.number >= 1 && h.number <= listedHoleCount;
  const kept = sorted.filter(inRange);
  const extra = sorted.filter((h) => !inRange(h));
  if (kept.length !== listedHoleCount || new Set(kept.map((h) => h.number)).size !== listedHoleCount) return null;
  if (!extra.every((h) => Number.isInteger(h.number) && h.number > listedHoleCount)) return null;
  if (extra.some((h) => isIndex(h.strokeIndex))) return null;
  return kept;
}

function judgeStrokeIndex(holes: CardHole[]): CardCheck['strokeIndex'] {
  const n = holes.length;
  const ranks = holes.map((h) => h.strokeIndex).filter(isIndex);
  if (ranks.length === 0) return 'none';
  if (ranks.length < n) return 'partial';
  const seen = new Set(ranks);
  if (seen.size !== n || ranks.some((r) => r > n)) return 'not-ranking';
  if (n === 18) {
    // The same measure as `nineSplit`: the size of the front nine's majority
    // parity, 9 being textbook and 5 a straight 1..18 down the card.
    const odd = holes.slice(0, 9).filter((h) => (h.strokeIndex as number) % 2 === 1).length;
    if (Math.max(odd, 9 - odd) < MIN_NINE_SPLIT) return 'looks-generated';
  }
  return 'ok';
}

/**
 * Read one card.
 *
 * `listedPars` are every par the source gives the course — its own and each
 * tee's — because a card that adds up to any of them is adding up: courses
 * list a nine-hole par beside an eighteen-hole one (29 and 58), and tees on
 * one course can differ in par. Anything not a positive whole number in it is
 * ignored. `listedHoleCount` is the source's own hole count, used only to
 * recognise padding.
 */
export function checkCard<H extends CardHole>(
  input: readonly H[],
  listedPars: readonly unknown[],
  listedHoleCount?: number | null
): CardCheck<H> {
  const sorted = [...input].sort((a, b) => a.number - b.number);
  const trimmedHoles = trimPadding(sorted, listedHoleCount);
  const holes = trimmedHoles ?? sorted;
  const n = holes.length;

  const shape: CardCheck['shape'] =
    n === 0
      ? 'none'
      : (n === 9 || n === 18) && holes.every((h, i) => h.number === i + 1)
        ? 'ok'
        : 'bad';

  const pars = holes.map((h) => h.par);
  const parsInRange = pars.every((p) => p == null || (Number.isInteger(p) && p >= MIN_PAR && p <= MAX_PAR));
  const listed = [...new Set(listedPars.filter(isPar))];
  let parsAddUp: boolean | null = null;
  let matchedPar: number | null = null;
  if (shape === 'ok' && listed.length > 0 && pars.every(isPar)) {
    const total = pars.reduce((sum, p) => sum + p, 0);
    parsAddUp = listed.includes(total);
    if (parsAddUp) matchedPar = total;
  }

  const strokeIndex = judgeStrokeIndex(holes);
  const shipStrokeIndex = shape === 'ok' && parsInRange && parsAddUp === true && strokeIndex === 'ok';

  const notes: CardNote[] = [];
  if (shape === 'ok' && strokeIndex !== 'none') {
    if (!parsInRange || parsAddUp === false) notes.push('P');
    if (strokeIndex !== 'ok') notes.push('S');
  }

  return {
    holes,
    shape,
    trimmed: trimmedHoles !== null,
    parsInRange,
    parsAddUp,
    matchedPar,
    strokeIndex,
    shipStrokeIndex,
    notes,
  };
}

/** The notes carried in an offline-list row, read back. Anything but P and S is ignored. */
export function parseCardNotes(raw: unknown): CardNote[] {
  if (typeof raw !== 'string') return [];
  const notes: CardNote[] = [];
  if (raw.includes('P')) notes.push('P');
  if (raw.includes('S')) notes.push('S');
  return notes;
}
