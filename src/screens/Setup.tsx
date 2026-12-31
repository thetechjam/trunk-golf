import { useEffect, useMemo, useRef, useState, Suspense } from 'react';
import { todayIso } from '../roundDate';
import type { Round, Player, GameType, TeamSetup, RoundTrip, RoundEvent, SavedCrew } from '../types';
import { DEFAULT_OPTIONS } from '../types';
import { GAMES } from '../games';
import { canScoreNet, usesHandicap } from '../games/scoring';
import { wolfForHole } from '../games/wolf';
import { effectiveSide, assignmentOf, type Assign } from '../components/TeamPicker';
import {
  uid,
  listRounds,
  listCourses,
  listCrews,
  saveCrew,
  deleteCrew,
  getAliases,
  mergePeople,
  ALIASES_KEY,
  ROUNDS_KEY,
} from '../storage';
import { notSavedReason } from '../notSaved';
import { SetupRow } from '../components/SetupRow';
import { TripPicker } from '../components/TripPicker';
import { activeTrip, findTrip, listTrips, tripMeta } from '../trips';
import { courseSummary, holesSummary, gamesSummary, gamesStakes, eventPotsSummary } from '../setupSummary';
import { buildRoster, lastCrew, isFirstEverRound, type RosterEntry, placePlayer } from '../roster';
import { SendRound } from '../lazyScreens';
import { SettingsSheet } from '../components/SettingsSheet';
import { GearIcon } from '../icons';
import { nameKey, nearMatches, resolveName, peopleOn } from '../people';
import { lastSetup, lastSetupFor } from '../lastSetup';
import { isWolfMultiplier, wholeStrokes, MAX_WOLF_MULTIPLIER } from '../numberInput';
import { useCourse } from './setup/useCourse';
import { courseStateFromRound, noCustomRanking } from './setup/courseState';
import { lastCourseRound, seedFrom } from './setup/prefill';
import { PlayersSection } from './setup/PlayersSection';
import { CourseSection, HolesSection } from './setup/CourseSection';
import { GamesSection, type SidePick } from './setup/GamesSection';
import { CourseNudge } from './setup/CourseNudge';
import { QuickSetupBar } from '../components/QuickSetupBar';
import type { ParsedRoundSetup } from '../setupParser';
import { resolveCourseByName } from '../courses/nearbyCourses';
import { revealDiscardPrompt } from '../reveal';

/** A side pick whose mode has not been chosen yet, and so follows the players. */
type PendingPick = Omit<SidePick, 'mode'> & { mode?: SidePick['mode'] };

interface Props {
  onCancel: () => void;
  onStart: (round: Round) => void;
  /**
   * A finished round to play again (Home's "Play again"): its players, course,
   * games, stakes and teams fill the screen, and nothing is saved until Start
   * Round. Read on mount only.
   */
  again?: Round | null;
  /**
   * Opened from Home's Trip row: the trip block shows open, at the top, on
   * the trip being played or, with none, on a new trip's name. Read on mount
   * only.
   */
  startTrip?: boolean;
  /** Opened from a Trip screen's "Start next round": pre-attaches the round to that trip. */
  initialTrip?: RoundTrip | null;
  /**
   * This round is one group in an event. The round is stamped with it, and
   * `template` — the event's own card, when joining one that exists — is the
   * course the screen opens on. Read on mount only.
   */
  event?: SetupEvent | null;
  /**
   * Opened from a rules page's "Start a Wolf game" (`/?game=wolf`): New Round
   * opens with that one game picked in place of last time's, for this visit
   * only. Its stake and options come from last time if it was played last
   * time — see `lastSetupFor`. Read on mount only.
   */
  game?: GameType | null;
}

export interface SetupEvent extends RoundEvent {
  template?: Round;
}

/**
 * New Round.
 *
 * The screen is a Players card, three collapsible rows and a quiet trip line. The course and the
 * holes live in one reducer (`setup/courseState.ts`), because they move
 * together; the players, the games and their options are plain state here,
 * because they do not. Each row's body is its own component under `setup/`,
 * so this file is the state, the rules for starting a round, and the layout.
 */
