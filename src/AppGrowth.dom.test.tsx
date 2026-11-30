// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import type { EventInfo } from './event';

/**
 * The ways into Trunk for somebody who has never used it — the sample round,
 * a live link, an event link — and the event flow from Home to the board.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const stored = () => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const holes = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

const groupRound = (names: string[], scores: number[]): Round => ({
  id: `g-${names[0]}`,
  course: 'Pine Hollow',
  date: '2026-11-30',
  createdAt: 1,
  updatedAt: 2,
  players: names.map((name, i) => ({ id: `p${i}`, name })),
  holes,
  games: ['skins'],
  options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes: {} },
  scores: { 1: Object.fromEntries(names.map((_, i) => [`p${i}`, scores[i]])) },
  wolf: {},
  status: 'in_progress',
});

const EVENT: EventInfo = {
  code: 'EVENT234',
  version: 2,
  expiresAt: Date.now() + 1e6,
  name: 'Saturday Game',
  course: 'Pine Hollow',
  holes,
  pots: { skins: 10, low: 5 },
  groups: [
    { room: 'ROOMAAAA', label: 'Al’s group', round: groupRound(['Al', 'Bo'], [4, 5]) },
    { room: 'ROOMBBBB', label: 'Cy’s group', round: groupRound(['Cy', 'Di'], [3, 4]) },
  ],
};

describe('App — the sample round', () => {
  it('opens from an empty Home, scores like a real round and is never saved', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Try a sample round' }));
    expect(await screen.findByRole('heading', { name: 'Sample round' })).toBeTruthy();
    expect(screen.getByText(/Nothing here is saved/)).toBeTruthy();

    // Scoring it writes nothing: nobody played this round.
    const chip = document.querySelector<HTMLButtonElement>('.score-chip')!;
    expect(chip).toBeTruthy();
    await user.click(chip);
    expect(stored()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Start a real round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect(stored()).toEqual([]);
  });

  it('is not offered once there is a round on the phone', () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([{ ...groupRound(['Al', 'Bo'], [4, 5]), status: 'finished' }]));
    render(<App />);
    expect(screen.queryByRole('button', { name: 'Try a sample round' })).toBeNull();
  });
});

describe('App — somebody else’s live round', () => {
  it('offers a round of their own under the board, and when the room has ended', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ code: 'ROOMAAAA', version: 1, updatedAt: 1, expiresAt: 9e15, round: groupRound(['Al', 'Bo'], [4, 5]), scoreTs: {} })
      )
    );
    window.history.replaceState(null, '', '/#live=ROOMAAAA');
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Pine Hollow' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Start your own round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
  });

  it('leads with it on an ended room', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'gone' }, 404)));
    window.history.replaceState(null, '', '/#live=ROOMAAAA');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Live room ended' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start your own round' })).toBeTruthy();
  });
});

describe('App — events', () => {
  it('opens an event link on its board: the field ranked, the pots, and the way in', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(async () => json(EVENT)));
    window.history.replaceState(null, '', '/#event=EVENT234');
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Saturday Game' })).toBeTruthy();
    const rows = [...document.querySelectorAll('.event-leaders .event-row')].map((r) =>
      r.querySelector('.event-name')!.textContent
    );
    expect(rows).toEqual(['Cy', 'Al', 'Di', 'Bo']);
    // Four players at $5 and $10 a head.
    expect(screen.getByText('$20 pot')).toBeTruthy();
    expect(screen.getByText('$40 pot')).toBeTruthy();
    // The link is taken out of the address bar, like every other arrival.
    expect(window.location.hash).toBe('');

    // Joining opens New Round on the event's course, with nobody on it yet.
    await user.click(screen.getByRole('button', { name: 'Score my group' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect(screen.getByText(/The course is the event’s/)).toBeTruthy();
    expect(screen.getByText('Pine Hollow')).toBeTruthy();
  });

  it('says so when the event has ended', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'gone' }, 404)));
    window.history.replaceState(null, '', '/#event=EVENT234');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Event ended' })).toBeTruthy();
  });

  it('starts one from Home: name it, set up a group, and the round goes on the board', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url === '/api/live-room' && method === 'POST') {
          return json({ code: 'ROOMAAAA', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            name: 'Saturday Game',
            pots: { skins: 10 },
          });
          return json({ code: 'EVENT234', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/EVENT234' && method === 'PUT') {
          expect(JSON.parse(String(init?.body))).toEqual({ room: 'ROOMAAAA', label: 'Al’s group' });
          return json(EVENT);
        }
        return json({ error: 'unexpected' }, 500);
      })
    );
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Event' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();

    // A name is the one thing it insists on.
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));
    expect(screen.getByRole('alert').textContent).toBe('Give the event a name.');

    await user.type(screen.getByPlaceholderText('Saturday Game'), 'Saturday Game');
    await user.type(screen.getByLabelText('Skins buy-in per player'), '10');
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));

    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect(screen.getByText(/Set up your own group and the course/)).toBeTruthy();
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));

    // The card opens at once; the rooms are made behind it and land on the round.
    await waitFor(() => {
      const [r] = stored();
      expect(r.event).toEqual({ name: 'Saturday Game', pots: { skins: 10 }, code: 'EVENT234' });
      expect(r.live?.code).toBe('ROOMAAAA');
    });
    expect(calls).toEqual(['POST /api/live-room', 'POST /api/live-event', 'PUT /api/live-event/EVENT234']);
    expect(screen.getByRole('button', { name: 'Saturday Game event board' })).toBeTruthy();
  });

  it('starts the round anyway with no signal, and says it is not on the board', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      })
    );
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Event' }));
    await user.type(await screen.findByPlaceholderText('Saturday Game'), 'Saturday Game');
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));
    const names = await waitFor(() => {
      const f = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
      expect(f.length).toBeGreaterThan(1);
      return f;
    });
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));

    expect(await screen.findByText('Not on the event board yet.')).toBeTruthy();
    const [r] = stored();
    expect(r.event).toEqual({ name: 'Saturday Game', pots: {} });
    expect(r.live).toBeUndefined();
    expect(screen.getByRole('button', { name: /not on the event board yet\. Try again/ })).toBeTruthy();
  });
});
