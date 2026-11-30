import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { LiveRoomRecord, LiveRoomStore, PublicLiveRoom, ScoreTimestamps } from './types';
import { mergeLiveState, sanitizeRoundForRoom } from './merge';

/** Rooms expire automatically 24 hours after last activity. */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z0-9]{6,12}$/;

const HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

function generateCode(len = 8): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function generateToken(): string {
  return randomBytes(16).toString('hex');
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function validRoundShape(v: unknown): v is Record<string, unknown> {
  if (!isObj(v)) return false;
  if (typeof v.id !== 'string' || !v.id) return false;
  if (!Array.isArray(v.players) || v.players.length === 0 || v.players.length > 16) return false;
  if (!Array.isArray(v.holes) || v.holes.length === 0 || v.holes.length > 36) return false;
  if (!isObj(v.scores)) return false;
  return true;
}

function readTimestamps(v: unknown): ScoreTimestamps {
  if (!isObj(v)) return {};
  const out: ScoreTimestamps = {};
  for (const [holeKey, byPlayer] of Object.entries(v)) {
    const hole = Number(holeKey);
    if (!Number.isInteger(hole) || !isObj(byPlayer)) continue;
    const row: Record<string, number> = {};
    for (const [pid, ts] of Object.entries(byPlayer)) {
      if (typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) row[pid] = ts;
    }
    if (Object.keys(row).length) out[hole] = row;
  }
  return out;
}

function toPublic(record: LiveRoomRecord): PublicLiveRoom {
  return {
    code: record.code,
    version: record.version,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    round: record.round,
    scoreTs: record.scoreTs,
  };
}

async function readJsonBody(req: Request): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; res: Response }> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, res: json({ error: 'Payload too large.' }, 413) };
  }
  try {
    const parsed = JSON.parse(text);
    if (!isObj(parsed)) return { ok: false, res: json({ error: 'Invalid JSON body.' }, 400) };
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, res: json({ error: 'Invalid JSON body.' }, 400) };
  }
}

export interface LiveRoomHandlerDeps {
  getStore: () => LiveRoomStore;
  now?: () => number;
}

/**
 * Pure request handler for `/api/live-room` and `/api/live-room/:code`.
 * Accepts an injected store so every branch can be unit-tested cleanly.
 */
export function createLiveRoomHandler({ getStore, now = () => Date.now() }: LiveRoomHandlerDeps) {
  return async (req: Request, rawCode?: string): Promise<Response> => {
    const store = getStore();
    const method = req.method.toUpperCase();
    const code = rawCode?.trim().toUpperCase();

    // POST /api/live-room -> create a new 24h ephemeral room
    if (!code) {
      if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const body = await readJsonBody(req);
      if (!body.ok) return body.res;
      if (!validRoundShape(body.data.round)) {
        return json({ error: 'Invalid round payload.' }, 400);
      }

      const ts = now();
      const roomCode = generateCode(8);
      const writeToken = generateToken();
      const record: LiveRoomRecord = {
        code: roomCode,
        writeToken,
        version: 1,
        createdAt: ts,
        updatedAt: ts,
        expiresAt: ts + ROOM_TTL_MS,
        round: sanitizeRoundForRoom(body.data.round),
        scoreTs: readTimestamps(body.data.scoreTs),
      };
      await store.set(roomCode, record);
      return json(
        {
          code: roomCode,
          writeToken,
          version: record.version,
          expiresAt: record.expiresAt,
        },
        201
      );
    }

    if (!CODE_RE.test(code)) {
      return json({ error: 'Invalid room code.' }, 400);
    }

    const existing = await store.get(code);
    const ts = now();
    if (!existing) {
      return json({ error: 'Live room not found or expired.' }, 404);
    }
    if (existing.expiresAt < ts) {
      await store.delete(code);
      return json({ error: 'Live room has expired.' }, 404);
    }

    // GET /api/live-room/:code -> read-only spectator / sync poll
    if (method === 'GET') {
      const url = new URL(req.url);
      const since = Number(url.searchParams.get('since'));
      if (Number.isInteger(since) && since === existing.version) {
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
      }
      return json(toPublic(existing), 200);
    }

    // PUT / DELETE require the room's write token
    const token = req.headers.get('x-live-token')?.trim() ?? '';
    if (!token || !safeEqual(token, existing.writeToken)) {
      return json({ error: 'Unauthorized write token.' }, 403);
    }

    if (method === 'PUT') {
      const body = await readJsonBody(req);
      if (!body.ok) return body.res;
      if (!validRoundShape(body.data.round)) {
        return json({ error: 'Invalid round payload.' }, 400);
      }
      const merged = mergeLiveState(
        existing,
        body.data.round,
        readTimestamps(body.data.scoreTs),
        ts,
        ROOM_TTL_MS
      );
      await store.set(code, merged);
      return json(toPublic(merged), 200);
    }

    if (method === 'DELETE') {
      await store.delete(code);
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }

    return json({ error: 'Method not allowed.' }, 405);
  };
}
