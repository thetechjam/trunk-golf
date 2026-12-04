import type { Hole, LeagueRules, SavedLeaguePreset } from './types';
import { uid } from './storage';
import {
  toPayload,
  fromPayload,
  linksSupported,
  validSharePar,
  UNSUPPORTED_BROWSER,
} from './shareLink';
import { validSlope, validRating } from './games/courseHandicap';
import { cleanLeagueRules, leagueRulesSummary, resolveLeagueRules } from './games/league';

/**
 * A reusable league preset (name + optional home course card + rules) packed
 * into a URL fragment (`#l=PAYLOAD`) so a league director or player can hand
 * out a single link or pro-shop flyer QR code that configures Trunk in one tap.
 *
 * Mirrors `shareCourse.ts`: ids are never carried across phones; matching is
 * by league name so two phones saving the same league never collide silently.
 */

export const LEAGUE_PRESET_FORMAT = 1;

type PackedHole = [number, number | null];

interface PackedPresetCourse {
  n: string;
  h: PackedHole[];
  sl?: number;
  ra?: number;
}

interface PackedLeaguePreset {
  v: number;
  n: string;
  r?: LeagueRules;
  c?: PackedPresetCourse;
}

const MAX_NAME = 80;
const MAX_HOLES = 72;

export function packLeaguePreset(preset: SavedLeaguePreset): PackedLeaguePreset {
  const packed: PackedLeaguePreset = {
    v: LEAGUE_PRESET_FORMAT,
    n: preset.name.trim(),
  };
  const rules = cleanLeagueRules(preset.rules);
  if (rules) packed.r = rules;
  if (preset.course && preset.course.name.trim() && preset.course.holes.length > 0) {
    const c: PackedPresetCourse = {
      n: preset.course.name.trim(),
      h: preset.course.holes.map((h) => [h.par, h.strokeIndex ?? null]),
    };
    if (validSlope(preset.course.slope)) c.sl = preset.course.slope;
    if (validRating(preset.course.rating, preset.course.holes.length)) c.ra = preset.course.rating;
    packed.c = c;
  }
  return packed;
}

/** `newer`: made by a later Trunk — see `UnpackResult` in shareLink.ts. */
export type LeaguePresetResult =
  | { ok: true; preset: SavedLeaguePreset }
  | { ok: false; error: string; newer?: true };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function unpackLeaguePreset(raw: unknown): LeaguePresetResult {
  const damaged: LeaguePresetResult = { ok: false, error: 'That link is damaged.' };
  if (!isObject(raw)) return damaged;
  if (typeof raw.v !== 'number' || raw.v > LEAGUE_PRESET_FORMAT) {
    return {
      ok: false,
      error: 'That link was made by a newer version of Trunk. Update the app and try again.',
      newer: true,
    };
  }
  if (typeof raw.n !== 'string' || !raw.n.trim() || raw.n.length > MAX_NAME) return damaged;

  let rules: LeagueRules | undefined;
  if (raw.r !== undefined) {
    if (!isObject(raw.r)) return damaged;
    const candidate: LeagueRules = {};
    if (raw.r.strokeBaseline === 'foursome' || raw.r.strokeBaseline === 'match') {
      candidate.strokeBaseline = raw.r.strokeBaseline;
    }
    if (raw.r.teamFormat === 'bestBall' || raw.r.teamFormat === 'combined') {
      candidate.teamFormat = raw.r.teamFormat;
    }
    if (
      raw.r.maxStrokes === null ||
      (typeof raw.r.maxStrokes === 'number' &&
        Number.isInteger(raw.r.maxStrokes) &&
        raw.r.maxStrokes >= 0 &&
        raw.r.maxStrokes <= 36)
    ) {
      candidate.maxStrokes = raw.r.maxStrokes;
    }
    if (
      raw.r.maxScore === null ||
      (typeof raw.r.maxScore === 'number' &&
        Number.isInteger(raw.r.maxScore) &&
        raw.r.maxScore >= 1 &&
        raw.r.maxScore <= 20)
    ) {
      candidate.maxScore = raw.r.maxScore;
    }
    if (typeof raw.r.autoOrderAB === 'boolean') candidate.autoOrderAB = raw.r.autoOrderAB;
    rules = cleanLeagueRules(candidate);
  }

  let course: SavedLeaguePreset['course'];
  if (raw.c !== undefined) {
    if (!isObject(raw.c)) return damaged;
    if (typeof raw.c.n !== 'string' || !raw.c.n.trim() || raw.c.n.length > MAX_NAME) return damaged;
    if (!Array.isArray(raw.c.h) || raw.c.h.length === 0 || raw.c.h.length > MAX_HOLES) return damaged;
    const holes: Hole[] = [];
    for (let i = 0; i < raw.c.h.length; i += 1) {
      const entry = raw.c.h[i];
      if (!Array.isArray(entry) || !validSharePar(entry[0])) return damaged;
      const hole: Hole = { number: i + 1, par: entry[0] as number };
      if (Number.isInteger(entry[1])) hole.strokeIndex = entry[1] as number;
      holes.push(hole);
    }
    course = { name: raw.c.n.trim(), holes };
    if (validSlope(raw.c.sl)) course.slope = raw.c.sl;
    if (validRating(raw.c.ra, holes.length)) course.rating = raw.c.ra;
  }

  const preset: SavedLeaguePreset = {
    id: uid(),
    name: raw.n.trim(),
    ...(course ? { course } : {}),
    ...(rules ? { rules } : {}),
    updatedAt: Date.now(),
  };
  return { ok: true, preset };
}

