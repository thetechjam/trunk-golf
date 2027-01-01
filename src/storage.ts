import type { Round, SavedCourse, SavedCrew, SavedLeaguePreset } from './types';
import { kv } from './kv';
import { applyAliases, withAlias, mergeInRounds, nameKey, pairKey, type Aliases, type PeopleData } from './people';

/**
 * Exported because a native build has to hydrate every one of them before the
 * app reads anything, and a key this module knew about privately would be a
 * key that silently stopped persisting on iOS. `native.ts` composes the list;
 * `native.test.ts` checks it against what this file actually writes.
 */
export const ROUNDS_KEY = 'press.rounds.v1';
export const COURSES_KEY = 'press.courses.v1';
export const SETTINGS_KEY = 'press.settings.v1';
export const ALIASES_KEY = 'press.aliases.v1';
export const DISTINCT_KEY = 'press.distinct.v1';
export const CREWS_KEY = 'press.crews.v1';
export const LEAGUE_PRESETS_KEY = 'press.league.presets.v1';

export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  /** Hold a screen wake lock while scoring. */
  keepAwake: boolean;
  /** Short vibration feedback on presses and score flips (Android). */
  haptics: boolean;
  /** Which palette to paint. 'system' follows the OS appearance. */
  theme: Theme;
  /** Max-contrast light theme for direct sun. Overrides `theme` while on. */
  glare: boolean;
  /** Remembered so a reporter types their name once. '' means not set. */
  reporterName: string;
  /**
   * The prompt after the first finished round — back up, and add Trunk to the
   * home screen — has been dismissed. Absent in settings written before the
   * prompt existed; `skipKeepPromptIfRoundsExist` fills that in.
   */
  firstFinishPromptDismissed: boolean;
  /**
   * When a backup was last handed to the user, or a restore left this device
   * fully covered by the file. Ms since epoch; null = never. Means "a backup
   * was handed over", not "a backup exists" — Trunk cannot see where it went.
   */
  lastBackupAt: number | null;
  /** When "Not now" was last tapped on the backup nudge. Ms since epoch; null = never. */
  backupNudgeSnoozedAt: number | null;
  /**
   * "Got it" was tapped on the first-open Add-to-Home-Screen card (Safari
   * only). Absent in older settings, which read as not dismissed.
   */
  installTipDismissed: boolean;
  /**
   * How many times in a row "Not now" has been tapped on a backup reminder.
   * At two, a reminder also offers "Don't remind me". A backup, or turning
   * reminders back on in Settings, sets it to 0. Absent reads as 0.
   */
  backupNudgeSnoozeCount: number;
  /**
   * The user asked not to be reminded about backups ("Don't remind me", or
   * the Settings switch). The Settings "Last backup" line still shows.
   */
  backupRemindersOff: boolean;
  /** Optional local-only Venmo handles keyed by normalized player name (stripped of leading @). */
  venmoHandles?: Record<string, string>;
  /** Optional local-only Cash App $cashtags keyed by normalized player name (stripped of leading $). */
  cashAppTags?: Record<string, string>;
  /** Last selected cash settlement rail on Results / Trips. */
  payRail?: PayRail;
}

export type PayRail = 'venmo' | 'cashapp' | 'apple' | 'zelle';
const PAY_RAILS: readonly string[] = ['venmo', 'cashapp', 'apple', 'zelle'];
const isPayRail = (v: unknown): v is PayRail => typeof v === 'string' && PAY_RAILS.includes(v);

export const DEFAULT_SETTINGS: Settings = {
  keepAwake: true,
  haptics: true,
  theme: 'system',
  glare: false,
  reporterName: '',
  firstFinishPromptDismissed: false,
  lastBackupAt: null,
  backupNudgeSnoozedAt: null,
  installTipDismissed: false,
  backupNudgeSnoozeCount: 0,
  backupRemindersOff: false,
};

const THEMES: readonly string[] = ['system', 'light', 'dark'];
const isTheme = (v: unknown): v is Theme => typeof v === 'string' && THEMES.includes(v);
/** A stored timestamp, or null for anything that is not a plausible one. */
const timestamp = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
/** A stored count, or 0 for anything that is not a whole number ≥ 0. */
const count = (v: unknown): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;

/** Cleans a stored Venmo handle (strips leading @ and whitespace). */
export function cleanVenmoHandle(raw: string): string {
  return raw.trim().replace(/^@+/, '').replace(/\s+/g, '');
}

