import { describe, it, expect } from 'vitest';
import { createLiveRoomHandler, ROOM_TTL_MS } from './handler';
import type { LiveRoomRecord, LiveRoomStore } from './types';

function memoryStore(): LiveRoomStore & { bumpEtag: (code: string) => void } {
  const map = new Map<string, { record: LiveRoomRecord; etag: string }>();
  let seq = 0;
  const nextEtag = () => `etag-${++seq}`;
  return {
    async get(code) {
      return map.get(code)?.record ?? null;
    },
    async getWithMetadata(code) {
      const entry = map.get(code);
      return entry ? { data: structuredClone(entry.record), etag: entry.etag } : null;
    },
    async set(code, record, options) {
      const cur = map.get(code);
      if (options?.onlyIfNew && cur) return { modified: false };
      if (options?.onlyIfMatch && cur?.etag !== options.onlyIfMatch) {
        return { modified: false };
      }
      map.set(code, { record: structuredClone(record), etag: nextEtag() });
      return { modified: true };
    },
    async delete(code) {
      map.delete(code);
    },
    bumpEtag(code) {
      const cur = map.get(code);
      if (cur) map.set(code, { record: cur.record, etag: nextEtag() });
    },
  };
}

const sampleRound = (over: Record<string, unknown> = {}) => ({
  id: 'r-live-1',
  date: '2026-11-30',
  createdAt: 1000,
  updatedAt: 1000,
  players: [
    { id: 'p1', name: 'Al' },
    { id: 'p2', name: 'Bo' },
    { id: 'p3', name: 'Cy' },
    { id: 'p4', name: 'Di' },
  ],
  holes: [{ number: 1, par: 4 }, { number: 2, par: 4 }],
  games: ['skins'],
  options: { useNet: false, stakes: { skins: 5 } },
  scores: { 1: { p1: 4, p2: 5 } },
  wolf: {},
  status: 'in_progress',
  ...over,
});

