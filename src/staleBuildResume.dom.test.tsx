// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import App from './App';
import type { Round } from './types';
import { encodeRound } from './shareLink';
import { forgetReloadForTests, reloadForNewBuild } from './staleBuild';

/**
 * What a reload into a newer build puts back, and a link that arrives on a
 * build whose decoder is gone.
 *
 * The reload (staleBuild.ts) writes down the round on screen; the new build
 * opens it again, unless a link in the address bar was what the user opened.
 * A link whose decoder cannot be loaded reloads with the link left in the
 * address bar, so the new build opens it, or — when a reload cannot help —
 * says it cannot open the link, never "Opening…" for good.
 */

const fail = vi.hoisted(() => ({ shareLink: false, shareSheet: false }));

// The real decoder, unless a test says its file is gone. The failure comes
// out of the promise the import would have rejected: Vitest wraps an error
// thrown by a mock factory in a message of its own, which no browser sends.
vi.mock('./shareLink', async (orig) => {
  const real = await orig<typeof import('./shareLink')>();
  return {
    ...real,
    get decodeRound() {
      if (fail.shareLink) {
        throw new TypeError(
          'Failed to fetch dynamically imported module: https://trunk.golf/assets/shareLink-0ld0ld.js'
        );
      }
      return real.decodeRound;
    },
  };
});

// The share sheet, the same way, for a sheet asked for over a round that a
// reload would lose.
vi.mock('./components/ShareSheet', async (orig) => {
  const real = await orig<typeof import('./components/ShareSheet')>();
  return {
    ...real,
    get ShareSheet() {
      if (fail.shareSheet) {
        throw new TypeError(
          'Failed to fetch dynamically imported module: https://trunk.golf/assets/ShareSheet-0ld0ld.js'
        );
      }
      return real.ShareSheet;
    },
  };
});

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
  status: 'finished',
  ...over,
});
/** A round somebody else sent, which this phone has never seen. */
const sent = round({
  id: 'sent1234',
  course: 'Someone Else’s Club',
  players: [
    { id: 'a1b2c3d4', name: 'Al' },
    { id: 'e5f6g7h8', name: 'Bo' },
  ],
  scores: { 1: { a1b2c3d4: 4, e5f6g7h8: 5 } },
});
const seed = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const hint = (h: unknown) => sessionStorage.setItem('trunk.resumeAfterReload', JSON.stringify(h));
const storedHint = () => sessionStorage.getItem('trunk.resumeAfterReload');
const home = () => screen.queryByRole('button', { name: 'Start New Round' });
const UNLOADED =
  'Trunk could not load what it needs to open this link. Check your connection, then open the link again.';
const BUSY =
  'This link needs a newer version of Trunk. Finish what you are doing, tap Update when Trunk offers it, then open the link again.';

