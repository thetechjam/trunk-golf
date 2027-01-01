import { safeEqual, readCappedJsonBody } from '../http';
import { SWEEP_GRACE_MS } from '../sweepLive/sweep';
import { validRoomPayload, scoreClocks, sectionClocks, validRoundShape } from './validate';
import { randomBytes } from 'node:crypto';
import type {
  LiveRoomRecord,
  LiveRoomStore,
  PublicLiveRoom,
  StoredEntry,
} from './types';
import { MAX_FUTURE_SKEW_MS, mergeLiveState, sanitizeRoundForRoom } from './merge';
import { corsPreflightResponse, isAllowedWriteOrigin, withCorsHeaders } from '../cors';

/** Rooms expire automatically 24 hours after last activity. */
export const ROOM_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_CAS_RETRIES = 3;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_RE = /^[A-Z0-9]{6,12}$/;

const HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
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

function toPublic(record: LiveRoomRecord, now: number): PublicLiveRoom {
  // Old rooms may still have unbounded clocks until their first new write.
  const ceiling = now + MAX_FUTURE_SKEW_MS;
  const round = sanitizeRoundForRoom(record.round);
  if (typeof round.updatedAt === 'number') round.updatedAt = Math.min(round.updatedAt, ceiling);
  return {
    code: record.code,
    version: record.version,
    updatedAt: Math.min(record.updatedAt, ceiling),
    expiresAt: record.expiresAt,
    round,
    scoreTs: scoreClocks(record.scoreTs, ceiling),
    ...(record.metaTs ? { metaTs: sectionClocks(record.metaTs, ceiling) } : {}),
  };
}

async function readEntry(
  store: LiveRoomStore,
  code: string
): Promise<StoredEntry<LiveRoomRecord> | null> {
  if (store.getWithMetadata) return store.getWithMetadata(code);
  const data = await store.get(code);
  return data ? { data } : null;
}

function isCasConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('status' in err)) return false;
  return err.status === 412 || err.status === 409;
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
  const handle = async (req: Request, rawCode?: string): Promise<Response> => {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && !isAllowedWriteOrigin(req)) {
      return json({ error: 'Forbidden origin.', code: 'forbidden_origin' }, 403);
    }
    const code = rawCode?.trim().toUpperCase();

    // POST /api/live-room -> create a new 24h ephemeral room
    if (!code) {
      if (method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
      const body = await readCappedJsonBody(req, MAX_BODY_BYTES);
      if (!body.ok) return body.res;
      if (!validRoomPayload(body.data)) {
        return json({ error: 'Invalid round payload.' }, 400);
      }

      const ts = now();
      const ceiling = ts + MAX_FUTURE_SKEW_MS;
      const round = sanitizeRoundForRoom(body.data.round);
      if (typeof round.updatedAt === 'number') round.updatedAt = Math.min(round.updatedAt, ceiling);
      const writeToken = generateToken();
      const metaTs = sectionClocks(body.data.metaTs, ceiling);
      const record: LiveRoomRecord = {
        code: generateCode(8),
        writeToken,
        version: 1,
        createdAt: ts,
        updatedAt: ts,
        expiresAt: ts + ROOM_TTL_MS,
        round,
        scoreTs: scoreClocks(body.data.scoreTs, ceiling),
        ...(Object.keys(metaTs).length ? { metaTs } : {}),
      };
      if (Buffer.byteLength(JSON.stringify(record)) > MAX_BODY_BYTES) return json({ error: 'Payload too large.' }, 413);
      const store = getStore();
      for (let i = 0; i <= 3; i++) {
        if (i) record.code = generateCode();
        try {
          const result = await store.set(record.code, record, { onlyIfNew: true });
          if (result && !result.modified) continue;
          return json({ code: record.code, writeToken, version: record.version, expiresAt: record.expiresAt }, 201);
        } catch (err) {
          if (!isCasConflictError(err)) throw err;
        }
      }
      return json({ error: 'Could not allocate a room.' }, 409);
    }

    if (!CODE_RE.test(code)) {
      return json({ error: 'Invalid room code.' }, 400);
    }

    if (method === 'GET') {
      const store = getStore();
      const existing = await store.get(code);
      const attemptNow = now();
      if (!existing) {
        return json({ error: 'Live room not found or expired.' }, 404);
      }
      if (existing.expiresAt < attemptNow) {
        if (existing.expiresAt < attemptNow - SWEEP_GRACE_MS) await store.delete(code).catch(() => {});
        return json({ error: 'Live room has expired.' }, 404);
      }
      const url = new URL(req.url);
      const since = Number(url.searchParams.get('since'));
      if (Number.isInteger(since) && since === existing.version) {
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
      }
      return json(toPublic(existing, attemptNow), 200);
    }

    const token = req.headers.get('x-live-token')?.trim() ?? '';
    const unauthorized = () => json({ error: 'Unauthorized write token.' }, 403);

    if (method === 'PUT') {
      const body = await readCappedJsonBody(req, MAX_BODY_BYTES);
      if (!body.ok) return body.res;
      if (!validRoomPayload(body.data)) {
        return json({ error: 'Invalid round payload.' }, 400);
      }

      if (!token) return unauthorized();
      const store = getStore();
      for (let attempt = 0; attempt <= MAX_CAS_RETRIES; attempt += 1) {
        const entry = await readEntry(store, code);
        const attemptNow = now();
        if (!entry) {
          return json({ error: 'Live room not found or expired.' }, 404);
        }
        const existing = entry.data;
        if (existing.expiresAt < attemptNow) {
          if (existing.expiresAt < attemptNow - SWEEP_GRACE_MS) await store.delete(code).catch(() => {});
          return json({ error: 'Live room has expired.' }, 404);
        }
        if (!safeEqual(token, existing.writeToken)) return unauthorized();

        if (store.getWithMetadata && (typeof entry.etag !== 'string' || !entry.etag.trim())) return json({ error: 'Missing room version.' }, 409);
        if (!validRoundShape(existing.round)) return json({ error: 'Invalid stored round.' }, 400);
        const merged = mergeLiveState(
          existing,
          body.data.round,
          body.data.scoreTs,
          attemptNow,
          ROOM_TTL_MS,
          body.data.metaTs
        );
        if (Buffer.byteLength(JSON.stringify(merged)) > MAX_BODY_BYTES) return json({ error: 'Payload too large.' }, 413);
        if (!validRoundShape(merged.round)) return json({ error: 'Invalid merged round.' }, 400);

        try {
          const writeRes = await store.set(
            code,
            merged,
            entry.etag ? { onlyIfMatch: entry.etag } : undefined
          );
          if (writeRes && writeRes.modified === false) {
            continue;
          }
          return json(toPublic(merged, attemptNow), 200);
        } catch (err) {
          if (isCasConflictError(err)) continue;
          throw err;
        }
      }

      return json({ error: 'Concurrent update conflict — please retry.' }, 409);
    }

    if (method === 'DELETE') {
      if (!token) return unauthorized();
      const store = getStore();
      const existing = await store.get(code);
      const attemptNow = now();
      if (!existing) {
        return json({ error: 'Live room not found or expired.' }, 404);
      }
      if (existing.expiresAt < attemptNow) {
        if (existing.expiresAt < attemptNow - SWEEP_GRACE_MS) await store.delete(code).catch(() => {});
        return json({ error: 'Live room has expired.' }, 404);
      }
      if (!safeEqual(token, existing.writeToken)) return unauthorized();
      await store.delete(code);
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }

    return json({ error: 'Method not allowed.' }, 405);
  };

  return async (req: Request, rawCode?: string): Promise<Response> => {
    if (req.method.toUpperCase() === 'OPTIONS') {
      return corsPreflightResponse(req, 'GET, POST, PUT, DELETE, OPTIONS');
    }
    return withCorsHeaders(req, await handle(req, rawCode));
  };
}
