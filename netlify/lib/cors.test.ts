import { describe, expect, it, vi } from 'vitest';
import { isAllowedWriteOrigin } from './cors';
import { readCappedBytes, readCappedJsonBody } from './http';
import { createLiveEventHandler } from './liveEvent/handler';
import { createLiveRoomHandler } from './liveRoom/handler';

const url = 'https://deploy-preview-42--trunk.netlify.app';
describe('write origins', () => {
  it.each([url, 'capacitor://localhost', 'http://localhost', 'https://localhost', 'https://trunk.golf'])(
    'allows %s', (origin) => expect(isAllowedWriteOrigin(new Request(url, { headers: { origin } }))).toBe(true)
  );
  it('allows an absent origin and HTTPS through TLS termination', () => {
    expect(isAllowedWriteOrigin(new Request(url))).toBe(true);
    expect(isAllowedWriteOrigin(new Request('http://preview.test', { headers: { origin: 'https://preview.test' } }))).toBe(true);
  });
  it.each(['', ' ', 'null', 'garbage', url + '/', url + '?', url + '#frag', url + '/path',
    url + '.evil.test', url.replace('https', 'http'), url.replace('//', '//me:secret@'), url.replace('https', 'ftp')])(
    'rejects %s', (origin) => expect(isAllowedWriteOrigin(new Request(url, { headers: { origin } }))).toBe(false)
  );
});

it('cancels at the raw byte boundary despite a false content length', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({ start(ctrl) { ctrl.enqueue(new TextEncoder().encode('éé')); }, cancel });
  const req = new Request(url, { method: 'POST', headers: { 'content-length': '1' }, body, duplex: 'half' });
  expect(await readCappedBytes(req, 3)).toBe('too_large');
  expect(cancel).toHaveBeenCalledOnce();
});

it.each(['__proto__', 'constructor', 'prototype'])('rejects the own key %s on a JSON envelope', async (key) => {
  const req = new Request(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [key]: null }),
  });
  const result = await readCappedJsonBody(req, 1024);
  if (result.ok) throw Error('Accepted unsafe JSON envelope');
  expect(result.res.status).toBe(400);
  expect(await result.res.json()).toEqual({ error: 'Invalid JSON body.' });
});

it('reports reader failures and accepts JSON media type parameters', async () => {
  const req = new Request(url, { method: 'POST', body: '{}', headers: { 'content-type': 'Application/JSON ; charset=UTF-8' } });
  expect(await readCappedJsonBody(req, 2)).toEqual({ ok: true, data: {} });
  expect(await readCappedBytes(req, 2)).toBe('read_error');
});

for (const event of [false, true]) {
  const getStore = () => ({} as never);
  const handle = event ? createLiveEventHandler({ getStore, getRooms: getStore }) : createLiveRoomHandler({ getStore });
  for (const method of event ? ['POST', 'PUT', 'PATCH', 'DELETE'] : ['POST', 'PUT', 'DELETE']) {
    it(`guards ${event ? 'event' : 'room'} ${method} before storage access`, async () => {
      const send = (origin: string, type?: string, body?: string) => handle(new Request(url, {
        method, headers: { origin, 'content-type': type ?? 'text/plain' }, body,
      }), method === 'POST' ? undefined : 'ABC123');
      expect((await send('null')).status).toBe(403);
      if (method === 'DELETE') return;
      const res = await send('capacitor://localhost');
      expect(res.status).toBe(415);
      expect(res.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('cache-control')).toBe('no-store');
      for (const invalid of ['[]', 'null', '{']) expect((await send(url, 'application/json', invalid)).status).toBe(400);
      expect((await send(url, 'application/json', 'é'.repeat((event ? 9 : 33) * 1024))).status).toBe(413);
    });
  }
}