describe('live-room Netlify function handler', () => {
  it('creates a room, serves spectators without writeToken, and supports conditional 204 polling', async () => {
    let clock = 1_000_000;
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });

    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          round: sampleRound({ live: { code: 'OLD', token: 'SECRET' } }),
          scoreTs: { 1: { p1: 1000, p2: 1000 } },
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { code: string; writeToken: string; version: number };
    expect(created.code).toMatch(/^[A-Z0-9]{8}$/);
    expect(created.version).toBe(1);

    // Spectator GET never sees writeToken or round.live
    const getRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${created.code}`, { method: 'GET' }),
      created.code
    );
    expect(getRes.status).toBe(200);
    const room = (await getRes.json()) as Record<string, unknown>;
    expect(room.writeToken).toBeUndefined();
    expect((room.round as Record<string, unknown>).live).toBeUndefined();

    // Conditional poll returns 204 when unchanged
    const pollRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${created.code}?since=1`, { method: 'GET' }),
      created.code
    );
    expect(pollRes.status).toBe(204);

    // Unauthorized PUT is rejected with 403
    const badPut = await handler(
      new Request(`https://trunk.golf/api/live-room/${created.code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': 'wrong-token' },
        body: JSON.stringify({ round: sampleRound(), scoreTs: {} }),
      }),
      created.code
    );
    expect(badPut.status).toBe(403);

    // Expires cleanly after 24h
    clock += ROOM_TTL_MS + 1;
    const expiredRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${created.code}`, { method: 'GET' }),
      created.code
    );
    expect(expiredRes.status).toBe(404);
  });

  it('merges Cart 1 and Cart 2 offline edits conflict-free per (hole, playerId)', async () => {
    let clock = 2_000_000;
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });

    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p2: 5 } } }),
          scoreTs: { 1: { p1: 1000, p2: 1000 } },
        }),
      })
    );
    const { code, writeToken } = (await createRes.json()) as { code: string; writeToken: string };

    // Cart 2 enters p3 & p4 on hole 1 while offline (without seeing p1's later fix)
    clock += 5000;
    const cart2Res = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p2: 5, p3: 3, p4: 6 } }, updatedAt: 5000 }),
          scoreTs: { 1: { p1: 1000, p2: 1000, p3: 4500, p4: 4600 } },
        }),
      }),
      code
    );
    expect(cart2Res.status).toBe(200);

    // Cart 1 fixes p1 from 4 -> 3 offline (does not yet have p3/p4!)
    clock += 2000;
    const cart1Res = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 3, p2: 5 } }, updatedAt: 6000 }),
          scoreTs: { 1: { p1: 5500, p2: 1000 } },
        }),
      }),
      code
    );
    expect(cart1Res.status).toBe(200);
    const merged = (await cart1Res.json()) as { round: { scores: Record<number, Record<string, number>> }; version: number };

    // Both Cart 1's fix (p1=3) AND Cart 2's entries (p3=3, p4=6) survive!
    expect(merged.version).toBe(3);
    expect(merged.round.scores[1]).toEqual({ p1: 3, p2: 5, p3: 3, p4: 6 });

    // Host can delete room cleanly
    const delRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
      }),
      code
    );
    expect(delRes.status).toBe(204);
  });

  it('retries CAS conflicts (onlyIfMatch) without dropping concurrent writes, and caps at 3 retries', async () => {
    let clock = 3_000_000;
    const base = memoryStore();
    let injectConflicts = 0;
    const store: LiveRoomStore = {
      get: (code) => base.get(code),
      getWithMetadata: (code) => base.getWithMetadata!(code),
      delete: (code) => base.delete(code),
      async set(code, record, options) {
        if (injectConflicts > 0 && options?.onlyIfMatch) {
          injectConflicts -= 1;
          base.bumpEtag(code);
        }
        return base.set(code, record, options);
      },
    };
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });
    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4 } } }),
          scoreTs: { 1: { p1: 1000 } },
        }),
      })
    );
    const { code, writeToken } = (await createRes.json()) as { code: string; writeToken: string };

    // Simulate 2 ETag conflicts before succeeding on the 3rd attempt
    injectConflicts = 2;
    clock += 1000;
    const res = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p2: 5 } }, updatedAt: 2000 }),
          scoreTs: { 1: { p2: 2000 } },
        }),
      }),
      code
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { round: { scores: Record<number, Record<string, number>> } };
    expect(body.round.scores[1]).toEqual({ p1: 4, p2: 5 });

    // Exhausting all 4 attempts (initial + 3 retries) returns 409
    injectConflicts = 5;
    const conflictRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p3: 3 } }, updatedAt: 3000 }),
          scoreTs: { 1: { p3: 3000 } },
        }),
      }),
      code
    );
    expect(conflictRes.status).toBe(409);
  });

  it('merges wolf, junk, bbb, presses, and shots granularly alongside concurrent score edits', async () => {
    let clock = 4_000_000;
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });

    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4 } }, wolf: {}, presses: [] }),
          scoreTs: { 1: { p1: 1000 } },
        }),
      })
    );
    const { code, writeToken } = (await createRes.json()) as { code: string; writeToken: string };

    // Cart 1 sets wolf on hole 1, junk for p1, bbb bingo for p1, and presses on hole 3
    clock += 1000;
    await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({
            scores: { 1: { p1: 4 } },
            wolf: { 1: { wolfPlayerId: 'p1', choice: { type: 'lone' } } },
            junk: { 1: { p1: ['greenie'] } },
            bbb: { 1: { bingo: 'p1' } },
            presses: [3],
            shots: { 1: { t1: [0, 1] } },
            updatedAt: 2000,
          }),
          scoreTs: { 1: { p1: 1000 } },
        }),
      }),
      code
    );

    // Cart 2 (stale on Cart 1's side-game edits) enters p2's score (newer updatedAt), wolf on hole 2, junk for p2, bbb bango for p2, press on hole 5
    clock += 2000;
    const res = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({
            scores: { 1: { p1: 4, p2: 5 } },
            wolf: { 2: { wolfPlayerId: 'p2', choice: { type: 'partner', partnerId: 'p4' } } },
            junk: { 1: { p2: ['sandie'] } },
            bbb: { 1: { bango: 'p2' } },
            presses: [5],
            shots: { 1: { t2: [1, 0] } },
            updatedAt: 9000,
          }),
          scoreTs: { 1: { p2: 8000 } },
        }),
      }),
      code
    );
    expect(res.status).toBe(200);
    const merged = (await res.json()) as {
      round: {
        scores: Record<number, Record<string, number>>;
        wolf: Record<number, unknown>;
        junk: Record<number, Record<string, string[]>>;
        bbb: Record<number, Record<string, string>>;
        presses: number[];
        shots: Record<number, Record<string, number[]>>;
      };
    };

    expect(merged.round.scores[1]).toEqual({ p1: 4, p2: 5 });
    expect(merged.round.wolf).toEqual({
      1: { wolfPlayerId: 'p1', choice: { type: 'lone' } },
      2: { wolfPlayerId: 'p2', choice: { type: 'partner', partnerId: 'p4' } },
    });
    expect(merged.round.junk[1]).toEqual({ p1: ['greenie'], p2: ['sandie'] });
    expect(merged.round.bbb[1]).toEqual({ bingo: 'p1', bango: 'p2' });
    expect(merged.round.presses).toEqual([3, 5]);
    expect(merged.round.shots[1]).toEqual({ t1: [0, 1], t2: [1, 0] });
  });

  it('propagates manual Nassau press removal via metaTs.presses without resurrection by concurrent score edits', async () => {
    let clock = 5_000_000;
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });

    // Start room with a manual press on hole 3 stamped at t=1000
    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4 } }, presses: [3, 6] }),
          scoreTs: { 1: { p1: 1000 } },
          metaTs: { presses: 1000 },
        }),
      })
    );
    const { code, writeToken } = (await createRes.json()) as { code: string; writeToken: string };

    // Cart 1 removes press on hole 3 (leaving [6]) at t=2000
    clock += 1000;
    const removeRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4 } }, presses: [6], updatedAt: 2000 }),
          scoreTs: { 1: { p1: 1000 } },
          metaTs: { presses: 2000 },
        }),
      }),
      code
    );
    expect(removeRes.status).toBe(200);
    const afterRemove = (await removeRes.json()) as {
      round: { presses: number[] };
      metaTs?: { presses?: number };
    };
    expect(afterRemove.round.presses).toEqual([6]);
    expect(afterRemove.metaTs?.presses).toBe(2000);

    // Cart 2 (stale: still has presses: [3, 6] at metaTs.presses=1000) enters p2's score at t=3000
    clock += 1000;
    const cart2Res = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p2: 5 } }, presses: [3, 6], updatedAt: 3000 }),
          scoreTs: { 1: { p1: 1000, p2: 3000 } },
          metaTs: { presses: 1000 },
        }),
      }),
      code
    );
    expect(cart2Res.status).toBe(200);
    const afterCart2 = (await cart2Res.json()) as {
      round: { scores: Record<number, Record<string, number>>; presses: number[] };
      metaTs?: { presses?: number };
    };
    // Score edit merges AND press 3 stays removed!
    expect(afterCart2.round.scores[1]).toEqual({ p1: 4, p2: 5 });
    expect(afterCart2.round.presses).toEqual([6]);
    expect(afterCart2.metaTs?.presses).toBe(2000);

    // Cart 1 removes the last remaining press (presses: []) at t=4000
    clock += 1000;
    const clearRes = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', 'x-live-token': writeToken },
        body: JSON.stringify({
          round: sampleRound({ scores: { 1: { p1: 4, p2: 5 } }, presses: [], updatedAt: 4000 }),
          scoreTs: { 1: { p1: 1000, p2: 3000 } },
          metaTs: { presses: 4000 },
        }),
      }),
      code
    );
    const afterClear = (await clearRes.json()) as {
      round: { presses: number[] };
      metaTs?: { presses?: number };
    };
    expect(afterClear.round.presses).toEqual([]);
    expect(afterClear.metaTs?.presses).toBe(4000);
  });

  it('handles Capacitor CORS headers and OPTIONS preflight cleanly', async () => {
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => 1_000_000 });

    // OPTIONS preflight from iOS Capacitor origin
    const preflight = await handler(
      new Request('https://trunk.golf/api/live-room/ROOM1234', {
        method: 'OPTIONS',
        headers: { Origin: 'capacitor://localhost' },
      }),
      'ROOM1234'
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    expect(preflight.headers.get('vary')).toBe('Origin');
    expect(preflight.headers.get('access-control-allow-methods')).toContain('PUT');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('content-type, x-live-token');
    expect(preflight.headers.get('access-control-max-age')).toBe('86400');

    // Normal POST from Android Capacitor origin gets echoed ACAO + Vary: Origin
    const createRes = await handler(
      new Request('https://trunk.golf/api/live-room', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Origin: 'https://localhost' },
        body: JSON.stringify({ round: sampleRound(), scoreTs: {} }),
      })
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(createRes.headers.get('vary')).toBe('Origin');
    const { code } = (await createRes.json()) as { code: string };

    // Disallowed origin gets no Access-Control-Allow-Origin header
    const evilGet = await handler(
      new Request(`https://trunk.golf/api/live-room/${code}`, {
        method: 'GET',
        headers: { Origin: 'https://evil.example' },
      }),
      code
    );
    expect(evilGet.status).toBe(200);
    expect(evilGet.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('room payload boundaries', () => {
  const send = (data: unknown, token?: string) => new Request('https://trunk.golf/api/live-room', {
    method: token ? 'PUT' : 'POST',
    headers: { 'content-type': 'application/json', 'x-live-token': token ?? '' },
    body: JSON.stringify(data),
  });

  it.each(['__proto__', 'prototype', 'constructor'])('rejects %s on create and update envelopes', async (key) => {
    const handler = createLiveRoomHandler({ getStore: memoryStore });
    const payload = { round: sampleRound(), [key]: {} };
    expect((await handler(send(payload))).status).toBe(400);
    expect((await handler(send(payload, 'token'), 'ROOM1234')).status).toBe(400);
  });

  it.each(['PUT', 'DELETE'])('refuses %s without a token before opening the store', async (method) => {
    const handler = createLiveRoomHandler({ getStore: () => { throw Error('Unexpected store access'); } });
    for (const token of [null, '   ']) {
      const headers = new Headers({ 'content-type': 'application/json' });
      if (token !== null) headers.set('x-live-token', token);
      const req = new Request('https://trunk.golf/api/live-room/ROOM1234', {
        method, headers, body: method === 'PUT' ? JSON.stringify({ round: sampleRound() }) : undefined,
      });
      expect((await handler(req, 'ROOM1234')).status).toBe(403);
    }
  });

  it.each(['__proto__', 'prototype', 'constructor'])('rejects nested %s in every section', async (key) => {
    const handler = createLiveRoomHandler({ getStore: memoryStore });
    const bad = { nested: [{ [key]: 5 }] };
    for (const payload of [{ round: sampleRound(bad) }, { scoreTs: bad }, { metaTs: bad }]) {
      expect((await handler(send({ round: sampleRound(), ...payload }))).status).toBe(400);
    }
  });

  it('rejects oversized trees and malformed rounds before creating a room', async () => {
    const handler = createLiveRoomHandler({ getStore: memoryStore });
    const deep = Array.from({ length: 11 }).reduce((v) => ({ v }), {});
    for (const change of [{ extra: deep }, { extra: Array(5000).fill(1) }, { sample: true },
      { games: ['!'] }, { options: { stakes: { skins: '2' } } }, { players: [{ id: 'constructor', name: 'X' }] },
      { holes: [{ number: 1, par: 8 }] }, { scores: { 1: { p1: 51 } } }, { bbb: { 1: { other: 'x' } } }]) {
      expect((await handler(send({ round: sampleRound(change) }))).status).toBe(400);
    }
  });

  it('clamps legacy and incoming clocks, bounds their keys and pins the original id', async () => {
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => 100 });
    const future = 9e15;
    const { code, writeToken } = await (await handler(send({ round: sampleRound({ updatedAt: future }) }))).json();
    const old = (await store.get(code))!;
    expect(old.round.updatedAt).toBe(60100);
    old.round.updatedAt = future;
    old.scoreTs = { 1: { p1: future }, 37: { p2: future } };
    old.metaTs = { status: future, wolf: { 1: future } };
    const response = await handler(send({
      round: sampleRound({ id: 'another-device', updatedAt: future }),
      scoreTs: { 1: { p2: future } },
      metaTs: { meta: future, bbb: { 1: { bogus: 1, bingo: future } }, wolf: { 99: 100 } },
    }, writeToken), code);
    expect(await response.json()).toMatchObject({
      round: { id: 'r-live-1', updatedAt: 60100 }, scoreTs: { 1: { p1: 60100, p2: 60100 } },
      metaTs: { status: 60100, meta: 60100, wolf: { 1: 60100 }, bbb: { 1: { bingo: 60100 } } },
    });
    expect((await store.get(code))?.metaTs?.bbb).toEqual({ 1: { bingo: 60100 } });
  });

  it('rejects a merged record over the byte limit or a missing ETag without writing', async () => {
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store });
    const text = 'é'.repeat(18000);
    const { code, writeToken } = await (await handler(send({ round: sampleRound({ first: text }) }))).json();
    expect((await handler(send({ round: sampleRound({ second: text }) }, writeToken), code)).status).toBe(413);
    store.getWithMetadata = async () => ({ data: (await store.get(code))! });
    expect((await handler(send({ round: sampleRound() }, writeToken), code)).status).toBe(409);
    expect((await store.get(code))?.version).toBe(1);
  });

  it('refuses expiry during a retry and leaves the record alone during grace', async () => {
    let clock = 0;
    const store = memoryStore();
    const handler = createLiveRoomHandler({ getStore: () => store, now: () => clock });
    const { code, writeToken } = await (await handler(send({ round: sampleRound() }))).json();
    store.set = async () => { clock = ROOM_TTL_MS + 1; return { modified: false }; };
    expect((await handler(send({ round: sampleRound() }, writeToken), code)).status).toBe(404);
    const del = () => handler(new Request('https://trunk.golf', { method: 'DELETE', headers: { 'x-live-token': writeToken } }), code);
    expect((await del()).status).toBe(404);
    expect(await store.get(code)).toBeTruthy();
    clock += 300_000;
    expect((await del()).status).toBe(404);
    expect(await store.get(code)).toBeNull();
  });
});
