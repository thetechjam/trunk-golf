// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { todayIso } from '../roundDate';
import { render, screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Round } from '../types';
import { TripScreen, tripDates } from './TripScreen';
import { Home } from './Home';
import { Setup } from './Setup';
import { listRounds } from '../storage';
import { refuseStorageKey } from '../testQuota';
import { setBackend, snapshotBackend } from '../kv';
import { makeRound, player, holes, scoresFrom } from '../games/testFixtures';

/**
 * Trip mode on screen. The adding up is tested in `trips.test.ts`; here is
 * what a screen adds: one set of payments for the whole trip, rounds put on
 * and taken off it, a rename that reaches every round, and the ways in from
 * Home and New Round.
 */

const TRIP = { id: 't1', name: "Myrtle '27" };
// Local, as the app dates a round (roundDate.ts): the UTC date is already
// tomorrow every evening in the Americas, and `activeTrip` counts local days.
const today = todayIso();

/** $5 skins; whoever alone has the lowest card takes all nine skins. */
function round(id: string, cards: Record<string, number>, over: Partial<Round> = {}): Round {
  const hs = holes(9);
  const ps = Object.keys(cards).map((name, i) => player(`${id}-${i}`, name));
  const per: Record<string, number[]> = {};
  ps.forEach((p) => (per[p.id] = Array(9).fill(cards[p.name])));
  const r = makeRound({
    players: ps,
    holes: hs,
    games: ['skins'],
    options: { stakes: { skins: 5 } },
    scores: scoresFrom(hs, per),
    status: 'finished',
  });
  return { ...r, id, date: today, updatedAt: Date.now(), course: `Course ${id}`, trip: TRIP, ...over };
}

