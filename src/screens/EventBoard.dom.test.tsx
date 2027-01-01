// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EventBoard } from './EventBoard';
import { saveEventAdminToken } from '../storage';
import { makeRound } from '../games/testFixtures';

const code = 'EVENT123';
const token = 'b'.repeat(32);
const groups = [{ room: 'ROOM1234', label: 'Visitors', round: makeRound() }];
const event = {
  name: 'Saturday Cup', code, version: 1, expiresAt: Date.now() + 1e6, syncTag: '1:1',
  holes: makeRound().holes, pots: {}, groups,
};
const props = { code, onExit: vi.fn(), onJoin: vi.fn() };
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('hides controls from visitors, and hides joining when locked', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ ...event, locked: true }));
  render(<EventBoard {...props} />);
  await screen.findByText('This event is locked to new groups.');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('Remove')).toBeNull();
  expect(screen.queryByText('Score my group')).toBeNull();
});

it('serializes locks and two-tap removal, supersedes stale polls and resumes with the new tag', async () => {
  vi.useFakeTimers();
  saveEventAdminToken(code, token, event.expiresAt);
  let stale!: (res: Response) => void;
  let complete!: (res: Response) => void;
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(event))
    .mockImplementationOnce(() => new Promise((resolve) => { stale = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ ...event, locked: true, version: 3, syncTag: '3:', groups: [] }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ ...event, locked: false, version: 4, syncTag: '4:', groups: [] }));
  vi.stubGlobal('fetch', fetch);
  await act(async () => { render(<EventBoard {...props} />); });
  const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const toggle = () => screen.getByRole('checkbox');
  const remove = () => screen.getByRole('button', { name: 'Remove' });
  await advance(12_000);
  fireEvent.click(toggle());
  fireEvent.click(remove());
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[2][1]).toMatchObject({
    method: 'PATCH', headers: { 'x-event-admin-token': token }, body: '{"locked":true}',
  });
  await act(async () => complete(Response.json({ ...event, locked: true, version: 2, syncTag: '2:1' })));
  await act(async () => stale(Response.json(event)));
  expect((toggle() as HTMLInputElement).checked).toBe(true);
  await advance(12_000);
  expect(fetch.mock.calls[3][0]).toBe('/api/live-event/EVENT123?since=2%3A1');
  fireEvent.click(remove());
  fireEvent.blur(screen.getByText('Tap again to remove'));
  fireEvent.click(remove());
  await advance(3000);
  fireEvent.click(remove());
  expect(fetch).toHaveBeenCalledTimes(4);
  await act(async () => { fireEvent.click(screen.getByText('Tap again to remove')); });
  expect(fetch.mock.calls[4][0]).toBe('/api/live-event/EVENT123?room=ROOM1234');
  expect(fetch.mock.calls[4][1]).toMatchObject({ method: 'DELETE', headers: { 'x-event-admin-token': token } });
  expect(screen.queryByText('Visitors')).toBeNull();
  await advance(12_000);
  expect(fetch.mock.calls[5][0]).toBe('/api/live-event/EVENT123?since=3%3A');
  await act(async () => { fireEvent.click(toggle()); });
  expect(screen.getByText('Score my group')).toBeTruthy();
  expect(fetch.mock.calls[6][1].body).toBe('{"locked":false}');
});

it('resets organizer access and conditional polling when switching events', async () => {
  saveEventAdminToken(code, token, event.expiresAt);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(event))
    .mockResolvedValueOnce(Response.json({ ...event, name: 'Sunday', code: 'SUNDAY12' }));
  vi.stubGlobal('fetch', fetch);
  const { rerender } = render(<EventBoard {...props} />);
  await screen.findByRole('checkbox');
  rerender(<EventBoard {...props} code="SUNDAY12" />);
  await screen.findByText('Sunday');
  expect(fetch.mock.calls[1][0]).toBe('/api/live-event/SUNDAY12');
  expect(screen.queryByRole('checkbox')).toBeNull();
});
