import { readCappedJsonBody, safeEqual, sha256Hex } from '../http';
import { SWEEP_GRACE_MS } from '../sweepLive/sweep';
import { randomBytes } from 'node:crypto';
import type {
  EventHoleRecord,
  EventPotsRecord,
  LiveEventRecord,
  LiveEventStore,
  PublicLiveEvent,
  RoomReader,
  StoredEventEntry,
} from './types';
import { corsPreflightResponse, EVENT_ALLOW_HEADERS, isAllowedWriteOrigin, withCorsHeaders } from '../cors';

/** An event lasts as long as a live room does: 24 hours from its last new group. */
export const EVENT_TTL_MS = 24 * 60 * 60 * 1000;
/** Sixteen foursomes is a full shotgun; past that this is a tournament, not a game. */
export const MAX_GROUPS = 16;
/** Retry budget for concurrent group joins colliding on ETag compare-and-swap. */
const MAX_CAS_RETRIES = 4;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_BUY_IN = 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z0-9]{6,12}$/;

const HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

const json = (body: unknown, status = 200, extraHeaders?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: extraHeaders ? { ...HEADERS, ...extraHeaders } : HEADERS,
  });

const KEEP_ROUND_KEYS = [
  'id',
  'players',
  'scores',
  'pickups',
  'options',
  'status',
  'slope',
  'rating',
  'ratingHoles',
] as const;

/** Trims unused per-group round fields (`holes`, `wolf`, `junk`, `bbb`, `presses`, `shots`, etc.). */
export function stripRoundForEvent(round: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KEEP_ROUND_KEYS) {
    if (round[key] !== undefined) out[key] = round[key];
  }
  return out;
}

function buildSyncTag(eventVersion: number, groupVersions: (number | null)[]): string {
  return `${eventVersion}:${groupVersions.map((v) => (v == null ? 'x' : String(v))).join(',')}`;
}

async function readEventEntry(
  store: LiveEventStore,
  code: string
): Promise<StoredEventEntry<LiveEventRecord> | null> {
  if (store.getWithMetadata) return store.getWithMetadata(code);
  if (store.getWithEtag) {
    const entry = await store.getWithEtag(code);
    return entry ? { data: entry.record, etag: entry.etag } : null;
  }
  const data = await store.get(code);
  return data ? { data } : null;
}

function isCasConflictError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    ((err as { status?: unknown }).status === 412 || (err as { status?: unknown }).status === 409)
  );
}

function generateCode(len = 8): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const cleanText = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

function readHoles(v: unknown): EventHoleRecord[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 36) return null;
  const out: EventHoleRecord[] = [];
  for (const h of v) {
    if (!isObj(h)) return null;
    const { number, par, strokeIndex } = h;
    if (!Number.isInteger(number) || (number as number) < 1 || (number as number) > 36) return null;
    if (!Number.isInteger(par) || (par as number) < 3 || (par as number) > 6) return null;
    const hole: EventHoleRecord = { number: number as number, par: par as number };
    if (Number.isInteger(strokeIndex) && (strokeIndex as number) >= 1 && (strokeIndex as number) <= 36) {
      hole.strokeIndex = strokeIndex as number;
    }
    out.push(hole);
  }
  return new Set(out.map((h) => h.number)).size === out.length ? out : null;
}

type BuyInResult = { ok: true; value: number | undefined } | { ok: false; error: string };

function readBuyIn(v: unknown): BuyInResult {
  if (v === undefined || v === null || v === 0) return { ok: true, value: undefined };
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_BUY_IN) {
    return { ok: false, error: `Buy-ins must be between $0 and $${MAX_BUY_IN.toLocaleString('en-US')}.` };
  }
  return { ok: true, value: Math.round(v * 100) / 100 };
}

function readPots(v: unknown): { ok: true; pots: EventPotsRecord } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, pots: {} };
  if (!isObj(v)) return { ok: false, error: 'Invalid event pots.' };
  const pots: EventPotsRecord = {};
  const skins = readBuyIn(v.skins);
  if (!skins.ok) return skins;
  const low = readBuyIn(v.low);
  if (!low.ok) return low;
  if (skins.value !== undefined) pots.skins = skins.value;
  if (low.value !== undefined) pots.low = low.value;
  if (v.net === true) pots.net = true;
  return { ok: true, pots };
}

function readFormat(v: unknown): { ok: true; format?: 'scramble' } | { ok: false; error: string } {
  if (v === undefined || v === null || v === 'individual') return { ok: true };
  if (v === 'scramble') return { ok: true, format: 'scramble' };
  return { ok: false, error: 'Invalid event format.' };
}

function readMinDrives(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 18 ? v : undefined;
}

const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

export interface LiveEventHandlerDeps {
  getStore: () => LiveEventStore;
  /** The live-room store, read only: where each group's scores actually are. */
  getRooms: () => RoomReader;
  now?: () => number;
}