const store = (rounds: Round[]) => localStorage.setItem('press.rounds.v1', JSON.stringify(rounds));
const show = (onOpenRound: (r: Round) => void = () => {}) =>
  render(<TripScreen tripId="t1" onBack={() => {}} onOpenRound={onOpenRound} />);

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Trip screen', () => {
  it('settles the whole trip with one set of payments', () => {
    store([
      round('a', { Al: 3, Bo: 5, Cy: 5 }), // Al +90, Bo −45, Cy −45
      round('b', { Al: 5, Bo: 3, Cy: 5 }), // Bo +90, Al −45, Cy −45
    ]);
    show();
    const payments = [...document.querySelectorAll('.payment')].map((p) => p.textContent);
    expect(payments).toEqual(['Cy pays Al$45', 'Cy pays Bo$45']);
    expect(document.querySelector('.trip-meta')?.textContent).toMatch(/^2 rounds/);
  });

  it('opens a player’s total out into the rounds behind it', async () => {
    const user = userEvent.setup();
    store([
      round('a', { Al: 3, Bo: 5, Cy: 5 }), // Al +90
      round('b', { Al: 5, Bo: 3, Cy: 5 }), // Al −45
    ]);
    show();
    expect(document.querySelector('.net-breakdown')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Al/ }));
    const lines = [...document.querySelectorAll('.net-breakdown li')].map((li) => li.textContent);
    expect(lines).toHaveLength(2);
    expect(lines.join(' ')).toContain('Course a');
    expect(lines.join(' ')).toContain('$90');
    expect(lines.join(' ')).toContain('−$45');
  });

  it('renames the trip on every round', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('Trip name');
    // Rename is in the pinned header and the form opens at the top of the
    // screen, which may be far above the fold: the field takes focus.
    expect(document.activeElement).toBe(input);
    await user.clear(input);
    await user.type(input, 'Myrtle Beach');
    await user.click(screen.getByRole('button', { name: 'Save name' }));
    expect(listRounds().map((r) => r.trip?.name)).toEqual(['Myrtle Beach', 'Myrtle Beach']);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Myrtle Beach');
  });

  it('says so when a rename cannot be stored, and keeps the old name', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByLabelText('Trip name');
    await user.clear(input);
    await user.type(input, 'Myrtle Beach');
    const restore = refuseStorageKey('press.rounds.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Save name' }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved/);
    } finally {
      restore();
    }
    expect(listRounds().map((r) => r.trip?.name)).toEqual([TRIP.name, TRIP.name]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(TRIP.name);
    // The form is still there with what they typed, to try again.
    expect((screen.getByLabelText('Trip name') as HTMLInputElement).value).toBe('Myrtle Beach');
  });

  it('says so when a round cannot be put on the trip', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 }, { trip: undefined })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Add or remove' }));
    const restore = refuseStorageKey('press.rounds.v1');
    try {
      await user.click(screen.getByRole('button', { name: /Course b/ }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved/);
    } finally {
      restore();
    }
    expect(listRounds().find((r) => r.id === 'b')?.trip).toBeUndefined();
    // A later write that lands clears it.
    await user.click(screen.getByRole('button', { name: /Course b/ }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('puts a nearby round on the trip and takes it off again', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 }, { trip: undefined })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Add or remove' }));
    const b = screen.getByRole('button', { name: /Course b/ });
    expect(b.getAttribute('aria-pressed')).toBe('false');
    await user.click(b);
    expect(listRounds().find((r) => r.id === 'b')?.trip).toEqual(TRIP);
    await user.click(screen.getByRole('button', { name: /Course b/ }));
    expect(listRounds().find((r) => r.id === 'b')?.trip).toBeUndefined();
  });

  it('will not take the last round off a trip', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Add or remove' }));
    expect((screen.getByRole('button', { name: /Course a/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens a round from the list', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    store([round('a', { Al: 3, Bo: 5 })]);
    show((r) => opened.push(r.id));
    const list = document.querySelector('.trip-rounds') as HTMLElement;
    await user.click(within(list).getByRole('button', { name: /Course a/ }));
    expect(opened).toEqual(['a']);
  });

  it('starts a next round pre-attached to this trip', async () => {
    const user = userEvent.setup();
    const starts: { tripId: string; roundId: string }[] = [];
    store([round('a', { Al: 3, Bo: 5 })]);
    render(
      <TripScreen
        tripId="t1"
        onBack={() => {}}
        onOpenRound={() => {}}
        onStartRound={(t, r) => starts.push({ tripId: t.id, roundId: r.id })}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Start next round' }));
    expect(starts).toEqual([{ tripId: 't1', roundId: 'a' }]);
  });

  it('writes the trip’s dates as one short range', () => {
    const now = new Date(2027, 5, 1);
    expect(tripDates('2027-04-01', '2027-04-03', now)).toMatch(/^Apr 1–3$/);
    expect(tripDates('2027-04-30', '2027-05-02', now)).toMatch(/^Apr 30 – May 2$/);
    expect(tripDates('2026-04-01', '2026-04-01', now)).toMatch(/^Apr 1, 2026$/);
  });
});

describe('points rounds on a trip', () => {
  const points = (id: string, cards: Record<string, number>, over: Partial<Round> = {}) => {
    const r = round(id, cards, over);
    return { ...r, options: { ...r.options, stakeMode: 'points' as const } };
  };

  it('settles only the money rounds, leaving the points round out', () => {
    store([
      round('a', { Al: 3, Bo: 5, Cy: 5 }), // Al +90, Bo −45, Cy −45
      points('b', { Al: 5, Bo: 3, Cy: 5 }), // would be Bo +90 as dollars
    ]);
    show();
    const payments = [...document.querySelectorAll('.payment')].map((p) => p.textContent);
    expect(payments).toEqual(['Bo pays Al$45', 'Cy pays Al$45']);
    expect(document.querySelector('.trip-meta')?.textContent).toMatch(/^2 rounds/);
  });

  it('counts a staked points round as not for money, rather than as having no stakes', () => {
    store([round('a', { Al: 3, Bo: 5 }), points('b', { Al: 5, Bo: 3 })]);
    show();
    // Both rounds had stakes; one of them was for money.
    expect(document.querySelector('.trip-settle .board-status')?.textContent).toBe('1 of 2 for money');
  });

  it('counts a drinks round as not for money either', () => {
    const r = round('b', { Al: 5, Bo: 3 });
    store([round('a', { Al: 3, Bo: 5 }), { ...r, options: { ...r.options, stakeMode: 'drinks' } }]);
    show();
    expect(document.querySelector('.trip-settle .board-status')?.textContent).toBe('1 of 2 for money');
  });

  it('has nothing to settle on a trip of only points rounds, and says why', () => {
    store([points('a', { Al: 3, Bo: 5 }), points('b', { Al: 5, Bo: 3 }, { status: 'in_progress' })]);
    show();
    expect(document.querySelector('.payment')).toBeNull();
    expect(document.querySelector('.net-list')).toBeNull();
    expect(document.querySelector('.trip-share')).toBeNull();
    expect(document.querySelector('.trip-settle .board-note')?.textContent).toContain(
      'rounds played for points are a tally'
    );
    expect(document.querySelector('.trip-settle')?.textContent).not.toContain('$');
    expect(document.querySelector('.trip-meta')?.textContent).toContain('1 still in play');
  });
});

describe('drinks rounds on a trip', () => {
  const drinks = (id: string, cards: Record<string, number>, over: Partial<Round> = {}) => {
    const r = round(id, cards, over);
    // A drink a skin, so Al alone low on nine holes is owed nine drinks.
    return { ...r, options: { ...r.options, stakes: { skins: 1 }, stakeMode: 'drinks' as const } };
  };
  const rows = (root: ParentNode) =>
    [...root.querySelectorAll('.payment')].map((p) => p.textContent);

  it('shows dollars from cash rounds and drinks in a block of their own (mixed trip)', () => {
    store([round('a', { Al: 3, Bo: 5 }), drinks('b', { Al: 3, Bo: 5 })]);
    show();
    const money = document.querySelector('.trip-settle')!;
    const owed = document.querySelector('.trip-drinks')!;
    // $45 from the cash round alone, not $54.
    expect(rows(money)).toEqual(['Bo pays Al$45']);
    expect(money.textContent).not.toContain('drink');
    expect(within(money as HTMLElement).getByRole('radio', { name: 'Venmo' })).toBeTruthy();
    expect(rows(owed)).toEqual(['Bo owes Al9 drinks']);
    expect(owed.textContent).not.toContain('$');
    expect(owed.textContent).toContain('1 round for drinks');
    // No payment apps or bar tab for drinks.
    expect(within(owed as HTMLElement).queryByRole('radio', { name: 'Venmo' })).toBeNull();
    expect(within(owed as HTMLElement).queryByText('Bar Tab')).toBeNull();
    expect(owed.querySelector('a.pay-cta')).toBeNull();
    expect(within(owed as HTMLElement).getByRole('heading', { name: /Drinks owed/ })).toBeTruthy();
  });

  it('marks a drinks debt settled on the trip, as a drinks round marks it', async () => {
    store([round('a', { Al: 3, Bo: 5 }), drinks('b', { Al: 3, Bo: 5 })]);
    show();
    const owed = document.querySelector('.trip-drinks') as HTMLElement;
    await userEvent.click(within(owed).getByRole('button', { name: 'Mark Bo owes Al 9 drinks as settled' }));
    expect(within(owed).getByText('Settled')).toBeTruthy();
    // The money is still to pay.
    const money = document.querySelector('.trip-settle') as HTMLElement;
    expect(within(money).queryByText('Paid')).toBeNull();
    expect(listRounds().every((r) => r.trip?.paid?.length === 1)).toBe(true);
  });

  describe('"Bo pays Al $2" beside "Bo owes Al 2 drinks"', () => {
    // Two holes, Al alone low on both: $1 a skin and a drink a skin.
    const pair = (paid?: string[]) => {
      const two = (id: string, mode: 'cash' | 'drinks') => {
        const r = round(id, { Al: 3, Bo: 5 });
        const hs = r.holes.slice(0, 2);
        return {
          ...r,
          holes: hs,
          scores: Object.fromEntries(hs.map((h) => [h.number, r.scores[h.number]])),
          options: { ...r.options, stakes: { skins: 1 }, stakeMode: mode },
          ...(paid ? { trip: { ...TRIP, paid } } : {}),
        };
      };
      return [two('a', 'cash'), two('b', 'drinks')];
    };
    const money = () => document.querySelector('.trip-settle') as HTMLElement;
    const owed = () => document.querySelector('.trip-drinks') as HTMLElement;
    const savedPaid = () => listRounds().map((r) => r.trip?.paid);

    it('ticks one without the other, either way round, keeping keys it does not know', async () => {
      // An older copy's list: a plain cash key for a payment no longer on the
      // trip, which this screen must carry along untouched.
      store(pair(['zz>yy:100']));
      show();
      expect(rows(money())).toEqual(['Bo pays Al$2']);
      expect(rows(owed())).toEqual(['Bo owes Al2 drinks']);

      await userEvent.click(within(owed()).getByRole('button', { name: 'Mark Bo owes Al 2 drinks as settled' }));
      expect(within(owed()).getByText('Settled')).toBeTruthy();
      expect(within(money()).queryByText('Paid')).toBeNull();
      expect(within(money()).getByRole('button', { name: 'Mark Bo pays Al $2 as paid' })).toBeTruthy();
      for (const p of savedPaid()) expect(p).toEqual(['zz>yy:100', 'drinks|bo>al:200']);

      await userEvent.click(within(money()).getByRole('button', { name: 'Mark Bo pays Al $2 as paid' }));
      for (const p of savedPaid()) expect(p).toEqual(['zz>yy:100', 'drinks|bo>al:200', 'bo>al:200']);

      await userEvent.click(within(owed()).getByRole('button', { name: /Bo owes Al 2 drinks — settled/ }));
      expect(within(owed()).queryByText('Settled')).toBeNull();
      expect(within(money()).getByText('Paid')).toBeTruthy();
      for (const p of savedPaid()) expect(p).toEqual(['zz>yy:100', 'bo>al:200']);
    });

    it('still shows a cash payment marked paid before drinks had their own key', () => {
      store(pair(['bo>al:200']));
      show();
      expect(within(money()).getByText('Paid')).toBeTruthy();
      expect(within(owed()).queryByText('Settled')).toBeNull();
    });

    it('keeps both kinds of mark through a rename of the trip', async () => {
      store(pair(['bo>al:200', 'drinks|bo>al:200']));
      show();
      await userEvent.click(screen.getByRole('button', { name: 'Rename' }));
      const input = screen.getByRole('textbox', { name: 'Trip name' });
      await userEvent.clear(input);
      await userEvent.type(input, 'Pinehurst');
      await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
      for (const r of listRounds()) {
        expect(r.trip).toEqual({ id: 't1', name: 'Pinehurst', paid: ['bo>al:200', 'drinks|bo>al:200'] });
      }
    });
  });

  it('says "Everyone\'s even" in the drinks block of a drinks-only trip that came out even', () => {
    store([drinks('a', { Al: 3, Bo: 5 }), drinks('b', { Al: 5, Bo: 3 })]);
    show();
    expect(document.querySelector('.trip-drinks .all-even')?.textContent).toBe('Everyone\'s even');
    expect(document.querySelector('.trip-settle')).toBeNull();
  });

  it('talks about drinks, not money, on a drinks trip with no stake set yet', () => {
    const r = drinks('a', { Al: 3, Bo: 5 });
    store([{ ...r, options: { ...r.options, stakes: {} } }]);
    show();
    expect(document.querySelector('.trip-settle .board-note')?.textContent).toBe(
      'No drinks on these rounds yet. Set a stake on a round and it counts here.'
    );
    expect(document.body.textContent).not.toContain('No money');
  });

  it('puts a round on and takes one off without losing either kind of mark', async () => {
    const marks = ['bo>al:4500', 'drinks|bo>al:900'];
    const loose = round('c', { Al: 3, Bo: 5 }, { trip: undefined });
    store([
      round('a', { Al: 3, Bo: 5 }, { trip: { ...TRIP, paid: marks } }),
      drinks('b', { Al: 3, Bo: 5 }, { trip: { ...TRIP, paid: marks } }),
      loose,
    ]);
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Add or remove' }));
    await userEvent.click(screen.getByRole('button', { name: /Course c/ }));
    const byId = () => Object.fromEntries(listRounds().map((r) => [r.id, r.trip]));
    expect(byId().c).toEqual({ ...TRIP, paid: marks });
    await userEvent.click(screen.getByRole('button', { name: /Course a/ }));
    expect(byId().a).toBeUndefined();
    expect(byId().b).toEqual({ ...TRIP, paid: marks });
    expect(byId().c).toEqual({ ...TRIP, paid: marks });
  });

  it('says "Money all square", not "Everyone\'s even", when the cash is even and drinks are owed', () => {
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 }), drinks('c', { Al: 3, Bo: 5 })]);
    show();
    expect(document.querySelector('.trip-settle .all-even')?.textContent).toBe('Money all square');
    expect(rows(document.querySelector('.trip-drinks')!)).toEqual(['Bo owes Al9 drinks']);
    cleanup();
    // Cash alone, even: as it always said.
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    expect(document.querySelector('.trip-settle .all-even')?.textContent).toBe('Everyone\'s even');
  });

  it('has no money section on a trip played only for drinks', () => {
    store([drinks('a', { Al: 3, Bo: 5 }), drinks('b', { Al: 3, Bo: 5 })]);
    show();
    expect(document.querySelector('.trip-settle')).toBeNull();
    expect(document.body.textContent).not.toContain('$');
    expect(document.body.textContent).not.toContain('No money on these rounds');
    expect(rows(document.querySelector('.trip-drinks')!)).toEqual(['Bo owes Al18 drinks']);
    // Still shareable, from the drinks block.
    expect(document.querySelector('.trip-drinks .trip-share')).not.toBeNull();
  });

  it('shows no drinks block on a cash-only trip', () => {
    store([round('a', { Al: 3, Bo: 5 })]);
    show();
    expect(document.querySelector('.trip-drinks')).toBeNull();
    expect(rows(document.querySelector('.trip-settle')!)).toEqual(['Bo pays Al$45']);
    expect(document.querySelector('.trip-settle .trip-share')).not.toBeNull();
  });

  it('shows neither money nor drinks on a points-only trip', () => {
    const r = round('a', { Al: 3, Bo: 5 });
    store([{ ...r, options: { ...r.options, stakeMode: 'points' } }]);
    show();
    expect(document.querySelector('.trip-drinks')).toBeNull();
    expect(document.querySelector('.payment')).toBeNull();
    expect(document.body.textContent).not.toContain('Drinks owed');
  });
});

