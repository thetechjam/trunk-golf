import type { Hole, Round, SavedCourse } from '../../types';
import { sliceCourseHoles, type FetchedCourse } from '../../courses/openGolfApi';
import { scorecardIssues, estimatedHoleIssues, cardNoteIssues } from '../../courses/validate';
import type { CardNote } from '../../courses/cardCheck';
import { strokeIndexProblem, type StrokeIndexProblem } from '../../games/strokeIndex';
import { validSlope, validRating, courseHandicap } from '../../games/courseHandicap';

/**
 * The course half of New Round: the name, the holes, where they came from,
 * and the figures that turn an Index into strokes.
 *
 * One reducer rather than a dozen `useState`s because these move together.
 * Loading a course rewrites the name, the holes, the source card, the nine,
 * the stroke-index editor, the provenance, the slope and rating and the
 * confirmation note in one go, and every one of those used to be its own
 * setter call in two near-identical loaders. Here each transition is one
 * case, written once, and the invariants between the fields — a note never
 * outlives the holes it describes, a loaded card is what a nine is sliced
 * from — are kept in the one place that changes them.
 */

/**
 * 'scan' is a card read from a photo of the printed scorecard
 * (src/components/ScanCard.tsx). Like 'search', it lives only on this screen:
 * nothing about where the holes came from is saved with a course or a round.
 */
export type HolesSource = 'manual' | 'search' | 'saved' | 'scan';
export type Nine = 'front' | 'back';
export type NoteRow = 'course' | 'holes' | 'check';

export interface CourseState {
  course: string;
  holeCount: number;
  holes: Hole[];
  /** Slope and rating of the course, when the user knows them. */
  slope: number | undefined;
  rating: number | undefined;
  /**
   * How many holes the rating above covers.
   *
   * Loading an eighteen-hole course to play nine is the case this exists for:
   * the rating is for eighteen, and saying so is what lets it be halved rather
   * than judged against nine holes and thrown out. A rating typed by hand is
   * for the holes on screen, so it tracks the hole count.
   */
  ratingHoles: number | undefined;
  /** Whether the stroke-index editor is open. */
  advancedHoles: boolean;
  /**
   * Where the pars and stroke indexes currently on screen came from.
   *
   * Only 'search' and 'scan' earn a warning. Course search is open community
   * data and is sometimes wrong, and a scan is a model's reading of a photo,
   * which can misread a number — a par off by one quietly changes every net
   * score and every Stableford point for the whole round. A course the user
   * saved themselves, or a preset they chose, needs no such caveat.
   */
  holesSource: HolesSource;
  /**
   * What course search handed over, kept so the problems with it can be
   * re-read from the holes as they stand rather than reported once and left
   * stale. Fixing a par should make the line about that par go away.
   *
   * `raw` is the unsliced response — see `scorecardIssues` for why the stroke
   * index check needs it. `expected` is the hole count that was asked for,
   * which the hole count itself no longer tells us: a short import sets the
   * round to the number of holes that arrived.
   *
   * `estimated` and `listedPar` come only with a card from the offline course
   * list: the holes it had to fill in, and the total par it lists. A hole
   * leaves `estimated` once its par is set by hand. `listedPar` also comes
   * with a live card, when the service lists one.
   *
   * `notes` say why a stroke index the source had was left out (`CardNote`),
   * so "par only" is not read as the source never having one.
   */
  imported: {
    raw: Hole[];
    expected: number;
    estimated?: number[];
    listedPar?: number;
    notes?: CardNote[];
  } | null;
  /**
   * The whole card a course was loaded from, saved or searched. Switching to
   * nine used to keep holes 1–9 with their eighteen-hole stroke indexes —
   * unusable as a ranking, so strokes fell in hole order — and switching back
   * brought holes 10–18 up as blank par 4s. The card is kept so either count
   * is a slice of it, and a nine can be the back nine.
   */
  source: Hole[] | null;
  nine: Nine;
  /**
   * A confirmation of something the user just did, and the row it happened in.
   *
   * The row matters: rendered once at the foot of the screen, as it was, the
   * note appeared over a thousand pixels below the fold on a phone — a
   * confirmation nobody could see is not a confirmation. It is shown beside
   * the control that produced it instead.
   */
  savedNote: { text: string; row: NoteRow } | null;
}

