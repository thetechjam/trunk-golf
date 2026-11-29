import { describe, it, expect } from 'vitest';
import {
  applyGames,
  applyHandicaps,
  canEditGames,
  gameLockReason,
  setFirstNightHandicap,
  validateGames,
  validateHandicaps,
} from './roundEdits';
import { activeResults } from './index';
import { makeRound, player, holes, scoresFrom } from './testFixtures';
import type { LeagueSetup } from '../types';

const cfg: LeagueSetup = {
  teams: [
    { aId: 'p1', bId: 'p2' },
    { aId: 'p3', bId: 'p4' },
  ],
  pointsPerMatch: 1,
};
const FOUR = [
  player('p1', 'Al', 10),
  player('p2', 'Bo', 14),
  player('p3', 'Cy', 6),
  player('p4', 'Di', 8),
];

describe('applyHandicaps', () => {
  it('turns useNet on when a handicap is added to a gross round', () => {
    const r = makeRound({ players: [player('p1', 'Al'), player('p2', 'Bo')] });
    expect(r.options.useNet).toBe(false);
    const next = applyHandicaps(r, { p1: 8 });
    expect(next.options.useNet).toBe(true);
    expect(next.players[0].handicap).toBe(8);
  });

  it('turns useNet off when the last handicap is cleared', () => {
    const r = makeRound({
      players: [player('p1', 'Al', 8), player('p2', 'Bo')],
      options: { useNet: true },
    });
    expect(applyHandicaps(r, { p1: undefined }).options.useNet).toBe(false);
  });

  // League rounds ship useNet: false by construction and score net regardless.
  // Flipping it would switch on stroke dots league rounds have never shown.
  it('leaves useNet alone on a league round', () => {
    const r = makeRound({ players: FOUR, options: { league: cfg } });
    expect(applyHandicaps(r, { p1: 12 }).options.useNet).toBe(false);
  });

  it('does not touch scores', () => {
    const hs = holes(9);
    const scores = scoresFrom(hs, { p1: Array(9).fill(4), p2: Array(9).fill(5) });
    const r = makeRound({ players: FOUR, holes: hs, scores });
    expect(applyHandicaps(r, { p1: 3 }).scores).toEqual(scores);
  });

  it('keeps net on for a round whose only handicap is a plus', () => {
    const r = makeRound({
      players: [player('p1', 'Al', -2), player('p2', 'Bo')],
      options: { useNet: true },
    });
    // Setup turns net on for any handicap other than 0; saving the sheet
    // unchanged used to turn it off for a plus player.
    expect(applyHandicaps(r, {}).options.useNet).toBe(true);
  });

  it('edits the Index on a rated round, and keeps net on', () => {
    const r = makeRound({
      players: [
        { id: 'p1', name: 'Al', index: 12.4 },
        { id: 'p2', name: 'Bo', index: 3.1 },
      ],
      holes: holes(18),
      slope: 131,
      rating: 72.4,
      options: { useNet: true },
    });
    // Saving unchanged on an Index round turned every untouched game gross.
    expect(applyHandicaps(r, {}).options.useNet).toBe(true);
    const next = applyHandicaps(r, { p1: 14.8 });
    expect(next.players[0].index).toBe(14.8);
    expect(next.players[0].handicap).toBeUndefined();
    expect(next.options.useNet).toBe(true);
    // Clearing both Indexes is a gross round again.
    expect(applyHandicaps(r, { p1: undefined, p2: undefined }).options.useNet).toBe(false);
  });

  it('clamps a handicap to +10..54', () => {
    const r = makeRound({ players: [player('p1', 'Al')] });
    // A plus handicap is kept, as a negative number; it used to become 0.
    expect(applyHandicaps(r, { p1: -4 }).players[0].handicap).toBe(-4);
    expect(applyHandicaps(r, { p1: -20 }).players[0].handicap).toBe(-10);
    expect(applyHandicaps(r, { p1: 99 }).players[0].handicap).toBe(54);
  });
});

