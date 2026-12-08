// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { RoundCard } from './RoundCard';
import { ResumeCard } from './ResumeCard';
import { holes, makeRound, player, scoresFrom, scrambleRound } from '../games/testFixtures';
import { computeSettlement, paymentKey } from '../games/settlement';
import type { Round, StakeMode } from '../types';

/**
 * A scramble in the lists. Its `games` say only stroke play and its players
 * are teams, so read naively the card would call it a stroke-play round
 * between "players" named after teams.
 */

afterEach(cleanup);

const two = scrambleRound({
  teams: [
    { name: 'Hackers', members: ['Jesse', 'Sam'] },
    { name: 'Fore Play', members: ['Al', 'Bo'] },
  ],
});

describe('the round card', () => {
  it('labels a scramble as one, and counts teams', () => {
    const { container } = render(<RoundCard round={two} onOpen={() => {}} />);
    const kind = container.querySelector('.round-kind')!;
    expect(kind.textContent).toBe(' Scramble');
    expect(kind.querySelector('svg')).toBeTruthy();
    const sub = container.querySelector('.round-sub')!.textContent!;
    expect(sub).toContain('2 teams');
    expect(sub).not.toContain('players');
    expect(container.textContent).not.toContain('Stroke Play');
  });

  it('leaves every other round as it was', () => {
    const { container } = render(<RoundCard round={makeRound()} onOpen={() => {}} />);
    expect(container.querySelector('.round-kind')).toBeNull();
    expect(container.querySelector('.round-sub')!.textContent).toContain('2 players');
  });
});

describe('the paid tag', () => {
  /** Finished $5 skins, Al alone low on every hole: Bo and Cy each pay Al. */
  const played = (stakeMode?: StakeMode, paid?: string[]): Round => {
    const hs = holes(9);
    const r = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo'), player('p3', 'Cy')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 5 }, ...(stakeMode ? { stakeMode } : {}) },
      scores: scoresFrom(hs, { p1: Array(9).fill(3), p2: Array(9).fill(5), p3: Array(9).fill(5) }),
      status: 'finished',
    });
    return paid ? { ...r, paid } : r;
  };
  const tag = (round: Round) => {
    const { container } = render(<RoundCard round={round} onOpen={() => {}} />);
    const el = container.querySelector('.tag.paid, .tag.unpaid');
    cleanup();
    return el ? `${el.className}: ${el.textContent}` : null;
  };

  it('counts what is unpaid on a cash round, and on one saved before stake modes', () => {
    expect(tag(played('cash'))).toBe('tag unpaid: 2 unpaid');
    expect(tag(played())).toBe('tag unpaid: 2 unpaid');
  });

  it('counts drinks owed the same way', () => {
    expect(tag(played('drinks'))).toBe('tag unpaid: 2 unpaid');
  });

  it('reads a single drinks round’s marks under the plain key, as saved before trips split drinks out', () => {
    // Bo and Cy each owe Al 45 drinks; the stored form has no `drinks|`.
    expect(tag(played('drinks', ['bo>al:4500']))).toBe('tag unpaid: 1 unpaid');
    expect(tag(played('drinks', ['bo>al:4500', 'cy>al:4500']))).toBe('tag paid: All paid');
    expect(tag(played('drinks', ['drinks|bo>al:4500', 'drinks|cy>al:4500']))).toBe('tag unpaid: 2 unpaid');
  });

  it('has none on a points round, which nobody pays', () => {
    const pts = played('points');
    // The stakes do make payments; they are just not ones anybody owes.
    expect(computeSettlement(pts).transactions).toHaveLength(2);
    expect(tag(pts)).toBeNull();
  });

  it('keeps a points round’s old paid marks, and shows them again back on cash', () => {
    const one = paymentKey(computeSettlement(played('cash')).transactions[0]);
    const pts = played('points', [one]);
    expect(tag(pts)).toBeNull();
    // Rendering did not touch what is stored.
    expect(pts.paid).toEqual([one]);
    const back: Round = { ...pts, options: { ...pts.options, stakeMode: 'cash' } };
    expect(tag(back)).toBe('tag unpaid: 1 unpaid');
    const all = computeSettlement(back).transactions.map(paymentKey);
    expect(tag({ ...back, paid: all })).toBe('tag paid: All paid');
  });
});

describe('the resume card', () => {
  it('says Scramble where it would say In progress', () => {
    const { container } = render(<ResumeCard round={two} onResume={() => {}} />);
    const eyebrow = container.querySelector('.resume-eyebrow')!;
    expect(eyebrow.textContent).toContain('Scramble');
    expect(eyebrow.textContent).not.toContain('In progress');
    expect(eyebrow.querySelector('svg')).toBeTruthy();
  });
});
