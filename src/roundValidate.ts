import { GAMES } from './games';
import { DEFAULT_OPTIONS, type Round, type SectionTimestamps } from './types';
import type { EventInfo } from './event';

// Pure JSON checks shared with the browser. No Node or storage dependencies.
type ScoreTimestamps = Record<number, Record<string, number>>;

type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null
  && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const safeKey = (key: string) => !['__proto__', 'constructor', 'prototype'].includes(key);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const int = (v: unknown, min = 1, max = 36) => finite(v) && Number.isInteger(v) && v >= min && v <= max;
const holeKey = (k: string) => int(Number(k)) && String(Number(k)) === k;
const text = (v: unknown, max = 128, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;
const id = (v: unknown) => text(v, 64, 1) && safeKey(v);
const strings = (v: unknown, max = 16) => Array.isArray(v) && v.length <= max && v.every((s) => text(s));
const awards = ['bingo', 'bango', 'bongo'];

export function safeTree(raw: unknown): boolean {
  let nodes = 0;
  function visit(value: unknown, depth: number): boolean {
    if (++nodes > 5000 || depth > 10) return false;
    if (value === null || typeof value !== 'object') return typeof value !== 'number' || finite(value);
    if (!Array.isArray(value) && !isObj(value)) return false;
    return Object.entries(value).every(([k, v]) => safeKey(k) && visit(v, depth + 1));
  }
  return visit(raw, 0);
}

export function validHoles(v: unknown): boolean {
  return Array.isArray(v) && v.length >= 1 && v.length <= 36 &&
    v.every((h) => isObj(h) && int(h.number) && int(h.par, 2, 7)
      && (h.strokeIndex === undefined || int(h.strokeIndex))) &&
    new Set(v.map((h) => h.number)).size === v.length;
}

function validOptions(v: unknown): boolean {
  if (!isObj(v) || Object.keys(v).length > 64) return false;
  if (v.stablefordMode !== undefined && v.stablefordMode !== 'standard' && v.stablefordMode !== 'modified') return false;
  if (v.incompleteMatch !== undefined && v.incompleteMatch !== 'standing' && v.incompleteMatch !== 'push') return false;
  if (v.stakeMode !== undefined && v.stakeMode !== 'cash' && v.stakeMode !== 'points' && v.stakeMode !== 'drinks') return false;
  for (const k of ['useNet', 'vegasFlip', 'autoPress', 'skinsCarry', 'skinsParOrBetter']) {
    if (v[k] !== undefined && typeof v[k] !== 'boolean') return false;
  }
  for (const k of ['stakes', 'allowanceByGame', 'netByGame']) {
    const map = v[k];
    if (map !== undefined && (!isObj(map) ||
      !Object.values(map).every((n) => k === 'netByGame' ? typeof n === 'boolean' : finite(n)))) return false;
  }
  for (const k of ['loneWolfMultiplier', 'blindWolfMultiplier']) {
    if (v[k] !== undefined && !finite(v[k])) return false;
  }
  for (const k of ['nassau', 'matchPlay', 'vegas']) {
    const team = v[k];
    if (team !== undefined && (!isObj(team) || !strings(team.teamA) || !strings(team.teamB)
      || (team.mode !== undefined && team.mode !== '1v1' && team.mode !== '2v2'))) return false;
  }
  const s = v.scramble;
  if (s !== undefined && (!isObj(s) || !Array.isArray(s.teams) || !s.teams.length || s.teams.length > 16 ||
    !s.teams.every((t) => isObj(t) && id(t.id) && strings(t.members)) ||
    (s.minDrives !== undefined && !int(s.minDrives, 0)))) return false;
  const l = v.league;
  if (l !== undefined && (!isObj(l) || !Array.isArray(l.teams) || l.teams.length !== 2 ||
    !l.teams.every((t) => isObj(t) && text(t.aId, 64) && text(t.bId, 64)
      && (t.absent === undefined || t.absent === 'a' || t.absent === 'b')
      && (t.name === undefined || text(t.name)) && (t.absentName === undefined || text(t.absentName))) ||
    (l.ended !== undefined && typeof l.ended !== 'boolean') ||
    !finite(l.pointsPerMatch) || (l.rules !== undefined && !isObj(l.rules)) ||
    (l.firstNight !== undefined && !strings(l.firstNight)))) return false;
  return true;
}

const byHole = (v: unknown, check: (row: unknown) => boolean) =>
  isObj(v) && Object.entries(v).every(([k, row]) => holeKey(k) && check(row));
const cells = (row: unknown, check: (value: unknown, key: string) => boolean) =>
  isObj(row) && Object.keys(row).length <= 16 && Object.entries(row).every(([k, v]) => id(k) && check(v, k));

export function validRoundShape(v: unknown): v is Obj {
  if (!isObj(v) || !safeTree(v) || !text(v.id, 128, 1) || !safeKey(v.id) || v.sample === true ||
    (v.status !== 'in_progress' && v.status !== 'finished') ||
    (v.date !== undefined && !text(v.date, 32)) || (v.course !== undefined && !text(v.course, 200))) return false;
  if (![v.createdAt, v.updatedAt].every((n) => n === undefined || (finite(n) && n >= 0)) ||
    ![v.slope, v.rating, v.ratingHoles].every((n) => n === undefined || finite(n))) return false;
  const players = v.players;
  if (!Array.isArray(players) || !players.length || players.length > 16 ||
    !players.every((p) => isObj(p) && id(p.id) && text(p.name, 80) &&
      [p.handicap, p.index].every((n) => n === undefined || (finite(n) && n >= -20 && n <= 72))) ||
    new Set(players.map((p) => p.id)).size !== players.length) return false;
  return validHoles(v.holes) && Array.isArray(v.games) && v.games.length <= 16
    && v.games.every((g) => typeof g === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(g))
    && validOptions(v.options)
    && byHole(v.scores, (r) => cells(r, (n) => n === null || int(n, 0, 50)))
    && (v.pickups === undefined || byHole(v.pickups, (r) => strings(r)))
    && (v.wolf === undefined || byHole(v.wolf, isObj))
    && (v.junk === undefined || byHole(v.junk, (r) => cells(r, (a) => strings(a))))
    && (v.bbb === undefined || byHole(v.bbb, (r) => cells(r, (s, k) => awards.includes(k) && text(s))))
    && (v.shots === undefined || byHole(v.shots, (r) =>
      cells(r, (a) => Array.isArray(a) && a.length <= 50 && a.every(Number.isInteger))))
    && (v.presses === undefined || (Array.isArray(v.presses) && v.presses.length <= 36 && v.presses.every((n) => int(n))))
    && (v.paid === undefined || strings(v.paid, 128));
}

export function scoreClocks(raw: unknown, ceiling = Infinity, bbb = false): ScoreTimestamps {
  const result: ScoreTimestamps = {};
  if (!isObj(raw)) return result;
  for (const [h, values] of Object.entries(raw)) {
    if (!holeKey(h) || !isObj(values)) continue;
    const row: Record<string, number> = {};
    for (const [k, n] of Object.entries(values)) {
      if (id(k) && (!bbb || awards.includes(k)) && finite(n) && n >= 0) row[k] = Math.min(n, ceiling);
      if (Object.keys(row).length >= 16) break;
    }
    if (Object.keys(row).length) result[Number(h)] = row;
  }
  return result;
}

export function sectionClocks(raw: unknown, ceiling = Infinity): SectionTimestamps {
  const result: SectionTimestamps = {};
  if (!isObj(raw)) return result;
  if (isObj(raw.wolf)) {
    for (const [h, n] of Object.entries(raw.wolf)) {
      if (holeKey(h) && finite(n) && n >= 0) (result.wolf ??= {})[Number(h)] = Math.min(n, ceiling);
    }
  }
  for (const key of ['junk', 'shots', 'bbb'] as const) {
    const map = scoreClocks(raw[key], ceiling, key === 'bbb');
    if (Object.keys(map).length) result[key] = map;
  }
  for (const key of ['presses', 'status', 'meta'] as const) {
    const n = raw[key];
    if (finite(n) && n >= 0) result[key] = Math.min(n, ceiling);
  }
  return result;
}

const code = (v: unknown): v is string => typeof v === 'string' && /^[A-Z0-9]{6,12}$/.test(v);
const name = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 60;

function validEventFields(v: unknown): boolean {
  return isObj(v) && name(v.name) && (v.code === undefined || code(v.code))
    && (v.format === undefined || v.format === 'scramble' || v.format === 'individual')
    && (v.minDrives === undefined || (typeof v.minDrives === 'number' &&
      Number.isInteger(v.minDrives) && v.minDrives >= 1 && v.minDrives <= 18))
    && isObj(v.pots) && (v.pots.net === undefined || typeof v.pots.net === 'boolean')
    && [v.pots.skins, v.pots.low].every((n) => n === undefined ||
      (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1000));
}

function validTrip(v: unknown): boolean {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.name !== 'string') return false;
  if (v.paid !== undefined && (!Array.isArray(v.paid) || !v.paid.every((k) => typeof k === 'string'))) return false;
  const cup = v.cup;
  return cup === undefined || (isObj(cup) && typeof cup.teamA === 'string' && typeof cup.teamB === 'string'
    && isObj(cup.rosters) && Object.values(cup.rosters).every((s) => s === 'A' || s === 'B')
    && (cup.points === undefined || (isObj(cup.points) && Object.values(cup.points).every((p) =>
      isObj(p) && Number.isFinite(p.a) && Number.isFinite(p.b)))));
}

