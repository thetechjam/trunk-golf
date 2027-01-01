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
    // Course and Holes & pars are locked to the event's card (no expandable button).
    expect(screen.queryByRole('button', { name: /Course/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Holes & pars/ })).toBeNull();
    // Quick setup cannot overwrite the locked event course or hole count.
    await user.type(screen.getByLabelText(/Quick round setup/i), 'Al, Bo at Pebble Beach 18 holes');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByText('Pine Hollow')).toBeTruthy();
    expect(screen.getByText(/9 holes/)).toBeTruthy();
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
          return json({ code: 'EVENT234', adminToken: 'a'.repeat(32), version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/EVENT234' && method === 'PUT') {
          expect(new Headers(init?.headers).get('x-live-token')).toBe('tok');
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
    // Organizer sees a dismissible invite banner with the new event code right away.
    expect(screen.getByText(/Saturday Game is live\./)).toBeTruthy();
    expect(screen.getByText(/Code EVENT234/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Dismiss event invite banner' }));
    expect(screen.queryByText(/Saturday Game is live\./)).toBeNull();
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

  it('clamps event buy-ins to $1,000 and keeps handicaps enabled for net events even with Junk only', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/live-room' && method === 'POST') {
          return json({ code: 'ROOMAAAA', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          expect(JSON.parse(String(init?.body)).pots).toEqual({ skins: 1000, net: true });
          return json({ code: 'EVENT234', adminToken: 'a'.repeat(32), version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/EVENT234' && method === 'PUT') return json(EVENT);
        return json({ error: 'unexpected' }, 500);
      })
    );
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Event' }));
    await user.type(await screen.findByPlaceholderText('Saturday Game'), 'Net Outing');
    await user.type(screen.getByLabelText('Skins buy-in per player'), '2500');
    await user.click(screen.getByLabelText(/Score net/));
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));

    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    // Switch the group's own game to Junk only (a non-handicap game).
    await user.click(screen.getByRole('button', { name: 'Stroke Play' }));
    await user.click(screen.getByRole('button', { name: 'Junk' }));

    // Handicap inputs must stay visible and be kept on Start because the event is net.
    const names = document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]');
    await user.type(names[0], 'Al');
    await user.type(names[1], 'Bo');
    await user.type(screen.getByLabelText('Handicap for Al'), '12');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));

    await waitFor(() => {
      const [r] = stored();
      expect(r.players.find((p) => p.name === 'Al')?.handicap).toBe(12);
      expect(r.event?.pots).toEqual({ skins: 1000, net: true });
    });
  });

  it('deduplicates concurrent taps on Event while initial linking is still in flight', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    let releaseRoom!: () => void;
    const roomGate = new Promise<void>((resolve) => {
      releaseRoom = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url === '/api/live-room' && method === 'POST') {
          await roomGate;
          return json({ code: 'ROOMAAAA', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          return json({ code: 'EVENT234', adminToken: 'a'.repeat(32), version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/EVENT234' && method === 'PUT') return json(EVENT);
        if (url === '/api/live-event/EVENT234' && method === 'GET') return json(EVENT);
        return json({ error: 'unexpected' }, 500);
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

    // While initial linking is in flight, tapping Event awaits the same link rather than creating a second one.
    const pill = await screen.findByRole('button', { name: /connecting to the event board/ });
    await user.click(pill);
    releaseRoom();

    // Opens the board once the single linking chain finishes.
    expect(await screen.findByRole('heading', { name: 'Saturday Game' })).toBeTruthy();
    expect(calls.filter((c) => c === 'POST /api/live-room')).toHaveLength(1);
    expect(calls.filter((c) => c === 'POST /api/live-event')).toHaveLength(1);
    expect(calls.filter((c) => c === 'PUT /api/live-event/EVENT234')).toHaveLength(1);
  });

  it('preserves EventSetup draft on Back, accepts pasted invite URLs, and skips stale group stakes', async () => {
    const user = userEvent.setup();
    // Seed a prior round with a $20 Skins stake so we verify Event setup does not carry it over.
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        {
          ...groupRound(['Al', 'Bo'], [4, 5]),
          options: {
            useNet: false,
            stablefordMode: 'standard',
            loneWolfMultiplier: 2,
            blindWolfMultiplier: 3,
            stakes: { skins: 20 },
          },
          status: 'finished',
        },
      ])
    );
    vi.stubGlobal('fetch', vi.fn(async () => json(EVENT)));
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Event' }));
    await user.type(await screen.findByPlaceholderText('Saturday Game'), 'Club Cup');
    await user.type(screen.getByLabelText('Skins buy-in per player'), '15');
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));

    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    // Event creation opens Course so the organizer confirms it, and separates optional group side games cleanly.
    expect(screen.getByRole('button', { name: /Course/ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /Group side games/ }).textContent).toContain('None (optional)');
    expect(screen.getByRole('button', { name: /Group side games/ }).textContent).not.toContain('$20');

    // Back returns to EventSetup with the draft intact.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();
    expect((screen.getByPlaceholderText('Saturday Game') as HTMLInputElement).value).toBe('Club Cup');
    expect((screen.getByLabelText('Skins buy-in per player') as HTMLInputElement).value).toBe('15');

    // Pasting a full invite URL opens the board directly.
    await user.type(screen.getByLabelText('Event code'), 'https://trunk.golf/#event=EVENT234');
    await user.click(screen.getByRole('button', { name: 'Open board' }));
    expect(await screen.findByRole('heading', { name: 'Saturday Game' })).toBeTruthy();

    // Joining then tapping Back returns to the event board rather than Home.
    await user.click(screen.getByRole('button', { name: 'Score my group' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Saturday Game' })).toBeTruthy();
  });

  it('requires confirmation before ending the live link of an event round', async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/live-room' && method === 'POST') {
          return json({ code: 'ROOMAAAA', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          return json({ code: 'EVENT234', adminToken: 'a'.repeat(32), version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/EVENT234' && method === 'PUT') return json(EVENT);
        if (url === '/api/live-room/ROOMAAAA' && method === 'DELETE') {
          deleted.push(url);
          return json({ ok: true });
        }
        return json({ code: 'ROOMAAAA', version: 1, updatedAt: 1, expiresAt: 9e15, round: stored()[0], scoreTs: {} });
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

    await waitFor(() => expect(stored()[0]?.live?.code).toBe('ROOMAAAA'));

    await user.click(screen.getByRole('button', { name: 'Live link active' }));
    await user.click(await screen.findByRole('button', { name: 'End live link' }));
    // Warning appears instead of immediately deleting the room.
    expect(screen.getByText(/removes your group from the event board/)).toBeTruthy();
    expect(deleted).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Keep link' }));
    expect(deleted).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'End live link' }));
    await user.click(screen.getByRole('button', { name: 'End link anyway' }));
    await waitFor(() => expect(deleted).toEqual(['/api/live-room/ROOMAAAA']));
  });

  it('creates a multi-group scramble event with shotgun start and canonical event hole order', async () => {
    const user = userEvent.setup();
    let createdPayload: Record<string, unknown> | null = null;
    let joinPayload: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url === '/api/live-room' && method === 'POST') {
          return json({ code: 'ROOMSCRM', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          createdPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return json({ code: 'SCRM2345', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/SCRM2345' && method === 'PUT') {
          joinPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return json({
            ...EVENT,
            code: 'SCRM2345',
            name: 'Charity Scramble',
            format: 'scramble',
            minDrives: 2,
          });
        }
        return json({ error: 'unexpected' }, 500);
      })
    );
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Event' }));
    await user.click(await screen.findByRole('button', { name: 'Scramble' }));
    expect(screen.queryByLabelText(/Score net/)).toBeNull();
    await user.type(screen.getByPlaceholderText('Charity Scramble'), 'Charity Scramble');
    await user.type(screen.getByLabelText('Skins buy-in per team'), '20');
    await user.click(screen.getByRole('button', { name: /Next: your team/ }));

    expect(await screen.findByRole('heading', { name: 'Scramble' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Course/ }).getAttribute('aria-expanded')).toBe('true');

    await user.type(screen.getByLabelText('Team 1, player 1'), 'Al');
    await user.type(screen.getByLabelText('Team 1, player 2'), 'Bo');
    await user.type(screen.getByLabelText('Name of team 1 (optional)'), 'Team Eagle');

    // Pick shotgun starting hole 5 and a 2-drive minimum.
    await user.click(screen.getByRole('button', { name: /Format/ }));
    await user.click(screen.getByRole('button', { name: 'Start on hole 5' }));
    await user.click(screen.getByRole('button', { name: 'At least 2 tee shots each' }));

    await user.click(screen.getByRole('button', { name: /Tee Off/ }));

    await waitFor(() => {
      const [r] = stored();
      expect(r.event).toEqual({
        name: 'Charity Scramble',
        format: 'scramble',
        minDrives: 2,
        pots: { skins: 20 },
        code: 'SCRM2345',
      });
      // Team 1's own card starts on shotgun hole 5.
      expect(r.holes[0].number).toBe(5);
    });

    // The server event stores canonical ascending hole order (1..18), not Team 1's shotgun rotation.
    expect(createdPayload).toMatchObject({
      name: 'Charity Scramble',
      format: 'scramble',
      minDrives: 2,
      pots: { skins: 20 },
    });
    const eventHoles = (createdPayload as unknown as { holes: { number: number }[] }).holes;
    expect(eventHoles[0].number).toBe(1);
    expect(eventHoles[eventHoles.length - 1].number).toBe(18);
    expect(joinPayload).toEqual({ room: 'ROOMSCRM', label: 'Team Eagle' });
    expect(screen.getByText(/send the link to the other teams/)).toBeTruthy();
  });

  it('joins a multi-group scramble event on ScrambleSetup with locked course/minDrives and own shotgun hole', async () => {
    const user = userEvent.setup();
    const scrambleTeamRound: Round = {
      id: 't-eagle',
      course: 'Pine Hollow',
      date: '2026-12-01',
      createdAt: 1,
      updatedAt: 2,
      players: [{ id: 't1', name: 'Team Eagle' }],
      holes,
      games: ['strokePlay'],
      options: {
        useNet: false,
        stablefordMode: 'standard',
        loneWolfMultiplier: 2,
        blindWolfMultiplier: 3,
        stakes: {},
        scramble: { teams: [{ id: 't1', members: ['Al', 'Bo', 'Cy', 'Di'] }], minDrives: 2 },
      },
      scores: { 1: { t1: 3 } },
      wolf: {},
      status: 'in_progress',
    };
    const scrambleEvent: EventInfo = {
      code: 'SCRM2345',
      version: 2,
      expiresAt: Date.now() + 1e6,
      name: 'Charity Scramble',
      format: 'scramble',
      minDrives: 2,
      course: 'Pine Hollow',
      holes,
      pots: { skins: 20, low: 40 },
      groups: [{ room: 'ROOMSCRM', label: 'Team Eagle', round: scrambleTeamRound }],
    };

    vi.stubGlobal('fetch', vi.fn(async () => json(scrambleEvent)));
    window.history.replaceState(null, '', '/#event=SCRM2345');
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Charity Scramble' })).toBeTruthy();
    expect(screen.getByText(/Scramble · 1 team · 2 drives each/)).toBeTruthy();
    expect(screen.getAllByText('Al, Bo, Cy, Di').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Score my team' }));
    expect(await screen.findByRole('heading', { name: 'Scramble' })).toBeTruthy();
    expect(screen.getByText('Pine Hollow')).toBeTruthy();
    // Course and Holes & pars are locked to the event's card.
    expect(screen.queryByRole('button', { name: /Course/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Holes & pars/ })).toBeNull();

    // Format row keeps shotgun starting hole editable, while tee shot minimum is read-only.
    await user.click(screen.getByRole('button', { name: /Format/ }));
    expect(screen.getByText(/At least 2 tee shots per player — set by the event/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Start on hole 6' })).toBeTruthy();

    // Back returns to the event board.
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'Charity Scramble' })).toBeTruthy();
  });

  it('promotes a standalone Scramble into a live multi-group event from Home -> Scramble', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url === '/api/live-room' && method === 'POST') {
          return json({ code: 'ROOMSCR2', writeToken: 'tok', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event' && method === 'POST') {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            name: 'Sunday Outing',
            format: 'scramble',
            pots: { skins: 20 },
          });
          return json({ code: 'OUTING99', version: 1, expiresAt: 9e15 }, 201);
        }
        if (url === '/api/live-event/OUTING99' && method === 'PUT') {
          return json({ ...EVENT, code: 'OUTING99', name: 'Sunday Outing', format: 'scramble' });
        }
        return json({ error: 'unexpected' }, 500);
      })
    );
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Scramble' }));
    expect(await screen.findByRole('heading', { name: 'Scramble' })).toBeTruthy();
    await user.type(screen.getByLabelText('Team 1, player 1'), 'Al');
    await user.type(screen.getByLabelText('Team 1, player 2'), 'Bo');
    await user.click(screen.getByRole('button', { name: /Make it a live event/ }));
    await user.type(screen.getByLabelText('Event name'), 'Sunday Outing');
    await user.type(screen.getByLabelText('Event skins buy-in per team'), '20');
    await user.click(screen.getByRole('button', { name: /Tee Off/ }));

    await waitFor(() => {
      const [r] = stored();
      expect(r.event).toEqual({
        name: 'Sunday Outing',
        format: 'scramble',
        pots: { skins: 20 },
        code: 'OUTING99',
      });
    });
    expect(calls).toEqual(['POST /api/live-room', 'POST /api/live-event', 'PUT /api/live-event/OUTING99']);
    expect(screen.getByText(/Sunday Outing is live\./)).toBeTruthy();
  });
});
