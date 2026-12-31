import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { todayIso } from '../roundDate';
import { useCovered } from '../cover';
import type {
  Round,
  Player,
  Hole,
  SavedCourse,
  LeagueTeam,
  LeagueRules,
  SavedLeaguePreset,
} from '../types';
import { DEFAULT_OPTIONS } from '../types';
import {
  uid,
  listCourses,
  saveCourse,
  deleteCourse,
  listRounds,
  listLeaguePresets,
  saveLeaguePreset,
  deleteLeaguePreset,
  getAliases,
  COURSES_KEY,
  LEAGUE_PRESETS_KEY,
} from '../storage';
import { nameKey, peopleOn, resolveName } from '../people';
import { notSavedReason } from '../notSaved';
import { CourseSearch } from '../components/CourseSearch';
import { SavedCourseList } from '../components/SavedCourseList';
import { ParGrid } from '../components/ParGrid';
import { StrokeIndexNote } from '../components/StrokeIndexNote';
import { RecentChips } from '../components/RosterChips';
import { sliceCourseHoles, type FetchedCourse } from '../courses/openGolfApi';
import {
  detectNearbyCourses,
  resolveCourseByName,
  supportsGeolocation,
  type NearbyCourseHit,
} from '../courses/nearbyCourses';
import { strokeIndexProblem } from '../games/strokeIndex';
import { cardNoteIssues, sortedParIssue } from '../courses/validate';
import type { CardNote } from '../courses/cardCheck';
import { courseToSave, mergeNineIntoCard, noCustomRanking } from './setup/courseState';
import { StarIcon, GearIcon, TrophyIcon, ShareIcon } from '../icons';
import { SetupRow } from '../components/SetupRow';
import { LeagueHcpHelper } from '../components/LeagueHcpHelper';
import {
  cleanLeagueRules,
  leagueRulesSummary,
  resolveLeagueRules,
  LEAGUE_MAX_SCORE,
  LEAGUE_MAX_SHOTS,
  type ResolvedLeagueRules,
} from '../games/league';
import { leagueHistory } from '../games/leagueHandicap';
import { leagueCourseSummary } from '../setupSummary';
import { buildRoster, type RosterEntry } from '../roster';
import { wholeStrokes } from '../numberInput';
import { SendRound } from '../lazyScreens';
import { ScanCard } from '../components/ScanCard';
import { SettingsSheet } from '../components/SettingsSheet';
import { PillDeleteButton } from './setup/PlayersSection';
import { revealDiscardPrompt } from '../reveal';

interface Props {
  onCancel: () => void;
  onStart: (round: Round) => void;
  /** Absent where there is nowhere to go, e.g. in tests that do not need it. */
  onStandings?: () => void;
  /** Arriving or selected league preset to prefill course + rules on mount. */
  initialPreset?: SavedLeaguePreset | null;
}

interface TeamState {
  a: Player;
  b: Player;
  /** League rule: a team one short. That slot plays no match of its own. */
  absent?: 'a' | 'b';
}

type Nine = 'front' | 'back';

const makeHoles = (nine: Nine): Hole[] => {
  const start = nine === 'back' ? 10 : 1;
  return Array.from({ length: 9 }, (_, i) => ({ number: start + i, par: 4, strokeIndex: i + 1 }));
};

const newPlayer = (): Player => ({ id: uid(), name: '', handicap: undefined });

/**
 * Whether a team's B player has the lower handicap, and so will play A. Never
 * for a team one short: the one player there plays their original opponent.
 */
const swapped = (t: TeamState): boolean =>
  !t.absent && t.a.handicap != null && t.b.handicap != null && t.b.handicap < t.a.handicap;

/** The team with its lower handicap in the A slot. */
const inOrder = (t: TeamState): TeamState => (swapped(t) ? { a: t.b, b: t.a } : t);

interface InitialLeagueCourse {
  course: string;
  nine: Nine;
  holes: Hole[];
  source: Hole[] | null;
  slope: number | undefined;
  rating: number | undefined;
  ratingHoles: number | undefined;
  fromLastRound: boolean;
}

function courseFromPreset(preset: SavedLeaguePreset): InitialLeagueCourse | null {
  const c = preset.course;
  if (!c || !c.name.trim() || c.holes.length === 0) return null;
  const applied = sliceCourseHoles(c.holes, 9, { nine: 'front' });
  return {
    course: c.name.trim(),
    nine: 'front',
    holes: applied,
    source: c.holes.length >= 18 ? sliceCourseHoles(c.holes, 18) : null,
    slope: c.slope,
    rating: c.rating,
    ratingHoles: c.holes.length,
    fromLastRound: false,
  };
}

/**
 * Recalls the course from the most recent league night so regulars don't have
 * to reload their home course every week. Un-rotates shotgun-started holes
 * back into 1–9 / 10–18 order and attaches the saved 18-hole card behind it
 * when available so flipping Front 9 / Back 9 loads the other nine cleanly.
 */
function initialLeagueCourse(
  rounds: Round[],
  saved: SavedCourse[],
  preset?: SavedLeaguePreset | null
): InitialLeagueCourse | null {
  if (preset) {
    const fromP = courseFromPreset(preset);
    if (fromP) return fromP;
  }
  const last = rounds.find((r) => !!r.options.league);
  const name = last?.course?.trim();
  if (!last || !name || last.holes.length !== 9) return null;
  const ordered = [...last.holes].sort((a, b) => a.number - b.number).map((h) => ({ ...h }));
  const nine: Nine = ordered[0].number >= 10 ? 'back' : 'front';
  const match = saved.find(
    (c) => c.name.trim().toLowerCase() === name.toLowerCase() && c.holes.length >= 18
  );
  const source =
    match &&
    sliceCourseHoles(match.holes, 9, { nine }).every(
      (h, i) => h.number === ordered[i].number && h.par === ordered[i].par
    )
      ? sliceCourseHoles(match.holes, 18)
      : null;
  return {
    course: name,
    nine,
    holes: ordered,
    source,
    slope: match?.slope,
    rating: match?.rating,
    ratingHoles: match ? match.holes.length : undefined,
    fromLastRound: true,
  };
}

/** Team 1's two player names from the most recent league night, if both were named. */
function lastTeamOneNames(rounds: Round[]): [string, string] | null {
  const last = rounds.find((r) => !!r.options.league);
  const t0 = last?.options.league?.teams[0];
  if (!last || !t0) return null;
  const nameOf = (id: string, absentSlot: 'a' | 'b') =>
    t0.absent === absentSlot
      ? (t0.absentName?.trim() ?? '')
      : (last.players.find((p) => p.id === id)?.name.trim() ?? '');
  const a = nameOf(t0.aId, 'a');
  const b = nameOf(t0.bId, 'b');
  return a && b ? [a, b] : null;
}