/** Cleans a stored Cash App $cashtag (strips leading $ and whitespace). */
export function cleanCashAppTag(raw: string): string {
  return raw.trim().replace(/^\$+/, '').replace(/\s+/g, '');
}

function readHandles(
  v: unknown,
  cleaner: (s: string) => string = cleanVenmoHandle
): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val !== 'string') continue;
    const clean = cleaner(val);
    if (k && clean) out[k] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

let cachedSettingsRaw: string | null = null;
let cachedSettings: Settings | null = null;

export function getSettings(): Settings {
  try {
    const raw = kv.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    if (raw === cachedSettingsRaw && cachedSettings) {
      return {
        ...cachedSettings,
        ...(cachedSettings.venmoHandles ? { venmoHandles: { ...cachedSettings.venmoHandles } } : {}),
        ...(cachedSettings.cashAppTags ? { cashAppTags: { ...cachedSettings.cashAppTags } } : {}),
      };
    }
    const p = JSON.parse(raw) as Partial<Settings> & { sunlight?: unknown };
    const venmoHandles = readHandles(p.venmoHandles, cleanVenmoHandle);
    const cashAppTags = readHandles(p.cashAppTags, cleanCashAppTag);
    const parsed: Settings = {
      keepAwake: typeof p.keepAwake === 'boolean' ? p.keepAwake : DEFAULT_SETTINGS.keepAwake,
      haptics: typeof p.haptics === 'boolean' ? p.haptics : DEFAULT_SETTINGS.haptics,
      theme: isTheme(p.theme) ? p.theme : DEFAULT_SETTINGS.theme,
      // v1 stored this as `sunlight`. Read it across explicitly — a spread over
      // defaults would silently reset an enabled setting to false on upgrade.
      glare: typeof p.glare === 'boolean' ? p.glare : p.sunlight === true,
      reporterName:
        typeof p.reporterName === 'string' ? p.reporterName : DEFAULT_SETTINGS.reporterName,
      firstFinishPromptDismissed:
        typeof p.firstFinishPromptDismissed === 'boolean'
          ? p.firstFinishPromptDismissed
          : DEFAULT_SETTINGS.firstFinishPromptDismissed,
      lastBackupAt: timestamp(p.lastBackupAt),
      backupNudgeSnoozedAt: timestamp(p.backupNudgeSnoozedAt),
      installTipDismissed:
        typeof p.installTipDismissed === 'boolean'
          ? p.installTipDismissed
          : DEFAULT_SETTINGS.installTipDismissed,
      backupNudgeSnoozeCount: count(p.backupNudgeSnoozeCount),
      backupRemindersOff:
        typeof p.backupRemindersOff === 'boolean'
          ? p.backupRemindersOff
          : DEFAULT_SETTINGS.backupRemindersOff,
      ...(venmoHandles ? { venmoHandles } : {}),
      ...(cashAppTags ? { cashAppTags } : {}),
      ...(isPayRail(p.payRail) ? { payRail: p.payRail } : {}),
    };
    cachedSettingsRaw = raw;
    cachedSettings = parsed;
    return {
      ...parsed,
      ...(venmoHandles ? { venmoHandles: { ...venmoHandles } } : {}),
      ...(cashAppTags ? { cashAppTags: { ...cashAppTags } } : {}),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * One write, answered as true or false. Every writer below goes through this
 * or catches for itself: a refused write — a full phone, or on native a key
 * that could not be read at startup — used to throw out of whatever button
 * asked for it, and on native that ended on the crash screen.
 */
function tryWrite(key: string, value: string): boolean {
  try {
    kv.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stores the settings with `patch` applied. Null when the write was refused;
 * the caller decides whether to keep showing the change anyway (a theme can
 * still be painted for this session) and says it was not kept.
 */
export function saveSettings(patch: Partial<Settings>): Settings | null {
  const cur = getSettings();
  // Field-by-field rather than a spread, so the legacy `sunlight` key is not
  // carried forward into the next write.
  const handles = readHandles(
    patch.venmoHandles !== undefined ? patch.venmoHandles : cur.venmoHandles,
    cleanVenmoHandle
  );
  const cashTags = readHandles(
    patch.cashAppTags !== undefined ? patch.cashAppTags : cur.cashAppTags,
    cleanCashAppTag
  );
  const next: Settings = {
    keepAwake: patch.keepAwake ?? cur.keepAwake,
    haptics: patch.haptics ?? cur.haptics,
    theme: patch.theme ?? cur.theme,
    glare: patch.glare ?? cur.glare,
    reporterName: patch.reporterName ?? cur.reporterName,
    firstFinishPromptDismissed: patch.firstFinishPromptDismissed ?? cur.firstFinishPromptDismissed,
    lastBackupAt: patch.lastBackupAt ?? cur.lastBackupAt,
    backupNudgeSnoozedAt: patch.backupNudgeSnoozedAt ?? cur.backupNudgeSnoozedAt,
    installTipDismissed: patch.installTipDismissed ?? cur.installTipDismissed,
    backupNudgeSnoozeCount: patch.backupNudgeSnoozeCount ?? cur.backupNudgeSnoozeCount,
    backupRemindersOff: patch.backupRemindersOff ?? cur.backupRemindersOff,
    ...(handles ? { venmoHandles: handles } : {}),
    ...(cashTags ? { cashAppTags: cashTags } : {}),
    ...(isPayRail(patch.payRail ?? cur.payRail) ? { payRail: patch.payRail ?? cur.payRail } : {}),
  };
  const raw = JSON.stringify(next);
  if (!tryWrite(SETTINGS_KEY, raw)) return null;
  cachedSettingsRaw = raw;
  cachedSettings = next;
  return next;
}

/** Saved Venmo handles (normalized player name -> clean handle without @). */
export function getVenmoHandles(): Record<string, string> {
  return { ...(getSettings().venmoHandles ?? {}) };
}

/** Saves or clears a player's local Venmo handle. Returns the updated map, or null on write failure. */
export function saveVenmoHandle(playerName: string, rawHandle: string): Record<string, string> | null {
  const key = nameKey(playerName);
  if (!key) return null;
  const next = getVenmoHandles();
  const clean = cleanVenmoHandle(rawHandle);
  if (clean) next[key] = clean;
  else delete next[key];
  const saved = saveSettings({ venmoHandles: next });
  return saved ? { ...(saved.venmoHandles ?? {}) } : null;
}

/** Saved Cash App $cashtags (normalized player name -> clean tag without $). */
export function getCashAppTags(): Record<string, string> {
  return { ...(getSettings().cashAppTags ?? {}) };
}

/** Saves or clears a player's local Cash App $cashtag. Returns the updated map, or null on write failure. */
export function saveCashAppTag(playerName: string, rawTag: string): Record<string, string> | null {
  const key = nameKey(playerName);
  if (!key) return null;
  const next = getCashAppTags();
  const clean = cleanCashAppTag(rawTag);
  if (clean) next[key] = clean;
  else delete next[key];
  const saved = saveSettings({ cashAppTags: next });
  return saved ? { ...(saved.cashAppTags ?? {}) } : null;
}

/**
 * The keep-your-rounds prompt is for the first round finished after it
 * existed. A phone that already has a finished round has had that moment;
 * marking the prompt dismissed here, once, is what stops an update from
 * asking on the next launch.
 *
 * A phone with no finished round and no stored flag is marked eligible by
 * storing `false`. Without that, a brand-new user who never touched a setting
 * would finish a round, close the app without answering, and on the next
 * launch look exactly like a phone from before the update — and lose the
 * prompt.
 *
 * Read from what was stored, not from `getSettings`. That fills a default,
 * and treating the default as a decision would dismiss the prompt for a
 * brand-new phone the moment any setting was saved.
 *
 * Runs before the first render, outside the error boundary, so it must never
 * throw: on a full phone the write fails and the app still has to start —
 * that phone is the one most in need of reaching Settings to back up. The
 * flag is simply not stored, and the same decision is made next launch.
 */
export function skipKeepPromptIfRoundsExist(): void {
  try {
    const raw = kv.getItem(SETTINGS_KEY);
    const stored: unknown = raw ? JSON.parse(raw) : null;
    if (
      stored &&
      typeof stored === 'object' &&
      typeof (stored as { firstFinishPromptDismissed?: unknown }).firstFinishPromptDismissed ===
        'boolean'
    ) {
      return;
    }
    const hadFinished = listRounds().some((r) => r.status === 'finished');
    // Null on a refused write, which is fine: the same decision is made next launch.
    saveSettings({ firstFinishPromptDismissed: hadFinished });
  } catch {
    // Unreadable settings or a refused write: leave it for the next launch.
  }
}

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

let cachedRoundsRaw: string | null = null;
let cachedRounds: Round[] = [];
let cachedAliasesRaw: string | null = null;
let cachedAliases: Aliases = {};
let cachedDistinctRaw: string | null = null;
let cachedDistinct: Set<string> = new Set();
let cachedCoursesRaw: string | null = null;
let cachedCourses: SavedCourse[] = [];
let cachedCrewsRaw: string | null = null;
let cachedCrews: SavedCrew[] = [];
let cachedPresetsRaw: string | null = null;
let cachedPresets: SavedLeaguePreset[] = [];

function compareRoundDesc(a: Round, b: Round): number {
  const ad = String(a.date ?? '');
  const bd = String(b.date ?? '');
  if (bd < ad) return -1;
  if (bd > ad) return 1;
  return b.updatedAt - a.updatedAt;
}

function readRoundsCached(): readonly Round[] {
  try {
    const raw = kv.getItem(ROUNDS_KEY);
    if (!raw) return [];
    if (raw === cachedRoundsRaw) return cachedRounds;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // One entry that is not a round (a null from a bad write, say) used to
    // pass this parse and throw on the Home screen, taking every round down
    // with it. It is left out; the rest are still the user's rounds.
    const rounds = parsed.filter(
      (r): r is Round => !!r && typeof r === 'object' && typeof (r as Round).id === 'string'
    );
    // Newest day played first; the round touched last breaks a tie. A list
    // that read Jun 4 above Jun 7 because the earlier one had been edited
    // since was ordered by something the reader could not see.
    rounds.sort(compareRoundDesc);
    cachedRoundsRaw = raw;
    cachedRounds = rounds;
    return rounds;
  } catch {
    return [];
  }
}

export function listRounds(): Round[] {
  return readRoundsCached().slice();
}

export function getRound(id: string): Round | undefined {
  return readRoundsCached().find((r) => r.id === id);
}

/** Spellings the user has merged into one person: old spelling's key → name. */
export function getAliases(): Aliases {
  try {
    const raw = kv.getItem(ALIASES_KEY);
    if (!raw) return {};
    if (raw === cachedAliasesRaw) return { ...cachedAliases };
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Aliases = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string' && v.trim()) out[k] = v;
    cachedAliasesRaw = raw;
    cachedAliases = out;
    return { ...out };
  } catch {
    return {};
  }
}

/** Pairs of names the user has said are two people, so they are not asked about again. */
export function getDistinct(): Set<string> {
  try {
    const raw = kv.getItem(DISTINCT_KEY);
    if (!raw) return new Set();
    if (raw === cachedDistinctRaw) return new Set(cachedDistinct);
    const parsed = JSON.parse(raw) as unknown;
    const set = new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : []);
    cachedDistinctRaw = raw;
    cachedDistinct = set;
    return new Set(set);
  } catch {
    return new Set();
  }
}

/** False when the write was refused, and the pair will be asked about again. */
export function markDistinct(a: string, b: string): boolean {
  const set = getDistinct();
  set.add(pairKey(a, b));
  const raw = JSON.stringify([...set]);
  if (!tryWrite(DISTINCT_KEY, raw)) return false;
  cachedDistinctRaw = raw;
  cachedDistinct = set;
  return true;
}

/**
 * Makes `from` the same person as `into`: every saved round is rewritten to
 * the one spelling, and the alias is kept so a round that arrives later with
 * the old one — typed, shared, restored — is brought into line as it saves.
 *
 * Both writes or neither, and false when it is neither. An alias stored
 * without the rounds rewritten would rename every round saved from now on
 * and leave the old ones split, with nothing on screen to say why.
 */
export function mergePeople(from: string, into: string): boolean {
  const prevAliases = kv.getItem(ALIASES_KEY);
  const nextAliases = withAlias(getAliases(), from, into);
  const nextAliasesRaw = JSON.stringify(nextAliases);
  if (!tryWrite(ALIASES_KEY, nextAliasesRaw)) return false;
  cachedAliasesRaw = nextAliasesRaw;
  cachedAliases = nextAliases;
  const before = readRoundsCached();
  const after = mergeInRounds(before as Round[], from, into);
  const now = Date.now();
  // A changed round counts as changed, so a restore's newest-wins merge keeps
  // the merged spelling over an older backup's.
  const stamped = after.map((r, i) => (r === before[i] ? r : { ...r, updatedAt: now }));
  stamped.sort(compareRoundDesc);
  const roundsRaw = JSON.stringify(stamped);
  if (tryWrite(ROUNDS_KEY, roundsRaw)) {
    cachedRoundsRaw = roundsRaw;
    cachedRounds = stamped;
    return true;
  }
  try {
    if (prevAliases === null) kv.removeItem(ALIASES_KEY);
    else kv.setItem(ALIASES_KEY, prevAliases);
    cachedAliasesRaw = null;
  } catch (err) {
    // Putting back a value that was stored a moment ago only shrinks it, so
    // this should not happen; if it does, the alias stays, which renames
    // rounds as they are next saved — the merge the user asked for.
    console.error('Trunk could not undo a name merge that half failed.', err);
  }
  return false;
}

/**
 * Writes a round. False when the write failed — storage full, or a browser
 * mode that refuses writes — which used to throw out of the score handler
 * after the screen had already updated: scoring looked normal and nothing
 * was kept. The caller says so; this does not, because it is also called
 * from places that have nowhere to say it.
 */
export function saveRound(round: Round): boolean {
  return saveRounds([round]);
}

/**
 * Writes several rounds in one write, so either all of them are kept or none
 * are. A trip rename used to save its rounds one at a time and stop at the
 * first refusal, leaving some rounds with the new name and some with the old.
 */
export function saveRounds(changed: Round[]): boolean {
  const ids = new Set(changed.map((r) => r.id));
  const aliases = getAliases();
  const now = Date.now();
  const rounds = readRoundsCached().filter((r) => !ids.has(r.id));
  for (const round of changed) rounds.push({ ...applyAliases(round, aliases), updatedAt: now });
  rounds.sort(compareRoundDesc);
  const raw = JSON.stringify(rounds);
  if (!tryWrite(ROUNDS_KEY, raw)) return false;
  cachedRoundsRaw = raw;
  cachedRounds = rounds;
  return true;
}

/** False when the write was refused and the round is still stored. */
export function deleteRound(id: string): boolean {
  return deleteRounds([id]);
}

/** Removes several rounds in one write: all of them go, or none do. */
export function deleteRounds(ids: Iterable<string>): boolean {
  const gone = new Set(ids);
  const rounds = readRoundsCached().filter((r) => !gone.has(r.id));
  const raw = JSON.stringify(rounds);
  if (!tryWrite(ROUNDS_KEY, raw)) return false;
  cachedRoundsRaw = raw;
  cachedRounds = rounds;
  return true;
}

function readCoursesCached(): readonly SavedCourse[] {
  try {
    const raw = kv.getItem(COURSES_KEY);
    if (!raw) return [];
    if (raw === cachedCoursesRaw) return cachedCourses;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // As listRounds: one bad entry must not empty the list, and a course
    // whose name is not a string must not throw inside the sort and do the
    // same.
    const courses = parsed
      .filter((c): c is SavedCourse => !!c && typeof c === 'object' && typeof (c as SavedCourse).id === 'string')
      .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
    cachedCoursesRaw = raw;
    cachedCourses = courses;
    return courses;
  } catch {
    return [];
  }
}

export function listCourses(): SavedCourse[] {
  return readCoursesCached().slice();
}

/**
 * Upserts a course (matched by id). False when the write failed.
 *
 * The realistic failure is `QuotaExceededError`, the same one `writeAll`
 * catches and rolls back: a full phone used to throw out of the button that
 * asked, so the screen never got to say the course was not kept. The previous
 * list is untouched — the write never landed — and the caller says so.
 */
export function saveCourse(course: SavedCourse): boolean {
  const courses = readCoursesCached().filter((c) => c.id !== course.id);
  courses.push(course);
  courses.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  const raw = JSON.stringify(courses);
  if (!tryWrite(COURSES_KEY, raw)) return false;
  cachedCoursesRaw = raw;
  cachedCourses = courses;
  return true;
}

/** False when the write was refused and the course is still stored. */
export function deleteCourse(id: string): boolean {
  const courses = readCoursesCached().filter((c) => c.id !== id);
  const raw = JSON.stringify(courses);
  if (!tryWrite(COURSES_KEY, raw)) return false;
  cachedCoursesRaw = raw;
  cachedCourses = courses;
  return true;
}

/**
 * A restore that failed and could not be fully undone. `cause` is why the
 * restore failed; `keys` are the ones that may still hold restored data.
 */
export class RestoreUndoError extends Error {
  readonly keys: string[];
  constructor(cause: unknown, keys: string[]) {
    super(`A restore failed and could not be undone for ${keys.join(', ')}.`, { cause });
    this.name = 'RestoreUndoError';
    this.keys = keys;
  }
}

/**
 * Bulk write of both stores at once, used by restore.
 *
 * Restoring writes two keys that have to agree — a round can name a course
 * that only the courses key holds — and the realistic way a write fails here
 * is `QuotaExceededError` on a large file, which would otherwise land the
 * first key and reject the second. So both previous values are captured and
 * put back if either write throws, leaving storage exactly as it was and
 * letting the caller report one clean failure.
 *
 * Only keys that were actually written are put back. A write that threw did
 * not land — on native the refusal of an unreadable key comes before
 * anything changes — and "putting back" such a key would be a write to it
 * too: for a key read as empty, a delete of whatever is really on disk.
 * Each key is put back on its own, so one that refuses does not stop the
 * others.
 *
 * Re-throws the error that stopped the restore, so the caller can tell a
 * failed restore from a successful one and say why. If any key could not be
 * put back, throws `RestoreUndoError` instead, carrying that error as `cause`.
 */
function readCrewsCached(): readonly SavedCrew[] {
  try {
    const raw = kv.getItem(CREWS_KEY);
    if (!raw) return [];
    if (raw === cachedCrewsRaw) return cachedCrews;
    const parsed = JSON.parse(raw) as SavedCrew[];
    if (!Array.isArray(parsed)) return [];
    const crews = parsed
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && Array.isArray(c.members))
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    cachedCrewsRaw = raw;
    cachedCrews = crews;
    return crews;
  } catch {
    return [];
  }
}

/** Saved recurring player crews, most recently updated first. */
export function listCrews(): SavedCrew[] {
  return readCrewsCached().slice();
}

export function saveCrew(crew: SavedCrew): boolean {
  const all = readCrewsCached().filter((c) => c.id !== crew.id);
  all.unshift({ ...crew, name: crew.name.trim(), updatedAt: Date.now() });
  all.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const raw = JSON.stringify(all);
  if (!tryWrite(CREWS_KEY, raw)) return false;
  cachedCrewsRaw = raw;
  cachedCrews = all;
  return true;
}

export function deleteCrew(id: string): boolean {
  const all = readCrewsCached().filter((c) => c.id !== id);
  const raw = JSON.stringify(all);
  if (!tryWrite(CREWS_KEY, raw)) return false;
  cachedCrewsRaw = raw;
  cachedCrews = all;
  return true;
}

function readLeaguePresetsCached(): readonly SavedLeaguePreset[] {
  try {
    const raw = kv.getItem(LEAGUE_PRESETS_KEY);
    if (!raw) return [];
    if (raw === cachedPresetsRaw) return cachedPresets;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const presets = parsed
      .filter(
        (p): p is SavedLeaguePreset =>
          !!p && typeof p === 'object' && typeof (p as SavedLeaguePreset).id === 'string' && typeof (p as SavedLeaguePreset).name === 'string'
      )
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    cachedPresetsRaw = raw;
    cachedPresets = presets;
    return presets;
  } catch {
    return [];
  }
}

/** Saved league templates (name + optional course + rules), most recently updated first. */
export function listLeaguePresets(): SavedLeaguePreset[] {
  return readLeaguePresetsCached().slice();
}

export function saveLeaguePreset(preset: SavedLeaguePreset): boolean {
  const all = readLeaguePresetsCached().filter((p) => p.id !== preset.id);
  all.unshift({ ...preset, name: preset.name.trim(), updatedAt: Date.now() });
  all.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const raw = JSON.stringify(all);
  if (!tryWrite(LEAGUE_PRESETS_KEY, raw)) return false;
  cachedPresetsRaw = raw;
  cachedPresets = all;
  return true;
}

export function deleteLeaguePreset(id: string): boolean {
  const all = readLeaguePresetsCached().filter((p) => p.id !== id);
  const raw = JSON.stringify(all);
  if (!tryWrite(LEAGUE_PRESETS_KEY, raw)) return false;
  cachedPresetsRaw = raw;
  cachedPresets = all;
  return true;
}

export function writeAll(
  rounds: Round[],
  courses: SavedCourse[],
  people?: PeopleData,
  crews?: SavedCrew[]
): void {
  const written = new Map<string, string | null>();
  const write = (key: string, value: string) => {
    const prev = kv.getItem(key);
    kv.setItem(key, value);
    written.set(key, prev);
  };
  try {
    // Names from the people data being written, not the old: a merge made on
    // the other phone renames this phone's rounds too.
    const aliases = people?.aliases ?? getAliases();
    let aliasesRaw: string | null = null;
    let distinctRaw: string | null = null;
    if (people) {
      aliasesRaw = JSON.stringify(people.aliases);
      write(ALIASES_KEY, aliasesRaw);
      distinctRaw = JSON.stringify(people.distinct);
      write(DISTINCT_KEY, distinctRaw);
    }
    const writtenRounds = rounds.map((r) => applyAliases(r, aliases));
    const roundsRaw = JSON.stringify(writtenRounds);
    write(ROUNDS_KEY, roundsRaw);
    const coursesRaw = JSON.stringify(courses);
    write(COURSES_KEY, coursesRaw);
    let crewsRaw: string | null = null;
    if (crews) {
      crewsRaw = JSON.stringify(crews);
      write(CREWS_KEY, crewsRaw);
    }
    if (people && aliasesRaw !== null && distinctRaw !== null) {
      cachedAliasesRaw = aliasesRaw;
      cachedAliases = { ...people.aliases };
      cachedDistinctRaw = distinctRaw;
      cachedDistinct = new Set(people.distinct);
    }
    cachedRoundsRaw = roundsRaw;
    cachedRounds = [...writtenRounds].sort(compareRoundDesc);
    cachedCoursesRaw = coursesRaw;
    cachedCourses = [...courses].sort((a, b) =>
      String(a.name ?? '').localeCompare(String(b.name ?? ''))
    );
    if (crews && crewsRaw !== null) {
      cachedCrewsRaw = crewsRaw;
      cachedCrews = [...crews].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    }
  } catch (err) {
    const stuck: string[] = [];
    for (const [key, prev] of written) {
      try {
        if (prev === null) kv.removeItem(key);
        else kv.setItem(key, prev);
      } catch {
        stuck.push(key);
      }
    }
    if (stuck.length > 0) throw new RestoreUndoError(err, stuck);
    throw err;
  }
}


export const EVENT_ADMIN_TOKENS_KEY = 'press.event.admin.v1';
interface AdminEntry { code: string; token: string; expiresAt: number }

function validAdminEntry(entry: AdminEntry): boolean {
  return !!entry && typeof entry.code === 'string' && /^[A-Z0-9]{6,12}$/.test(entry.code)
    && typeof entry.token === 'string' && /^[a-f0-9]{32}$/.test(entry.token)
    && Number.isFinite(entry.expiresAt) && entry.expiresAt >= 0;
}

function readAdmins(): AdminEntry[] {
  // A failed read must stop a write. Malformed JSON can be replaced safely.
  const raw = kv.getItem(EVENT_ADMIN_TOKENS_KEY);
  if (raw === null) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data) || data.length > 50 || !data.every(validAdminEntry)
    || new Set(data.map((e) => e.code)).size !== data.length) return [];
  return data;
}

export function getEventAdminToken(code: string): string | null {
  try {
    return readAdmins().find((e) => e.code === code && e.expiresAt >= Date.now())?.token ?? null;
  } catch {
    return null;
  }
}

function writeAdmin(code: string, entry?: AdminEntry): boolean {
  try {
    const now = Date.now();
    const entries = readAdmins().filter((e) => e.code !== code && e.expiresAt >= now);
    if (entry) {
      if (!validAdminEntry(entry) || entry.expiresAt < now) return false;
      entries.push(entry);
    }
    kv.setItem(EVENT_ADMIN_TOKENS_KEY, JSON.stringify(entries.slice(-50)));
    return true;
  } catch {
    return false;
  }
}

export function saveEventAdminToken(code: string, token: string, expiresAt: number): boolean {
  return writeAdmin(code, { code, token, expiresAt });
}

export function refreshEventAdminTokenExpiry(code: string, expiresAt: number): void {
  try {
    const entry = readAdmins().find((e) => e.code === code);
    if (entry && expiresAt > entry.expiresAt) saveEventAdminToken(code, entry.token, expiresAt);
  } catch {
    // A failed storage read must not break the board.
  }
}

export function deleteEventAdminToken(code: string): void {
  writeAdmin(code);
}
