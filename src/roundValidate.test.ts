import { expect, it } from 'vitest';
import { makeRound } from './games/testFixtures';
import { scoreClocks, sectionClocks, validateRemoteEvent, validateRemoteRound } from './roundValidate';

const round = makeRound();
it('accepts valid sparse rounds with defaults and strips credentials and sample flags', () => {
  const result = validateRemoteRound({
    ...round, options: {}, wolf: undefined, sample: false, course: 'a'.repeat(200),
    live: { token: 'SECRET' }, event: { name: 'Cup', pots: {}, adminToken: 'SECRET' },
  });
  expect(result).toMatchObject({ wolf: {}, options: round.options });
  expect(JSON.stringify(result)).not.toMatch(/SECRET|sample|live/);
});

it('caps shots independently for each team on a hole', () => {
  const shots = { 1: { a: Array(50).fill(0), b: Array(50).fill(1) } };
  expect(validateRemoteRound({ ...round, shots })?.shots).toEqual(shots);
  shots[1].a.push(1);
  expect(validateRemoteRound({ ...round, shots })).toBeNull();
});

it.each([
  { id: '__proto__' }, { id: 'prototype' }, { id: 'constructor' },
  { id: '' }, { id: 'x'.repeat(129) }, { sample: true }, { status: 'scoring' }, { updatedAt: -1 },
  { course: 'a'.repeat(201) }, { players: [null] }, { players: [round.players[0], round.players[0]] },
  { players: [{ id: 'p', name: 'P', handicap: 73 }] }, { holes: [round.holes[0], round.holes[0]] },
  { games: ['unknown'] }, { scores: { 1: { p1: Infinity } } }, { scores: { 37: {} } },
  { pickups: { 1: [false] } }, { junk: { 1: { p1: 1 } } }, { bbb: { 1: { fourth: 'p1' } } },
  { wolf: { 1: [] } }, { shots: { 2: { t: [2.5] } } }, { presses: [0] }, { paid: [123] },
  { options: { useNet: 1 } }, { options: { league: { teams: [] } } },
  { options: { scramble: { teams: [{ id: 'p1', members: [123] }] } } },
  { options: { matchPlay: {} } }, { options: { nassau: { teamA: [], teamB: 1 } } },
  { options: { vegas: [] } }, { options: { stakes: { skins: '100' } } },
  { extra: JSON.parse('{"__proto__":{}}') }, { options: { constructor: {} } }, { nested: [{ prototype: 1 }] },
])('rejects malformed remote data %j', (bad) => {
  expect(validateRemoteRound({ ...round, ...bad })).toBeNull();
});

it('drops invalid clock values, inherited-property names and out-of-range holes', () => {
  const row = { p1: 5, p2: -1, p3: Infinity, constructor: 1, prototype: 1 };
  expect(scoreClocks({ 1: row, 0: row, '01': row })).toEqual({ 1: { p1: 5 } });
  expect(sectionClocks({ meta: NaN, status: -1, bbb: { 1: { ...row, bingo: 6 } } })).toEqual({ bbb: { 1: { bingo: 6 } } });
});

it('validates the event envelope and isolates a bad trimmed group', () => {
  const { id, players, status, scores, options } = round;
  const trimmed = { id, players, status, scores, options };
  const event = {
    name: 'Cup', version: 1, code: 'EVENT123', expiresAt: 100, holes: round.holes, pots: {}, locked: true,
    groups: [{ room: 'ROOM1111', label: 'Good', round: trimmed },
      { room: 'ROOM2222', label: 'Bad', round: { ...trimmed, players: [null] } }],
  };
  const result = validateRemoteEvent(event);
  expect(result?.groups[0].round).toMatchObject(trimmed);
  expect(result?.groups[1].round).toBeNull();
  for (const invalid of [{ locked: 1 }, { code: '?' }, { version: 0 }, { expiresAt: Infinity },
    { groups: [null] }, { pots: { low: -1 } }, { name: 3 }, { holes: [] }]) {
    expect(validateRemoteEvent({ ...event, ...invalid })).toBeNull();
  }
});