describe('one person under two names', () => {
  it('asks above the payments, and merging settles them as one', async () => {
    const user = userEvent.setup();
    store([round('a', { Alex: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    expect(document.querySelector('.same-person')?.textContent).toContain('might be the same person');
    expect(document.querySelectorAll('.net-row')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: /Same person/ }));
    expect(document.querySelector('.same-person')).toBeNull();
    expect(document.querySelectorAll('.net-row')).toHaveLength(2);
  });

  it('"two people" is remembered', async () => {
    const user = userEvent.setup();
    store([round('a', { Alex: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    await user.click(screen.getByRole('button', { name: 'Two people' }));
    cleanup();
    show();
    expect(document.querySelector('.same-person')).toBeNull();
  });
});

describe('the ways in', () => {
  const homeProps = {
    onNew: () => {},
    onNewLeague: () => {},
    onResume: () => {},
    onViewResults: () => {},
    onStats: () => {},
    onHistory: () => {},
  };

  it('puts the trip being played on Home, and opens it', async () => {
    const user = userEvent.setup();
    const opened: string[] = [];
    store([round('a', { Al: 3, Bo: 5 })]);
    render(<Home {...homeProps} onTrip={(id) => opened.push(id)} />);
    const card = document.querySelector('.trip-card') as HTMLElement;
    expect(card.textContent).toContain("Myrtle '27");
    expect(card.textContent).toContain('Al up $45');
    await user.click(card);
    expect(opened).toEqual(['t1']);
  });

  it('leaves an old trip off Home', () => {
    // Played a month ago; that it was edited today does not bring it back.
    store([round('a', { Al: 3, Bo: 5 }, { date: '2026-01-10', updatedAt: Date.now() })]);
    render(<Home {...homeProps} onTrip={() => {}} />);
    expect(document.querySelector('.trip-card')).toBeNull();
  });

  it('starts a new round on the trip being played', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    store([round('a', { Al: 3, Bo: 5 })]);
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    expect(document.querySelector('.setup-trip-on')?.textContent).toContain("On the Myrtle '27 trip");
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');
    await user.type(screen.getByPlaceholderText('Player 2'), 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    expect(started[0]?.trip).toEqual(TRIP);
  });

  it('starts a new trip from New Round', async () => {
    const user = userEvent.setup();
    const started: Round[] = [];
    render(<Setup onCancel={() => {}} onStart={(r) => started.push(r)} />);
    // No trips yet, so "Add to a trip" goes straight to the name.
    await user.click(screen.getByRole('button', { name: /Add to a trip/ }));
    await user.type(screen.getByLabelText('Trip name'), 'Pinehurst');
    await user.type(screen.getByPlaceholderText('Player 1'), 'Al');
    await user.type(screen.getByPlaceholderText('Player 2'), 'Bo');
    await user.click(screen.getByRole('button', { name: /Start Round/ }));
    expect(started[0]?.trip?.name).toBe('Pinehurst');
    expect(started[0]?.trip?.id).toBeTruthy();
  });
});

describe('trip writes the phone refuses', () => {
  it('says so when a merge cannot be stored, and keeps the names apart', async () => {
    const user = userEvent.setup();
    store([round('a', { Alex: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    const restore = refuseStorageKey('press.rounds.v1');
    try {
      await user.click(screen.getByRole('button', { name: /Same person/ }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved/);
    } finally {
      restore();
    }
    expect(document.querySelectorAll('.net-row')).toHaveLength(3);
    expect(localStorage.getItem('press.aliases.v1')).toBeNull();
  });

  it('says so when "two people" cannot be stored', async () => {
    const user = userEvent.setup();
    store([round('a', { Alex: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();
    const restore = refuseStorageKey('press.distinct.v1');
    try {
      await user.click(screen.getByRole('button', { name: 'Two people' }));
      expect(screen.getByRole('alert').textContent).toMatch(/Not saved/);
    } finally {
      restore();
    }
  });

  it('gives the real reason when the rounds could not be read at startup', async () => {
    const user = userEvent.setup();
    const rounds = [round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })];
    // Readable rounds are in the snapshot; the block is what refuses the write.
    const previous = setBackend(
      snapshotBackend({ 'press.rounds.v1': JSON.stringify(rounds) }, () => {}, () => {}, [
        'press.rounds.v1',
      ])
    );
    try {
      show();
      await user.click(screen.getByRole('button', { name: 'Rename' }));
      await user.clear(screen.getByLabelText('Trip name'));
      await user.type(screen.getByLabelText('Trip name'), 'Myrtle Beach');
      await user.click(screen.getByRole('button', { name: 'Save name' }));
      const alert = screen.getByRole('alert').textContent ?? '';
      expect(alert).toMatch(/couldn’t read/);
      expect(alert).not.toMatch(/storage is full/);
    } finally {
      setBackend(previous);
    }
  });
});

describe('Ryder Cup confirmation and clipboard errors', () => {
  it('requires two taps to turn off Ryder Cup', async () => {
    const user = userEvent.setup();
    store([round('a', { Al: 3, Bo: 5 }), round('b', { Al: 5, Bo: 3 })]);
    show();

    await user.click(screen.getByRole('button', { name: /Track a Ryder Cup team match/ }));
    expect(screen.getByRole('region', { name: 'Ryder Cup standings' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Turn off Ryder Cup' }));
    expect(screen.getByRole('region', { name: 'Ryder Cup standings' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Tap again to turn off Ryder Cup' }));
    expect(screen.queryByRole('region', { name: 'Ryder Cup standings' })).toBeNull();
  });

  it('shows inline error feedback when clipboard.writeText fails', async () => {
    const user = userEvent.setup();
    const origShare = navigator.share;
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    try {
      store([round('a', { Al: 3, Bo: 5 })]);
      show();
      await user.click(screen.getByRole('button', { name: 'Send text' }));
      expect(screen.getByRole('alert').textContent).toMatch(/Couldn’t copy to clipboard/i);
    } finally {
      Object.defineProperty(navigator, 'share', { configurable: true, value: origShare });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: origClipboard });
    }
  });
});