export async function encodeLeaguePreset(preset: SavedLeaguePreset): Promise<string> {
  return toPayload(packLeaguePreset(preset));
}

export async function decodeLeaguePreset(payload: string): Promise<LeaguePresetResult> {
  if (!linksSupported()) return { ok: false, error: UNSUPPORTED_BROWSER };
  const raw = await fromPayload(payload);
  if (raw === null) return { ok: false, error: 'That link is damaged or incomplete.' };
  return unpackLeaguePreset(raw);
}

export type LeaguePresetClash =
  | { kind: 'new' }
  | { kind: 'same'; mine: SavedLeaguePreset }
  | { kind: 'differs'; mine: SavedLeaguePreset; changes: string[] };

function sameRules(a?: LeagueRules, b?: LeagueRules): boolean {
  const ra = resolveLeagueRules(a);
  const rb = resolveLeagueRules(b);
  return (
    ra.strokeBaseline === rb.strokeBaseline &&
    ra.teamFormat === rb.teamFormat &&
    ra.maxStrokes === rb.maxStrokes &&
    ra.maxScore === rb.maxScore &&
    ra.autoOrderAB === rb.autoOrderAB
  );
}

function samePresetCourse(a?: SavedLeaguePreset['course'], b?: SavedLeaguePreset['course']): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.name.trim().toLowerCase() !== b.name.trim().toLowerCase()) return false;
  if (a.holes.length !== b.holes.length) return false;
  if (a.slope !== b.slope || a.rating !== b.rating) return false;
  return a.holes.every(
    (h, i) => h.par === b.holes[i].par && (h.strokeIndex ?? null) === (b.holes[i].strokeIndex ?? null)
  );
}

export function leaguePresetClash(
  incoming: SavedLeaguePreset,
  mine: SavedLeaguePreset[]
): LeaguePresetClash {
  const key = incoming.name.trim().toLowerCase();
  const existing = mine.find((p) => p.name.trim().toLowerCase() === key);
  if (!existing) return { kind: 'new' };
  if (sameRules(existing.rules, incoming.rules) && samePresetCourse(existing.course, incoming.course)) {
    return { kind: 'same', mine: existing };
  }
  const changes: string[] = [];
  if (!sameRules(existing.rules, incoming.rules)) {
    changes.push(
      `Rules: yours “${leagueRulesSummary(existing.rules)}”, theirs “${leagueRulesSummary(incoming.rules)}”.`
    );
  }
  if (!samePresetCourse(existing.course, incoming.course)) {
    const a = existing.course?.name ?? 'no course';
    const b = incoming.course?.name ?? 'no course';
    changes.push(
      a.toLowerCase() === b.toLowerCase()
        ? `Course scorecard for ${a} differs.`
        : `Course: yours ${a}, theirs ${b}.`
    );
  }
  return { kind: 'differs', mine: existing, changes };
}

export function asSeparateLeaguePreset(
  incoming: SavedLeaguePreset,
  mine: SavedLeaguePreset[]
): SavedLeaguePreset {
  const taken = new Set(mine.map((p) => p.name.trim().toLowerCase()));
  let name = `${incoming.name} (sent)`;
  let n = 2;
  while (taken.has(name.trim().toLowerCase())) {
    name = `${incoming.name} (sent ${n})`;
    n += 1;
  }
  return { ...incoming, id: uid(), name, updatedAt: Date.now() };
}
