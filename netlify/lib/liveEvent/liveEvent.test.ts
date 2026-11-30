import { describe, it, expect } from 'vitest';
import { createLiveEventHandler, EVENT_TTL_MS, MAX_GROUPS } from './handler';
import type { LiveEventRecord, LiveEventStore, PublicLiveEvent } from './types';
import type { LiveRoomRecord } from '../liveRoom/types';

function setup() {
  let clock = 1_000_000;
  const events = new Map<string, LiveEventRecord>();
  const rooms = new Map<string, LiveRoomRecord>();
  const store: LiveEventStore = {
    async get(code) {
      return events.get(code) ?? null;
    },
    async set(code, record) {
      events.set(code, structuredClone(record));
    },
    async delete(code) {
      events.delete(code);
    },
  };
  const handler = createLiveEventHandler({
    getStore: () => store,
    getRooms: () => ({ get: async (code) => rooms.get(code) ?? null }),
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
    events,
    rooms,
    addRoom,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const holes = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

const post = (body: unknown) =>
  new Request('https://trunk.golf/api/live-event', { method: 'POST', body: JSON.stringify(body) });
const put = (code: string, body: unknown) =>
  new Request(`https://trunk.golf/api/live-event/${code}`, { method: 'PUT', body: JSON.stringify(body) });
const get = (code: string) => new Request(`https://trunk.golf/api/live-event/${code}`);

async function create(t: ReturnType<typeof setup>, over: Record<string, unknown> = {}) {
  const res = await t.handler(post({ name: 'Saturday Game', course: 'Pine Hollow', holes, ...over }));
  return { res, body: (await res.json()) as { code: string } };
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

  it('drops buy-ins that are not sensible amounts of money', async () => {
    const t = setup();
    const { body } = await create(t, { pots: { skins: -5, low: 1e9, net: 'yes' } });
    const event = (await (await t.handler(get(body.code), body.code)).json()) as PublicLiveEvent;
    expect(event.pots).toEqual({});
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

  it('expires 24 hours after its last change, and a join renews it', async () => {
    const t = setup();
    const { body } = await create(t);
    t.addRoom('ROOMAAAA');
    t.tick(EVENT_TTL_MS - 1000);
    await t.handler(put(body.code, { room: 'ROOMAAAA' }), body.code);
    t.tick(EVENT_TTL_MS - 1000);
    expect((await t.handler(get(body.code), body.code)).status).toBe(200);
    t.tick(2000);
    expect((await t.handler(get(body.code), body.code)).status).toBe(404);
    expect(t.events.size).toBe(0);
  });

  it('answers 405 to anything else', async () => {
    const t = setup();
    const { body } = await create(t);
    expect((await t.handler(new Request('https://trunk.golf/api/live-event'))).status).toBe(405);
    expect(
      (
        await t.handler(
          new Request(`https://trunk.golf/api/live-event/${body.code}`, { method: 'DELETE' }),
          body.code
        )
      ).status
    ).toBe(405);
  });
});
