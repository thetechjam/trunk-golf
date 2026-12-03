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
});