/** Remote input has stricter requirements than an older, repairable local backup. */
export function validateRemoteRound(raw: unknown): Round | null {
  if (!validRoundShape(raw)) return null;
  if (!Array.isArray(raw.games) || !raw.games.every((g) => GAMES.some(({ id }) => id === g))) return null;
  if (raw.trip !== undefined && !validTrip(raw.trip)) return null;
  if (raw.event !== undefined && !validEventFields(raw.event)) return null;
  const { live: _live, sample: _sample, adminToken: _admin, ...data } = raw;
  if (isObj(data.event)) {
    const { adminToken: _token, ...event } = data.event;
    data.event = event;
  }
  const round = data as unknown as Round;
  if (Object.values(round.wolf ?? {}).some(({ wolfPlayerId, choice }) =>
    typeof wolfPlayerId !== 'string' || (choice !== null && (!choice ||
      !['partner', 'lone', 'blind'].includes(choice.type) ||
      (choice.type === 'partner' && typeof choice.partnerId !== 'string'))))) return null;
  return {
    ...round,
    date: round.date ?? '',
    createdAt: round.createdAt ?? 0,
    updatedAt: round.updatedAt ?? 0,
    options: { ...DEFAULT_OPTIONS, ...round.options, stakes: { ...round.options.stakes } },
    wolf: round.wolf ?? {},
  };
}