export type CourseAction =
  | { type: 'course'; name: string }
  | { type: 'loadSaved'; course: SavedCourse }
  | { type: 'loadSearch'; course: FetchedCourse }
  /** A card read from a photo and confirmed in the scan sheet. */
  | { type: 'loadScan'; course: FetchedCourse }
  | { type: 'holeCount'; count: number }
  | { type: 'nine'; nine: Nine }
  | { type: 'preset'; kind: 'par4' | 'standard' }
  | { type: 'par'; number: number; par: number }
  | { type: 'strokeIndex'; number: number; si: number | undefined }
  | { type: 'toggleAdvanced' }
  | { type: 'slope'; value: number | undefined }
  | { type: 'rating'; value: number | undefined }
  | { type: 'tee'; slope: number; rating: number }
  /** The course on screen was just saved as a favourite, from one of two buttons. */
  | {
      type: 'saved';
      name: string;
      from: 'check' | 'foot';
      /** Set when the whole card behind a nine was saved, its hole count. */
      wholeCard?: number;
    }
  | { type: 'clearNote' }
  /** Back to a blank course: "Play somewhere else" under a remembered one. */
  | { type: 'reset' };

export function makeHoles(count: number): Hole[] {
  return Array.from({ length: count }, (_, i) => ({ number: i + 1, par: 4 }));
}

// A common par-72 layout, repeated for 9 or 18 holes.
const STANDARD_PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];

export const initialCourseState: CourseState = {
  course: '',
  holeCount: 18,
  holes: makeHoles(18),
  slope: undefined,
  rating: undefined,
  ratingHoles: undefined,
  advancedHoles: false,
  holesSource: 'manual',
  imported: null,
  source: null,
  nine: 'front',
  savedNote: null,
};

/**
 * A fetched card onto the screen: what course search and a scan have in
 * common. The hole count follows what is on screen when the card can supply
 * it (a nine-hole round takes the front nine of an eighteen); a card of nine
 * sets up a nine. A back nine — a scan of holes 10–18 only — keeps its
 * numbering, and is the card's `source` only when there are eighteen to cut.
 */
function loadFetched(state: CourseState, c: FetchedCourse, from: 'search' | 'scan'): CourseState {
  const count = state.holeCount <= 9 ? Math.min(9, c.holes.length) : Math.min(18, c.holes.length);
  const back = from === 'scan' && c.holes.length > 0 && c.holes[0].number === 10;
  const applied = sliceCourseHoles(c.holes, count, back ? { nine: 'back' } : {});
  return {
    ...state,
    course: c.name,
    holeCount: count,
    holes: applied,
    source: c.holes.length >= 18 ? sliceCourseHoles(c.holes, 18) : null,
    nine: back ? 'back' : 'front',
    advancedHoles: applied.some((h) => h.strokeIndex),
    holesSource: from,
    imported: {
      raw: c.holes,
      expected: count,
      ...(c.estimated?.length ? { estimated: c.estimated } : {}),
      ...(c.listedPar ? { listedPar: c.listedPar } : {}),
      ...(c.notes?.length ? { notes: c.notes } : {}),
    },
    // Neither carries a slope or rating, and the ones on screen were the last
    // course's: left in place they converted every Index with the wrong
    // course's figures and went onto the round as that course's.
    slope: undefined,
    rating: undefined,
    ratingHoles: undefined,
  };
}

