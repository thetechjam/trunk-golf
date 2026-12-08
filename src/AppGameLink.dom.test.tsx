// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import type { EventInfo } from './event';
import { GAME_PAGES, deepLink } from './site/pages';

/**
 * The rules pages' "Start a Wolf game": `/?game=wolf` opens New Round with
 * that game picked, `/?game=scramble` the scramble setup. The parameter is
 * read once and taken out of the address bar, and a round, live room or event
 * arriving in the fragment of the same address wins.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const stored = () => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]') as Round[];
const picked = () =>
  [...document.querySelectorAll('.game-card-btn[aria-pressed="true"] .game-text')].map((b) => b.textContent?.trim());
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const holes = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

/** A finished round on the phone, so New Round has a "last time" to remember. */
const lastRound = (games: Round['games'], stakes: Round['options']['stakes'], extra: Partial<Round['options']> = {}): Round => ({
  id: 'last',
  course: 'Pine Hollow',
  date: '2026-11-20',
  createdAt: 1,
  updatedAt: 2,
  players: ['Al', 'Bo', 'Cy', 'Di'].map((name, i) => ({ id: `p${i}`, name })),
  holes,
  games,
  options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes, ...extra },
  scores: Object.fromEntries(holes.map((h) => [h.number, { p0: 4, p1: 5, p2: 4, p3: 6 }])),
  wolf: {},
  status: 'finished',
});

async function name(user: ReturnType<typeof userEvent.setup>, names: string[]) {
  // The first round ever opens with two blank rows; add the rest.
  const fields = () => [...document.querySelectorAll<HTMLInputElement>('input[placeholder^="Player"]')];
  while (fields().length < names.length) await user.click(screen.getByRole('button', { name: /Add player/i }));
  for (const [i, n] of names.entries()) {
    await user.clear(fields()[i]);
    await user.type(fields()[i], n);
  }
}

describe('App — a ?game= link from a rules page', () => {
  it('opens New Round with exactly that game picked, and takes the parameter out of the address', async () => {
    window.history.replaceState(null, '', '/?game=wolf');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Wolf']);
    expect(screen.getByText('Wolf is picked. Add the players, then start.')).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.pathname).toBe('/');
  });

  it('opens on the app id, not the slug, for every page', async () => {
    // Each page's button: an id the app knows. Bingo Bango Bongo is `bbb`.
    expect(deepLink('bbb')).toBe('/?game=bbb');
    window.history.replaceState(null, '', '/?game=bbb');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Bingo Bango Bongo']);
    expect(GAME_PAGES.map((p) => p.id)).toContain('bbb');
  });

  it('replaces last time’s games for this visit only, and starts a round of just that game', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([lastRound(['nassau', 'skins'], { nassau: 5, skins: 2 })]));
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/?game=wolf');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Wolf']);

    await name(user, ['Al', 'Bo', 'Cy']);
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();
    const fresh = stored().find((r) => r.id !== 'last')!;
    expect(fresh.games).toEqual(['wolf']);
    // Wolf was not played last time: its stake starts empty, and the Nassau's
    // $5 does not ride over onto it.
    expect(fresh.options.stakes).toEqual({});
  });

  it('leaves the next New Round as it was: last time’s games', async () => {
    localStorage.setItem('press.rounds.v1', JSON.stringify([lastRound(['nassau', 'skins'], { nassau: 5, skins: 2 })]));
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/?game=wolf');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Wolf']);
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(await screen.findByRole('button', { name: /Start New Round/i }));
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.setup-row-summary')).toBeTruthy());
    const summaries = [...document.querySelectorAll('.setup-row-summary')].map((e) => e.textContent);
    expect(summaries).toContain('Nassau, Skins · $5 / $2');
    expect(screen.queryByText(/is picked\. Add the players/)).toBeNull();
  });

  it('keeps that game’s own stake and options when it was played last time', async () => {
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([lastRound(['skins', 'wolf'], { skins: 2, wolf: 3 }, { blindWolfMultiplier: 4 })])
    );
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/?game=wolf');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Wolf']);
    await name(user, ['Al', 'Bo', 'Cy']);
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();
    const fresh = stored().find((r) => r.id !== 'last')!;
    expect(fresh.games).toEqual(['wolf']);
    expect(fresh.options.stakes).toEqual({ wolf: 3 });
    expect(fresh.options.blindWolfMultiplier).toBe(4);
  });

  it('opens the scramble setup for ?game=scramble', async () => {
    window.history.replaceState(null, '', '/?game=scramble');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Scramble' })).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it('ignores a game it does not know, and still clears it', async () => {
    window.history.replaceState(null, '', '/?game=golfball');
    render(<App />);
    expect(await screen.findByRole('button', { name: /Start New Round/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round' })).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('keeps any other parameter', async () => {
    window.history.replaceState(null, '', '/?utm_source=rules&game=skins');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();
    expect(picked()).toEqual(['Skins']);
    expect(window.location.search).toBe('?utm_source=rules');
  });

  it('does not fire again on a reload, or on Back to Home', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/?game=wolf');
    const first = render(<App />);
    expect(await screen.findByRole('heading', { name: 'New Round' }, { timeout: 4000 })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('button', { name: /Start New Round/i })).toBeTruthy();
    expect(window.location.search).toBe('');

    // A reload is the same address mounted again.
    first.unmount();
    render(<App />);
    expect(await screen.findByRole('button', { name: /Start New Round/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round' })).toBeNull();
  });
});

describe('App — a ?game= link with a round arriving in the fragment', () => {
  const EVENT: EventInfo = {
    code: 'EVENT234',
    version: 2,
    expiresAt: Date.now() + 1e6,
    name: 'Saturday Game',
    course: 'Pine Hollow',
    holes,
    pots: { skins: 10 },
    groups: [],
  };

  it('lets an event link win, and clears the parameter', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(EVENT)));
    window.history.replaceState(null, '', '/?game=wolf#event=EVENT234');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Saturday Game' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round' })).toBeNull();
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
  });

  it('lets a live link win, and clears the parameter', async () => {
    const room = lastRound(['skins'], {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ code: 'ROOMAAAA', version: 1, updatedAt: 1, expiresAt: 9e15, round: { ...room, status: 'in_progress' }, scoreTs: {} })
      )
    );
    window.history.replaceState(null, '', '/?game=wolf#live=ROOMAAAA');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Pine Hollow' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'New Round' })).toBeNull();
    expect(window.location.search).toBe('');
  });
});
