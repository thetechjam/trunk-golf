// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import type { Round, StakeMode } from '../types';
import { findTrip } from '../trips';
import { TripCard } from './TripCard';
import { makeRound, player, holes, scoresFrom } from '../games/testFixtures';

/**
 * Home's card for the trip being played: the paid tag says whether the trip's
 * payments are made. A trip played for points has none to make.
 */

afterEach(cleanup);

/** Finished $5 skins on the trip; Al alone low on every hole takes all nine. */
function tripRound(id: string, stakeMode?: StakeMode): Round {
  const hs = holes(9);
  const r = makeRound({
    players: [player(`${id}-1`, 'Al'), player(`${id}-2`, 'Bo')],
    holes: hs,
    games: ['skins'],
    options: { stakes: { skins: 5 }, ...(stakeMode ? { stakeMode } : {}) },
    scores: scoresFrom(hs, { [`${id}-1`]: Array(9).fill(3), [`${id}-2`]: Array(9).fill(5) }),
    status: 'finished',
  });
  return { ...r, id, trip: { id: 't1', name: "Myrtle '27" } };
}

const card = (rounds: Round[]) => {
  const { container } = render(<TripCard trip={findTrip(rounds, 't1')!} onOpen={() => {}} />);
  return container;
};

describe('the trip card', () => {
  it('counts the unpaid payments of a trip played for cash', () => {
    const c = card([tripRound('a', 'cash')]);
    expect(c.querySelector('.tag.unpaid')?.textContent).toBe('1 unpaid');
    expect(c.textContent).toContain('Al up $45');
  });

  it('has no paid tag and no money on a trip of only points rounds', () => {
    const c = card([tripRound('a', 'points'), tripRound('b', 'points')]);
    expect(c.querySelector('.tag.paid, .tag.unpaid')).toBeNull();
    expect(c.textContent).not.toContain('$');
    expect(c.textContent).toContain('2 rounds');
  });

  it('counts only the cash round’s payments when a points round is on the trip too', () => {
    const c = card([tripRound('a', 'cash'), tripRound('b', 'points')]);
    expect(c.querySelector('.tag.unpaid')?.textContent).toBe('1 unpaid');
    expect(c.textContent).toContain('Al up $45');
  });

  it('shows dollars from the cash round and drinks on a line of their own (mixed trip)', () => {
    const c = card([tripRound('a', 'cash'), tripRound('b', 'drinks')]);
    const lines = [...c.querySelectorAll('.trip-card-standing')].map((l) => l.textContent);
    // $45 from the cash round, not $90: the drinks are not dollars.
    expect(lines).toEqual(['Al up $45 · Bo down $45', 'Al up 45 drinks · Bo down 45 drinks']);
    // The unpaid tag counts the money's one payment, not the drinks.
    expect(c.querySelector('.tag.unpaid')?.textContent).toBe('1 unpaid');
  });

  it('shows no dollars on a trip played only for drinks', () => {
    const c = card([tripRound('a', 'drinks'), tripRound('b', 'drinks')]);
    expect(c.textContent).not.toContain('$');
    expect(c.textContent).not.toContain('No money on it yet');
    expect(c.querySelector('.trip-card-drinks')?.textContent).toBe('Al up 90 drinks · Bo down 90 drinks');
    expect(c.querySelector('.tag.paid, .tag.unpaid')).toBeNull();
  });

  it('has no drinks line on a cash-only trip', () => {
    const c = card([tripRound('a')]);
    expect(c.querySelector('.trip-card-drinks')).toBeNull();
    expect(c.textContent).not.toContain('drink');
    expect(c.textContent).toContain('Al up $45');
  });

  it('offers no settle-up and promises no money on a trip of only points rounds', () => {
    const c = card([tripRound('a', 'points'), tripRound('b', 'points')]);
    expect(c.textContent).not.toContain('settle-up');
    expect(c.textContent).not.toContain('No money on it yet');
    expect(c.querySelector('.trip-card-standing')?.textContent).toBe('Played for points');
    expect(c.querySelector('.trip-card-cta')?.textContent).toBe('See the trip ›');
  });

  it('still offers the settle-up on a cash trip with nothing staked yet', () => {
    const r = tripRound('a', 'cash');
    const c = card([{ ...r, options: { ...r.options, stakes: {} } }]);
    expect(c.querySelector('.trip-card-standing')?.textContent).toBe('No money on it yet');
    expect(c.querySelector('.trip-card-cta')?.textContent).toBe('Trip settle-up ›');
  });

  it('keeps the unpaid tag while a points or drinks round is still being played', () => {
    for (const mode of ['points', 'drinks'] as const) {
      const live = { ...tripRound('b', mode), status: 'in_progress' as const };
      const c = card([tripRound('a', 'cash'), live]);
      expect(c.querySelector('.tag.unpaid')?.textContent).toBe('1 unpaid');
      cleanup();
    }
  });

  it('holds the unpaid tag back while a cash round can still move the money', () => {
    const live = { ...tripRound('b', 'cash'), status: 'in_progress' as const };
    const c = card([tripRound('a', 'cash'), live]);
    expect(c.querySelector('.tag.unpaid')).toBeNull();
  });

  it('says the drinks are all square on a drinks-only trip that came out even', () => {
    const back = tripRound('b', 'drinks');
    const evened = { ...back, players: [{ ...back.players[0], name: 'Bo' }, { ...back.players[1], name: 'Al' }] };
    const c = card([tripRound('a', 'drinks'), evened]);
    expect(c.querySelector('.trip-card-drinks')?.textContent).toBe('Drinks all square');
    expect(c.textContent).not.toContain('$');
    expect(c.querySelector('.trip-card-leader')).toBeNull();
  });

  it('says "No drinks on it yet" on a drinks trip with no stake set', () => {
    const r = tripRound('a', 'drinks');
    const c = card([{ ...r, options: { ...r.options, stakes: {} } }]);
    expect(c.querySelector('.trip-card-standing')?.textContent).toBe('No drinks on it yet');
    expect(c.textContent).not.toContain('money');
  });

  it('says "Money all square" when the cash is even and drinks are owed', () => {
    const back = tripRound('b', 'cash');
    const evened = { ...back, players: [{ ...back.players[0], name: 'Bo' }, { ...back.players[1], name: 'Al' }] };
    const c = card([tripRound('a', 'cash'), evened, tripRound('d', 'drinks')]);
    const lines = [...c.querySelectorAll('.trip-card-standing')].map((l) => l.textContent);
    expect(lines).toEqual(['Money all square', 'Al up 45 drinks · Bo down 45 drinks']);
    // Without drinks on it, the cash-only wording is as it was.
    cleanup();
    const plain = card([tripRound('a', 'cash'), evened]);
    expect(plain.querySelector('.trip-card-standing')?.textContent).toBe('All square across the trip');
  });

  it('leads with the drinks leader’s avatar on a drinks-only trip', () => {
    // Bo wins this one, so the avatar is his: not whoever is listed first.
    const r = tripRound('a', 'drinks');
    const c = card([{ ...r, players: [{ ...r.players[0], name: 'Bo' }, { ...r.players[1], name: 'Al' }] }]);
    expect(c.querySelector('.trip-card-leader .avatar')?.textContent).toBe('BO');
  });
});