export function courseReducer(state: CourseState, action: CourseAction): CourseState {
  switch (action.type) {
    case 'course':
      return { ...state, course: action.name };

    case 'loadSaved': {
      const c = action.course;
      // A 27-hole card can arrive by link. The round is a nine or an eighteen —
      // Nassau's nines, the Front/Back split and the rating all assume it — so
      // anything longer plays as its first eighteen.
      const applied =
        c.holes.length > 18 ? sliceCourseHoles(c.holes, 18) : c.holes.map((h) => ({ ...h }));
      return {
        ...state,
        course: c.name,
        holeCount: applied.length,
        holes: applied,
        source: applied.length >= 18 ? applied : null,
        nine: 'front',
        advancedHoles: applied.some((h) => h.strokeIndex),
        holesSource: 'saved',
        imported: null,
        slope: c.slope,
        // The rating describes the whole card; it is not carried onto a cut one.
        rating: c.holes.length > 18 ? undefined : c.rating,
        ratingHoles: applied.length,
        savedNote: {
          text:
            c.holes.length > 18
              ? `Loaded the first 18 of "${c.name}" (${c.holes.length} holes)`
              : `Loaded "${c.name}"`,
          row: 'course',
        },
      };
    }

    case 'loadSearch': {
      const c = action.course;
      const next = loadFetched(state, c, 'search');
      return {
        ...next,
        savedNote: {
          text: next.holes.some((h) => h.strokeIndex)
            ? `Loaded "${c.name}"${c.offline ? ' from the offline list' : ''} — par + stroke index`
            : c.notes?.length
              ? `Loaded "${c.name}"${c.offline ? ' from the offline list' : ''} — par only (stroke index left out)`
              : c.offline
                ? `Loaded "${c.name}" from the offline list — par only`
                : `Loaded "${c.name}" — par only (no stroke index in database)`,
          row: 'course',
        },
      };
    }

    case 'loadScan': {
      const c = action.course;
      const next = loadFetched(state, c, 'scan');
      const named = c.name ? `"${c.name}" ` : '';
      return {
        ...next,
        savedNote: {
          text: next.holes.some((h) => h.strokeIndex)
            ? `Loaded ${named}from your photo — par + stroke index`
            : `Loaded ${named}from your photo — par only`,
          row: 'course',
        },
      };
    }

    case 'holeCount': {
      const n = action.count;
      if (state.source) {
        // A slice of the card that was loaded: the stroke indexes are re-ranked
        // for the nine, and eighteen is the whole card again. The note and the
        // source stay, because these are still that course's numbers.
        return {
          ...state,
          holeCount: n,
          holes: sliceCourseHoles(state.source, n, { nine: n === 9 ? state.nine : undefined }),
          imported: state.imported ? { ...state.imported, expected: n } : state.imported,
        };
      }
      // keep any pars the user already edited
      const holes = makeHoles(n).map((h) => state.holes.find((p) => p.number === h.number) ?? h);
      // A loaded/saved note describes a specific hole count and par set; changing
      // the count invalidates it before the user can act on stale information.
      return { ...state, holeCount: n, holes, savedNote: null, holesSource: 'manual', imported: null };
    }

    case 'nine':
      // Which nine of a loaded eighteen a nine-hole round plays.
      if (!state.source) return state;
      return {
        ...state,
        nine: action.nine,
        holes: sliceCourseHoles(state.source, 9, { nine: action.nine }),
      };

    case 'preset':
      return {
        ...state,
        holes: state.holes.map((h, i) => ({
          ...h,
          par: action.kind === 'par4' ? 4 : STANDARD_PARS[i % 18],
        })),
        // Same reasoning as 'holeCount': a bulk par overwrite makes any
        // loaded/saved note describe a course that no longer matches the holes —
        // and these are the user's own pars now, not the database's.
        savedNote: null,
        holesSource: 'manual',
      };

    case 'par':
      return {
        ...state,
        holes: state.holes.map((h) => (h.number === action.number ? { ...h, par: action.par } : h)),
        // Carried into the loaded card too, so a corrected par survives a switch
        // between nine and eighteen. Hole numbers match: a back nine is 10–18
        // on both.
        source:
          state.source &&
          state.source.map((h) => (h.number === action.number ? { ...h, par: action.par } : h)),
        // A single hand-edited par is still enough to make the loaded/saved note
        // describe a course the holes no longer match.
        savedNote: null,
        // A par set by hand is no longer the list's guess.
        imported: state.imported?.estimated
          ? {
              ...state.imported,
              estimated: state.imported.estimated.filter((n) => n !== action.number),
            }
          : state.imported,
      };

    case 'strokeIndex':
      return {
        ...state,
        holes: state.holes.map((h) =>
          h.number === action.number ? { ...h, strokeIndex: action.si } : h
        ),
      };

    case 'toggleAdvanced': {
      const next = !state.advancedHoles;
      return {
        ...state,
        advancedHoles: next,
        // Seed stroke indexes in hole order so nothing is blank.
        holes: next
          ? state.holes.map((h, i) => (h.strokeIndex ? h : { ...h, strokeIndex: i + 1 }))
          : state.holes,
      };
    }

    case 'slope':
      return { ...state, slope: action.value };

    case 'rating':
      return { ...state, rating: action.value, ratingHoles: state.holes.length };

    case 'tee':
      return { ...state, slope: action.slope, rating: action.rating, ratingHoles: state.holes.length };

    case 'saved':
      return {
        ...state,
        savedNote: {
          // Said, because the press was made looking at nine holes: without
          // it, finding eighteen on the next load reads as the save gone wrong.
          text: action.wholeCard
            ? `Saved "${action.name}" — all ${action.wholeCard} holes`
            : `Saved "${action.name}"`,
          row: action.from === 'check' ? 'check' : 'holes',
        },
        // Keeping a course is the user vouching for it, so the "check this against
        // the card" caveat has served its purpose and goes. From here their copy
        // is the one that loads, and search is only ever saving them the typing.
        holesSource: 'saved',
        imported: null,
      };

    case 'clearNote':
      return { ...state, savedNote: null };

    case 'reset':
      return initialCourseState;
  }
}

