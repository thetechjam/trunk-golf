import { randomBytes } from 'node:crypto';
import type {
  EventGroupRef,
  EventHoleRecord,
  EventPotsRecord,
  LiveEventRecord,
  LiveEventStore,
  PublicLiveEvent,
  RoomReader,
  StoredEventEntry,
} from './types';
import { corsPreflightResponse, withCorsHeaders } from '../cors';

/** An event lasts as long as a live room does: 24 hours from its last change. */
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

async function readJsonBody(
  req: Request
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; res: Response }> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: json({ error: 'Payload too large.' }, 413) };
  try {
    const parsed = JSON.parse(text);
    if (!isObj(parsed)) return { ok: false, res: json({ error: 'Invalid JSON body.' }, 400) };
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, res: json({ error: 'Invalid JSON body.' }, 400) };
  }
}

export interface LiveEventHandlerDeps {
  getStore: () => LiveEventStore;
  /** The live-room store, read only: where each group's scores actually are. */
  getRooms: () => RoomReader;
  now?: () => number;
}

/**
 * Pure request handler for `/api/live-event` and `/api/live-event/:code`.
 *
 * There is no write token. Joining an event is something every group in it
 * has to be able to do from a link in a group chat, so the code is the whole
 * of the permission, exactly as it is for a spectator link — and all a holder
 * of it can do is add a group, which the board then shows to everyone. Scores
 * cannot be changed here: they live in the groups' own rooms, behind those
 * rooms' tokens.
 */
export function createLiveEventHandler({ getStore, getRooms, now = () => Date.now() }: LiveEventHandlerDeps) {
  const toPublic = async (record: LiveEventRecord, ts: number): Promise<PublicLiveEvent> => {
    const rooms = getRooms();
    const loaded = await Promise.all(
      record.groups.map(async (g) => {
        const room = await rooms.get(g.room);
        const active = room && room.expiresAt >= ts ? room : null;
        return {
          group: { ...g, round: active ? stripRoundForEvent(active.round) : null },
          version: active ? active.version : null,
        };
      })
    );
    const syncTag = buildSyncTag(
      record.version,
      loaded.map((l) => l.version)
    );
    return {
      ...record,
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

  const handle = async (req: Request, rawCode?: string): Promise<Response> => {
    const store = getStore();
    const method = req.method.toUpperCase();
    const code = rawCode?.trim().toUpperCase();
    const ts = now();

    // POST /api/live-event -> create a 24h event
    if (!code) {
      if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const body = await readJsonBody(req);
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
      const record: LiveEventRecord = {
        code: generateCode(8),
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
      await store.set(record.code, record);
      return json({ code: record.code, version: record.version, expiresAt: record.expiresAt }, 201);
    }

    if (!CODE_RE.test(code)) return json({ error: 'Invalid event code.' }, 400);

    // GET /api/live-event/:code -> the event with every group's trimmed round read in (or 204 if ?since= matches)
    if (method === 'GET') {
      const existing = await store.get(code);
      if (!existing) return json({ error: 'Event not found or expired.' }, 404);
      if (existing.expiresAt < ts) {
        await store.delete(code);
        return json({ error: 'Event has expired.' }, 404);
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
      return json(pub, 200, pub.syncTag ? { etag: pub.syncTag } : undefined);
    }

    // PUT /api/live-event/:code -> add this group's live room (or relabel it) with CAS retries
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      if (!body.ok) return body.res;
      const room = cleanText(body.data.room, 12).toUpperCase();
      if (!CODE_RE.test(room)) return json({ error: 'Invalid room code.' }, 400);
      const live = await getRooms().get(room);
      if (!live || live.expiresAt < ts) return json({ error: 'That live room has ended.' }, 404);

      const label = cleanText(body.data.label, 40);
      const usesOptionsApi = !!store.getWithMetadata || !store.getWithEtag;

      for (let attempt = 0; attempt <= MAX_CAS_RETRIES; attempt += 1) {
        const entry = await readEventEntry(store, code);
        if (!entry) return json({ error: 'Event not found or expired.' }, 404);
        const existing = entry.data;
        if (existing.expiresAt < ts) {
          await store.delete(code);
          return json({ error: 'Event has expired.' }, 404);
        }

        const at = existing.groups.findIndex((g) => g.room === room);
        if (at < 0 && existing.groups.length >= MAX_GROUPS) {
          return json({ error: `An event holds up to ${MAX_GROUPS} groups.` }, 409);
        }
        const groups: EventGroupRef[] = [...existing.groups];
        const entryRef: EventGroupRef = {
          room,
          label: label || `Group ${at < 0 ? groups.length + 1 : at + 1}`,
        };
        if (at < 0) groups.push(entryRef);
        else groups[at] = entryRef;

        const next: LiveEventRecord = {
          ...existing,
          groups,
          version: existing.version + 1,
          updatedAt: ts,
          expiresAt: ts + EVENT_TTL_MS,
        };

        try {
          const onlyIfMatchArg = entry.etag
            ? usesOptionsApi
              ? { onlyIfMatch: entry.etag }
              : entry.etag
            : undefined;
          const writeRes = await store.set(code, next, onlyIfMatchArg);
          if (
            writeRes === false ||
            (typeof writeRes === 'object' && writeRes !== null && writeRes.modified === false)
          ) {
            continue;
          }
          const pub = await toPublic(next, ts);
          return json(pub, 200, pub.syncTag ? { etag: pub.syncTag } : undefined);
        } catch (err) {
          if (isCasConflictError(err)) continue;
          throw err;
        }
      }

      return json({ error: 'Concurrent update conflict — please retry.' }, 409);
    }

    const existing = await store.get(code);
    if (!existing) return json({ error: 'Event not found or expired.' }, 404);
    if (existing.expiresAt < ts) {
      await store.delete(code);
      return json({ error: 'Event has expired.' }, 404);
    }
    return json({ error: 'Method not allowed.' }, 405);
  };

  return async (req: Request, rawCode?: string): Promise<Response> => {
    if (req.method.toUpperCase() === 'OPTIONS') {
      return corsPreflightResponse(req, 'GET, POST, PUT, OPTIONS');
    }
    return withCorsHeaders(req, await handle(req, rawCode));
  };
}