export function Setup({
  onCancel,
  onStart,
  again = null,
  startTrip = false,
  initialTrip = null,
  event = null,
  game = null,
}: Props) {
  // What the group played last time: the games, the stakes and the options
  // start where they were left, the way the players already did, and so does
  // the course when last time had one. Playing a particular round again takes
  // all of that from that round instead, and the players and teams too. Read
  // once, on mount, like the saved rounds below.
  const [start0] = useState(() => {
    const rounds = again ? [] : listRounds();
    const last = lastSetup(again ? [again] : rounds);
    return {
      seed: again ? seedFrom(again) : null,
      remembered: game ? lastSetupFor(last, game) : last,
      course: courseStateFromRound(again ?? event?.template ?? lastCourseRound(rounds), listCourses()),
    };
  });
  const { seed, remembered } = start0;
  // The name of the course the screen opened on, for "Same course as last
  // time" — shown only while that is still the course on screen.
  const rememberedCourse = start0.course?.course.trim() ?? '';
  // Whether the pars, stroke indexes, slope and rating on screen are still
  // the remembered ones. Tied to the card, not the name: typing a new name
  // over it keeps last time's card, and the note has to say so rather than
  // vanish on the first keystroke. Cleared once another card replaces it.
  const [cardFromLast, setCardFromLast] = useState(() => rememberedCourse !== '' && !event?.template);
  const [players, setPlayers] = useState<Player[]>(() =>
    seed && seed.players.length > 0
      ? seed.players
      : [
          { id: uid(), name: '' },
          { id: uid(), name: '' },
        ]
  );
  const useEventDefaults = Boolean(event && !again);
  /** Handicap allowance per game, as a percentage. Absent entries are 100%. */
  const [allowanceByGame, setAllowanceByGame] = useState<Partial<Record<GameType, number>>>(
    () => (useEventDefaults ? {} : remembered?.allowanceByGame ?? {})
  );
  // In an event, the whole-field leaderboard & pots are already the main
  // action — start the group cleanly with optional side games empty (falling
  // back to unstaked Stroke Play on start) rather than carrying over private stakes.
  const [games, setGames] = useState<GameType[]>(() =>
    game ? [game] : useEventDefaults ? [] : remembered?.games ?? ['skins']
  );
  const [options, setOptions] = useState(() => {
    const o = useEventDefaults
      ? { ...DEFAULT_OPTIONS, stakes: {} }
      : { ...DEFAULT_OPTIONS, ...(remembered?.options ?? {}) };
    // A round saved before the multiplier fields were checked can carry a 0,
    // a negative or a fraction; last time is remembered, not its typos.
    if (!isWolfMultiplier(o.loneWolfMultiplier)) o.loneWolfMultiplier = DEFAULT_OPTIONS.loneWolfMultiplier;
    if (!isWolfMultiplier(o.blindWolfMultiplier)) o.blindWolfMultiplier = DEFAULT_OPTIONS.blindWolfMultiplier;
    return o;
  });
  const [error, setError] = useState('');
  // A mode is kept only once it means something: one the user picked, or
  // one remembered from a last round that actually played the game (lastSetup
  // answers '1v1' for a game it never saw). Left unset, it follows the players
  // — see `sideDefault` below.
  const [nassau, setNassau] = useState<PendingPick>(() => ({
    mode: !useEventDefaults && remembered?.games.includes('nassau') ? remembered.nassauMode : undefined,
    sideA: '',
    sideB: '',
    assign: {},
    ...seed?.nassau,
  }));
  const [match, setMatch] = useState<PendingPick>(() => ({
    mode: !useEventDefaults && remembered?.games.includes('matchPlay') ? remembered.matchMode : undefined,
    sideA: '',
    sideB: '',
    assign: {},
    ...seed?.match,
  }));
  // Vegas is 2v2 only — there is no side to choose, just who is with whom.
  const [vegasAssign, setVegasAssign] = useState<Assign>(() => seed?.vegasAssign ?? {});
  // Only the games the user actually changed. An absent entry follows the
  // round default, so leaving this alone reproduces the old behaviour exactly
  // — including a handicap added later switching the untouched games over.
  const [netByGame, setNetByGame] = useState<Partial<Record<GameType, boolean>>>(
    () => (useEventDefaults ? {} : remembered?.netByGame ?? {})
  );
  const [showSettings, setShowSettings] = useState(false);
  const [dirty, setDirty] = useState(false);
  // How many times Back has asked to leave with unsaved edits; 0 = the prompt is shut.
  // Keyed on the count, so another tap remounts the prompt and brings it back into
  // view (and focus) if it has been scrolled away under the pinned header.
  const [confirmBack, setConfirmBack] = useState(0);
  const backBtnRef = useRef<HTMLButtonElement>(null);
  const [quickCourseNote, setQuickCourseNote] = useState<string | null>(null);
  const quickLookupAbort = useRef<AbortController | null>(null);
  const quickLookupSeq = useRef(0);

  useEffect(() => () => quickLookupAbort.current?.abort(), []);

  const cancelQuickLookup = () => {
    quickLookupSeq.current += 1;
    quickLookupAbort.current?.abort();
    quickLookupAbort.current = null;
  };

  // One snapshot of saved history, read once on mount. Everything derived from
  // past rounds — which rows open, the crew chip, the recent chips — reads this
  // and not localStorage, so the screen cannot shift while the user is typing.
  const [savedRounds, setSavedRounds] = useState(() => listRounds());

  // The trip this round is part of. Starts on the trip being played this week,
  // if there is one: the second round of a trip is the common case, and
  // forgetting to pick it would settle that round on its own.
  const trips = useMemo(() => listTrips(savedRounds), [savedRounds]);
  const [trip, setTrip] = useState<RoundTrip | null>(() => {
    if (initialTrip) return initialTrip;
    const t = activeTrip(savedRounds);
    return t ? tripMeta(t) : null;
  });
  // The trip block: a single quiet line (or "On the … trip") until asked for,
  // then the picker for the rest of the visit, so the chips show the choice.
  const [tripOpen, setTripOpen] = useState(startTrip);
  const tripRef = useRef<HTMLElement>(null);
  // Revealed by a tap, the line or "Change" that held focus is gone: put
  // focus on the chosen chip, unless the name field already took it. Not on
  // mount — opened from Home, App hands focus to the name field or the h1.
  const tripWasOpen = useRef(tripOpen);
  useEffect(() => {
    if (!tripOpen || tripWasOpen.current) return;
    tripWasOpen.current = true;
    const block = tripRef.current;
    if (!block || document.activeElement?.closest('.trip-name')) return;
    block.querySelector<HTMLElement>('.trip-chip[aria-pressed="true"]')?.focus();
  }, [tripOpen]);

  // Which rows are expanded. Independent flags, not an accordion.
  // Games opens on a first-ever round: collapsing it is the one part of this
  // design that costs something real — a newcomer never learning Wolf or Nassau
  // exist — and this buys that back for the only person who needs it, at no
  // cost to every round after. Off the mount snapshot; a round saved later in
  // this session must not reshuffle the screen underneath the user.
  // Open too when a rules page sent the user here for one game: the stake is
  // the next thing they will want, and it lives in that row.
  // When creating a new event, expand Course so the organizer confirms the
  // card that will become immutable for every group that joins.
  const [openRows, setOpenRows] = useState<Record<string, boolean>>(() => ({
    course: Boolean(event && !event.template),
    games: isFirstEverRound(savedRounds) || game != null,
  }));

  const toggleRow = (key: string) =>
    setOpenRows((rows) => ({ ...rows, [key]: !rows[key] }));

  // Sets true rather than toggling, so an already-open row stays open, and
  // spreads rather than replaces, so opening one row never closes another.
  const openRow = (key: string) =>
    setOpenRows((rows) => ({ ...rows, [key]: true }));

  // An error the user cannot act on is worse than no error. Collapsing the
  // sections took these controls out of the DOM entirely, so an error that
  // names one has to reveal it in the same breath.
  const gamesError = (message: string) => {
    openRow('games');
    setError(message);
  };

  // The course and the holes, and loading, saving and deleting a course —
  // shared with Scramble's setup, see setup/useCourse.ts.
  const {
    cs,
    dispatch,
    derived,
    courses,
    reloadCourses,
    sendingCourse,
    setSendingCourse,
    loadCourse,
    loadFromApi,
    loadFromScan,
    saveFavorite,
    removeCourse,
  } = useCourse({ openRow, setError, initial: start0.course });
  const { rated } = derived;

  const editCourse: typeof dispatch = (action) => {
    if (action.type !== 'clearNote') setDirty(true);
    dispatch(action);
  };

  const updatePlayer = (id: string, patch: Partial<Player>) => {
    setDirty(true);
    setPlayers((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const addPlayer = () => {
    setDirty(true);
    setPlayers((ps) => [...ps, { id: uid(), name: '' }]);
  };
  const removePlayer = (id: string) => {
    setDirty(true);
    setPlayers((ps) => (ps.length > 1 ? ps.filter((p) => p.id !== id) : ps));
  };

  const crew = lastCrew(savedRounds);
  const roster = buildRoster(savedRounds);

  const eventNet = Boolean(event?.pots.net);
  const courseLocked = Boolean(event?.template);

  /** Applies a parsed natural-language quick setup prompt onto the form. */
  const applyQuickSetup = (parsed: ParsedRoundSetup) => {
    setDirty(true);
    cancelQuickLookup();
    setError('');
    if (parsed.players.length > 0) {
      const byKey = new Map<string, RosterEntry>();
      for (const entry of roster) byKey.set(nameKey(entry.name), entry);
      const nextPlayers: Player[] = parsed.players.map((rawName) => {
        const hit = byKey.get(nameKey(rawName));
        if (hit) {
          return {
            id: uid(),
            name: hit.name,
            ...(hit.index != null
              ? { index: hit.index }
              : hit.handicap != null
                ? { handicap: hit.handicap }
                : {}),
          };
        }
        return { id: uid(), name: rawName };
      });
      setPlayers(nextPlayers);
    }

    if (parsed.games.length > 0) {
      setGames(parsed.games);
    }

    if (
      Object.keys(parsed.stakes).length > 0 ||
      parsed.stakeMode !== undefined ||
      parsed.useNet !== undefined ||
      parsed.skinsCarryover !== undefined
    ) {
      setOptions((o) => ({
        ...o,
        ...(parsed.stakeMode !== undefined ? { stakeMode: parsed.stakeMode } : {}),
        ...(parsed.useNet !== undefined ? { useNet: parsed.useNet } : {}),
        ...(parsed.skinsCarryover !== undefined ? { skinsCarryover: parsed.skinsCarryover } : {}),
        ...(Object.keys(parsed.stakes).length > 0
          ? { stakes: { ...(o.stakes ?? {}), ...parsed.stakes } }
          : {}),
      }));
    }

    if (!courseLocked && parsed.holeCount !== undefined) {
      dispatch({ type: 'holeCount', count: parsed.holeCount });
      if (parsed.holeCount === 9 && parsed.nine) {
        dispatch({ type: 'nine', nine: parsed.nine });
      }
    }

    if (!courseLocked && parsed.course) {
      const targetName = parsed.course;
      const seq = ++quickLookupSeq.current;
      const ctrl = new AbortController();
      quickLookupAbort.current = ctrl;
      setCardFromLast(false);
      dispatch({ type: 'course', name: targetName });
      setQuickCourseNote(`Looking up “${targetName}”…`);
      // Auto-lookup the full scorecard in the background so pars & stroke indexes fill in cleanly.
      void resolveCourseByName(targetName, ctrl.signal).then((full) => {
        if (ctrl.signal.aborted || seq !== quickLookupSeq.current) return;
        if (full) {
          loadFromApi(full);
          setQuickCourseNote(`Loaded scorecard for “${full.name}”.`);
        } else {
          setQuickCourseNote(
            `Couldn’t find scorecard for “${targetName}” — search or scan under Course.`
          );
        }
      });
    } else {
      setQuickCourseNote(null);
    }
  };

  // Every name this phone has seen, most recent spelling — for the name
  // field's suggestions and the "is this the same person?" check. Not the
  // roster, which stops at a chip row's worth.
  const knownNames = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of savedRounds)
      // peopleOn, not r.players: a scramble's players are its teams, and a
      // team name offered as somebody to add is a person who does not exist.
      for (const p of peopleOn(r)) {
        const k = nameKey(p.name);
        if (k && !seen.has(k)) seen.set(k, p.name.trim());
      }
    return [...seen.values()];
  }, [savedRounds]);
  const knownKeys = useMemo(() => new Set(knownNames.map(nameKey)), [knownNames]);

  /**
   * A typed name that is probably somebody already on the phone: "Al" when
   * there is an Alex. Asked once at Start rather than while typing, which
   * would interrupt every name on its way to being finished.
   */
  const [askSame, setAskSame] = useState<{ id: string; typed: string; known: string } | null>(null);
  // Answered "no, someone new" this visit: not asked again for that name.
  const declined = useRef(new Set<string>());

  const inForm = new Set(players.map((p) => nameKey(p.name)).filter(Boolean));
  const recent = roster.filter((e) => !inForm.has(nameKey(e.name)));

  // The crew chip is a shortcut, not a merge: replacing is predictable, merging
  // is not. Hidden once the list already matches, so it never offers a no-op.
  const crewMatches =
    crew.length === players.length &&
    crew.every((e, i) => e.name === players[i].name.trim());

  /**
   * Both figures come back with a recalled player, and the screen shows
   * whichever this course can use: the Index where there is a rating to
   * convert it, the remembered strokes otherwise. Dropping either on recall
   * would mean retyping it the next time the other one stopped applying.
   */
  const recalled = (e: RosterEntry): Player => ({
    id: uid(),
    name: e.name,
    handicap: e.handicap,
    index: e.index,
  });

  const [savedCrews, setSavedCrews] = useState<SavedCrew[]>(listCrews);

  const useCrew = () => {
    setDirty(true);
    setPlayers(crew.map(recalled));
  };

  const loadSavedCrew = (c: SavedCrew) => {
    setDirty(true);
    setPlayers(
      c.members.map((m) => ({
        id: uid(),
        name: m.name,
        handicap: m.handicap,
        index: m.index,
      }))
    );
  };

  const handleSaveCrew = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const members = players
      .filter((p) => p.name.trim())
      .map((p) => ({
        name: p.name.trim(),
        ...(p.handicap != null ? { handicap: wholeStrokes(p.handicap) } : {}),
        ...(p.index != null ? { index: p.index } : {}),
      }));
    if (members.length < 2) return;
    const existing = savedCrews.find((c) => nameKey(c.name) === nameKey(clean));
    saveCrew({
      id: existing?.id ?? uid(),
      name: clean,
      members,
      updatedAt: Date.now(),
    });
    setSavedCrews(listCrews());
  };

  const handleDeleteCrew = (id: string) => {
    deleteCrew(id);
    setSavedCrews(listCrews());
  };

  const addFromRoster = (e: RosterEntry) => {
    setDirty(true);
    setPlayers((ps) => placePlayer(ps, recalled(e)));
  };

  const toggleGame = (g: GameType) => {
    setDirty(true);
    setGames((gs) => (gs.includes(g) ? gs.filter((x) => x !== g) : [...gs, g]));
  };

  const namedPlayers = players.filter((p) => p.name.trim());
  // An Index with nowhere to apply it. Course search clears slope and rating,
  // and a recalled player still carries the number. The warning sits on the
  // slope fields when that row is open, and on the players card otherwise —
  // a collapsed row is not a place a warning can live.
  //
  // Only when an Index could matter: some selected game uses handicaps and
  // has not had net scoring switched off, or the event's pots are scored net.
  // Otherwise the missing slope costs nothing and the warning is noise.
  const showNet = eventNet || games.some(usesHandicap);
  // Quota has no gross/net choice and always spends the handicap; a net event
  // always spends handicaps on the field board too.
  const netMatters =
    eventNet ||
    games.some((g) => usesHandicap(g) && (!canScoreNet(g) || netByGame[g] !== false));
  const indexWaiting =
    !rated &&
    showNet &&
    netMatters &&
    namedPlayers.some((p) => typeof p.index === 'number' && Number.isFinite(p.index));
  // Gross and net are the same card until somebody has a handicap, so the
  // per-game picker stays out of the way until the choice means something.
  // An Index counts: on a rated course it is what their strokes come from.
  const anyHandicap = namedPlayers.some((p) => (p.handicap ?? 0) !== 0 || p.index != null);
  // Strokes that land on particular holes, and no hole has a stroke index to
  // say which: they fall in hole order (games/handicap.ts strokeIndexMap). A
  // net stroke-play total is the same whichever holes they fall on, so it
  // alone does not count. A net event always scores field skins per hole, so
  // stroke indexes matter there too. A partial or broken set has its own note.
  const strokesPerHole =
    (eventNet ||
      games.some(
        (g) =>
          g !== 'strokePlay' &&
          usesHandicap(g) &&
          (!canScoreNet(g) || netByGame[g] !== false)
      )) &&
    namedPlayers.some((p) => (p.handicap ?? 0) !== 0 || (rated && p.index != null));
  // Indexes still exactly in hole order count as not set (`noCustomRanking`),
  // so the note stays until an index is actually changed. Suppressed when
  // joining an event whose card is locked.
  const showCourseNudge = !courseLocked && strokesPerHole && noCustomRanking(cs.holes);
  const fixCourse = () => {
    if (!cs.course.trim()) return openRow('course');
    openRow('holes');
    // Opens the stroke-index editor. Turning it on seeds blanks in hole
    // order, which the check above still treats as not set.
    if (!cs.advancedHoles) dispatch({ type: 'toggleAdvanced' });
  };
  const allowanceGames = games.filter(usesHandicap);
  const showScoring = anyHandicap && allowanceGames.length > 0;
  const canTeams = namedPlayers.length >= 4;
  // Four players is a four-ball: a 1v1 default there picked "Al vs Bo" and
  // left the other two playing for nothing. With fewer there is no 2v2, and
  // with more, which four play it would be a guess, so those stay singles.
  const sideDefault: SidePick['mode'] = namedPlayers.length === 4 ? '2v2' : '1v1';
  const nassauPick: SidePick = { ...nassau, mode: nassau.mode ?? sideDefault };
  const matchPick: SidePick = { ...match, mode: match.mode ?? sideDefault };

  const start = (answer?: { id: string; name: string }) => {
    if (namedPlayers.length < 1) return setError('Give at least one player a name.');

    // Names merged before come through as the spelling they were merged
    // into, and a "yes, that's Alex" just given applies here — state set a
    // moment ago is not in `players` yet.
    const aliases = getAliases();
    const nameFor = (p: Player) =>
      answer?.id === p.id ? answer.name : resolveName(p.name, aliases);
    for (const p of namedPlayers) {
      const typed = nameFor(p);
      const k = nameKey(typed);
      if (knownKeys.has(k) || declined.current.has(k)) continue;
      const others = new Set(namedPlayers.filter((q) => q.id !== p.id).map((q) => nameKey(nameFor(q))));
      const known = nearMatches(typed, knownNames).find((n) => !others.has(nameKey(n)));
      if (known) {
        setAskSame({ id: p.id, typed, known });
        return;
      }
    }
    setAskSame(null);

    // Two players under one name are one person to everything downstream:
    // the settlement reads "Mike pays Mike", Stats adds both cards up as
    // one, and a trip nets their money against each other.
    const seen = new Map<string, string>();
    for (const p of namedPlayers) {
      const typed = nameFor(p).trim();
      const k = nameKey(typed);
      const other = seen.get(k);
      if (other !== undefined) {
        openRow('players');
        return setError(`Two players are called ${other} — add an initial to one of them.`);
      }
      seen.set(k, typed);
    }

    if (!event && games.length === 0) return gamesError('Pick at least one game.');
    for (const g of games) {
      const meta = GAMES.find((m) => m.id === g)!;
      if (meta.maxPlayers != null && meta.minPlayers === meta.maxPlayers && namedPlayers.length !== meta.minPlayers) {
        return gamesError(`${meta.label} is a ${meta.minPlayers}-player game.`);
      }
      if (namedPlayers.length < meta.minPlayers) {
        return gamesError(`${meta.label} needs at least ${meta.minPlayers} players.`);
      }
      if (meta.maxPlayers != null && namedPlayers.length > meta.maxPlayers) {
        return gamesError(`${meta.label} is for up to ${meta.maxPlayers} players.`);
      }
    }

    // The fields keep only what the keyboard can type, so the rules are
    // checked again here, where a value that slipped past them would start
    // being scored.
    if (
      games.includes('wolf') &&
      !(isWolfMultiplier(options.loneWolfMultiplier) && isWolfMultiplier(options.blindWolfMultiplier))
    ) {
      return gamesError(`Wolf: the multipliers are whole numbers from 1 to ${MAX_WOLF_MULTIPLIER}.`);
    }

    const cleanPlayers = namedPlayers.map((p) => ({
      ...p,
      name: nameFor(p).trim(),
      // Whole strokes, as the field rounds them on blur — this catches one
      // still focused when Start was pressed.
      handicap: showNet ? wholeStrokes(p.handicap) : undefined,
      index: showNet ? p.index : undefined,
    }));

    // Net scoring is automatic: on when anybody brought a handicap, by either
    // route — a stroke count typed in, or an Index the course can convert.
    const useNet = cleanPlayers.some(
      (p) => (p.handicap ?? 0) !== 0 || (rated && p.index != null)
    );

    // Builds a TeamSetup from picker state, or returns an error message.
    const buildTeams = (pick: SidePick): TeamSetup | string => {
      if (pick.mode === '2v2') {
        const teamA = cleanPlayers.filter((p, i) => assignmentOf(pick.assign, p.id, i) === 'A').map((p) => p.id);
        const teamB = cleanPlayers.filter((p, i) => assignmentOf(pick.assign, p.id, i) === 'B').map((p) => p.id);
        if (teamA.length !== 2 || teamB.length !== 2)
          return 'Assign exactly 2 players to each team.';
        return { mode: '2v2', teamA, teamB };
      }
      const a = effectiveSide(cleanPlayers, pick.sideA, 0);
      const b = effectiveSide(cleanPlayers, pick.sideB, 1);
      if (!a || !b || a === b) return 'Pick two different players.';
      return { mode: '1v1', teamA: [a], teamB: [b] };
    };

    let nassauTeams: TeamSetup | undefined;
    if (games.includes('nassau')) {
      const r = buildTeams(nassauPick);
      if (typeof r === 'string') return gamesError(`Nassau: ${r}`);
      nassauTeams = r;
    }

    let matchPlay: TeamSetup | undefined;
    if (games.includes('matchPlay')) {
      const r = buildTeams(matchPick);
      if (typeof r === 'string') return gamesError(`Match Play: ${r}`);
      matchPlay = r;
    }

    let vegas: TeamSetup | undefined;
    if (games.includes('vegas')) {
      const r = buildTeams({ mode: '2v2', sideA: '', sideB: '', assign: vegasAssign });
      if (typeof r === 'string') return gamesError(`Vegas: ${r}`);
      vegas = r;
    }

    const effectiveGames: GameType[] = event && games.length === 0 ? ['strokePlay'] : games;
    const effectiveOptions = event && games.length === 0 ? { ...options, stakes: {} } : options;

    // The trip's paid marks and cup as they are stored now, never as this
    // screen last read them: another tab or a restore may have marked,
    // cleared or turned something off since, and the new round, as the
    // trip's newest, is the one the trip reads them from. A trip not in
    // storage (being named now, or removed meanwhile) is its id and name.
    const savedTrip = trip ? findTrip(listRounds(), trip.id) : null;
    const tripOn: RoundTrip | null = savedTrip
      ? tripMeta(savedTrip)
      : trip
        ? { id: trip.id, name: trip.name.trim() }
        : null;

    const round: Round = {
      id: uid(),
      course: cs.course.trim() || undefined,
      date: todayIso(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      players: cleanPlayers,
      holes: cs.holes,
      games: effectiveGames,
      options: {
        ...effectiveOptions,
        useNet,
        netByGame,
        allowanceByGame,
        nassau: nassauTeams,
        matchPlay,
        vegas,
      },
      // Copied onto the round so it stays scoreable on its own terms: editing
      // the saved course later must not re-handicap a round already played.
      slope: rated ? cs.slope : undefined,
      rating: rated ? cs.rating : undefined,
      ratingHoles: rated ? cs.ratingHoles : undefined,
      scores: {},
      wolf: {},
      presses: [],
      ...(tripOn ? { trip: tripOn } : {}),
      ...(event
        ? { event: { name: event.name, pots: event.pots, ...(event.code ? { code: event.code } : {}) } }
        : {}),
      status: 'in_progress',
    };

    if (games.includes('wolf')) {
      cs.holes.forEach((h) => {
        round.wolf[h.number] = {
          wolfPlayerId: wolfForHole({ ...round, players: cleanPlayers }, h)!,
          choice: null,
        };
      });
    }

    // Clear so a later visit to this screen (e.g. after Undo) doesn't open on
    // a note describing a course loaded during the round that just ended.
    dispatch({ type: 'clearNote' });
    onStart(round);
  };

  // The trip block. It sits after the rows, out of the way, except when
  // opened from Home's Trip row: then it leads, so the focused field is on
  // screen and the order reads "name the trip, then who is playing".
  // `startNaming` when there is nothing to choose between — no trip going and
  // none to offer, or Home's Trip row with none going — so a first tap goes
  // straight to the name field.
  const tripBlock = tripOpen ? (
    <section className="card setup-trip-open" ref={tripRef}>
      <h2>Trip</h2>
      <TripPicker
        trips={trips}
        value={trip}
        onChange={(t) => {
          setDirty(true);
          setTrip(t);
        }}
        startNaming={!trip && (trips.length === 0 || startTrip)}
      />
    </section>
  ) : trip ? (
    <div className="setup-trip setup-trip-on">
      <span className="setup-trip-name">
        On the <strong>{trip.name}</strong> trip
      </span>
      <button className="btn-ghost" aria-label="Change trip" onClick={() => setTripOpen(true)}>
        Change
      </button>
    </div>
  ) : (
    <button className="setup-trip setup-trip-line" onClick={() => setTripOpen(true)}>
      Playing a few rounds this weekend? <strong>Add to a trip</strong>
    </button>
  );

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
        <h1 tabIndex={-1}>New Round</h1>
        <button className="btn-ghost icon" onClick={() => setShowSettings(true)} aria-label="Settings">
          <GearIcon size={20} />
        </button>
      </header>

      {confirmBack > 0 && (
        <div key={confirmBack} className="same-person" role="alert" ref={revealDiscardPrompt}>
          <p>Discard your changes and leave setup?</p>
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

      {again && (
        // A hint already on screen when the page opens, not an announcement:
        // a live region present at mount is not read out anyway.
        <p className="hint-inline">
          {rememberedCourse
            ? 'Same players, course and games as last time. Change anything, then start.'
            : 'Same players and games as last time. Change anything, then start.'}
        </p>
      )}

      {game && (
        <p className="hint-inline">
          {GAMES.find((g) => g.id === game)?.label} is picked. Add the players, then start.
        </p>
      )}

      {event && (
        <p className="hint-inline event-hint">
          <strong>{event.name}</strong> · Event pots: {eventPotsSummary(event.pots)}.{' '}
          {event.template
            ? 'The course is the event’s. Add your own group, and any optional side games just within your foursome.'
            : 'Set up your own group and the course. The other groups get a link once you start.'}
        </p>
      )}

      {startTrip && tripBlock}

      <QuickSetupBar
        onApply={applyQuickSetup}
        courseStatus={quickCourseNote}
        onEdit={() => {
          if (quickCourseNote) setQuickCourseNote(null);
        }}
      />

      <PlayersSection
        players={players}
        showNet={showNet}
        rated={rated}
        derivedHandicap={derived.derivedHandicap}
        crew={crewMatches ? [] : crew}
        onUseCrew={useCrew}
        savedCrews={savedCrews}
        onLoadSavedCrew={loadSavedCrew}
        onSaveCrew={handleSaveCrew}
        onDeleteCrew={handleDeleteCrew}
        recent={recent}
        onAddFromRoster={addFromRoster}
        onUpdate={updatePlayer}
        onAdd={addPlayer}
        onRemove={removePlayer}
        indexWaiting={indexWaiting && !openRows.holes}
      />

      {showCourseNudge && <CourseNudge named={!!cs.course.trim()} onSet={fixCourse} />}

      <div className="setup-rows">
        <SetupRow
          label="Course"
          summary={courseSummary(cs.course)}
          open={!courseLocked && !!openRows.course}
          locked={courseLocked}
          onToggle={() => toggleRow('course')}
        >
          <CourseSection
            course={cs.course}
            onCourse={(name) => {
              cancelQuickLookup();
              setQuickCourseNote(null);
              setDirty(true);
              dispatch({ type: 'course', name });
            }}
            onPick={(c) => {
              cancelQuickLookup();
              setQuickCourseNote(null);
              setDirty(true);
              setCardFromLast(false);
              loadFromApi(c);
            }}
            onScan={(c) => {
              cancelQuickLookup();
              setQuickCourseNote(null);
              setDirty(true);
              setCardFromLast(false);
              loadFromScan(c);
            }}
            courses={courses}
            onLoad={(c) => {
              cancelQuickLookup();
              setQuickCourseNote(null);
              setDirty(true);
              setCardFromLast(false);
              loadCourse(c);
            }}
            onSend={setSendingCourse}
            onRemove={removeCourse}
            note={cs.savedNote?.row === 'course' ? cs.savedNote.text : null}
            lastCourse={cardFromLast ? rememberedCourse : undefined}
            onElsewhere={() => {
              cancelQuickLookup();
              setQuickCourseNote(null);
              setDirty(true);
              setCardFromLast(false);
              dispatch({ type: 'reset' });
            }}
          />
        </SetupRow>

        <SetupRow
          label={event ? 'Group side games' : 'Games'}
          summary={event && games.length === 0 ? 'None (optional)' : gamesSummary(games)}
          tail={
            event && games.length === 0
              ? undefined
              : gamesStakes(games, options.stakes, options.stakeMode) || undefined
          }
          open={!!openRows.games}
          onToggle={() => toggleRow('games')}
        >
          <GamesSection
            isEvent={Boolean(event)}
            games={games}
            onToggleGame={toggleGame}
            onApplyPack={(packGames, packStakes, packMode) => {
              setDirty(true);
              setGames(packGames);
              setOptions((o) => ({
                ...o,
                stakes: packStakes,
                ...(packMode ? { stakeMode: packMode } : {}),
              }));
            }}
            namedPlayers={namedPlayers}
            canTeams={canTeams}
            showScoring={showScoring}
            allowanceGames={allowanceGames}
            netByGame={netByGame}
            onNetByGame={(g, v) => {
              setDirty(true);
              setNetByGame((m) => ({ ...m, [g]: v }));
            }}
            allowanceByGame={allowanceByGame}
            onAllowance={(g, pct) => {
              setDirty(true);
              setAllowanceByGame((m) => ({ ...m, [g]: pct }));
            }}
            match={matchPick}
            onMatch={(patch) => {
              setDirty(true);
              setMatch((m) => ({ ...m, ...patch }));
            }}
            nassau={nassauPick}
            onNassau={(patch) => {
              setDirty(true);
              setNassau((n) => ({ ...n, ...patch }));
            }}
            vegasAssign={vegasAssign}
            onVegasAssign={(id, v) => {
              setDirty(true);
              setVegasAssign((a) => ({ ...a, [id]: v }));
            }}
            onVegasAssignAll={(next) => {
              setDirty(true);
              setVegasAssign(next);
            }}
            options={options}
            onOptions={(next) => {
              setDirty(true);
              setOptions(next);
            }}
          />
        </SetupRow>

        <SetupRow
          label="Holes & pars"
          summary={holesSummary(cs.holes)}
          open={!courseLocked && !!openRows.holes}
          locked={courseLocked}
          onToggle={() => toggleRow('holes')}
        >
          <HolesSection
            state={cs}
            derived={derived}
            dispatch={editCourse}
            onSave={saveFavorite}
            indexWaiting={indexWaiting}
          />
        </SetupRow>
      </div>

      {!startTrip && tripBlock}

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
        {askSame && (
          <div className="same-person" role="alert">
            <p>
              Is “{askSame.typed}” <strong>{askSame.known}</strong> from your earlier rounds?
            </p>
            <div className="same-person-actions">
              <button
                className="btn-secondary"
                onClick={() => {
                  // Yes: one person from now on, in past rounds too.
                  // A refused merge stays here with the question still up,
                  // rather than starting a round whose past rounds were not
                  // brought into line: "Yes" can be tried again, or "No"
                  // carries on without merging.
                  if (!mergePeople(askSame.typed, askSame.known)) {
                    setError(
                      `Not saved. Those names weren’t merged. ${notSavedReason([ALIASES_KEY, ROUNDS_KEY])}`
                    );
                    return;
                  }
                  updatePlayer(askSame.id, { name: askSame.known });
                  start({ id: askSame.id, name: askSame.known });
                }}
              >
                Yes, {askSame.known}
              </button>
              <button
                className="btn-ghost"
                onClick={() => {
                  declined.current.add(nameKey(askSame.typed));
                  setAskSame(null);
                  start();
                }}
              >
                No, someone new
              </button>
            </div>
          </div>
        )}
        <button className="btn-primary big" onClick={() => start()}>
          Start Round →
        </button>
      </div>

      {/* The name field's suggestions: everyone this phone has scored. */}
      <datalist id="press-known-names">
        {knownNames.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      {showSettings && (
        <SettingsSheet
          onClose={() => setShowSettings(false)}
          screen="setup"
          // A restore from here brings courses and past players; the saved
          // course list and the recall chips read them again.
          onDataChanged={() => {
            reloadCourses();
            const fresh = listRounds();
            setSavedRounds(fresh);
            // A restore can change the chosen trip's paid marks and cup; the
            // round would otherwise start with the ones from before it. A
            // trip being named right now is in no saved round and stays.
            setTrip((cur) => {
              const saved = cur && findTrip(fresh, cur.id);
              return saved ? tripMeta(saved) : cur;
            });
          }}
        />
      )}

      {sendingCourse && (
        <Suspense fallback={null}>
          <SendRound course={sendingCourse} onClose={() => setSendingCourse(null)} />
        </Suspense>
      )}
    </div>
  );
}
