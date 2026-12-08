// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Round } from '../types';
import { Results } from './Results';
import { homeScreenCardHeld, releaseHomeScreenCard } from '../homeScreenHold';

/**
 * The foot of the Results screen.
 *
 * It had grown to five controls, three of them identical ghost rows: two
 * picture buttons, a text fallback, the round's own link, and an edit that was
 * not sharing at all. What is pinned here is the shape that replaced it — one
 * way out of the screen, the rest grouped in a sheet — and the one behaviour
 * that had to survive losing its button: sharing as text.
 */

vi.mock('../shareCard', () => ({ renderShareCard: vi.fn() }));
vi.mock('../scorecardCard', () => ({ renderScorecardCard: vi.fn() }));
import { renderShareCard } from '../shareCard';

const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));

const round = (over: Partial<Round> = {}): Round => ({
  id: 'r1',
  course: 'Half Moon Bay',
  date: '2026-09-12',
  createdAt: 1,
  updatedAt: 2,
  players: [
    { id: 'p1', name: 'Al', handicap: 6 },
    { id: 'p2', name: 'Bo', handicap: 12 },
  ],
  holes: hs,
  games: ['skins'],
  options: {
    useNet: true,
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

const show = (over: Partial<Round> = {}) =>
  render(
    <Results round={round(over)} onChange={() => {}} onHome={() => {}} onBackToPlay={() => {}} />
  );

let written: string[] = [];

beforeEach(() => {
  written = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: (t: string) => { written.push(t); return Promise.resolve(); } },
  });
});
afterEach(cleanup);

describe('the foot of the screen', () => {
  it('offers one way to share, not five', () => {
    show();
    // The guard against this accreting again: anything new belongs in the
    // sheet, not in another row under the boards.
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View scorecard' })).toBeTruthy();
    for (const gone of ['Share as text instead', 'Send the round to a phone', 'Share results']) {
      expect(screen.queryByRole('button', { name: gone })).toBeNull();
    }
  });

  it('splits image sharing and sending the round itself into two clean tabs', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));

    const sheet = await screen.findByRole('dialog');
    // Tab 1 (Image & Text) has a 3-way format picker, one primary share button, and copy text.
    expect(within(sheet).getByRole('tab', { name: 'Image & Text' })).toBeTruthy();
    expect(within(sheet).getByRole('tab', { name: 'Send Round' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Scoreboard' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Receipt' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Scorecard' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Share Scoreboard' })).toBeTruthy();
    expect(within(sheet).getByRole('button', { name: 'Copy text summary' })).toBeTruthy();

    // Switching format updates the single primary CTA.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Scorecard' }));
    expect(within(sheet).getByRole('button', { name: 'Share Scorecard' })).toBeTruthy();

    // Tab 2 (Send Round) holds the QR code and offline round link.
    await userEvent.click(within(sheet).getByRole('tab', { name: 'Send Round' }));
    await waitFor(() =>
      expect(within(sheet).getByRole('button', { name: 'Send round link' })).toBeTruthy()
    );
  });

  it('still falls back to text when a picture cannot be built', async () => {
    // The button for this was dropped because the fallback already fires on
    // its own. That is only true while it actually does.
    vi.mocked(renderShareCard).mockRejectedValue(new Error('no canvas'));
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Share Scoreboard' }));

    await waitFor(() => expect(written).toHaveLength(1));
    expect(written[0]).toContain('Half Moon Bay');
    expect(written[0]).toContain('via Trunk · trunk.golf');
  });
});