describe('validateHandicaps', () => {
  it('accepts a blank in a non-league round', () => {
    const r = makeRound({ players: [player('p1', 'Al', 8)] });
    expect(validateHandicaps(r, { p1: undefined })).toBeNull();
  });

  it('rejects a blank in a league round', () => {
    const r = makeRound({ players: FOUR, options: { league: cfg } });
    expect(validateHandicaps(r, { p2: undefined })).toMatch(/every player/i);
  });

  it('accepts a full set in a league round', () => {
    const r = makeRound({ players: FOUR, options: { league: cfg } });
    expect(validateHandicaps(r, { p2: 12 })).toBeNull();
  });
});

describe('first-night league handicaps', () => {
  const round = () =>
    makeRound({
      players: [{ id: 'p1', name: 'Al' }, ...FOUR.slice(1)],
      options: { league: { ...cfg, firstNight: ['p1'] } },
    });

  it('lets a first-night player stay blank', () => {
    expect(validateHandicaps(round(), {})).toBeNull();
  });

  it('writes the handicap and takes them off the first-night list', () => {
    const r = setFirstNightHandicap(round(), 'p1', 8);
    expect(r.players[0].handicap).toBe(8);
    expect(r.options.league!.firstNight).toBeUndefined();
  });
});

describe('canEditGames', () => {
  it('allows regular rounds and blocks league and scramble rounds', () => {
    expect(canEditGames(makeRound({ players: FOUR }))).toBe(true);
    expect(canEditGames(makeRound({ players: FOUR, options: { league: cfg } }))).toBe(false);
    expect(
      canEditGames(
        makeRound({
          players: [player('t1', 'Al & Bo'), player('t2', 'Cy & Di')],
          options: {
            scramble: {
              teams: [
                { id: 't1', members: ['Al', 'Bo'] },
                { id: 't2', members: ['Cy', 'Di'] },
              ],
            },
          },
        })
      )
    ).toBe(false);
  });
});

describe('gameLockReason', () => {
  it('locks Wolf once any hole is scored, while still letting it be turned off', () => {
    const hs = holes(9);
    const scored = scoresFrom(hs.slice(0, 1), { p1: [4], p2: [5], p3: [4], p4: [6] });

    const withoutWolf = makeRound({ players: FOUR, holes: hs, games: ['skins'], scores: scored });
    expect(gameLockReason(withoutWolf, 'wolf')).toBe(
      'Wolf has to be picked before the round starts.'
    );

    const withWolf = makeRound({
      players: FOUR,
      holes: hs,
      games: ['skins', 'wolf'],
      scores: scored,
    });
    expect(gameLockReason(withWolf, 'wolf')).toBeNull();
  });

  it('allows turning Wolf on before any score is recorded', () => {
    const r = makeRound({ players: FOUR, holes: holes(9), games: ['skins'] });
    expect(gameLockReason(r, 'wolf')).toBeNull();
  });

  it('enforces minPlayers for games that need a larger group', () => {
    const two = [player('p1', 'Al'), player('p2', 'Bo')];
    const r = makeRound({ players: two, games: ['skins'] });
    expect(gameLockReason(r, 'wolf')).toBe('Wolf needs at least 3 players.');
    expect(gameLockReason(r, 'vegas')).toBe('Vegas needs at least 4 players.');
    expect(gameLockReason(r, 'strokePlay')).toBeNull();
  });

  it('blocks removing the last remaining game, using the draft selection when supplied', () => {
    const r = makeRound({ players: FOUR, games: ['skins', 'strokePlay'] });
    expect(gameLockReason(r, 'skins')).toBeNull();
    expect(gameLockReason(r, 'skins', ['skins'])).toMatch(/at least one game/i);
  });
});

describe('validateGames', () => {
  it('requires valid teams when Nassau, Match Play, or Vegas is newly added', () => {
    const r = makeRound({ players: FOUR, games: ['skins'] });
    expect(validateGames(r, ['skins', 'nassau'])).toMatch(/Nassau:/);
    expect(
      validateGames(r, ['skins', 'matchPlay'], {
        matchPlay: { mode: '1v1', teamA: ['p1'], teamB: ['p1'] },
      })
    ).toMatch(/Match Play:.*two different/i);
    expect(
      validateGames(r, ['skins', 'vegas'], {
        vegas: { mode: '2v2', teamA: ['p1', 'p2'], teamB: ['p3'] },
      })
    ).toMatch(/Vegas:.*2 players/i);

    expect(
      validateGames(r, ['skins', 'nassau', 'vegas'], {
        nassau: { mode: '2v2', teamA: ['p1', 'p2'], teamB: ['p3', 'p4'] },
        vegas: { mode: '2v2', teamA: ['p1', 'p3'], teamB: ['p2', 'p4'] },
      })
    ).toBeNull();
  });

  it('rejects empty selection and Wolf added mid-round', () => {
    const hs = holes(9);
    const r = makeRound({
      players: FOUR,
      holes: hs,
      games: ['skins'],
      scores: scoresFrom(hs.slice(0, 1), { p1: [4] }),
    });
    expect(validateGames(r, [])).toMatch(/at least one game/i);
    expect(validateGames(r, ['skins', 'wolf'])).toBe(
      'Wolf has to be picked before the round starts.'
    );
  });
});

