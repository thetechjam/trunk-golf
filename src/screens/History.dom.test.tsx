// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Round } from '../types';
import { History } from './History';
import { refuseStorageKey } from '../testQuota';

/**
 * Finding one round among many, and clearing some out.
 *
 * The searching and grouping are tested without a DOM in `history.test.ts`.
 * What is here is the part that only exists on screen: that nothing is deleted
 * without being asked for twice, that select mode and per-card delete do not
 * both arm at once, and that an empty list says which filter emptied it.
 */

const YEAR = new Date().getFullYear();

const round = (over: Partial<Round>): Round => ({
  id: 'r',
  course: 'Torrey Pines South',
  date: `${YEAR}-09-11`,
  createdAt: 1,
  updatedAt: 1,
  players: [{ id: 'p1', name: 'Alex' }],
  holes: Array.from({ length: 18 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 })),
  games: ['skins'],
  options: {
    useNet: false,
    stablefordMode: 'standard',
    loneWolfMultiplier: 2,
    blindWolfMultiplier: 3,
    stakes: {},
  },
  scores: {},
  wolf: {},
  status: 'finished',
  ...over,
});

const ROUNDS: Round[] = [
  round({ id: 'a', course: 'Torrey Pines South', date: `${YEAR}-09-11`, updatedAt: 5 }),
  round({
    id: 'b',
    course: 'Pebble Beach',
    date: `${YEAR}-09-02`,
    updatedAt: 4,
    status: 'in_progress',
    players: [{ id: 'p1', name: 'Casey' }],
  }),
  round({ id: 'c', course: 'Muirfield', date: `${YEAR}-08-20`, updatedAt: 3 }),
];

const stored = (): Round[] => JSON.parse(localStorage.getItem('press.rounds.v1') ?? '[]');
const titles = () => [...document.querySelectorAll('.round-title')].map((t) => t.textContent);

const show = (rounds: Round[] = ROUNDS) => {
  localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
  return render(<History onBack={() => {}} onResume={() => {}} onViewResults={() => {}} />);
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('finding a round', () => {
  it('lists them under the month they were played', () => {
    show();
    expect([...document.querySelectorAll('.history-group h2')].map((h) => h.textContent)).toEqual([
      'September',
      'August',
    ]);
    expect(titles()).toEqual(['Torrey Pines South', 'Pebble Beach', 'Muirfield']);
  });

  it('narrows as you type, and says how much of the list is left', async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByText('3 rounds')).toBeTruthy();

    await user.type(screen.getByLabelText('Search rounds'), 'casey');
    expect(titles()).toEqual(['Pebble Beach']);
    // The count is the answer to "did the filter work"; the list only answers
    // it by being counted.
    expect(screen.getByText('1 of 3 rounds')).toBeTruthy();
  });

  it('separates what you can still play from what is done', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Unfinished' }));
    expect(titles()).toEqual(['Pebble Beach']);
    await user.click(screen.getByRole('button', { name: 'Finished' }));
    expect(titles()).toEqual(['Torrey Pines South', 'Muirfield']);
  });

  it('names the filter that emptied the list, not just the emptiness', async () => {
    // "No rounds" in front of somebody who has played forty is a bug report
    // waiting to happen.
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText('Search rounds'), 'zzz');
    expect(screen.getByText('No rounds match “zzz”.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Unfinished' }));
    expect(screen.getByText('No unfinished rounds match “zzz”.')).toBeTruthy();
  });

  it('puts the whole list back when the search is cleared', async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText('Search rounds'), 'pebble');
    await user.click(screen.getByLabelText('Clear search'));
    expect(titles()).toHaveLength(3);
  });
});