/** Recent roster prioritized with players who have played league nights first. */
function buildLeagueRoster(rounds: Round[]): RosterEntry[] {
  const leagueRounds = rounds.filter((r) => !!r.options.league);
  const leagueEntries = buildRoster(leagueRounds);
  const allEntries = buildRoster(rounds);
  const seen = new Set(leagueEntries.map((e) => nameKey(e.name)));
  const rest = allEntries.filter((e) => !seen.has(nameKey(e.name)));
  return [...leagueEntries, ...rest];
}

export function LeagueSetup({ onCancel, onStart, onStandings, initialPreset = null }: Props) {
  // Read once on mount so history-derived hints and chips never shift mid-typing.
  const [pastRounds] = useState<Round[]>(() => listRounds());
  const [courses, setCourses] = useState<SavedCourse[]>(() => listCourses());
  const [presets, setPresets] = useState<SavedLeaguePreset[]>(() => listLeaguePresets());
  // Read again as an arriving link goes: it may have saved a course or a
  // league setup while this screen stayed mounted under it.
  const covered = useCovered();
  const [wasCovered, setWasCovered] = useState(covered);
  if (wasCovered !== covered) {
    setWasCovered(covered);
    if (!covered) {
      setCourses(listCourses());
      setPresets(listLeaguePresets());
    }
  }
  const aliases = useMemo(() => getAliases(), []);

  const leagueNights = useMemo(
    () => pastRounds.filter((r) => r.options.league && r.status === 'finished').length,
    [pastRounds]
  );

  const defaultPreset = initialPreset ?? presets[0] ?? null;

  const initialCourse = useMemo(
    () => initialLeagueCourse(pastRounds, courses, defaultPreset),
    // Seeded on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const rememberedCourse = initialCourse?.fromLastRound ? initialCourse.course : '';
  const [cardFromLast, setCardFromLast] = useState(() => rememberedCourse !== '');
  const [course, setCourse] = useState(() => initialCourse?.course ?? '');
  /**
   * Collapses the course search / scan / saved-course picker once a league
   * course is already set (e.g. recalled from last Thursday or a saved league
   * preset), keeping Front 9 / Back 9 and the Teams front and center while
   * letting you tap "Change" anytime.
   */
  const [coursePickerOpen, setCoursePickerOpen] = useState(() => !initialCourse?.course);
  /**
   * The course's slope and rating, carried only so saving a course from here
   * does not wipe figures it already had. A league night does not use them:
   * league handicaps are the league's own stroke counts (90% of a player's
   * recent average over par), not a Handicap Index to convert, so the screen
   * no longer asks for either — entered, they turned every league handicap
   * into the wrong number.
   */
  const [slope, setSlope] = useState<number | undefined>(() => initialCourse?.slope);
  const [rating, setRating] = useState<number | undefined>(() => initialCourse?.rating);
  const [ratingHoles, setRatingHoles] = useState<number | undefined>(() => initialCourse?.ratingHoles);
  const [nine, setNine] = useState<Nine>(() => initialCourse?.nine ?? 'front');
  const [holes, setHoles] = useState<Hole[]>(() => initialCourse?.holes ?? makeHoles('front'));
  // Full scorecard behind the current nine (18 holes when loaded from a course),
  // so switching Front/Back re-slices the correct pars/indexes instead of just
  // relabeling. Null when holes were entered by hand.
  const [source, setSource] = useState<Hole[] | null>(() => initialCourse?.source ?? null);
  const [startHole, setStartHole] = useState(() => (initialCourse?.nine === 'back' ? 10 : 1));
  const [rules, setRules] = useState<ResolvedLeagueRules>(() => {
    const seedRules =
      defaultPreset?.rules ?? pastRounds.find((r) => !!r.options.league)?.options.league?.rules;
    return resolveLeagueRules(seedRules);
  });
  const [activePresetName, setActivePresetName] = useState<string>(
    () => defaultPreset?.name ?? ''
  );
  const [rulesOpen, setRulesOpen] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [presetNote, setPresetNote] = useState('');
  const [sendingPreset, setSendingPreset] = useState<SavedLeaguePreset | null>(null);

  const [teams, setTeams] = useState<TeamState[]>([
    { a: newPlayer(), b: newPlayer() },
    { a: newPlayer(), b: newPlayer() },
  ]);
  const [lastTeam, setLastTeam] = useState(0);
  const [savedNote, setSavedNote] = useState(() =>
    initialPreset ? `Loaded "${initialPreset.name}"` : ''
  );
  const [error, setError] = useState('');
  // The pars/stroke-index grid is the biggest block on this screen and is
  // almost always left at its defaults, but the Front/Back toggle above it is
  // the one control a league night genuinely changes. Collapsing the grid
  // keeps that toggle reachable without scrolling past 200px of selects.
  const [courseDetailOpen, setCourseDetailOpen] = useState(false);
  // Why course search left the loaded card's stroke index out (`CardNote`).
  // A league match is scored net, so "par only" needs its reason on screen.
  // Belongs to that card: cleared when another course loads or it is saved.
  const [cardNotes, setCardNotes] = useState<CardNote[]>([]);
  const [importedEstimatedIndices, setImportedEstimatedIndices] = useState<number[]>([]);
  const [importedParCardLen, setImportedParCardLen] = useState<number | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [dirty, setDirty] = useState(false);
  // How many times Back has asked to leave with unsaved edits; 0 = the prompt is shut.
  // Keyed on the count, so another tap remounts the prompt and brings it back into
  // view (and focus) if it has been scrolled away under the pinned header.
  const [confirmBack, setConfirmBack] = useState(0);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const [sendingCourse, setSendingCourse] = useState<SavedCourse | null>(null);
  /** Brand-new players whose handicap tonight's score will set (by player id). */
  const [firstNight, setFirstNight] = useState<string[]>([]);
  /** Which teams have the "player short tonight?" control open. */
  const [shortOpen, setShortOpen] = useState<boolean[]>([false, false]);

  // Nearby GPS course lookup
  const courseInputRef = useRef<HTMLInputElement>(null);
  const nearbyAbort = useRef<AbortController | null>(null);
  const [nearby, setNearby] = useState<NearbyCourseHit[]>([]);
  const [nearbyBusy, setNearbyBusy] = useState(false);
  const [pickingNearby, setPickingNearby] = useState<string | null>(null);
  const [nearbyErr, setNearbyErr] = useState<string | null>(null);
  const canGeo = supportsGeolocation();

  useEffect(() => () => nearbyAbort.current?.abort(), []);

  // Roster autocomplete & recent player chips
  const roster = useMemo(() => buildLeagueRoster(pastRounds), [pastRounds]);
  const knownNames = useMemo(() => {
    const seen = new Map<string, string>();
    const ordered = [
      ...pastRounds.filter((r) => !!r.options.league),
      ...pastRounds.filter((r) => !r.options.league),
    ];
    for (const r of ordered) {
      for (const p of peopleOn(r)) {
        const k = nameKey(p.name);
        if (k && !seen.has(k)) seen.set(k, p.name.trim());
      }
    }
    return [...seen.values()];
  }, [pastRounds]);
  const lastPair = useMemo(() => lastTeamOneNames(pastRounds), [pastRounds]);
  const inForm = new Set(
    teams.flatMap((t) => [nameKey(t.a.name), nameKey(t.b.name)]).filter(Boolean)
  );
  const openSlotIn = (ti: number): 'a' | 'b' | null => {
    const t = teams[ti];
    if (!t) return null;
    if (t.absent !== 'a' && !t.a.name.trim()) return 'a';
    if (t.absent !== 'b' && !t.b.name.trim()) return 'b';
    return null;
  };
  const chipTarget = [lastTeam, 0, 1].find((ti) => openSlotIn(ti) !== null);
  const recent =
    chipTarget === undefined ? [] : roster.filter((e) => !inForm.has(nameKey(e.name)));
  const showLastPair =
    lastPair !== null &&
    !teams[0].a.name.trim() &&
    !teams[0].b.name.trim() &&
    !teams[0].absent;

  const switchNine = (n: Nine) => {
    setDirty(true);
    setNine(n);
    // Keep the same position within the nine (e.g. start hole 5 → 14).
    setStartHole((s) => (n === 'back' ? (s <= 9 ? s + 9 : s) : s > 9 ? s - 9 : s));
    if (source && source.length >= 18) {
      setHoles(sliceCourseHoles(source, 9, { nine: n }));
    } else {
      // Manual entry or a 9-hole source: keep pars/indexes, just renumber.
      const start = n === 'back' ? 10 : 1;
      setHoles((hs) => hs.map((h, i) => ({ ...h, number: start + i })));
    }
  };

  const updatePlayer = (ti: number, role: 'a' | 'b', patch: Partial<Player>) => {
    setDirty(true);
    setTeams((ts) =>
      ts.map((t, i) => (i === ti ? { ...t, [role]: { ...t[role], ...patch } } : t))
    );
  };

  const addFromRoster = (ti: number, entry: RosterEntry) => {
    const slot = openSlotIn(ti);
    if (!slot) return;
    updatePlayer(ti, slot, { name: entry.name });
  };

  const useLastPair = () => {
    if (!lastPair) return;
    setDirty(true);
    setTeams((ts) =>
      ts.map((t, i) =>
        i === 0
          ? {
              ...t,
              a: { ...t.a, name: lastPair[0] },
              b: { ...t.b, name: lastPair[1] },
            }
          : t
      )
    );
  };

  const setPar = (n: number, par: number) => {
    setDirty(true);
    const pos = holes.findIndex((h) => h.number === n);
    setHoles((hs) => hs.map((h) => (h.number === n ? { ...h, par } : h)));
    setSource((src) => {
      if (!src || pos < 0) return src;
      // Match `mergeNineIntoCard`: slice positions own the edit, even if a live
      // card arrived with duplicate or nonconsecutive hole numbers.
      const offset = nine === 'back' ? src.length - holes.length : 0;
      const idx = offset + pos;
      if (idx < 0 || idx >= src.length) return src;
      return src.map((h, i) => (i === idx ? { ...h, par } : h));
    });
    if (pos >= 0) {
      const cardIdx =
        source && source.length >= holes.length
          ? (nine === 'back' ? source.length - holes.length : 0) + pos
          : pos;
      setImportedEstimatedIndices((est) =>
        est.includes(cardIdx) ? est.filter((x) => x !== cardIdx) : est
      );
    }
  };
  const setSI = (n: number, si: number | undefined) => {
    setDirty(true);
    setHoles((hs) => hs.map((h) => (h.number === n ? { ...h, strokeIndex: si } : h)));
  };

  const clearRememberedCourse = () => {
    nearbyAbort.current?.abort();
    setDirty(true);
    setCardFromLast(false);
    setCourse('');
    setSource(null);
    setCardNotes([]);
    setImportedEstimatedIndices([]);
    setImportedParCardLen(null);
    setSlope(undefined);
    setRating(undefined);
    setRatingHoles(undefined);
    setNine('front');
    setHoles(makeHoles('front'));
    setStartHole(1);
    setSavedNote('');
    setCoursePickerOpen(true);
    setTimeout(() => courseInputRef.current?.focus(), 0);
  };

  const loadCourse = (c: SavedCourse) => {
    nearbyAbort.current?.abort();
    setDirty(true);
    setCardFromLast(false);
    setCourse(c.name);
    setSource(c.holes);
    setCardNotes([]);
    setImportedEstimatedIndices([]);
    setImportedParCardLen(null);
    setHoles(sliceCourseHoles(c.holes, 9, { nine }));
    setSlope(c.slope);
    setRating(c.rating);
    setRatingHoles(c.holes.length);
    setCoursePickerOpen(false);
    setSavedNote(`Loaded "${c.name}" — ${nine === 'back' ? 'back 9' : 'front 9'}`);
  };
  const saveFavorite = () => {
    const name = course.trim();
    if (!name) return setError('Add a course name before saving.');
    const existing = courses.find((c) => c.name.toLowerCase() === name.toLowerCase());
    // The nine on screen is how tonight is played, not the course: one cut
    // from a loaded card saves as that card, so the back nine next week is
    // still there to pick. See courseToSave.
    const out = courseToSave({ name, holes, source, nine, slope, rating, ratingHoles, existing });
    if ('refused' in out) {
      setSavedNote('');
      setError(out.refused);
      return;
    }
    const saved = saveCourse({ id: existing?.id ?? uid(), name, ...out });
    if (!saved) {
      setSavedNote('');
      setError(`Not saved. This course wasn’t kept. ${notSavedReason(COURSES_KEY)}`);
      return;
    }
    setCourses(listCourses());
    setError('');
    // Kept as the golfer's own now; the caveat was about the search's copy.
    setCardNotes([]);
    setImportedEstimatedIndices([]);
    setImportedParCardLen(null);
    setSavedNote(
      out.holes.length > holes.length ? `Saved "${name}" — all ${out.holes.length} holes` : `Saved "${name}"`
    );
  };
  const removeCourse = (id: string) => {
    if (!deleteCourse(id)) {
      setSavedNote('');
      setError(`Not saved. That course wasn’t deleted. ${notSavedReason(COURSES_KEY, true)}`);
    }
    setCourses(listCourses());
  };

  const buildCurrentPreset = (name: string, existingId?: string): SavedLeaguePreset => {
    const courseName = course.trim();
    let bundledCourse: SavedLeaguePreset['course'];
    if (courseName) {
      const fullHoles =
        source && source.length > holes.length
          ? mergeNineIntoCard(source, holes, nine)
          : holes.map((h) => ({ number: h.number, par: h.par, strokeIndex: h.strokeIndex }));
      bundledCourse = {
        name: courseName,
        holes: fullHoles,
        ...(slope != null ? { slope } : {}),
        ...(rating != null && (ratingHoles ?? holes.length) === fullHoles.length ? { rating } : {}),
      };
    }
    const cleaned = cleanLeagueRules(rules);
    return {
      id: existingId ?? uid(),
      name: name.trim(),
      ...(bundledCourse ? { course: bundledCourse } : {}),
      ...(cleaned ? { rules: cleaned } : {}),
      updatedAt: Date.now(),
    };
  };

  const applyPreset = (p: SavedLeaguePreset) => {
    setDirty(true);
    setActivePresetName(p.name);
    setRules(resolveLeagueRules(p.rules));
    if (p.course && p.course.holes.length > 0) {
      setCardFromLast(false);
      setCourse(p.course.name);
      const nextSource = p.course.holes.length >= 18 ? sliceCourseHoles(p.course.holes, 18) : null;
      setSource(nextSource);
      setCardNotes([]);
      setImportedEstimatedIndices([]);
      setImportedParCardLen(null);
      const nextNine: Nine = nextSource ? nine : 'front';
      setNine(nextNine);
      setHoles(sliceCourseHoles(p.course.holes, 9, { nine: nextNine }));
      setStartHole(nextNine === 'back' ? 10 : 1);
      setSlope(p.course.slope);
      setRating(p.course.rating);
      setRatingHoles(p.course.holes.length);
      setCoursePickerOpen(false);
    }
    setPresetNote(`Loaded "${p.name}"`);
    setError('');
  };

  const saveCurrentPreset = (andShare: boolean) => {
    const name = presetNameInput.trim();
    if (!name) return;
    const existing = presets.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
    const preset = buildCurrentPreset(name, existing?.id);
    if (!saveLeaguePreset(preset)) {
      setError(`Not saved. This league preset wasn’t kept. ${notSavedReason(LEAGUE_PRESETS_KEY)}`);
      return;
    }
    setPresets(listLeaguePresets());
    setActivePresetName(preset.name);
    setSavingPreset(false);
    setPresetNameInput('');
    setPresetNote(`Saved "${preset.name}"`);
    setError('');
    if (andShare) setSendingPreset(preset);
  };

  const removePreset = (id: string) => {
    if (!deleteLeaguePreset(id)) {
      setError(`Not saved. That league preset wasn’t deleted. ${notSavedReason(LEAGUE_PRESETS_KEY, true)}`);
    }
    setPresets(listLeaguePresets());
  };

  const loadFromApi = (c: FetchedCourse) => {
    if (c.holes.length < 9) {
      setError(`"${c.name}" has no full 9-hole scorecard in the database.`);
      return;
    }
    const backOnly = c.holes.length < 18 && c.holes[0]?.number === 10;
    const switchedToFront = nine === 'back' && c.holes.length < 18 && !backOnly;
    const targetNine: Nine = backOnly ? 'back' : switchedToFront ? 'front' : nine;

    nearbyAbort.current?.abort();
    setDirty(true);
    setCardFromLast(false);
    setCourse(c.name);
    setSource(c.holes.length >= 18 ? c.holes : null);
    setCardNotes(c.notes ?? []);
    const estSet = new Set(c.estimated ?? []);
    setImportedEstimatedIndices(
      c.holes.reduce<number[]>((acc, h, i) => (estSet.has(h.number) ? [...acc, i] : acc), [])
    );
    setImportedParCardLen(c.holes.length);
    // Opened so the holes the note is about are in view.
    if (c.notes?.length || sortedParIssue(c.holes, c.estimated)) setCourseDetailOpen(true);
    if (switchedToFront) {
      setNine('front');
      setStartHole((s) => (s > 9 ? s - 9 : s));
    } else if (backOnly && nine !== 'back') {
      setNine('back');
      setStartHole((s) => (s <= 9 ? s + 9 : s));
    }
    // Search carries no slope or rating. The last saved course's, left in
    // place, would be saved onto this one along with its holes.
    setSlope(undefined);
    setRating(undefined);
    setRatingHoles(undefined);
    const applied = sliceCourseHoles(c.holes, 9, { nine: targetNine });
    setHoles(applied);
    setCoursePickerOpen(false);
    setError('');
    const label = targetNine === 'back' ? 'back 9' : 'front 9';
    // The offline course list fills holes it has no entry for at par 4; name
    // the ones tonight is played on so they get checked against the card.
    const guessed = applied.filter((h) => c.estimated?.includes(h.number)).map((h) => h.number);
    const check = guessed.length
      ? ` (${guessed.length === 1 ? 'hole' : 'holes'} ${guessed.join(', ')} not in the offline list, set to par 4 — check the card)`
      : '';
    const switchedNotice = switchedToFront
      ? ' — only 9 holes in database, switched to Front 9'
      : '';
    setSavedNote(
      (applied.some((h) => typeof h.strokeIndex === 'number')
        ? `Loaded ${label} of "${c.name}" — par + stroke index`
        : c.notes?.length
          ? `Loaded ${label} of "${c.name}" — par only (stroke index left out)`
          : `Loaded ${label} of "${c.name}" — par only`) +
        check +
        switchedNotice
    );
  };

  const loadFromScan = (c: FetchedCourse) => {
    nearbyAbort.current?.abort();
    setDirty(true);
    setCardFromLast(false);
    const backOnly = c.holes.length <= 9 && c.holes[0]?.number === 10;
    const nextNine: Nine = backOnly ? 'back' : c.holes.length < 18 ? 'front' : nine;
    const applied = sliceCourseHoles(c.holes, 9, { nine: nextNine });
    if (c.name) setCourse(c.name);
    setCardNotes([]);
    const estSet = new Set(c.estimated ?? []);
    setImportedEstimatedIndices(
      c.holes.reduce<number[]>((acc, h, i) => (estSet.has(h.number) ? [...acc, i] : acc), [])
    );
    setImportedParCardLen(c.holes.length);
    setNine(nextNine);
    setStartHole(applied[0]?.number ?? (nextNine === 'back' ? 10 : 1));
    setSource(c.holes.length >= 18 ? sliceCourseHoles(c.holes, 18) : null);
    setSlope(undefined);
    setRating(undefined);
    setRatingHoles(undefined);
    setHoles(applied);
    setCoursePickerOpen(false);
    setCourseDetailOpen(true);
    setError('');
    const named = c.name ? `"${c.name}" ` : '';
    setSavedNote(
      applied.some((h) => typeof h.strokeIndex === 'number')
        ? `Loaded ${named}from your photo — check pars & stroke index`
        : `Loaded ${named}from your photo — par only`
    );
  };

  const findNearby = async () => {
    nearbyAbort.current?.abort();
    const ctrl = new AbortController();
    nearbyAbort.current = ctrl;
    setNearbyBusy(true);
    setNearbyErr(null);
    const res = await detectNearbyCourses(ctrl.signal);
    if (ctrl.signal.aborted) return;
    setNearbyBusy(false);
    if (!res.ok) {
      if (res.error) setNearbyErr(res.error);
      return;
    }
    setNearby(res.courses);
  };

  const pickNearby = async (hit: NearbyCourseHit) => {
    if (pickingNearby) return;
    nearbyAbort.current?.abort();
    const ctrl = new AbortController();
    nearbyAbort.current = ctrl;
    setPickingNearby(hit.name);
    setNearbyErr(null);
    const full = await resolveCourseByName(hit.name, ctrl.signal);
    if (ctrl.signal.aborted) return;
    setPickingNearby(null);
    if (full) {
      loadFromApi(full);
    } else {
      setDirty(true);
      setCardFromLast(false);
      setCourse(hit.name);
      setCardNotes([]);
      setImportedEstimatedIndices([]);
      setImportedParCardLen(null);
    }
    setNearby([]);
  };

  const start = () => {
    // Everyone who is actually there. An absent slot needs no name or number.
    const allPlayers = teams.flatMap((t) =>
      (['a', 'b'] as const).filter((r) => t.absent !== r).map((r) => t[r])
    );
    if (allPlayers.some((p) => !p.name.trim()))
      return setError('Name every player who is playing (A and B on each team).');

    // Season standings find a player by name, so two players under one name
    // are one record there: both nights' points land on a single "Mike".
    // New Round's check, names merged before included; an absent slot that
    // was named counts too, since its forfeit is recorded under that name.
    const liveAliases = getAliases();
    const seen = new Map<string, string>();
    for (const t of teams) {
      for (const r of ['a', 'b'] as const) {
        const typed = resolveName(t[r].name, liveAliases).trim();
        const k = nameKey(typed);
        if (!k) continue;
        const other = seen.get(k);
        if (other !== undefined)
          return setError(`Two players are called ${other} — add an initial to one of them.`);
        seen.set(k, typed);
      }
    }
    // A number to score off is mandatory for a league: every match (A, B,
    // Team) is net, so a blank must not silently become scratch.
    const needsNumber = (p: Player) => !firstNight.includes(p.id);
    if (
      allPlayers.some(
        (p) => needsNumber(p) && (p.handicap == null || Number.isNaN(p.handicap))
      )
    ) {
      return setError('Enter a handicap for every player — league scoring needs it.');
    }

    // When autoOrderAB is enabled (default), the lower handicap of each team
    // plays A, whichever slot they were typed into; a tie keeps the order entered.
    const ordered = rules.autoOrderAB ? teams.map((t) => inOrder(t)) : teams;
    const players: Player[] = ordered
      .flatMap((t) => (['a', 'b'] as const).filter((r) => t.absent !== r).map((r) => t[r]))
      .map((p) => ({
        id: p.id,
        name: p.name.trim(),
        // A first-night player carries no number: tonight's score sets it.
        handicap: firstNight.includes(p.id) ? undefined : wholeStrokes(p.handicap),
      }));
    const leagueTeam = (t: TeamState): LeagueTeam => {
      const team: LeagueTeam = {
        aId: t.absent === 'a' ? '' : t.a.id,
        bId: t.absent === 'b' ? '' : t.b.id,
      };
      if (t.absent) {
        team.absent = t.absent;
        const missing = t[t.absent].name.trim();
        if (missing) team.absentName = missing;
      }
      return team;
    };

    // Rotate holes into play order so the round starts on the chosen hole
    // (e.g. start on 5 → 5,6,7,8,9,1,2,3,4). Navigation, resume, and the
    // Finish button all follow the array order, so this is the whole feature.
    const si = holes.findIndex((h) => h.number === startHole);
    const playOrder = si <= 0 ? holes : [...holes.slice(si), ...holes.slice(0, si)];
    const cleanedRules: LeagueRules | undefined = cleanLeagueRules(rules);

    const round: Round = {
      id: uid(),
      course: course.trim() || undefined,
      date: todayIso(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      players,
      holes: playOrder,
      games: [],
      options: {
        ...DEFAULT_OPTIONS,
        league: {
          // League standard: each match (A, B, Team) is worth 1 point.
          pointsPerMatch: 1,
          teams: [leagueTeam(ordered[0]), leagueTeam(ordered[1])],
          ...(cleanedRules ? { rules: cleanedRules } : {}),
          ...(() => {
            const ids = players
              .filter((p) => firstNight.includes(p.id))
              .map((p) => p.id);
            return ids.length ? { firstNight: ids } : {};
          })(),
        },
      },
      scores: {},
      wolf: {},
      presses: [],
      status: 'in_progress',
    };
    onStart(round);
  };

  const siProblem = strokeIndexProblem(holes);
  const parCard = source ?? holes;
  const hasImportedEstimated = importedEstimatedIndices.some(
    (idx) => idx >= 0 && idx < parCard.length
  );
  const sortedParWarn =
    (importedParCardLen === 9 || importedParCardLen === 18) && !hasImportedEstimated
      ? sortedParIssue(parCard)
      : null;
  const cappedAtNine = rules.maxScore !== null || rules.maxStrokes !== null;

  return (
    <div className="screen setup">
      <header className="bar">
        <button
          ref={backBtnRef}
          className="btn-ghost icon back"
          onClick={() => (dirty ? setConfirmBack((n) => n + 1) : onCancel())}
          aria-label="Back"
        >
          ‹
        </button>
        <h1 tabIndex={-1}>Golf League</h1>
        <button className="btn-ghost icon" onClick={() => setShowSettings(true)} aria-label="Settings">
          <GearIcon size={20} />
        </button>
      </header>

      {confirmBack > 0 && (
        <div key={confirmBack} className="same-person" role="alert" ref={revealDiscardPrompt}>
          <p>Discard your changes and leave league setup?</p>
          <div className="same-person-actions">
            <button type="button" className="btn-secondary" onClick={onCancel}>
              Discard &amp; leave
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setConfirmBack(0);
                backBtnRef.current?.focus();
              }}
            >
              Keep editing
            </button>
          </div>
        </div>
      )}

      {onStandings && leagueNights > 0 && (
        <button className="standings-link" onClick={onStandings}>
          <TrophyIcon size={18} />
          <span className="standings-link-label">Season standings</span>
          <span className="standings-link-summary">
            {leagueNights} {leagueNights === 1 ? 'night' : 'nights'}
          </span>
          <span className="setup-row-chevron" aria-hidden="true">
            ›
          </span>
        </button>
      )}

      {/* Unified League Profile, Rules & Share QR card — surfaced up front so
          first-time visitors immediately see the active ruleset, can tweak it,
          or package course + rules into a pro-shop flyer QR in one tap. */}
      <section className="card league-config-card">
        <div className="league-config-head">
          <div className="league-config-title">
            <h2>{activePresetName || 'League setup'}</h2>
            <p className="league-config-summary">{leagueRulesSummary(rules)}</p>
          </div>
          <div className="league-config-actions">
            <button
              type="button"
              className={`save-crew-pill${savingPreset ? ' active' : ''}`}
              aria-expanded={savingPreset}
              onClick={() => {
                if (!savingPreset) {
                  setPresetNameInput(
                    activePresetName ||
                      (course.trim() ? `${course.trim()} League` : 'Thursday Night League')
                  );
                }
                setSavingPreset((v) => !v);
              }}
            >
              <ShareIcon size={13} /> {savingPreset ? 'Close' : 'Save / Share QR'}
            </button>
          </div>
        </div>

        {presets.length > 0 && (
          <div className="saved-crews league-presets" role="group" aria-label="Saved league setups">
            {presets.map((p) => (
              <span
                key={p.id}
                className={`saved-crew-pill${activePresetName.toLowerCase() === p.name.toLowerCase() ? ' active' : ''}`}
              >
                <button
                  type="button"
                  className="saved-crew-load"
                  onClick={() => applyPreset(p)}
                  aria-label={`Load league preset ${p.name}`}
                >
                  {p.name}
                </button>
                <button
                  type="button"
                  className="saved-crew-share"
                  onClick={() => setSendingPreset(p)}
                  aria-label={`Share league preset ${p.name}`}
                  title="Share link or QR"
                >
                  <ShareIcon size={13} />
                </button>
                <PillDeleteButton
                  label={`league preset ${p.name}`}
                  onDelete={() => removePreset(p.id)}
                />
              </span>
            ))}
          </div>
        )}

        {savingPreset && (
          <form
            className="league-preset-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveCurrentPreset(false);
            }}
          >
            <input
              type="text"
              className="save-crew-input"
              value={presetNameInput}
              onChange={(e) => setPresetNameInput(e.target.value)}
              placeholder={course.trim() ? `${course.trim()} League` : 'Thursday Night League'}
              maxLength={60}
              aria-label="League preset name"
              autoFocus
            />
            <div className="league-preset-form-btns">
              <button
                type="submit"
                className="btn-secondary small"
                disabled={!presetNameInput.trim()}
              >
                Save
              </button>
              <button
                type="button"
                className="btn-primary small"
                disabled={!presetNameInput.trim()}
                onClick={() => saveCurrentPreset(true)}
              >
                <ShareIcon size={14} /> Save &amp; Share QR
              </button>
              <button
                type="button"
                className="btn-ghost small"
                onClick={() => setSavingPreset(false)}
              >
                Cancel
              </button>
            </div>
            <p className="hint-inline">
              Packages this course and rule sheet into one link or QR code for your league or pro-shop flyer.
            </p>
          </form>
        )}

        {presetNote && <p className="hint-inline">{presetNote}</p>}

        <SetupRow
          label="League rules"
          summary={rulesOpen ? 'Hide' : 'Customize'}
          open={rulesOpen}
          onToggle={() => setRulesOpen((o) => !o)}
        >
          <div className="league-rules-body">
            <div className="league-rule-item">
              <span className="hcp-calc-cap">Stroke baseline</span>
              <div className="seg" role="group" aria-label="League stroke baseline">
                <button
                  type="button"
                  className={`seg-btn${rules.strokeBaseline === 'foursome' ? ' active' : ''}`}
                  aria-pressed={rules.strokeBaseline === 'foursome'}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, strokeBaseline: 'foursome' }));
                  }}
                >
                  Low of all 4
                </button>
                <button
                  type="button"
                  className={`seg-btn${rules.strokeBaseline === 'match' ? ' active' : ''}`}
                  aria-pressed={rules.strokeBaseline === 'match'}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, strokeBaseline: 'match' }));
                  }}
                >
                  Per match
                </button>
              </div>
              <p className="hint-inline">
                {rules.strokeBaseline === 'foursome'
                  ? 'Lowest handicap in the foursome plays off 0 in A, B, and Team.'
                  : 'A and B singles each play off the lower of their two players; Team off low of all 4.'}
              </p>
            </div>

            <div className="league-rule-item">
              <span className="hcp-calc-cap">Team match</span>
              <div className="seg" role="group" aria-label="League team match format">
                <button
                  type="button"
                  className={`seg-btn${rules.teamFormat === 'bestBall' ? ' active' : ''}`}
                  aria-pressed={rules.teamFormat === 'bestBall'}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, teamFormat: 'bestBall' }));
                  }}
                >
                  Better ball
                </button>
                <button
                  type="button"
                  className={`seg-btn${rules.teamFormat === 'combined' ? ' active' : ''}`}
                  aria-pressed={rules.teamFormat === 'combined'}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, teamFormat: 'combined' }));
                  }}
                >
                  Combined net
                </button>
              </div>
            </div>

            <div className="league-rule-item">
              <span className="hcp-calc-cap">Score &amp; stroke cap</span>
              <div className="seg" role="group" aria-label="League score and stroke cap">
                <button
                  type="button"
                  className={`seg-btn${cappedAtNine ? ' active' : ''}`}
                  aria-pressed={cappedAtNine}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({
                      ...r,
                      maxScore: LEAGUE_MAX_SCORE,
                      maxStrokes: LEAGUE_MAX_SHOTS,
                    }));
                  }}
                >
                  Cap at 9
                </button>
                <button
                  type="button"
                  className={`seg-btn${!cappedAtNine ? ' active' : ''}`}
                  aria-pressed={!cappedAtNine}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, maxScore: null, maxStrokes: null }));
                  }}
                >
                  No cap
                </button>
              </div>
              <p className="hint-inline">
                {cappedAtNine
                  ? 'At most 9 strokes in a match (1/hole) and max gross score of 9.'
                  : 'No max score per hole and full stroke differences (2/hole if needed).'}
              </p>
            </div>

            <div className="league-rule-item">
              <span className="hcp-calc-cap">A &amp; B matchups</span>
              <div className="seg" role="group" aria-label="League A and B ordering">
                <button
                  type="button"
                  className={`seg-btn${rules.autoOrderAB ? ' active' : ''}`}
                  aria-pressed={rules.autoOrderAB}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, autoOrderAB: true }));
                  }}
                >
                  Auto (low plays A)
                </button>
                <button
                  type="button"
                  className={`seg-btn${!rules.autoOrderAB ? ' active' : ''}`}
                  aria-pressed={!rules.autoOrderAB}
                  onClick={() => {
                    setDirty(true);
                    setRules((r) => ({ ...r, autoOrderAB: false }));
                  }}
                >
                  As entered
                </button>
              </div>
            </div>
          </div>
        </SetupRow>
      </section>

      {/* One unified Course card: collapses search / GPS / scan / saved courses
          once a league course is already set, keeping Front 9 / Back 9 and
          Pars & Stroke Index immediately reachable while letting you tap
          "Change" whenever you play somewhere else. */}
      <section className="card league-course">
        <div className="league-course-head">
          <div className="league-course-title">
            <h2>{course.trim() || 'Course'}</h2>
            <span className="league-course-sub">
              {nine === 'back' ? 'Back 9 (holes 10–18)' : 'Front 9 (holes 1–9)'}
            </span>
          </div>
          <div className="league-course-head-actions">
            {coursePickerOpen && canGeo && (
              <button
                type="button"
                className="nearby-btn"
                disabled={nearbyBusy}
                onClick={() => void findNearby()}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 21s-6-5.3-6-11a6 6 0 1 1 12 0c0 5.7-6 11-6 11z" />
                  <circle cx="12" cy="10" r="2.2" />
                </svg>
                {nearbyBusy ? 'Finding…' : 'Near you'}
              </button>
            )}
            {course.trim() && (
              <button
                type="button"
                className={`save-crew-pill${coursePickerOpen ? ' active' : ''}`}
                aria-expanded={coursePickerOpen}
                onClick={() => setCoursePickerOpen((o) => !o)}
              >
                {coursePickerOpen ? 'Done' : 'Change'}
              </button>
            )}
          </div>
        </div>

        {coursePickerOpen && (
          <div className="league-course-picker">
            {cardFromLast && rememberedCourse && (
              <p className="hint-inline course-same">
                {course.trim() === rememberedCourse
                  ? 'Same course as last league night.'
                  : `Pars and indexes are still from ${rememberedCourse}.`}{' '}
                <button type="button" className="btn-ghost" onClick={clearRememberedCourse}>
                  Play somewhere else
                </button>
              </p>
            )}

            {nearbyErr && (
              <p className="nearby-note" role="status">
                {nearbyErr}
              </p>
            )}
            {nearby.length > 0 && (
              <div className="nearby-list" role="list" aria-label="Courses near you">
                {nearby.map((hit) => (
                  <button
                    key={hit.name}
                    type="button"
                    className="nearby-chip"
                    disabled={pickingNearby !== null}
                    onClick={() => void pickNearby(hit)}
                  >
                    <span className="nearby-chip-name">{hit.name}</span>
                    <span className="nearby-chip-dist">
                      {pickingNearby === hit.name
                        ? 'loading…'
                        : hit.distanceMiles != null
                          ? `${hit.distanceMiles} mi`
                          : [hit.city, hit.state].filter(Boolean).join(', ')}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <CourseSearch
              value={course}
              onChange={(name) => {
                setDirty(true);
                setCourse(name);
              }}
              onPick={loadFromApi}
              inputRef={courseInputRef}
              placeholder="Course name (e.g. Deerfield)"
            />

            <ScanCard courseName={course} onApply={loadFromScan} />

            <SavedCourseList
              courses={courses}
              onLoad={loadCourse}
              onSend={(c) => setSendingCourse(c)}
              onRemove={removeCourse}
            />
          </div>
        )}

        <div className={`league-nine-block${coursePickerOpen ? '' : ' compact'}`}>
          <div className="seg">
            {(['front', 'back'] as const).map((n) => (
              <button
                key={n}
                className={`seg-btn${nine === n ? ' active' : ''}`}
                onClick={() => switchNine(n)}
              >
                {n === 'front' ? 'Front 9' : 'Back 9'}
              </button>
            ))}
          </div>
          <SetupRow
            label="Pars & Stroke Index"
            summary={leagueCourseSummary(holes)}
            open={courseDetailOpen}
            onToggle={() => setCourseDetailOpen((o) => !o)}
          >
            <ParGrid
              holes={holes}
              withStrokeIndex
              maxStrokeIndex={9}
              onPar={setPar}
              onStrokeIndex={setSI}
            />
            <p className="hint-inline">Stroke index ranks hole difficulty (1 = hardest).</p>
            <StrokeIndexNote problem={siProblem} holeCount={holes.length} />
            <button className="btn-ghost add" onClick={saveFavorite}>
              <StarIcon size={16} /> Save this course for next time
            </button>
          </SetupRow>
          {savedNote && <p className="hint-inline">{savedNote}</p>}
          {/* As in Setup: until a ranking other than hole order has been
              entered, after which "ranked in order until you enter the real
              ones" is no longer so, and again whenever that ranking is wrong. */}
          {cardNotes.length > 0 && (noCustomRanking(holes) || siProblem !== null) && (
            <p className="hint-inline">{cardNoteIssues(cardNotes)[0]}</p>
          )}
          {sortedParWarn && <p className="hint-inline">{sortedParWarn}</p>}
        </div>
      </section>

      {knownNames.length > 0 && (
        <datalist id="league-known-names">
          {knownNames.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      )}

      {teams.map((t, ti) => (
        <section key={ti} className="card">
          <h2>Team {ti + 1}</h2>
          {ti === 0 && showLastPair && lastPair && (
            <button type="button" className="crew-chip" onClick={useLastPair}>
              <span className="crew-chip-title">Last week</span>
              <span className="crew-chip-names">
                {lastPair[0]} &amp; {lastPair[1]}
              </span>
            </button>
          )}
          {(['a', 'b'] as const).map((role) => {
            const away = t.absent === role;
            const who = `team ${ti + 1}'s ${role.toUpperCase()} player`;
            return (
              <div key={role} className={`league-slot${away ? ' absent' : ''}`}>
                <div className="player-row">
                  <span className="ab-badge">{role.toUpperCase()}</span>
                  {/* Named, because a placeholder is not an accessible name and
                      goes the moment somebody types. There are four of each of
                      these on the screen, so the name has to say which team and
                      which slot, not just "player". */}
                  <input
                    className="player-name"
                    value={t[role].name}
                    onFocus={() => setLastTeam(ti)}
                    onChange={(e) => updatePlayer(ti, role, { name: e.target.value })}
                    list="league-known-names"
                    autoComplete="off"
                    placeholder={away ? 'Who’s missing? (optional)' : `${role.toUpperCase()} player`}
                    aria-label={`Name of ${who}`}
                  />
                  {away ? (
                    <span className="absent-tag">Absent</span>
                  ) : firstNight.includes(t[role].id) ? (
                    <button
                      type="button"
                      className="first-night-tag"
                      aria-label={`${t[role].name || 'This player'}'s handicap is set from tonight's score. Tap to enter one instead.`}
                      onClick={() => {
                        setDirty(true);
                        setFirstNight((f) => f.filter((id) => id !== t[role].id));
                      }}
                    >
                      Tonight <span aria-hidden="true">×</span>
                    </button>
                  ) : (
                    <input
                      className="player-hcp"
                      type="number"
                      step={1}
                      value={t[role].handicap ?? ''}
                      onChange={(e) =>
                        updatePlayer(ti, role, {
                          handicap: e.target.value === '' ? undefined : Number(e.target.value),
                        })
                      }
                      onBlur={() => {
                        const whole = wholeStrokes(t[role].handicap);
                        if (whole !== t[role].handicap) updatePlayer(ti, role, { handicap: whole });
                      }}
                      placeholder="HCP"
                      aria-label={`Handicap for ${who}`}
                    />
                  )}
                </div>
                {!away &&
                  !firstNight.includes(t[role].id) &&
                  t[role].name.trim() &&
                  (() => {
                    const resolved = resolveName(t[role].name, aliases);
                    const history = leagueHistory(pastRounds, resolved);
                    const blank = t[role].handicap == null;
                    // Quiet once a number is in, unless there is history to
                    // compare it with.
                    return blank || history ? (
                      <LeagueHcpHelper
                        who={t[role].name.trim()}
                        history={history}
                        offerCalculator={blank}
                        onUse={(n) => updatePlayer(ti, role, { handicap: n })}
                        onFirstNight={() => {
                          setDirty(true);
                          updatePlayer(ti, role, { handicap: undefined });
                          setFirstNight((f) => [...f, t[role].id]);
                        }}
                      />
                    ) : null;
                  })()}
              </div>
            );
          })}
          {chipTarget === ti && recent.length > 0 && (
            <RecentChips recent={recent} onAdd={(e) => addFromRoster(ti, e)} />
          )}
          {/* League rule: a team one player short still plays. The one who
              is there plays their own opponent and the team point; the
              missing player's match is forfeited. */}
          {shortOpen[ti] || t.absent ? (
            <div className="league-short">
              <span className="hcp-calc-cap">Anyone missing tonight?</span>
              <div className="seg" role="group" aria-label={`Who is missing from team ${ti + 1}`}>
                {([undefined, 'a', 'b'] as const).map((slot) => (
                  <button
                    key={slot ?? 'none'}
                    type="button"
                    className={`seg-btn${t.absent === slot ? ' active' : ''}`}
                    aria-pressed={t.absent === slot}
                    onClick={() => {
                      setDirty(true);
                      setTeams((ts) => ts.map((x, i) => (i === ti ? { ...x, absent: slot } : x)));
                    }}
                  >
                    {slot ? `${slot.toUpperCase()} absent` : 'Both here'}
                  </button>
                ))}
              </div>
              {t.absent && (
                <p className="hint-inline">
                  {t.absent.toUpperCase()} match is forfeited. The{' '}
                  {t.absent === 'a' ? 'B' : 'A'} player plays their own match and the team point
                  alone.
                </p>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="link-btn league-short-toggle"
              onClick={() => setShortOpen((o) => o.map((v, i) => (i === ti ? true : v)))}
            >
              Playing a player short?
            </button>
          )}
          {(['a', 'b'] as const).some((r) => firstNight.includes(t[r].id) && t.absent !== r) && (
            <p className="hint-inline">
              First league night: no strokes either way until they finish, then 70% of
              tonight’s score over par sets their handicap and every match is re-scored.
            </p>
          )}
          {rules.autoOrderAB && swapped(t) && (
            <p className="hint-inline" role="status">
              {t.b.name.trim() || 'The B player'} has the lower handicap, so plays A — the low
              handicaps of each team play each other.
            </p>
          )}
        </section>
      ))}

      <section className="card">
        <h2>Starting hole</h2>
        <div className="start-hole-grid nine">
          {/* The number alone is enough on screen, under a heading that says
              what the grid is for. A screen reader gets the buttons without
              the heading, so nine of them announced as "1" through "9" with
              nothing to say what pressing one does. */}
          {holes.map((h) => (
            <button
              key={h.number}
              className={`seg-btn${startHole === h.number ? ' active' : ''}`}
              onClick={() => {
                setDirty(true);
                setStartHole(h.number);
              }}
              aria-pressed={startHole === h.number}
              aria-label={`Start on hole ${h.number}`}
            >
              {h.number}
            </button>
          ))}
        </div>
        <p className="hint-inline">
          The round begins here and wraps around — e.g. start on 5, finish on 4.
        </p>
      </section>

      <div className="screen-foot">
        {/* Inside the pinned bar rather than above it, and an alert: this is
            the answer to a press on the button. Left in the flow above the bar
            it can be scrolled off screen while the button that wrote it stays
            in reach, and without the role a screen-reader user gets silence
            and a button that appeared to do nothing. Play's warning banner
            lives in its own sticky foot for the same reasons. */}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn-primary big" onClick={start}>
          Start League Round →
        </button>
      </div>

      {showSettings && (
        <SettingsSheet
          onClose={() => setShowSettings(false)}
          screen="leagueSetup"
          onDataChanged={() => {
            setCourses(listCourses());
            setPresets(listLeaguePresets());
          }}
        />
      )}
      {sendingCourse && (
        <Suspense fallback={null}>
          <SendRound course={sendingCourse} onClose={() => setSendingCourse(null)} />
        </Suspense>
      )}
      {sendingPreset && (
        <Suspense fallback={null}>
          <SendRound leaguePreset={sendingPreset} onClose={() => setSendingPreset(null)} />
        </Suspense>
      )}
    </div>
  );
}