describe('applyGames', () => {
  it('seeds round.wolf when Wolf is turned on before scoring', () => {
    const hs = holes(9);
    const r = makeRound({ players: FOUR, holes: hs, games: ['skins'] });
    const next = applyGames(r, ['skins', 'wolf']);
    expect(next.games).toEqual(['skins', 'wolf']);
    expect(Object.keys(next.wolf)).toHaveLength(9);
    expect(next.wolf[1]).toEqual({ wolfPlayerId: 'p1', choice: null });
    expect(next.wolf[2]).toEqual({ wolfPlayerId: 'p2', choice: null });
  });

  it('preserves teams, presses, stakes, wolf, and junk across an off -> on round trip', () => {
    const hs = holes(9);
    const nassauTeams = { mode: '2v2' as const, teamA: ['p1', 'p2'], teamB: ['p3', 'p4'] };
    const r = makeRound({
      players: FOUR,
      holes: hs,
      games: ['skins', 'nassau', 'wolf', 'junk'],
      options: {
        nassau: nassauTeams,
        stakes: { skins: 5, nassau: 10, wolf: 2, junk: 1 },
      },
      presses: [4, 7],
      wolf: { 1: { wolfPlayerId: 'p1', choice: { type: 'lone' } } },
      junk: { 3: { p1: ['greenie'] } },
    });

    const stripped = applyGames(r, ['skins']);
    expect(stripped.games).toEqual(['skins']);
    expect(stripped.options.nassau).toEqual(nassauTeams);
    expect(stripped.options.stakes).toEqual({ skins: 5, nassau: 10, wolf: 2, junk: 1 });
    expect(stripped.presses).toEqual([4, 7]);
    expect(stripped.wolf[1]).toEqual({ wolfPlayerId: 'p1', choice: { type: 'lone' } });
    expect(stripped.junk).toEqual({ 3: { p1: ['greenie'] } });

    const restored = applyGames(stripped, ['skins', 'nassau', 'wolf', 'junk']);
    expect(restored.games).toEqual(['skins', 'nassau', 'wolf', 'junk']);
    expect(restored.options.nassau).toEqual(nassauTeams);
    expect(restored.options.stakes).toEqual({ skins: 5, nassau: 10, wolf: 2, junk: 1 });
    expect(restored.presses).toEqual([4, 7]);
    expect(restored.wolf[1]).toEqual({ wolfPlayerId: 'p1', choice: { type: 'lone' } });
    expect(restored.junk).toEqual({ 3: { p1: ['greenie'] } });
  });

  it('retroactively scores newly added games over already-played holes', () => {
    const hs = holes(9);
    const scores = scoresFrom(hs, {
      p1: [3, 4, 4, 4, 4, 4, 4, 4, 4],
      p2: [5, 4, 4, 4, 4, 4, 4, 4, 4],
      p3: [5, 4, 4, 4, 4, 4, 4, 4, 4],
      p4: [5, 4, 4, 4, 4, 4, 4, 4, 4],
    });
    const r = makeRound({ players: FOUR, holes: hs, games: ['strokePlay'], scores });

    const next = applyGames(r, ['strokePlay', 'skins', 'stableford']);
    const results = activeResults(next);
    const skins = results.find((res) => res.gameType === 'skins')!;
    const stableford = results.find((res) => res.gameType === 'stableford')!;

    expect(skins.standings[0].playerId).toBe('p1');
    expect(skins.standings[0].value).toBe(1);
    expect(stableford.standings[0].playerId).toBe('p1');
    expect(stableford.standings[0].value).toBeGreaterThan(stableford.standings[1].value);
  });
});