describe('clearing rounds out', () => {
  it('deletes nothing until the number has been read twice', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getAllByRole('button', { name: /Torrey Pines South/ })[0]);
    await user.click(screen.getAllByRole('button', { name: /Muirfield/ })[0]);

    // First tap arms, and names what is about to go.
    await user.click(screen.getByRole('button', { name: 'Delete 2 rounds' }));
    expect(stored()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Delete 2 rounds for good' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete 2 rounds for good' }));
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(stored()[0].id).toBe('b');
  });

  it('can be backed out of after arming', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getAllByRole('button', { name: /Pebble Beach/ })[0]);
    await user.click(screen.getByRole('button', { name: 'Delete 1 round' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(stored()).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Delete 1 round' })).toBeTruthy();
  });

  it('will not delete nothing', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('selects only what the filter is showing', async () => {
    // "Select all" under a search that shows two of forty must not arm the
    // other thirty-eight.
    const user = userEvent.setup();
    show();
    await user.type(screen.getByLabelText('Search rounds'), 'torrey');
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Delete 1 round' })).toBeTruthy();
  });

  it('lets go of ticks a search hides, so Delete takes only what is shown', async () => {
    // Ticked three, searched down to one: the other two must not go with it.
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Delete 3 rounds' })).toBeTruthy();

    await user.type(screen.getByLabelText('Search rounds'), 'muirfield');
    expect(screen.getByRole('button', { name: 'Delete 1 round' })).toBeTruthy();
    // And clearing the search does not bring the hidden ones back armed.
    await user.click(screen.getByLabelText('Clear search'));
    expect(screen.getByRole('button', { name: 'Delete 1 round' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Delete 1 round' }));
    await user.click(screen.getByRole('button', { name: 'Delete 1 round for good' }));
    await waitFor(() => expect(stored()).toHaveLength(2));
    expect(stored().map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('lets go of ticks a filter hides, and asks again if it was armed', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Delete 3 rounds' }));
    expect(screen.getByRole('button', { name: 'Delete 3 rounds for good' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Finished' }));
    // The number read on the second tap changed, so the second tap is gone.
    expect(screen.queryByRole('button', { name: /for good/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete 2 rounds' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete 2 rounds' }));
    await user.click(screen.getByRole('button', { name: 'Delete 2 rounds for good' }));
    await waitFor(() => expect(stored()).toHaveLength(1));
    expect(stored()[0].id).toBe('b');
  });

  it('stands the per-card delete down while selecting', async () => {
    // Arming one row's delete with others ticked is two destructive gestures
    // competing for the same tap.
    const user = userEvent.setup();
    show();
    expect(screen.getAllByRole('button', { name: /^Delete round/ }).length).toBe(3);
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryAllByRole('button', { name: /^Delete round/ })).toEqual([]);
  });

  it('forgets the selection on the way out', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getAllByRole('button', { name: /Pebble Beach/ })[0]);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Select' }));

    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('still deletes one at a time when not selecting', async () => {
    const user = userEvent.setup();
    show();
    const card = screen.getAllByRole('button', { name: /^Delete round/ })[0];
    await user.click(card);
    await user.click(screen.getByRole('button', { name: /Tap again to delete/ }));
    await waitFor(() => expect(stored()).toHaveLength(2));
  });
});

describe('an empty device', () => {
  it('says so without offering tools for a list that is not there', () => {
    show([]);
    expect(screen.getByText('No rounds yet.')).toBeTruthy();
    expect(screen.queryByLabelText('Search rounds')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
  });
});

describe('opening one', () => {
  it('resumes a round still being played and reviews a finished one', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    localStorage.setItem('press.rounds.v1', JSON.stringify(ROUNDS));
    render(
      <History
        onBack={() => {}}
        onResume={(r) => opened.push(`resume:${r.id}`)}
        onViewResults={(r) => opened.push(`results:${r.id}`)}
      />
    );
    await user.click(screen.getAllByRole('button', { name: /Pebble Beach/ })[0]);
    await user.click(screen.getAllByRole('button', { name: /Muirfield/ })[0]);
    expect(opened).toEqual(['resume:b', 'results:c']);
  });
});

describe('league nights', () => {
  const night = round({
    id: 'L',
    course: 'Thursday Night League',
    date: `${YEAR}-09-10`,
    updatedAt: 6,
    games: [],
    players: [
      { id: 'p1', name: 'Alex' },
      { id: 'p2', name: 'Sam' },
      { id: 'p3', name: 'Jordan' },
      { id: 'p4', name: 'Casey' },
    ],
    options: {
      ...ROUNDS[0].options,
      league: {
        teams: [
          { aId: 'p1', bId: 'p2' },
          { aId: 'p3', bId: 'p4' },
        ],
        pointsPerMatch: 1,
      },
    },
  });

  it('flags a league night on its card, and only that card', () => {
    show([...ROUNDS, night]);
    const flagged = [...document.querySelectorAll('.round-card.league')];
    expect(flagged).toHaveLength(1);
    expect(flagged[0].textContent).toContain('League night');
    expect(flagged[0].textContent).toContain('Thursday Night League');
  });

  it('offers League / Regular only when there are both', () => {
    show(ROUNDS);
    expect(screen.queryByRole('group', { name: 'Kind of round' })).toBeNull();
    cleanup();
    show([...ROUNDS, night]);
    expect(screen.getByRole('group', { name: 'Kind of round' })).toBeTruthy();
  });

  it('narrows the list to league nights, and back out to the rest', async () => {
    const user = userEvent.setup();
    show([...ROUNDS, night]);
    await user.click(screen.getByRole('button', { name: 'League' }));
    expect(titles()).toEqual(['Thursday Night League']);
    await user.click(screen.getByRole('button', { name: 'Regular' }));
    expect(titles()).not.toContain('Thursday Night League');
    expect(titles()).toHaveLength(3);
  });

  it('labels the unfiltered kind option All types for both 2 and 3 round kinds', () => {
    const scramble = round({
      id: 'S',
      course: 'Scramble Day',
      options: {
        ...ROUNDS[0].options,
        scramble: { teams: [{ id: 't1', members: ['Alex', 'Sam'] }] },
      },
    });
    show([...ROUNDS, night]);
    let group = screen.getByRole('group', { name: 'Kind of round' });
    expect(within(group).getByRole('button', { name: 'All types' })).toBeTruthy();
    cleanup();
    show([...ROUNDS, night, scramble]);
    group = screen.getByRole('group', { name: 'Kind of round' });
    expect(within(group).getByRole('button', { name: 'All types' })).toBeTruthy();
  });
});

describe('a delete the phone refuses', () => {
  it('says so instead of throwing, and keeps the round', async () => {
    const user = userEvent.setup();
    show();
    const restore = refuseStorageKey('press.rounds.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Select' }));
      await user.click(screen.getAllByRole('button', { name: /Torrey Pines South/ })[0]);
      await user.click(screen.getAllByRole('button', { name: /Muirfield/ })[0]);
      await user.click(screen.getByRole('button', { name: 'Delete 2 rounds' }));
      await user.click(screen.getByRole('button', { name: 'Delete 2 rounds for good' }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved.*Those rounds were not deleted/);
    } finally {
      restore();
    }
    // One write for all of them: none went.
    expect(stored()).toHaveLength(3);
    expect(titles()).toHaveLength(3);
  });

  it('keeps the singular when only one round was picked', async () => {
    const user = userEvent.setup();
    show();
    const restore = refuseStorageKey('press.rounds.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Select' }));
      await user.click(screen.getAllByRole('button', { name: /Muirfield/ })[0]);
      await user.click(screen.getByRole('button', { name: 'Delete 1 round' }));
      await user.click(screen.getByRole('button', { name: 'Delete 1 round for good' }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved.*That round was not deleted/);
    } finally {
      restore();
    }
    expect(stored()).toHaveLength(3);
  });
});

describe('paid badges and past trips in History', () => {
  it('shows unpaid and All paid tags on finished money rounds and opens past trips', async () => {
    const user = userEvent.setup();
    const openedTrips: string[] = [];
    const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    const scores = Object.fromEntries(hs.map((h) => [h.number, { p1: 3, p2: 5 }]));
    const moneyRound = round({
      id: 'm1',
      course: 'Cypress Point',
      date: `${YEAR}-09-10`,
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
      scores,
      status: 'finished',
    });
    const paidRound = { ...moneyRound, id: 'm2', course: 'Bandon', paid: ['bo>al:4500'] };
    const oldTripRound = {
      ...moneyRound,
      id: 't-old',
      course: 'Caledonia',
      date: `${YEAR}-02-01`,
      trip: { id: 'trip-old', name: "Winter '26" },
    };

    localStorage.setItem('press.rounds.v1', JSON.stringify([moneyRound, paidRound, oldTripRound]));
    render(
      <History
        onBack={() => {}}
        onResume={() => {}}
        onViewResults={() => {}}
        onTrip={(id) => openedTrips.push(id)}
      />
    );

    expect(screen.getAllByText('1 unpaid').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('All paid')).toBeTruthy();

    const tripsSection = screen.getByRole('region', { name: 'Trips' });
    await user.click(within(tripsSection).getByRole('button', { name: /Winter '26/ }));
    expect(openedTrips).toEqual(['trip-old']);
  });

  it('tags neither a points round nor a trip of points rounds, since nobody pays', () => {
    const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    const scores = Object.fromEntries(hs.map((h) => [h.number, { p1: 3, p2: 5 }]));
    const pointsRound = round({
      id: 'pt1',
      course: 'Cypress Point',
      date: `${YEAR}-09-10`,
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
        stakeMode: 'points',
      },
      scores,
      status: 'finished',
    });
    const tripRound = {
      ...pointsRound,
      id: 'pt2',
      course: 'Caledonia',
      date: `${YEAR}-02-01`,
      trip: { id: 'trip-pts', name: 'Points weekend' },
    };

    localStorage.setItem('press.rounds.v1', JSON.stringify([pointsRound, tripRound]));
    const { container } = render(
      <History onBack={() => {}} onResume={() => {}} onViewResults={() => {}} onTrip={() => {}} />
    );

    expect(screen.getByRole('region', { name: 'Trips' }).textContent).toContain('Points weekend');
    expect(container.querySelector('.tag.paid, .tag.unpaid')).toBeNull();
  });

  it('tags a trip by its cash payments only, never counting drinks as money', () => {
    const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    const scores = Object.fromEntries(hs.map((h) => [h.number, { p1: 3, p2: 5 }]));
    const on = (
      id: string,
      trip: { id: string; name: string; paid?: string[] },
      stakeMode?: 'cash' | 'drinks' | 'points'
    ) =>
      round({
        id,
        course: `Course ${id}`,
        date: `${YEAR}-09-10`,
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
          ...(stakeMode ? { stakeMode } : {}),
        },
        scores,
        trip,
      });
    // The mixed trip's $45 is marked paid; its 45 drinks are not settled.
    const mixed = { id: 'tm', name: 'Mixed', paid: ['bo>al:4500'] };
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        on('c1', { id: 'tc', name: 'Cash only' }),
        on('d1', { id: 'td', name: 'Drinks only' }, 'drinks'),
        on('m1', mixed, 'cash'),
        on('m2', mixed, 'drinks'),
        on('p1', { id: 'tp', name: 'Points only' }, 'points'),
      ])
    );
    render(<History onBack={() => {}} onResume={() => {}} onViewResults={() => {}} onTrip={() => {}} />);
    const trips = screen.getByRole('region', { name: 'Trips' });
    const tag = (name: string) =>
      within(trips).getByRole('button', { name: new RegExp(name) }).querySelector('.tag')?.textContent ?? null;
    expect(tag('Cash only')).toBe('1 unpaid');
    expect(tag('Drinks only')).toBeNull();
    expect(tag('Mixed')).toBe('All paid');
    expect(tag('Points only')).toBeNull();
    expect(trips.textContent).not.toContain('$');
  });

  it('keeps a trip’s unpaid tag while only a points round on it is still being played', () => {
    const hs = Array.from({ length: 9 }, (_, i) => ({ number: i + 1, par: 4, strokeIndex: i + 1 }));
    const scores = Object.fromEntries(hs.map((h) => [h.number, { p1: 3, p2: 5 }]));
    const trip = { id: 'tw', name: 'Weekend' };
    const base = (id: string, over: Partial<Round>) =>
      round({
        id,
        course: `Course ${id}`,
        date: `${YEAR}-09-10`,
        players: [
          { id: 'p1', name: 'Al' },
          { id: 'p2', name: 'Bo' },
        ],
        holes: hs,
        scores,
        trip,
        ...over,
        options: {
          useNet: false,
          stablefordMode: 'standard',
          loneWolfMultiplier: 2,
          blindWolfMultiplier: 3,
          stakes: { skins: 5 },
          ...over.options,
        },
      });
    localStorage.setItem(
      'press.rounds.v1',
      JSON.stringify([
        base('w1', {}),
        base('w2', {
          status: 'in_progress',
          options: { ...round({}).options, stakes: { skins: 5 }, stakeMode: 'points' },
        }),
      ])
    );
    render(<History onBack={() => {}} onResume={() => {}} onViewResults={() => {}} onTrip={() => {}} />);
    const trips = screen.getByRole('region', { name: 'Trips' });
    expect(trips.querySelector('.tag.unpaid')?.textContent).toBe('1 unpaid');
  });
});