/**
 * The course a past round was played on, as New Round's starting state.
 *
 * The round's own copy, not the saved course of that name: it is what the
 * group actually played — the nine, the pars as corrected on the day, the
 * slope and rating it was handicapped on — and it is there even when the
 * course was never saved. Loaded quietly: no note, and no "check these"
 * caveat, because the numbers were vouched for by a round played on them.
 *
 * Only a nine or an eighteen: a round of any other length (one that arrived
 * by link) is not a card New Round can set up, so it starts blank instead.
 *
 * A nine keeps the eighteen behind it when a saved course of the same name
 * has one whose same nine has the same pars — so switching to 18 holes, or
 * to the other nine, gives that course's card rather than par 4s. A saved
 * card that disagrees is somewhere else under the same name, and is not used.
 */
export function courseStateFromRound(
  round: Round | null | undefined,
  saved: SavedCourse[] = []
): CourseState | null {
  if (!round) return null;
  const n = round.holes.length;
  if (n !== 9 && n !== 18) return null;
  const holes = round.holes.map((h) => ({ ...h }));
  const nine = holes[0]?.number === 10 ? 'back' : 'front';
  const name = round.course?.trim().toLowerCase() ?? '';
  const card =
    n === 9 && name
      ? saved.find((c) => c.name.trim().toLowerCase() === name && c.holes.length >= 18)
      : undefined;
  const behind =
    card &&
    sliceCourseHoles(card.holes, 9, { nine }).every(
      (h, i) => h.number === holes[i].number && h.par === holes[i].par
    )
      ? sliceCourseHoles(card.holes, 18)
      : null;
  return {
    ...initialCourseState,
    course: round.course?.trim() ?? '',
    holeCount: n,
    holes,
    slope: round.slope,
    rating: round.rating,
    ratingHoles: round.ratingHoles,
    advancedHoles: holes.some((h) => typeof h.strokeIndex === 'number'),
    holesSource: 'saved',
    imported: null,
    source: n === 18 ? holes.map((h) => ({ ...h })) : behind,
    nine,
    savedNote: null,
  };
}

/**
 * A nine played off a longer card, written back into that card.
 *
 * Pars go across as they are. Stroke indexes do not: on the nine they are
 * re-ranked 1–9 (see `sliceCourseHoles`), so copying them would put a second
 * set of 1–9 into an eighteen's 1–18. What is carried is their order — the
 * nine's own card indexes are handed back out in the order the nine now ranks
 * them, which is the card unchanged when nothing was re-ranked. When either
 * side has no full ranking to work from, the card keeps its own.
 *
 * Matched by position, not hole number: a back nine is the card's last nine,
 * which on a 27-hole card is not holes 10–18.
 */
export function mergeNineIntoCard(card: Hole[], nineHoles: Hole[], nine: Nine): Hole[] {
  const offset = nine === 'back' ? card.length - nineHoles.length : 0;
  const out = card.map((h) => ({ ...h }));
  nineHoles.forEach((h, i) => {
    if (out[offset + i]) out[offset + i].par = h.par;
  });
  const cardSIs = nineHoles.map((_, i) => out[offset + i]?.strokeIndex);
  const ranks = nineHoles.map((h) => h.strokeIndex);
  const isRanking = [...ranks].sort((a, b) => (a ?? 0) - (b ?? 0)).every((r, i) => r === i + 1);
  if (isRanking && cardSIs.every((si): si is number => typeof si === 'number')) {
    const sorted = [...cardSIs].sort((a, b) => a - b);
    nineHoles.forEach((_, i) => {
      out[offset + i].strokeIndex = sorted[(ranks[i] as number) - 1];
    });
  }
  return out;
}

export interface CourseToSave {
  holes: Hole[];
  slope: number | undefined;
  rating: number | undefined;
}

