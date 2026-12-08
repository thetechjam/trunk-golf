// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round, SavedCourse } from './types';
import { forgetReloadForTests, reloadForNewBuild } from './staleBuild';

/**
 * A file a newer build deleted, asked for while something is only in memory:
 * a round the phone could not save, a round sent by link and not kept, a form
 * half filled in. A reload would lose it, so there is none. (A round sent by
 * link and not kept is in staleBuildResume.dom.test.tsx, where Results opens.) A screen gets the
 * error screen as before; a sheet says it cannot open, over what is kept.
 *
 * React.lazy keeps what each import came to for the life of the page, so
 * each test here breaks a different file.
 */

const files = vi.hoisted(() => {
  /** The file's export throws this while it is in the map. */
  const fail = new Map<string, () => Error>();
  const gone = (name: string, real: Record<string, unknown>) =>
    Object.defineProperty({ ...real }, name, {
      enumerable: true,
      get() {
        const err = fail.get(name);
        if (err) throw err();
        return real[name];
      },
    });
  const missing = (name: string) => () =>
    new TypeError(`Failed to fetch dynamically imported module: https://trunk.golf/assets/${name}-0ld0ld.js`);
  return { fail, gone, missing };
});

vi.mock('./screens/Results', async (orig) => files.gone('Results', await orig()));
vi.mock('./screens/Stats', async (orig) => files.gone('Stats', await orig()));
vi.mock('./components/SendRound', async (orig) => files.gone('SendRound', await orig()));

const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
const round = (over: Partial<Round> = {}): Round => ({
  id: 'r1',
  course: 'Test Links',
  date: '2026-09-11',
  createdAt: 1,
  updatedAt: 2,
  players: [
    { id: 'p1', name: 'Al' },
    { id: 'p2', name: 'Bo' },
  ],
  holes: hs,
  games: ['skins'],
  options: {
    useNet: false,
    stablefordMode: 'standard',
    loneWolfMultiplier: 2,
    blindWolfMultiplier: 3,
    stakes: { skins: 5 },
  },
  scores: Object.fromEntries(hs.map((h) => [h.number, { p1: 4, p2: 5 }])),
  wolf: {},
  status: 'in_progress',
  ...over,
});
const course: SavedCourse = {
  id: 'local001',
  name: 'Torrey Pines South',
  holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
};
const seed = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const stored = (): Round[] => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]');
const snag = () => screen.queryByRole('heading', { name: 'Trunk hit a snag' });
const STALE = 'Trunk was updated';

let reload: ReturnType<typeof vi.fn>;
/** Storage made full by a test; restoreAllMocks does not undo a spy on it. */
let full: { mockRestore: () => void } | null = null;

beforeEach(() => {
  forgetReloadForTests();
  localStorage.clear();
  sessionStorage.clear();
  files.fail.clear();
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
});
afterEach(() => {
  // Put back before the page is taken down, which writes, and before the
  // next test, whatever this one came to.
  full?.mockRestore();
  full = null;
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('a file a newer build deleted, when a reload would lose something', () => {
  it('reloads nothing for a round the full phone could not save, and keeps it on screen', async () => {
    seed([round()]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    const finish = await screen.findByRole('button', { name: 'Finish' });

    // Storage fills up: Finish cannot write the round down.
    full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    files.fail.set('Results', files.missing('Results'));
    await user.click(finish);

    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('trunk.resumeAfterReload')).toBeNull();
    // The finished round is only in this page, and the page is still here.
    expect(stored()[0].status).toBe('in_progress');
    expect(screen.getByText(/storage is full/)).toBeTruthy();
  });

  it('reloads nothing for a sheet over New Round, says it cannot open, and keeps what was typed', async () => {
    localStorage.setItem('press.courses.v1', JSON.stringify([course]));
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');
    await user.click(screen.getByRole('button', { name: /^Course/ }));

    files.fail.set('SendRound', files.missing('SendRound'));
    await user.click(screen.getByRole('button', { name: 'Send Torrey Pines South to another phone' }));

    expect(await screen.findByRole('dialog', { name: STALE })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(snag()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });

  it('reloads nothing for New Event’s own file once its first step is back from New Round', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Event' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Saturday Game'), 'Club Cup');
    await user.click(screen.getByRole('button', { name: /Next: your group/ }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();

    // The step's values came back from App, which alone holds them now: the
    // form's own file gone would cost them, unlike a New Event opened blank.
    expect(reloadForNewBuild({ reload, file: 'EventSetup' })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect((screen.getByPlaceholderText('Saturday Game') as HTMLInputElement).value).toBe('Club Cup');
  });

  it('reloads for New Event’s own file when it opens blank', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Event' }));
    expect(await screen.findByRole('heading', { name: 'New Event' })).toBeTruthy();
    expect(reloadForNewBuild({ reload, file: 'EventSetup' })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads nothing for a failure that is not a missing file', async () => {
    seed([round({ status: 'finished' })]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    files.fail.set('Stats', () => new Error('Stats broke'));
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /Stats/ }));
    expect(await screen.findByRole('heading', { name: 'Trunk hit a snag' })).toBeTruthy();
    expect(screen.getByText('Stats broke')).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
  });
});