export function createLiveEventHandler({ getStore, getRooms, now = () => Date.now() }: LiveEventHandlerDeps) {
  const toPublic = async (record: LiveEventRecord, ts: number): Promise<PublicLiveEvent> => {
    const rooms = getRooms();
    const loaded = await Promise.all(
      record.groups.map(async (g) => {
        const room = await rooms.get(g.room);
        const active = room && room.expiresAt >= ts ? room : null;
        return {
          group: { room: g.room, label: g.label, round: active ? stripRoundForEvent(active.round) : null },
          version: active ? active.version : null,
        };
      })
    );
    const syncTag = buildSyncTag(
      record.version,
      loaded.map((l) => l.version)
    );
    return {
      code: record.code, version: record.version, createdAt: record.createdAt,
      updatedAt: record.updatedAt, expiresAt: record.expiresAt, name: record.name,
      format: record.format, minDrives: record.minDrives, course: record.course,
      holes: record.holes, slope: record.slope, rating: record.rating,
      ratingHoles: record.ratingHoles, pots: record.pots, locked: record.locked,
      syncTag,
      groups: loaded.map((l) => l.group),
    };
  };

  const checkSinceViaMetadata = async (
    record: LiveEventRecord,
    since: string,
    ts: number
  ): Promise<boolean> => {
    const rooms = getRooms();
    if (!rooms.getMetadata) return false;
    const metas = await Promise.all(record.groups.map((g) => rooms.getMetadata!(g.room)));
    const versions: (number | null)[] = [];
    for (const m of metas) {
      if (m === null) {
        versions.push(null);
      } else if (typeof m.expiresAt === 'number' && typeof m.version === 'number') {
        versions.push(m.expiresAt >= ts ? m.version : null);
      } else {
        // Legacy blob without metadata: fall back to full room read
        return false;
      }
    }
    return buildSyncTag(record.version, versions) === since;
  };

  const publicResponse = (pub: PublicLiveEvent) =>
    json(pub, 200, pub.syncTag ? { etag: pub.syncTag } : undefined);

  const handle = async (req: Request, rawCode?: string): Promise<Response> => {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && !isAllowedWriteOrigin(req)) {
      return json({ error: 'Forbidden origin.', code: 'forbidden_origin' }, 403);
    }
    const store = getStore();
    const code = rawCode?.trim().toUpperCase();
    const missing = () => json({ error: 'Event not found or expired.', code: 'event_not_found' }, 404);
    const conflict = () => json({ error: 'Concurrent update conflict — please retry.', code: 'conflict' }, 409);

    // POST /api/live-event -> create a 24h event
    if (!code) {
      if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const body = await readCappedJsonBody(req, MAX_BODY_BYTES);
      if (!body.ok) return body.res;
      const name = cleanText(body.data.name, 60);
      const holes = readHoles(body.data.holes);
      const pots = readPots(body.data.pots);
      const fmt = readFormat(body.data.format);
      if (!name) return json({ error: 'An event needs a name.' }, 400);
      if (!holes) return json({ error: 'Invalid holes.' }, 400);
      if (!pots.ok) return json({ error: pots.error }, 400);
      if (!fmt.ok) return json({ error: fmt.error }, 400);

      // Scramble events are always gross; strip `net` if sent.
      const cleanPots: EventPotsRecord = fmt.format === 'scramble'
        ? {
            ...(pots.pots.skins !== undefined ? { skins: pots.pots.skins } : {}),
            ...(pots.pots.low !== undefined ? { low: pots.pots.low } : {}),
          }
        : pots.pots;
      const minDrives = fmt.format === 'scramble' ? readMinDrives(body.data.minDrives) : undefined;

      const course = cleanText(body.data.course, 80);
      const ts = now();
      const adminToken = randomBytes(16).toString('hex');
      const record: LiveEventRecord = {
        code: generateCode(8),
        adminTokenHash: sha256Hex(adminToken),
        version: 1,
        createdAt: ts,
        updatedAt: ts,
        expiresAt: ts + EVENT_TTL_MS,
        name,
        ...(fmt.format ? { format: fmt.format } : {}),
        ...(minDrives !== undefined ? { minDrives } : {}),
        ...(course ? { course } : {}),
        holes,
        pots: cleanPots,
        groups: [],
      };
      const slope = finite(body.data.slope);
      const rating = finite(body.data.rating);
      const ratingHoles = finite(body.data.ratingHoles);
      if (slope !== undefined && rating !== undefined) {
        record.slope = slope;
        record.rating = rating;
        if (ratingHoles !== undefined) record.ratingHoles = ratingHoles;
      }
      for (let i = 0; i <= 3; i++) {
        if (i) record.code = generateCode();
        try {
          const result = await store.set(record.code, record, { onlyIfNew: true });
          if (result === false || (typeof result === 'object' && !result.modified)) continue;
          return json({ code: record.code, adminToken, version: record.version, expiresAt: record.expiresAt }, 201);
        } catch (err) {
          if (!isCasConflictError(err)) throw err;
        }
      }
      return conflict();
    }

    if (!CODE_RE.test(code)) return json({ error: 'Invalid event code.' }, 400);

    // GET /api/live-event/:code -> the event with every group's trimmed round read in (or 204 if ?since= matches)
    if (method === 'GET') {
      const existing = await store.get(code);
      const ts = now();
      if (!existing) return missing();
      if (existing.expiresAt < ts) {
        if (existing.expiresAt < ts - SWEEP_GRACE_MS) await store.delete(code).catch(() => {});
        return missing();
      }
      const since = new URL(req.url).searchParams.get('since')?.trim() ?? '';
      if (since && (await checkSinceViaMetadata(existing, since, ts))) {
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', etag: since } });
      }
      const pub = await toPublic(existing, ts);
      if (since && pub.syncTag === since) {
        return new Response(null, {
          status: 204,
          headers: { 'cache-control': 'no-store', etag: pub.syncTag },
        });
      }
      return publicResponse(pub);
    }

    if (!['PUT', 'PATCH', 'DELETE'].includes(method)) return json({ error: 'Method not allowed.' }, 405);
    let room = '';
    let label = '';
    let locked = false;
    if (method === 'DELETE') {
      room = new URL(req.url).searchParams.get('room')?.trim().toUpperCase() ?? '';
    } else {
      const body = await readCappedJsonBody(req, MAX_BODY_BYTES);
      if (!body.ok) return body.res;
      if (method === 'PATCH') {
        if (typeof body.data.locked !== 'boolean') return json({ error: 'Invalid lock state.' }, 400);
        locked = body.data.locked;
      } else {
        room = typeof body.data.room === 'string' ? body.data.room.trim().toUpperCase() : '';
        label = cleanText(body.data.label, 40);
      }
    }
    if (method !== 'PATCH' && !CODE_RE.test(room)) return json({ error: 'Invalid room code.' }, 400);
    const joining = method === 'PUT';
    const token = req.headers.get(joining ? 'x-live-token' : 'x-event-admin-token')?.trim();
    const unauthorized = () => json({
      error: joining ? 'Unauthorized room token.' : 'Unauthorized organizer token.', code: 'unauthorized',
    }, 403);
    if (!token) return unauthorized();

    for (let attempt = 0; attempt <= MAX_CAS_RETRIES; attempt++) {
      const attemptNow = now();
      if (joining) {
        const live = await getRooms().get(room);
        if (!live || live.expiresAt < attemptNow) {
          return json({ error: 'That live room has ended.', code: 'room_not_found' }, 404);
        }
        const writeToken = live.writeToken;
        if (!writeToken || !safeEqual(token, writeToken)) return unauthorized();
      }
      const entry = await readEventEntry(store, code);
      if (!entry) return missing();
      const existing = entry.data;
      if (existing.expiresAt < attemptNow) {
        if (existing.expiresAt < attemptNow - SWEEP_GRACE_MS) await store.delete(code).catch(() => {});
        return missing();
      }
      if (!joining && (!existing.adminTokenHash || !safeEqual(sha256Hex(token), existing.adminTokenHash))) {
        return unauthorized();
      }
      if ((store.getWithMetadata || store.getWithEtag) && (typeof entry.etag !== 'string' || !entry.etag.trim())) return conflict();
      const next = { ...existing, version: existing.version + 1, updatedAt: attemptNow };
      const at = existing.groups.findIndex((g) => g.room === room);
      if (joining) {
        if (at < 0 && existing.locked) {
          return json({ error: 'This event is locked to new groups.', code: 'event_locked' }, 403);
        }
        if (at < 0 && existing.groups.length >= MAX_GROUPS) {
          return json({ error: `An event holds up to ${MAX_GROUPS} groups.`, code: 'event_full' }, 409);
        }
        next.groups = [...existing.groups];
        const index = at < 0 ? next.groups.length : at;
        next.groups[index] = { room, label: label || `Group ${index + 1}` };
        if (at < 0) next.expiresAt = attemptNow + EVENT_TTL_MS;
      } else if (method === 'PATCH') {
        if (Boolean(existing.locked) === locked) return publicResponse(await toPublic(existing, attemptNow));
        next.locked = locked;
      } else {
        if (at < 0) return json({ error: 'Group not found in this event.', code: 'group_not_found' }, 404);
        next.groups = existing.groups.filter((g) => g.room !== room);
      }
      try {
        const result = await store.set(code, next, { onlyIfMatch: entry.etag });
        if (result === false || (typeof result === 'object' && !result.modified)) continue;
      } catch (err) {
        if (isCasConflictError(err)) continue;
        throw err;
      }
      return publicResponse(await toPublic(next, attemptNow));
    }
    return conflict();
  };

  return async (req: Request, rawCode?: string): Promise<Response> => {
    if (req.method.toUpperCase() === 'OPTIONS') {
      return corsPreflightResponse(req, 'GET, POST, PUT, PATCH, DELETE, OPTIONS', EVENT_ALLOW_HEADERS);
    }
    return withCorsHeaders(req, await handle(req, rawCode));
  };
}
