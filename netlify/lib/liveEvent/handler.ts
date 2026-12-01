import { randomBytes } from 'node:crypto';
import type {
  EventGroupRef,
  EventHoleRecord,
  EventPotsRecord,
  LiveEventRecord,
  LiveEventStore,
  PublicLiveEvent,
  RoomReader,
} from './types';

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

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: HEADERS });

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
    const groups = await Promise.all(
      record.groups.map(async (g) => {
        const room = await rooms.get(g.room);
        return { ...g, round: room && room.expiresAt >= ts ? room.round : null };
      })
    );
    return { ...record, groups };
  };

  return async (req: Request, rawCode?: string): Promise<Response> => {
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

    const existing = await store.get(code);
    if (!existing) return json({ error: 'Event not found or expired.' }, 404);
    if (existing.expiresAt < ts) {
      await store.delete(code);
      return json({ error: 'Event has expired.' }, 404);
    }

    // GET /api/live-event/:code -> the event with every group's round read in
    if (method === 'GET') return json(await toPublic(existing, ts), 200);

    // PUT /api/live-event/:code -> add this group's live room (or relabel it)
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      if (!body.ok) return body.res;
      const room = cleanText(body.data.room, 12).toUpperCase();
      if (!CODE_RE.test(room)) return json({ error: 'Invalid room code.' }, 400);
      const live = await getRooms().get(room);
      if (!live || live.expiresAt < ts) return json({ error: 'That live room has ended.' }, 404);

      const label = cleanText(body.data.label, 40);
      for (let attempt = 0; attempt <= MAX_CAS_RETRIES; attempt += 1) {
        const entry = store.getWithEtag
          ? await store.getWithEtag(code)
          : (() => null)();
        const current = store.getWithEtag
          ? (entry?.record ?? null)
          : attempt === 0
            ? existing
            : await store.get(code);
        const etag = entry?.etag;
        if (!current) return json({ error: 'Event not found or expired.' }, 404);
        if (current.expiresAt < ts) {
          await store.delete(code);
          return json({ error: 'Event has expired.' }, 404);
        }

        const at = current.groups.findIndex((g) => g.room === room);
        if (at < 0 && current.groups.length >= MAX_GROUPS) {
          return json({ error: `An event holds up to ${MAX_GROUPS} groups.` }, 409);
        }
        const groups: EventGroupRef[] = [...current.groups];
        const groupEntry: EventGroupRef = {
          room,
          label: label || `Group ${at < 0 ? groups.length + 1 : at + 1}`,
        };
        if (at < 0) groups.push(groupEntry);
        else groups[at] = groupEntry;

        const next: LiveEventRecord = {
          ...current,
          groups,
          version: current.version + 1,
          updatedAt: ts,
          expiresAt: ts + EVENT_TTL_MS,
        };
        const saved = await store.set(code, next, etag);
        if (saved !== false) return json(await toPublic(next, ts), 200);
      }
      return json({ error: 'Event was busy — try joining again.' }, 503);
    }

    return json({ error: 'Method not allowed.' }, 405);
  };
}