export function validateRemoteEvent(raw: unknown): EventInfo | null {
  if (!isObj(raw) || !Array.isArray(raw.groups) || raw.groups.length > 16) return null;
  const { groups, adminToken: _token, adminTokenHash: _hash, ...fields } = raw;
  if (!safeTree(fields) || !code(fields.code) || !validEventFields(fields) || !validHoles(fields.holes)
    || typeof fields.version !== 'number' || !Number.isSafeInteger(fields.version) || fields.version < 1
    || typeof fields.expiresAt !== 'number' || fields.expiresAt < 0
    || (fields.course !== undefined && (typeof fields.course !== 'string' || fields.course.length > 200))
    || (fields.locked !== undefined && typeof fields.locked !== 'boolean')
    || (fields.syncTag !== undefined && typeof fields.syncTag !== 'string')
    || ![fields.slope, fields.rating, fields.ratingHoles].every((n) => n === undefined || Number.isFinite(n))) return null;
  const result: EventInfo['groups'] = [];
  for (const group of groups) {
    if (!isObj(group) || !code(group.room) || typeof group.label !== 'string' || group.label.length > 40
      || result.some((g) => g.room === group.room)) return null;
    const { round, ...ref } = group;
    if (!safeTree(ref)) return null;
    // The board API deliberately omits the card and side games.
    const trimmed = isObj(round) && safeTree(round) && round.sample !== true
      ? validateRemoteRound({
          id: round.id, players: round.players, scores: round.scores, pickups: round.pickups,
          options: round.options, status: round.status, slope: round.slope, rating: round.rating,
          ratingHoles: round.ratingHoles, holes: fields.holes, games: [],
        })
      : null;
    result.push({ room: group.room, label: group.label, round: trimmed });
  }
  return { ...fields, groups: result } as EventInfo;
}
