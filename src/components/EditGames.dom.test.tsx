// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditGames } from './EditGames';
import { Play } from '../screens/Play';
import { Results } from '../screens/Results';
import { makeRound, player, holes, scoresFrom } from '../games/testFixtures';
import type { LeagueSetup, Round } from '../types';

afterEach(cleanup);

const FOUR = [
  player('p1', 'Al'),
  player('p2', 'Bo'),
  player('p3', 'Cy'),
  player('p4', 'Di'),
];

const LEAGUE: LeagueSetup = {
  teams: [
    { aId: 'p1', bId: 'p2' },
    { aId: 'p3', bId: 'p4' },
  ],
  pointsPerMatch: 1,
};

describe('EditGames sheet', () => {
  it('locks Wolf mid-round and locks the last remaining game, while adding Skins works', async () => {
    const user = userEvent.setup();
    const hs = holes(9);
    const r = makeRound({
      players: FOUR,
      holes: hs,
      games: ['strokePlay'],
      scores: scoresFrom(hs.slice(0, 1), { p1: [4], p2: [5], p3: [4], p4: [6] }),
    });

    const onChange = vi.fn<(next: Round) => void>();
    const onClose = vi.fn();
    render(<EditGames round={r} onChange={onChange} onClose={onClose} />);

    // Sole remaining game cannot be unchecked.
    const strokeBtn = screen.getByRole('button', { name: 'Stroke Play' });
    expect((strokeBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/at least one game/i)).toBeTruthy();

    // Wolf is locked once a score exists.
    const wolfBtn = screen.getByRole('button', { name: 'Wolf' });
    expect((wolfBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Wolf has to be picked before the round starts.')).toBeTruthy();

    // Toggling Skins on unlocks Stroke Play, and saving persists the new list.
    await user.click(screen.getByRole('button', { name: 'Skins' }));
    expect((strokeBtn as HTMLButtonElement).disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Save games' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].games).toEqual(['strokePlay', 'skins']);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows TeamPicker when Nassau is newly turned on and saves the chosen teams', async () => {
    const user = userEvent.setup();
    const r = makeRound({ players: FOUR, games: ['skins'] });

    const onChange = vi.fn<(next: Round) => void>();
    const onClose = vi.fn();
    render(<EditGames round={r} onChange={onChange} onClose={onClose} />);

    expect(screen.queryByRole('heading', { name: 'Nassau teams' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Nassau' }));
    expect(screen.getByRole('heading', { name: 'Nassau teams' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Save games' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const saved = onChange.mock.calls[0][0];
    expect(saved.games).toEqual(['skins', 'nassau']);
    expect(saved.options.nassau).toEqual({
      mode: '2v2',
      teamA: ['p1', 'p2'],
      teamB: ['p3', 'p4'],
    });
  });

  it('rejects invalid 1v1 teams with an alert instead of saving', async () => {
    const user = userEvent.setup();
    const r = makeRound({ players: FOUR.slice(0, 2), games: ['skins'] });

    const onChange = vi.fn();
    const onClose = vi.fn();
    render(<EditGames round={r} onChange={onChange} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Match Play' }));
    // Pick the same player for Side B as Side A (p1 vs p1).
    await user.selectOptions(screen.getByLabelText('Side B'), 'p1');
    await user.click(screen.getByRole('button', { name: 'Save games' }));

    expect(screen.getByRole('alert').textContent).toMatch(/Match Play:.*two different/i);
    expect(onChange).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('edits Skins rules, per-game Gross/Net, and existing Nassau teams mid-round', async () => {
    const user = userEvent.setup();
    const r = makeRound({
      players: FOUR.map((p, i) => ({ ...p, handicap: (i + 1) * 4 })),
      games: ['skins', 'nassau'],
      options: {
        useNet: true,
        skinsCarry: true,
        skinsParOrBetter: false,
        autoPress: false,
        nassau: { mode: '2v2', teamA: ['p1', 'p2'], teamB: ['p3', 'p4'] },
      },
    });

    const onChange = vi.fn<(next: Round) => void>();
    render(<EditGames round={r} onChange={onChange} onClose={() => {}} />);

    // Existing Nassau teams stay hidden until asked.
    expect(screen.queryByRole('heading', { name: 'Nassau teams' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change Nassau teams' }));
    expect(screen.getByRole('heading', { name: 'Nassau teams' })).toBeTruthy();

    // Flip Skins to Gross, disable carryovers, enable par-or-better, enable auto-press.
    const skinsGroup = screen.getByRole('group', { name: 'Skins scoring' });
    await user.click(skinsGroup.querySelector('button')!); // Gross
    await user.click(screen.getByLabelText(/Skins carry over/i));
    await user.click(screen.getByLabelText(/Skins require par or better/i));
    await user.click(screen.getByLabelText(/Nassau auto-press/i));

    await user.click(screen.getByRole('button', { name: 'Save games' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const saved = onChange.mock.calls[0][0];
    expect(saved.options.netByGame?.skins).toBe(false);
    expect(saved.options.skinsCarry).toBe(false);
    expect(saved.options.skinsParOrBetter).toBe(true);
    expect(saved.options.autoPress).toBe(true);
  });

  it('preserves default-on vegasFlip when round.options.vegasFlip is undefined', async () => {
    const user = userEvent.setup();
    const r = makeRound({
      players: FOUR,
      games: ['vegas'],
      options: {
        useNet: false,
        vegas: { mode: '2v2', teamA: ['p1', 'p2'], teamB: ['p3', 'p4'] },
      },
    });
    const onChange = vi.fn<(next: Round) => void>();
    render(<EditGames round={r} onChange={onChange} onClose={() => {}} />);

    const flipSwitch = screen.getByLabelText(/Vegas birdie flip/i) as HTMLInputElement;
    expect(flipSwitch.checked).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Save games' }));
    expect(onChange.mock.calls[0][0].options.vegasFlip).toBe(true);
  });
});

describe('Edit games mount points', () => {
  it('shows Edit games on Play (Board tab) and Results for regular rounds, and hides it for league and scramble', async () => {
    const user = userEvent.setup();
    const regular = makeRound({ players: FOUR, games: ['skins'] });

    const { unmount } = render(
      <Play round={regular} onChange={() => {}} onFinish={() => {}} onExit={() => {}} />
    );
    await user.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.getByRole('button', { name: /Edit games/i })).toBeTruthy();
    unmount();

    const league = makeRound({
      players: FOUR.map((p) => ({ ...p, handicap: 8 })),
      games: [],
      options: { league: LEAGUE },
    });
    const { unmount: unmountLeague } = render(
      <Play round={league} onChange={() => {}} onFinish={() => {}} onExit={() => {}} />
    );
    await user.click(screen.getByRole('button', { name: 'Board' }));
    expect(screen.queryByRole('button', { name: /Edit games/i })).toBeNull();
    unmountLeague();

    const scramble = makeRound({
      players: [player('t1', 'Al & Bo'), player('t2', 'Cy & Di')],
      games: ['strokePlay'],
      options: {
        scramble: {
          teams: [
            { id: 't1', members: ['Al', 'Bo'] },
            { id: 't2', members: ['Cy', 'Di'] },
          ],
        },
      },
    });
    const { unmount: unmountScramble } = render(
      <Results round={scramble} onChange={() => {}} onHome={() => {}} onBackToPlay={() => {}} />
    );
    expect(screen.queryByRole('button', { name: /Edit games/i })).toBeNull();
    unmountScramble();

    render(
      <Results
        round={{ ...regular, status: 'finished' }}
        onChange={() => {}}
        onHome={() => {}}
        onBackToPlay={() => {}}
      />
    );
    expect(screen.getByRole('button', { name: /Edit games/i })).toBeTruthy();
  });
});
