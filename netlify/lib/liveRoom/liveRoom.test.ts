import { describe, it, expect } from 'vitest';
import { createLiveRoomHandler, ROOM_TTL_MS } from './handler';
import type { LiveRoomRecord, LiveRoomStore } from './types';

function memoryStore(): LiveRoomStore {
  const map = new Map<string, LiveRoomRecord>();
  return {
    async get(code) {
      return map.get(code) ?? null;
    },
    async set(code, record) {
      map.set(code, structuredClone(record));
    },
    async delete(code) {
      map.delete(code);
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
        headers: { 'x-live-token': 'wrong-token' },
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
        headers: { 'x-live-token': writeToken },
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
        headers: { 'x-live-token': writeToken },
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
        headers: { 'x-live-token': writeToken },
      }),
      code
    );
    expect(delRes.status).toBe(204);
  });
});
