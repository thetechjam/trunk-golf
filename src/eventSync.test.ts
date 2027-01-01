// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { changeEvent, eventShareUrl, fetchEvent, linkRoundToEvent } from './eventSync';
import { getEventAdminToken, saveEventAdminToken } from './storage';
import { makeRound } from './games/testFixtures';
import { kv } from './kv';

const code = 'EVENT123';
const token = 'a'.repeat(32);
const event = { code, version: 3, name: 'Cup', pots: {}, holes: makeRound().holes, groups: [], expiresAt: Date.now() + 100_000 };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('preserves a created code on storage failure, including a retry after a lost join', async () => {
  vi.spyOn(kv, 'setItem').mockImplementation(() => { throw Error('full'); });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ...event, adminToken: token }, { status: 201 }))
    .mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(Response.json(event));
  vi.stubGlobal('fetch', fetch);
  const round = { ...makeRound(), live: { code: 'ROOM1234', token: 'room-secret' }, event: { name: 'Cup', pots: {} } };
  const first = await linkRoundToEvent(round);
  expect(first).toMatchObject({ ok: false, adminTokenSaved: false, link: { event: { code } } });
  expect(JSON.stringify(first)).not.toContain(token);
  expect((await linkRoundToEvent({ ...round, ...first.link })).ok).toBe(true);
  expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'PUT', 'PUT']);
  expect(fetch.mock.calls[2][1].headers['x-live-token']).toBe('room-secret');
});

it('warns without failing a successful join and never includes organizer access in links', async () => {
  vi.spyOn(kv, 'setItem').mockImplementation(() => { throw Error('full'); });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ ...event, adminToken: token }))
    .mockResolvedValueOnce(Response.json(event)));
  const result = await linkRoundToEvent({
    ...makeRound(), live: { code: 'ROOM1234', token: 't' }, event: { name: 'Cup', pots: {} },
  });
  expect(result).toMatchObject({ ok: true, adminTokenSaved: false, link: { event: { code } } });
  expect(eventShareUrl('https://trunk.golf/#edit=' + token, code)).toBe('https://trunk.golf/#event=EVENT123');
});

it('refreshes on authoritative reads, clearing only on explicit organizer rejection', async () => {
  saveEventAdminToken(code, token, Date.now() + 5000);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(event)).mockRejectedValueOnce(Error('offline'));
  vi.stubGlobal('fetch', fetch);
  expect((await fetchEvent(code)).status).toBe('ok');
  vi.spyOn(Date, 'now').mockReturnValue(event.expiresAt - 1);
  await changeEvent(code, { locked: true });
  for (const status of [409, 500, 403]) {
    fetch.mockResolvedValueOnce(Response.json({ code: 'forbidden_origin' }, { status }));
    await changeEvent(code, { remove: 'ROOM1234' });
    expect(getEventAdminToken(code)).toBe(token);
  }
  fetch.mockResolvedValueOnce(Response.json({ code: 'unauthorized' }, { status: 403 }));
  await changeEvent(code, { locked: true });
  expect(getEventAdminToken(code)).toBeNull();
  expect(fetch.mock.calls[1][1].headers['x-event-admin-token']).toBe(token);
});

it('runs two devices against the real handlers with isolated storage and conditional blob writes', async () => {
  const { createLiveRoomHandler } = await import('../netlify/lib/liveRoom/handler');
  const { createLiveEventHandler } = await import('../netlify/lib/liveEvent/handler');
  const { pushLiveRoom } = await import('./liveSync');
  const { postFeedback, buildFeedback } = await import('./feedback');
  const { setBackend } = await import('./kv');
  function blobs<T>() {
    const data = new Map<string, { data: T; etag: string }>();
    let sequence = 0;
    let collision = true;
    return {
      async get(key: string) { return data.get(key)?.data ?? null; },
      async getWithMetadata(key: string) { return data.get(key) ?? null; },
      async set(key: string, value: T, opts?: { onlyIfNew?: boolean; onlyIfMatch?: string }) {
        if (opts?.onlyIfNew) {
          if (collision) {
            collision = false;
            return { modified: false };
          }
          if (data.has(key)) return { modified: false };
        } else if (!opts?.onlyIfMatch || opts.onlyIfMatch !== data.get(key)?.etag) {
          throw Error('unconditional or stale write');
        }
        data.set(key, { data: structuredClone(value), etag: String(++sequence) });
        return { modified: true };
      },
      async delete(key: string) { data.delete(key); },
    };
  }
  const rooms = blobs<import('../netlify/lib/liveRoom/types').LiveRoomRecord>();
  const events = blobs<import('../netlify/lib/liveEvent/types').LiveEventRecord>();
  const roomApi = createLiveRoomHandler({ getStore: () => rooms });
  const eventApi = createLiveEventHandler({ getStore: () => events, getRooms: () => rooms });
  const preview = 'https://deploy-preview-42--trunk.netlify.app';
  const reports: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (path === '/__forms.html') {
      reports.push(String(init.body));
      return new Response('Thanks');
    }
    const url = new URL(path, preview);
    const req = new Request(url, init);
    req.headers.set('origin', preview);
    const [, , endpoint, key] = url.pathname.split('/');
    return endpoint === 'live-room' ? roomApi(req, key) : eventApi(req, key);
  });

  const a = { ...makeRound(), event: { name: 'Cup', pots: {} } };
  const host = await linkRoundToEvent(a);
  expect(host).toMatchObject({ ok: true, adminTokenSaved: true });
  const eventCode = host.link.event!.code!;
  const admin = getEventAdminToken(eventCode)!;
  expect(admin).toHaveLength(32);
  const guest = new Map<string, string>();
  const original = setBackend({
    getItem: (k) => guest.get(k) ?? null,
    setItem: (k, v) => void guest.set(k, v),
    removeItem: (k) => void guest.delete(k),
  });
  let secondRoom: string;
  try {
    const b = { ...makeRound(), id: 'second', event: host.link.event };
    const joined = await linkRoundToEvent(b);
    expect(joined.ok).toBe(true);
    secondRoom = joined.link.live!.code;
    expect(getEventAdminToken(eventCode)).toBeNull();
    expect((await changeEvent(eventCode, { locked: true })).ok).toBe(false);
    const synced = await pushLiveRoom({ ...b, ...joined.link, scores: { 1: { p1: 4 } } });
    expect(synced.status).toBe('ok');
    await postFeedback(buildFeedback({ kind: 'bug', reporter: '', message: 'test', includeRound: true }, {
      screen: 'play', version: 'test', userAgent: 'test', viewport: 'test', round: { ...b, ...joined.link },
    }));
    expect(reports[0]).not.toContain(joined.link.live!.token);
    expect(reports[0]).not.toContain(admin);
  } finally {
    setBackend(original);
  }
  const board = await fetchEvent(eventCode);
  expect(board).toMatchObject({ status: 'ok', event: { groups: [{}, { round: { scores: { 1: { p1: 4 } } } }] } });
  expect(JSON.stringify(board)).not.toContain(admin);
  expect((await changeEvent(eventCode, { locked: true })).ok).toBe(true);
  const removal = await changeEvent(eventCode, { remove: secondRoom });
  expect(removal).toMatchObject({ ok: true, event: { locked: true, groups: [{ room: host.link.live!.code }] } });
  expect(await rooms.get(secondRoom)).toBeTruthy();
});
