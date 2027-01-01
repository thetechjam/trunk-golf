import { describe, it, expect } from 'vitest';
import { createLiveEventHandler, EVENT_TTL_MS, MAX_GROUPS } from './handler';
import type { LiveEventRecord, LiveEventStore, PublicLiveEvent } from './types';
import type { LiveRoomRecord } from '../liveRoom/types';

function setup() {
  let clock = 1_000_000;
  let seq = 0;
  const nextEtag = () => `etag-${++seq}`;
  const events = new Map<string, { record: LiveEventRecord; etag: string }>();
  const rooms = new Map<string, LiveRoomRecord>();
  let roomGetCalls = 0;
  let injectConflicts = 0;

  const store: LiveEventStore = {
    async get(code) {
      return events.get(code)?.record ?? null;
    },
    async getWithMetadata(code) {
      const entry = events.get(code);
      return entry ? { data: structuredClone(entry.record), etag: entry.etag } : null;
    },
    async set(code, record, options) {
      const cur = events.get(code);
      if (cur && options?.onlyIfNew) return { modified: false };
      if (injectConflicts > 0 && options?.onlyIfMatch) {
        injectConflicts -= 1;
        if (cur) events.set(code, { record: cur.record, etag: nextEtag() });
      }
      const latest = events.get(code);
      if (options?.onlyIfMatch && latest?.etag !== options.onlyIfMatch) {
        return { modified: false };
      }
      events.set(code, { record: structuredClone(record), etag: nextEtag() });
      return { modified: true };
    },
    async delete(code) {
      events.delete(code);
    },
  };
  const handler = createLiveEventHandler({
    getStore: () => store,
    getRooms: () => ({
      get: async (code) => {
        roomGetCalls += 1;
        return rooms.get(code) ?? null;
      },
      getMetadata: async (code) => {
        const r = rooms.get(code);
        return r ? { expiresAt: r.expiresAt, version: r.version } : null;
      },
    }),
    now: () => clock,
  });
  const addRoom = (code: string, round: Record<string, unknown> = { id: code }) =>
    rooms.set(code, {
      code,
      writeToken: 'secret',
      version: 1,
      createdAt: clock,
      updatedAt: clock,
      expiresAt: clock + EVENT_TTL_MS,
      round,
      scoreTs: {},
    });
  return {
    handler,
    store,
    events,
    rooms,
    addRoom,
    roomGetCalls: () => roomGetCalls,
    resetRoomGetCalls: () => {
      roomGetCalls = 0;
    },
    setInjectConflicts: (n: number) => {
      injectConflicts = n;
    },
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const holes = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

const post = (body: unknown) =>
  new Request('https://trunk.golf/api/live-event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const put = (code: string, body: unknown) =>
  new Request(`https://trunk.golf/api/live-event/${code}`, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-live-token': 'secret' }, body: JSON.stringify(body) });
const get = (code: string) => new Request(`https://trunk.golf/api/live-event/${code}`);

async function create(t: ReturnType<typeof setup>, over: Record<string, unknown> = {}) {
  const res = await t.handler(post({ name: 'Saturday Game', course: 'Pine Hollow', holes, ...over }));
  return { res, body: (await res.json()) as { code: string; adminToken: string; expiresAt: number } };
}

describe('live-event Netlify function handler', () => {
  it('creates an event and serves it with no groups', async () => {
    const t = setup();
    const { res, body } = await create(t, { pots: { skins: 10, low: 5, net: true } });
    expect(res.status).toBe(201);
    expect(body.code).toMatch(/^[A-Z0-9]{8}$/);

    const read = await t.handler(get(body.code), body.code);
    expect(read.status).toBe(200);
    const event = (await read.json()) as PublicLiveEvent;
    expect(event.name).toBe('Saturday Game');
    expect(event.course).toBe('Pine Hollow');
    expect(event.holes).toHaveLength(9);
    expect(event.pots).toEqual({ skins: 10, low: 5, net: true });
    expect(event.groups).toEqual([]);
  });

  it('refuses an event with no name or a card that is not one', async () => {
    const t = setup();
    expect((await create(t, { name: '   ' })).res.status).toBe(400);
    expect((await create(t, { holes: [] })).res.status).toBe(400);
    expect((await create(t, { holes: [{ number: 1, par: 9 }] })).res.status).toBe(400);
    expect(
      (await create(t, { holes: [{ number: 1, par: 4 }, { number: 1, par: 4 }] })).res.status
    ).toBe(400);
  });

  it('supports scramble events with minDrives, strips net, and rejects invalid formats', async () => {
    const t = setup();
    expect((await create(t, { format: 'bestball' })).res.status).toBe(400);

    const { res, body } = await create(t, {
      format: 'scramble',
      minDrives: 2,
      pots: { skins: 20, low: 40, net: true },
    });
    expect(res.status).toBe(201);
    const event = (await (await t.handler(get(body.code), body.code)).json()) as PublicLiveEvent;
    expect(event.format).toBe('scramble');
    expect(event.minDrives).toBe(2);
    expect(event.pots).toEqual({ skins: 20, low: 40 });
  });

  it('rejects buy-ins that are negative or above the cap', async () => {
    const t = setup();
    expect((await create(t, { pots: { skins: -5 } })).res.status).toBe(400);
    expect((await create(t, { pots: { low: 1001 } })).res.status).toBe(400);
    expect((await create(t, { pots: { low: 1e9 } })).res.status).toBe(400);
    expect((await create(t, { pots: 'bad' })).res.status).toBe(400);

    const { res, body } = await create(t, { pots: { skins: 0, low: 1000, net: 'yes' } });
    expect(res.status).toBe(201);
    const event = (await (await t.handler(get(body.code), body.code)).json()) as PublicLiveEvent;
    expect(event.pots).toEqual({ low: 1000 });
  });

  it('adds a group by its live room and reads that room into the board', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA', { id: 'r1', players: [{ id: 'p1', name: 'Al' }] });

    const joined = await t.handler(put(body.code, { room: 'roomaaaa', label: 'Al’s group' }), body.code);
    expect(joined.status).toBe(200);
    const event = (await joined.json()) as PublicLiveEvent;
    expect(event.groups).toEqual([
      { room: 'ROOMAAAA', label: 'Al’s group', round: { id: 'r1', players: [{ id: 'p1', name: 'Al' }] } },
    ]);
    // The room's write token is never part of what a board is sent.
    expect(JSON.stringify(event)).not.toContain('secret');
  });

  it('joining twice relabels the group rather than listing it twice', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    const again = await t.handler(put(body.code, { room: 'ROOMAAAA', label: 'First off' }), body.code);
    const event = (await again.json()) as PublicLiveEvent;
    expect(event.groups.map((g) => g.label)).toEqual(['First off']);
  });

  it('names a group by its place when it brings no label', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    t.addRoom('ROOMBBBB');
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    const res = await t.handler(put(body.code, { room: 'ROOMBBBB' }), body.code);
    const event = (await res.json()) as PublicLiveEvent;
    expect(event.groups.map((g) => g.label)).toEqual(['Group 1', 'Group 2']);
  });

  it('will not add a room that does not exist', async () => {
    const t = setup();
    const { body } = await create(t);
    expect((await t.handler(put(body.code, { room: 'NOSUCHRM' }), body.code)).status).toBe(404);
    expect((await t.handler(put(body.code, { room: '!!' }), body.code)).status).toBe(400);
  });

  it('stops at the group limit', async () => {
    const t = setup();
    const { body } = await create(t);
    for (let i = 0; i < MAX_GROUPS; i += 1) {
      const room = `ROOM${String(i).padStart(4, '0')}`;
      t.addRoom(room);
      expect((await t.handler(put(body.code, { room }), body.code)).status).toBe(200);
    }
    t.addRoom('ROOMZZZZ');
    expect((await t.handler(put(body.code, { room: 'ROOMZZZZ' }), body.code)).status).toBe(409);
  });

  it('shows a group whose room has gone as having no round', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    t.rooms.delete('ROOMAAAA');
    const event = (await (await t.handler(get(body.code), body.code)).json()) as PublicLiveEvent;
    expect(event.groups[0].round).toBeNull();
  });

  it('expires 24 hours after the last new group, and a join renews it', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    t.tick(EVENT_TTL_MS - 1000);
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    t.tick(EVENT_TTL_MS - 1000);
    expect((await t.handler(get(body.code), body.code)).status).toBe(200);
    t.tick(2000);
    expect((await t.handler(get(body.code), body.code)).status).toBe(404);
    expect(t.events.size).toBe(1);
    t.tick(299_000);
    expect((await t.handler(get(body.code), body.code)).status).toBe(404);
    expect(t.events.size).toBe(1);
    t.tick(1);
    expect((await t.handler(get(body.code), body.code)).status).toBe(404);
    expect(t.events.size).toBe(0);
  });

  it('retries on ETag mismatch so concurrent group joins do not drop a group', async () => {
    let clock = 1_000_000;
    let etagSeq = 0;
    const events = new Map<string, { record: LiveEventRecord; etag: string }>();
    const rooms = new Map<string, LiveRoomRecord>();
    let injectedRace = false;

    const store: LiveEventStore = {
      async get(code) {
        return events.get(code)?.record ?? null;
      },
      async getWithEtag(code) {
        const hit = events.get(code);
        return hit ? { record: structuredClone(hit.record), etag: hit.etag } : null;
      },
      async set(code, record, options) {
        const onlyIfMatch = options?.onlyIfMatch;
        const cur = events.get(code);
        // Simulate another group joining between our read and our write on the first attempt.
        if (onlyIfMatch && !injectedRace && cur) {
          injectedRace = true;
          const raced: LiveEventRecord = {
            ...cur.record,
            groups: [...cur.record.groups, { room: 'ROOMBBBB', label: 'Group B' }],
            version: cur.record.version + 1,
          };
          events.set(code, { record: raced, etag: `e${++etagSeq}` });
        }
        const latest = events.get(code);
        if (onlyIfMatch && latest && latest.etag !== onlyIfMatch) {
          return false;
        }
        events.set(code, { record: structuredClone(record), etag: `e${++etagSeq}` });
        return true;
      },
      async delete(code) {
        events.delete(code);
      },
    };

    rooms.set('ROOMAAAA', {
      code: 'ROOMAAAA',
      writeToken: 'secret',
      version: 1,
      createdAt: clock,
      updatedAt: clock,
      expiresAt: clock + EVENT_TTL_MS,
      round: { id: 'a' },
      scoreTs: {},
    });
    rooms.set('ROOMBBBB', {
      code: 'ROOMBBBB',
      writeToken: 's2',
      version: 1,
      createdAt: clock,
      updatedAt: clock,
      expiresAt: clock + EVENT_TTL_MS,
      round: { id: 'b' },
      scoreTs: {},
    });

    const handler = createLiveEventHandler({
      getStore: () => store,
      getRooms: () => ({ get: async (code) => rooms.get(code) ?? null }),
      now: () => clock,
    });

    const created = (await (await handler(post({ name: 'Shotgun', holes }))).json()) as { code: string };
    const res = await handler(put(created.code, { room: 'ROOMAAAA', label: 'Group A' }), created.code);
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublicLiveEvent;
    expect(body.groups.map((g) => g.room)).toEqual(['ROOMBBBB', 'ROOMAAAA']);
  });

  it('answers 405 to anything else', async () => {
    const t = setup();
    const { body } = await create(t);
    expect((await t.handler(new Request('https://trunk.golf/api/live-event'))).status).toBe(405);
    expect(
      (
        await t.handler(
          new Request(`https://trunk.golf/api/live-event/${body.code}`, { method: 'POST' }),
          body.code
        )
      ).status
    ).toBe(405);
  });

  it('strips unused round fields and supports ?since= 204 without reading room bodies', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA', {
      id: 'r1',
      players: [{ id: 'p1', name: 'Al', index: 8.4 }],
      scores: { 1: { p1: 4 } },
      status: 'in_progress',
      slope: 128,
      rating: 71.2,
      ratingHoles: 18,
      holes,
      wolf: { 1: { wolfPlayerId: 'p1', choice: { type: 'lone' } } },
      junk: { 1: { p1: ['greenie'] } },
      bbb: { 1: { bingo: 'p1' } },
      presses: [3],
      shots: { 1: { p1: [0] } },
    });
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);

    t.resetRoomGetCalls();
    const first = await t.handler(get(body.code), body.code);
    expect(first.status).toBe(200);
    expect(t.roomGetCalls()).toBe(1);
    const event = (await first.json()) as PublicLiveEvent;
    expect(event.syncTag).toBe('2:1');
    const round = event.groups[0].round!;
    expect(round.players).toEqual([{ id: 'p1', name: 'Al', index: 8.4 }]);
    expect(round.scores).toEqual({ 1: { p1: 4 } });
    expect(round.slope).toBe(128);
    expect(round.rating).toBe(71.2);
    expect(round.ratingHoles).toBe(18);
    expect(round.holes).toBeUndefined();
    expect(round.wolf).toBeUndefined();
    expect(round.junk).toBeUndefined();
    expect(round.bbb).toBeUndefined();
    expect(round.presses).toBeUndefined();
    expect(round.shots).toBeUndefined();

    // Unchanged poll with ?since= returns 204 and skips rooms.get!
    t.resetRoomGetCalls();
    const poll = await t.handler(
      new Request(`https://trunk.golf/api/live-event/${body.code}?since=${encodeURIComponent(event.syncTag!)}`),
      body.code
    );
    expect(poll.status).toBe(204);
    expect(t.roomGetCalls()).toBe(0);

    // Bumping a group's room version invalidates syncTag and returns 200
    const r = t.rooms.get('ROOMAAAA')!;
    r.version = 2;
    r.round = { ...r.round, scores: { 1: { p1: 3 } } };
    const updated = await t.handler(
      new Request(`https://trunk.golf/api/live-event/${body.code}?since=${encodeURIComponent(event.syncTag!)}`),
      body.code
    );
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as PublicLiveEvent;
    expect(updatedBody.syncTag).toBe('2:2');
  });

  it('retries CAS conflicts on PUT and returns 409 when retries are exhausted', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    t.addRoom('ROOMBBBB');

    t.setInjectConflicts(2);
    const ok = await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    expect(ok.status).toBe(200);

    t.setInjectConflicts(5);
    const conflict = await t.handler(put(body.code, { room: 'ROOMBBBB' }), body.code);
    expect(conflict.status).toBe(409);
  });

  it('handles Capacitor CORS headers and OPTIONS preflight cleanly', async () => {
    const t = setup();

    const preflight = await t.handler(
      new Request('https://trunk.golf/api/live-event', {
        method: 'OPTIONS',
        headers: { Origin: 'capacitor://localhost' },
      })
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    expect(preflight.headers.get('vary')).toBe('Origin');
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');
    expect(preflight.headers.get('access-control-allow-headers')).toBe('content-type, x-live-token, x-event-admin-token');
    expect(preflight.headers.get('access-control-max-age')).toBe('86400');

    const createRes = await t.handler(
      new Request('https://trunk.golf/api/live-event', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Origin: 'https://localhost' },
        body: JSON.stringify({ name: 'Native Event', holes }),
      })
    );
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('access-control-allow-origin')).toBe('https://localhost');
    expect(createRes.headers.get('vary')).toBe('Origin');
    const { code } = (await createRes.json()) as { code: string };

    // Disallowed origin does not receive Access-Control-Allow-Origin
    const evilRes = await t.handler(
      new Request(`https://trunk.golf/api/live-event/${code}`, {
        method: 'GET',
        headers: { Origin: 'https://evil.example' },
      }),
      code
    );
    expect(evilRes.status).toBe(200);
    expect(evilRes.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('event permissions', () => {
  function admin(code: string, token: string, change: string | boolean) {
    const remove = typeof change === 'string';
    return new Request(`https://trunk.golf/api/live-event/${code}${remove ? '?room=' + change : ''}`, {
      method: remove ? 'DELETE' : 'PATCH',
      headers: { 'x-event-admin-token': token, 'content-type': 'application/json' },
      body: remove ? undefined : JSON.stringify({ locked: change }),
    });
  }

  it('stores only the hash, never serves credentials, and refuses stranger joins, renames and moderation', async () => {
    const t = setup();
    const { body: { code, adminToken } } = await create(t);
    const stored = t.events.get(code)!.record;
    expect(adminToken).toMatch(/^[a-f0-9]{32}$/);
    expect(stored.adminTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(adminToken);
    t.addRoom('ROOMAAAA');
    for (const label of ['Join', 'Rename']) {
      for (const token of ['', 'incorrect', adminToken]) {
        const req = put(code, { room: 'ROOMAAAA', label });
        if (token) req.headers.set('x-live-token', token);
        else req.headers.delete('x-live-token');
        const res = await t.handler(req, code);
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'unauthorized' });
      }
      if (label === 'Join') expect((await t.handler(put(code, { room: 'ROOMAAAA', label }), code)).status).toBe(200);
    }
    for (const change of ['ROOMAAAA', true, false]) {
      for (const token of ['', 'secret', 'a'.repeat(32)]) {
        expect((await t.handler(admin(code, token, change), code)).status).toBe(403);
      }
    }
    const event = await (await t.handler(get(code), code)).json();
    expect(event.groups[0].label).toBe('Join');
    expect(JSON.stringify(event)).not.toMatch(/adminToken|secret/);
    expect(event.version).toBe(2);
  });

  it('locks, relabels and removes a fake group without extending TTL or deleting its room', async () => {
    const t = setup();
    const { body: { code, adminToken, expiresAt } } = await create(t);
    const change = (value: string | boolean) => t.handler(admin(code, adminToken, value), code);
    const join = () => t.handler(put(code, { room: 'FAKE1234', label: 'Impostor' }), code);
    t.addRoom('FAKE1234');
    t.tick(20);
    expect((await join()).status).toBe(200);
    t.tick(100);
    for (const request of [() => change(true), () => change(true), join, () => change('%20fake1234%20')]) {
      const res = await request();
      expect(res.status).toBe(200);
      const event = await res.json();
      expect(res.headers.get('etag')).toBe(event.syncTag);
      expect(event.locked).toBe(true);
      expect(event.expiresAt).toBe(expiresAt + 20);
      expect(JSON.stringify(event)).not.toContain('adminToken');
    }
    expect(t.events.get(code)?.record).toMatchObject({ version: 5, groups: [] });
    expect(t.rooms.has('FAKE1234')).toBe(true);
    expect((await change('FAKE1234')).status).toBe(404);
    expect((await change('bad')).status).toBe(400);
    expect((await join()).status).toBe(403);
    expect(await (await join()).json()).toMatchObject({ code: 'event_locked' });
    expect((await change(false)).status).toBe(200);
    expect((await join()).status).toBe(200);
  });

  it('fails closed with a missing ETag or legacy event without an organizer hash', async () => {
    const t = setup();
    const { body: { code, adminToken } } = await create(t);
    t.addRoom('ROOMAAAA');
    const entry = t.events.get(code)!;
    entry.etag = '';
    for (const req of [put(code, { room: 'ROOMAAAA' }), admin(code, adminToken, true), admin(code, adminToken, 'ROOMAAAA')]) {
      expect((await t.handler(req, code)).status).toBe(409);
    }
    entry.etag = 'v';
    delete entry.record.adminTokenHash;
    expect((await t.handler(admin(code, adminToken, true), code)).status).toBe(403);
  });

  it.each(['PUT', 'PATCH', 'DELETE'])('will not renew an event that expires during a %s conflict', async (method) => {
    const t = setup();
    const { body: { code, adminToken } } = await create(t);
    t.addRoom('ROOMAAAA');
    await t.handler(put(code, { room: 'ROOMAAAA' }), code);
    t.tick(1000);
    t.addRoom('ROOMBBBB');
    const req = method === 'PUT' ? put(code, { room: 'ROOMBBBB' })
      : admin(code, adminToken, method === 'PATCH' ? true : 'ROOMAAAA');
    let writes = 0;
    t.store.set = async (_key, _record, options) => {
      expect(options?.onlyIfMatch).toBe(t.events.get(code)?.etag);
      writes++;
      t.tick(EVENT_TTL_MS - 999);
      throw { status: method === 'PUT' ? 409 : 412 };
    };
    const res = await t.handler(req, code);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: 'event_not_found' });
    expect(writes).toBe(1);
    expect(t.events.get(code)?.record.version).toBe(2);
  });

  it('rejects non-boolean lock states and exhausted organizer retries', async () => {
    const t = setup();
    const { body: { code, adminToken } } = await create(t);
    const req = admin(code, adminToken, true);
    const invalid = new Request(req.url, { method: 'PATCH', headers: req.headers, body: '{"locked":"true"}' });
    expect((await t.handler(invalid, code)).status).toBe(400);
    t.setInjectConflicts(10);
    const result = await t.handler(req, code);
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ code: 'conflict' });
    expect(t.events.get(code)?.record.locked).toBeUndefined();
  });

  it('rechecks room credentials on every CAS retry', async () => {
    const t = setup();
    const { body: { code } } = await create(t);
    t.addRoom('ROOMAAAA');
    let reads = 0;
    Object.defineProperty(t.rooms.get('ROOMAAAA')!, 'writeToken', { get: () => ++reads === 1 ? 'secret' : 'rotated' });
    t.setInjectConflicts(1);
    expect((await t.handler(put(code, { room: 'ROOMAAAA' }), code)).status).toBe(403);
    expect(t.events.get(code)?.record.groups).toEqual([]);
  });
});