let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  forgetReloadForTests();
  localStorage.clear();
  sessionStorage.clear();
  fail.shareLink = false;
  fail.shareSheet = false;
  history.replaceState(null, '', '/');
  reload = vi.fn();
  Object.defineProperty(window.location, 'reload', { value: reload, configurable: true });
});
afterEach(() => {
  cleanup();
  // A new page next: nothing of this one's reload carries over.
  forgetReloadForTests();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('after a reload into a newer build', () => {
  it('opens Results for the finished round it was on, with Home under it', async () => {
    seed([round()]);
    hint({ view: 'results', roundId: 'r1' });
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(screen.getByText('Test Links')).toBeTruthy();
    expect(storedHint()).toBeNull();
    // Opened as Home opens a round: one entry over Home, so Back goes there.
    expect(history.state).toMatchObject({ view: 'results', depth: 1 });
  });

  it('opens it once under StrictMode, which runs the effect that reads it twice', async () => {
    seed([round()]);
    hint({ view: 'results', roundId: 'r1' });
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );

    expect(await screen.findByRole('heading', { name: 'Results' })).toBeTruthy();
    expect(storedHint()).toBeNull();
    // One entry over Home, not two: Back goes Home.
    expect(history.state).toMatchObject({ view: 'results', depth: 1 });
    act(() => history.back());
    await waitFor(() => expect(home()).toBeTruthy());
  });

  it('opens the card for a round still being played', async () => {
    seed([round({ status: 'in_progress' })]);
    hint({ view: 'play', roundId: 'r1' });
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Finish' })).toBeTruthy();
  });

  it('opens Home when the round it names is not on this phone', async () => {
    seed([round()]);
    hint({ view: 'results', roundId: 'gone' });
    render(<App />);
    await new Promise((r) => setTimeout(r, 20));
    expect(home()).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Results' })).toBeNull();
    expect(storedHint()).toBeNull();
  });

  it('leaves the round for a link in the address bar, and drops the hint', async () => {
    seed([round()]);
    hint({ view: 'results', roundId: 'r1' });
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    render(<App />);

    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(screen.getByText('Someone Else’s Club')).toBeTruthy();
    expect(storedHint()).toBeNull();
  });

  it('leaves the round for a rules page’s ?game= link, with Home under New Round', async () => {
    seed([round()]);
    hint({ view: 'results', roundId: 'r1' });
    history.replaceState(null, '', '/?game=wolf');
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect(storedHint()).toBeNull();
    // Nothing opened beneath it: one entry over Home, not Results under New Round.
    expect(history.state).toMatchObject({ view: 'setup', depth: 1 });
    act(() => history.back());
    await waitFor(() => expect(home()).toBeTruthy());
  });
});

describe('the round written down for the reload', () => {
  it('is the round on the card', async () => {
    seed([round({ status: 'in_progress' })]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByText('Test Links'));
    await screen.findByRole('button', { name: 'Finish' });

    expect(reloadForNewBuild({ reload })).toBe(true);
    expect(JSON.parse(storedHint()!)).toEqual({ view: 'play', roundId: 'r1' });
  });

  it('is nothing for the sample round, which is never saved', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Try a sample round' }));
    expect(await screen.findByRole('heading', { name: 'Sample round' })).toBeTruthy();

    expect(reloadForNewBuild({ reload })).toBe(true);
    expect(storedHint()).toBeNull();
  });

  // A round sent by link and not kept is only in memory: a reload would lose
  // it, so there is none, and nothing written down.
  it('is no reload at all for a round sent by link and not kept', async () => {
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    render(<App />);
    expect(await screen.findByText('Sent to you')).toBeTruthy();

    expect(reloadForNewBuild({ reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(storedHint()).toBeNull();
  });

  it('is no reload when its share sheet’s file is gone either: the sheet says so, over the round', async () => {
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    const user = userEvent.setup();
    render(<App />);
    expect(await screen.findByText('Sent to you')).toBeTruthy();

    fail.shareSheet = true;
    await user.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('dialog', { name: 'Trunk was updated' })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(storedHint()).toBeNull();
    // Still the round sent, behind the sheet, and still not kept.
    expect(screen.getByText('Someone Else’s Club', { selector: ':not(dialog *)' })).toBeTruthy();
    expect(localStorage.getItem('press.rounds.v1')).toBeNull();
  });

  it('is nothing on Home', () => {
    seed([round()]);
    render(<App />);
    expect(reloadForNewBuild({ reload })).toBe(true);
    expect(storedHint()).toBeNull();
  });
});

describe('a round link whose decoder a newer build deleted', () => {
  it('reloads with the link still in the address bar, which the next load opens', async () => {
    const link = `#r=${await encodeRound(sent)}`;
    history.replaceState(null, '', `/${link}`);
    fail.shareLink = true;
    render(<App />);

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe(link);
    expect(screen.queryByRole('heading', { name: 'Trunk hit a snag' })).toBeNull();

    // The next load, on the new build: a new page, and the decoder is there.
    cleanup();
    forgetReloadForTests();
    fail.shareLink = false;
    render(<App />);
    expect(await screen.findByText('Sent to you')).toBeTruthy();
    expect(screen.getByText('Someone Else’s Club')).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  it('says it cannot open the link when this tab has just reloaded for it', async () => {
    sessionStorage.setItem('trunk.missingModuleReloadAt', String(Date.now() - 1000));
    history.replaceState(null, '', `/#r=${await encodeRound(sent)}`);
    fail.shareLink = true;
    render(<App />);

    expect(await screen.findByRole('heading', { name: 'Can’t open that link' })).toBeTruthy();
    expect(screen.getByText(UNLOADED)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    // Not left for a reload that is not coming.
    expect(window.location.hash).toBe('');
  });

  it('reloads nothing over New Round, and says to update first', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'Start New Round' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');

    fail.shareLink = true;
    const link = `#r=${await encodeRound(sent)}`;
    // Followed in this tab, as a browser does it: push, pop, hashchange.
    act(() => {
      window.history.pushState(null, '', `/${link}`);
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });

    expect(await screen.findByText(BUSY)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Go to Trunk' }));
    expect(await screen.findByRole('heading', { name: 'New Round' })).toBeTruthy();
    expect((screen.getByPlaceholderText('Player 1') as HTMLInputElement).value).toBe('Al');
  });
});
