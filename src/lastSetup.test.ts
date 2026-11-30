import { describe, it, expect } from 'vitest';
import { lastSetup, lastSetupFor } from './lastSetup';
import { makeRound, player, scrambleRound } from './games/testFixtures';

const two = [player('p1', 'Al'), player('p2', 'Bo')];

describe('lastSetup', () => {
  it('is null with nothing to remember', () => {
    expect(lastSetup([])).toBeNull();
  });

  it('takes the games, stakes and options of the newest regular round', () => {
    const night = makeRound({
      players: two,
      games: [],
      options: { league: { pointsPerMatch: 1, teams: [{ aId: 'p1', bId: 'p2' }, { aId: 'p1', bId: 'p2' }] } },
    });
    const weekly = makeRound({
      players: two,
      games: ['nassau', 'skins'],
      options: {
        stakes: { nassau: 5, skins: 2, wolf: 9 },
        autoPress: true,
        netByGame: { skins: false },
        allowanceByGame: { nassau: 90 },
        nassau: { mode: '2v2', teamA: ['p1'], teamB: ['p2'] },
      },
    });
    const older = makeRound({ players: two, games: ['wolf'], options: { stakes: { wolf: 1 } } });
    const got = lastSetup([night, weekly, older]);
    expect(got).toMatchObject({
      games: ['nassau', 'skins'],
      // Only the games played: the stray Wolf stake is not in play.
      options: { stakes: { nassau: 5, skins: 2 }, autoPress: true },
      netByGame: { skins: false },
      allowanceByGame: { nassau: 90 },
      nassauMode: '2v2',
      matchMode: '1v1',
    });
    expect(got!.options.stakes).not.toHaveProperty('wolf');
  });

  it('leaves an option it did not have unset, so the default still applies', () => {
    const r = makeRound({ players: two, games: ['vegas'] });
    expect(lastSetup([r])!.options).not.toHaveProperty('vegasFlip');
    expect(lastSetup([r])!.options).not.toHaveProperty('autoPress');
  });
});

describe('after a scramble', () => {
  it('starts New Round from the regular round before it', () => {
    const scramble = scrambleRound({ stake: 20 });
    const weekly = makeRound({ players: two, games: ['skins'], options: { stakes: { skins: 2 } } });
    const setup = lastSetup([scramble, weekly]);
    expect(setup?.games).toEqual(['skins']);
    expect(setup?.options.stakes).toEqual({ skins: 2 });
  });

  it('remembers nothing when the scramble is all there is', () => {
    expect(lastSetup([scrambleRound({ stake: 20 })])).toBeNull();
  });
});

describe('lastSetupFor (New Round opened on one game by a rules page)', () => {
  const weekly = makeRound({
    players: two,
    games: ['nassau', 'wolf'],
    options: {
      stakes: { nassau: 5, wolf: 2 },
      blindWolfMultiplier: 4,
      autoPress: true,
      netByGame: { wolf: true, nassau: false },
      allowanceByGame: { nassau: 90 },
    },
  });

  it('keeps that game’s stake and options when it was played last time, and nothing of the others', () => {
    const got = lastSetupFor(lastSetup([weekly]), 'wolf');
    expect(got).toMatchObject({
      games: ['wolf'],
      options: { stakes: { wolf: 2 }, blindWolfMultiplier: 4 },
      netByGame: { wolf: true },
      allowanceByGame: {},
    });
    expect(got!.options.stakes).not.toHaveProperty('nassau');
    expect(got!.netByGame).not.toHaveProperty('nassau');
  });

  it('is null — defaults — when that game was not played last time, or nothing was', () => {
    expect(lastSetupFor(lastSetup([weekly]), 'skins')).toBeNull();
    expect(lastSetupFor(null, 'skins')).toBeNull();
  });
});