/**
 * What "Save this course" writes, or why it will not.
 *
 * Saving used to write the holes on screen under the course's name, so
 * playing nine off a saved eighteen and saving replaced the eighteen with
 * that nine — renumbered, re-ranked, and still carrying the eighteen's
 * rating. The course is the card; a nine is only a way of playing it, and
 * loading the card offers either nine again. So when the holes on screen are
 * cut from a loaded card, it is the card that is saved, with what was edited
 * on screen written into it.
 *
 * A shorter card is never written over a longer one of the same name: that
 * is a different course typed under a name already taken (or a 27-hole card
 * loaded as its first eighteen), and replacing it would lose holes nobody
 * can see from here. The user is asked to name it apart instead — saving it
 * alongside would leave two courses the list cannot tell apart.
 */
export function courseToSave(s: {
  name: string;
  holes: Hole[];
  source: Hole[] | null;
  nine: Nine;
  slope: number | undefined;
  rating: number | undefined;
  ratingHoles: number | undefined;
  existing: SavedCourse | undefined;
}): CourseToSave | { refused: string } {
  const holes =
    s.source && s.source.length > s.holes.length
      ? mergeNineIntoCard(s.source, s.holes, s.nine)
      : s.holes.map((h) => ({ number: h.number, par: h.par, strokeIndex: h.strokeIndex }));
  const kept = s.existing?.holes.length ?? 0;
  if (kept > holes.length) {
    return {
      refused: `“${s.existing!.name}” is already saved with ${kept} holes, and saving these ${holes.length} would replace it. Give this course a different name to keep both.`,
    };
  }
  // A rating is only true of the holes it was taken for. One on screen for a
  // different count (typed while playing the nine) is not saved onto the
  // card; the card's own, when it has one, stays.
  const rating =
    (s.ratingHoles ?? s.holes.length) === holes.length
      ? s.rating
      : kept === holes.length
        ? s.existing?.rating
        : undefined;
  return { holes, slope: s.slope, rating };
}

/** What the screen reads off the state, recomputed every render. */
export interface DerivedCourse {
  /** The holes the rating covers — the number it is judged against. */
  ratedHoles: number;
  /**
   * Whether these holes carry figures good enough to work a course handicap
   * out from an Index. Both have to be plausible: a slope alone, or a rating
   * left over from a different number of holes, would produce a confident
   * wrong answer rather than no answer.
   */
  rated: boolean;
  /** The course handicap an Index is worth here, for showing beside the field. */
  derivedHandicap: (index: number | undefined) => number | null;
  /** What looks wrong with an imported card, re-read so a fix clears its line. */
  importIssues: string[];
  /** Only surfaced while the stroke index editor is open. */
  siProblem: StrokeIndexProblem | null;
}

/**
 * True while no hole carries a stroke index of the golfer's own: every one
 * blank or still in hole order. Opening the stroke-index editor seeds 1..N,
 * which places the strokes no differently from having none, so that does not
 * count as one entered.
 */
export function noCustomRanking(holes: readonly Hole[]): boolean {
  return holes.every((h, i) => typeof h.strokeIndex !== 'number' || h.strokeIndex === i + 1);
}

export function deriveCourse(s: CourseState): DerivedCourse {
  // Judged against the holes the rating covers, not the holes being played —
  // otherwise an eighteen-hole rating loaded to play nine reads as implausible
  // and the Index column never appears.
  const ratedHoles = s.ratingHoles ?? s.holes.length;
  const rated = validSlope(s.slope) && validRating(s.rating, ratedHoles);
  const playingPar = rated ? s.holes.reduce((sum, h) => sum + h.par, 0) : 0;
  const derivedHandicap = (index: number | undefined): number | null => {
    if (!rated || index == null || Number.isNaN(index)) return null;
    return courseHandicap({
      index,
      slope: s.slope as number,
      rating: s.rating as number,
      ratingHoles: ratedHoles,
      playingHoles: s.holes.length,
      playingPar,
    });
  };
  const importIssues =
    (s.holesSource === 'search' || s.holesSource === 'scan') && s.imported
      ? [
          ...estimatedHoleIssues(
            s.holes,
            s.imported.estimated ?? [],
            s.imported.listedPar,
            s.imported.raw.length
          ),
          // "Holes are ranked in order until you enter the real ones": once
          // they have been entered, it has stopped being true.
          ...(noCustomRanking(s.holes) ? cardNoteIssues(s.imported.notes) : []),
          ...scorecardIssues(s.holes, s.imported.expected, s.imported.raw, {
            parCard: s.source ?? s.holes,
            estimated: s.imported.estimated,
          }),
        ]
      : [];
  return { ratedHoles, rated, derivedHandicap, importIssues, siProblem: strokeIndexProblem(s.holes) };
}