describe('editing the numbers that decide the money', () => {
  it('sits with Edit stakes, where the money is', async () => {
    show();
    const settlement = document.querySelector('.settlement')!;
    const head = settlement.querySelector('.board-head')! as HTMLElement;
    expect(within(head).getByRole('button', { name: 'Edit handicaps' })).toBeTruthy();
    expect(within(head).getByRole('button', { name: 'Edit stakes' })).toBeTruthy();

    await userEvent.click(within(head).getByRole('button', { name: 'Edit handicaps' }));
    expect(await screen.findByRole('button', { name: 'Save handicaps' })).toBeTruthy();
  });

  it('is offered even when nobody has a handicap yet', async () => {
    // Which is exactly when you would want it: the way to put one in.
    show({ players: [{ id: 'p1', name: 'Al' }, { id: 'p2', name: 'Bo' }] });
    await userEvent.click(screen.getByRole('button', { name: 'Edit handicaps' }));
    expect(await screen.findByRole('button', { name: 'Save handicaps' })).toBeTruthy();
  });

  it('moves to the league board on a league night, which has no settlement', async () => {
    show({
      games: [],
      options: {
        ...round().options,
        stakes: {},
        league: {
          pointsPerMatch: 3,
          teams: [
            { name: 'The Hackers', aId: 'p1', bId: 'p2' },
            { name: 'Fore Play', aId: 'p1', bId: 'p2' },
          ],
        },
      },
    });
    expect(document.querySelector('.settlement')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Edit handicaps' }));
    expect(await screen.findByRole('button', { name: 'Save handicaps' })).toBeTruthy();
  });
});

describe('the order of the screen', () => {
  // Bo's 8 is a Snowman, so there is an award to place.
  const withAward = (): Partial<Round> => ({
    scores: { ...round().scores, 1: { p1: 4, p2: 8 } },
  });

  it('opens on the Settle tab directly under the hero and switches cleanly to Boards, Swing, and Awards', async () => {
    const { container } = show(withAward());
    const hero = container.querySelector('.winner-hero');
    const tabs = container.querySelector('.results-tabs');
    const settlement = container.querySelector('.settlement');
    expect(hero && tabs && settlement).toBeTruthy();
    // Tab bar sits straight under the hero, with a tabpanel holding settlement active by default.
    expect(hero!.nextElementSibling).toBe(tabs);
    const panel = tabs!.nextElementSibling;
    expect(panel?.getAttribute('role')).toBe('tabpanel');
    expect(panel?.contains(settlement)).toBe(true);
    expect(container.querySelector('.boards')).toBeNull();
    expect(container.querySelector('.awards')).toBeNull();

    await userEvent.click(screen.getByRole('tab', { name: 'Boards' }));
    expect(container.querySelector('.boards')).toBeTruthy();
    expect(container.querySelector('.settlement')).toBeNull();

    await userEvent.click(screen.getByRole('tab', { name: 'Swing' }));
    expect(container.querySelector('.swing-chart')).toBeTruthy();

    await userEvent.click(screen.getByRole('tab', { name: /Awards/ }));
    expect(container.querySelector('.awards')).toBeTruthy();
  });

  it('opens on Boards with StakesEditor collapsed behind Add stakes when nothing is at stake', async () => {
    const user = userEvent.setup();
    const { container } = show({ ...withAward(), options: { ...round().options, stakes: {} } });
    expect(screen.getByRole('tab', { name: 'Boards' }).getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('.boards')).toBeTruthy();
    expect(container.querySelector('.settlement')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Swing' })).toBeNull();
    expect(screen.getByRole('tab', { name: /Awards/ })).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Settle' }));
    const settlement = container.querySelector('.settlement');
    expect(settlement?.textContent).toContain('Set a stake');
    expect(container.querySelector('.stakes-editor')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add stakes' }));
    expect(container.querySelector('.stakes-editor')).toBeTruthy();
  });

  it('supports ArrowRight/ArrowLeft keyboard navigation between tabs', async () => {
    const user = userEvent.setup();
    show(withAward());
    const settleTab = screen.getByRole('tab', { name: 'Settle' });
    const boardsTab = screen.getByRole('tab', { name: 'Boards' });
    expect(settleTab.getAttribute('tabindex')).toBe('0');
    expect(boardsTab.getAttribute('tabindex')).toBe('-1');
    settleTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(document.activeElement).toBe(boardsTab);
    expect(boardsTab.getAttribute('aria-selected')).toBe('true');
    await user.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(settleTab);
    expect(settleTab.getAttribute('aria-selected')).toBe('true');
  });

  it('uses Points tab label and hides payment settlement actions for points rounds', () => {
    const { container } = show({
      options: { ...round().options, stakeMode: 'points', stakes: { skins: 2 } },
    });
    expect(screen.getByRole('tab', { name: 'Points' })).toBeTruthy();
    expect(container.querySelector('.settlement .payments')).toBeNull();
    expect(screen.queryByRole('button', { name: /Mark (paid|settled)/i })).toBeNull();
  });

  it('points a trip round to the trip’s settle-up, but not a points round, which is not in it', () => {
    const trip = { id: 't1', name: 'Myrtle' };
    const link = (over: Partial<Round>) => {
      render(
        <Results round={round({ trip, ...over })} onChange={() => {}} onHome={() => {}} onBackToPlay={() => {}} onTrip={() => {}} />
      );
      const text = document.querySelector('.trip-link')?.textContent;
      cleanup();
      return text;
    };
    expect(link({})).toBe('Part of Myrtle — settle up across the trip›');
    expect(link({ options: { ...round().options, stakeMode: 'points' } })).toBe('Part of Myrtle›');
  });
});

/**
 * The backup card. It used to open the screen on every finished round, old
 * ones included, above the result people came to read. Now it is asked once,
 * on the round just finished, after who pays whom.
 */
describe('the backup card', () => {
  const follows = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  // The card asks about rounds on this device, so the round has to be kept.
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('press.rounds.v1', JSON.stringify([round()]));
  });
  afterEach(() => localStorage.clear());

  const showFinished = (props: { justFinished?: boolean; unkept?: boolean }, over: Partial<Round> = {}) =>
    render(
      <Results
        round={round(over)}
        onChange={() => {}}
        onHome={() => {}}
        onBackToPlay={() => {}}
        {...props}
      />
    );

  it('is not shown on a round opened from the history', () => {
    const { container } = showFinished({});
    expect(container.querySelector('.keep-rounds')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save a backup' })).toBeNull();
  });

  it('follows the settle-up on the round just finished', () => {
    // Bo's 8 is a Snowman, so there is an award to place.
    const { container } = showFinished(
      { justFinished: true },
      { scores: { ...round().scores, 1: { p1: 4, p2: 8 } } }
    );
    const card = container.querySelector('.keep-rounds');
    const settlement = container.querySelector('.settlement');
    const tabs = container.querySelector('.results-tabs');
    expect(card && settlement && tabs).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save a backup' })).toBeTruthy();
    expect(follows(settlement!, card!)).toBe(true);
    // Nothing above the result.
    expect(container.querySelector('.results-meta')!.previousElementSibling).toBe(
      container.querySelector('header.bar')
    );
    expect(container.querySelector('.winner-hero')!.nextElementSibling).toBe(tabs);
    const panel = tabs!.nextElementSibling;
    expect(panel?.getAttribute('role')).toBe('tabpanel');
    expect(panel?.contains(settlement)).toBe(true);
  });

  it('once answered, holds the Home Screen card back for the session', async () => {
    releaseHomeScreenCard();
    showFinished({ justFinished: true });
    expect(homeScreenCardHeld()).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(homeScreenCardHeld()).toBe(true);
    releaseHomeScreenCard();
  });

  it('is not shown on a round that is not kept on this device', () => {
    const { container } = showFinished({ justFinished: true, unkept: true });
    expect(container.querySelector('.keep-rounds')).toBeNull();
  });

  it('comes after the boards on a league night, before Share', () => {
    const { container } = showFinished(
      { justFinished: true },
      {
        games: [],
        options: {
          ...round().options,
          stakes: {},
          league: {
            pointsPerMatch: 3,
            teams: [
              { name: 'The Hackers', aId: 'p1', bId: 'p2' },
              { name: 'Fore Play', aId: 'p1', bId: 'p2' },
            ],
          },
        },
      }
    );
    const card = container.querySelector('.keep-rounds');
    const boards = container.querySelector('.boards');
    const share = container.querySelector('.share-open');
    expect(card && boards && share).toBeTruthy();
    expect(follows(boards!, card!)).toBe(true);
    expect(follows(card!, share!)).toBe(true);
  });
});

describe('Settlement per-game breakdown', () => {
  it('toggles a per-game breakdown inside Settlement when stakes are active', async () => {
    const user = userEvent.setup();
    const r = round();
    render(
      <Results
        round={r}
        onChange={() => {}}
        onHome={() => {}}
        onBackToPlay={() => {}}
      />
    );
    const btn = screen.getByRole('button', { name: /By game/i });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    await user.click(btn);
    expect(screen.getByRole('button', { name: /Hide breakdown/i }).getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('.settlement-breakdown .pergame-list')).toBeTruthy();
  });
});
