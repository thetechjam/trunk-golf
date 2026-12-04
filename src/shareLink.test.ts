import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Round } from './types';
import {
  SHARE_FORMAT,
  packRound,
  unpackRound,
  encodeRound,
  decodeRound,
  toBase32,
  fromBase32,
  shareUrl,
  shareUrlQR,
  sharedFromHash,
  linksSupported,
  fromPayload,
  MIN_SHARE_PAR,
  MAX_SHARE_PAR,
} from './shareLink';
import { decodeCourse, unpackCourse } from './shareCourse';
import { makeRound, player, holes18, scoresFrom, scrambleRound } from './games/testFixtures';
import { creditShot, driveStatus, teamShotStats } from './games/scramble';
import { computeSettlement } from './games/settlement';
import { computeLeague } from './games/league';
import { courseHandicapFor } from './games/handicap';
import { activeResults } from './games';

/**
 * Player ids that look like the real ones `uid()` makes, rather than the
 * fixtures' 'p1'/'p2' — the packed form uses `p0`, `p1` … for the rebuilt
 * players, so ids that collide with those would let a missed remapping pass.
 */
const ID = ['k3f9ab21', 'm7q2xz04', 'b8t5cc19', 'z1n6dd77'];

/** Four players, eighteen holes, three games, money on all of them. */
function fullRound(): Round {
  const hs = holes18();
  return makeRound({
    players: [
      { id: ID[0], name: 'Alex', handicap: 8, index: 7.4 },
      { id: ID[1], name: 'Sam', handicap: 14, index: 12.9 },
      { id: ID[2], name: 'Jordan', handicap: 4 },
      { id: ID[3], name: 'Casey', handicap: 21, index: 19.8 },
    ],
    holes: hs,
    games: ['skins', 'nassau', 'stableford'],
    options: {
      useNet: true,
      netByGame: { skins: false },
      stakes: { skins: 5, nassau: 20, stableford: 1 },
      allowanceByGame: { nassau: 90 },
      autoPress: true,
      nassau: { mode: '2v2', teamA: [ID[0], ID[1]], teamB: [ID[2], ID[3]] },
    },
    scores: scoresFrom(hs, {
      [ID[0]]: [4, 5, 3, 4, 6, 4, 4, 5, 4, 3, 4, 4, 5, 4, 4, 3, 5, 4],
      [ID[1]]: [5, 4, 4, 6, 5, 4, 5, 4, 5, 4, 5, 3, 4, 5, 4, 4, 4, 5],
      [ID[2]]: [4, 4, 3, 4, 4, 3, 4, 4, 4, 4, 3, 4, 4, 4, 5, 4, 4, 4],
      [ID[3]]: [6, 5, 5, 7, 6, 5, 6, 5, 4, 6, 5, 5, 6, 5, 5, 6, 5, 6],
    }),
  });
}

/**
 * The round as the engines see it, with every player id — in a value or as a
 * key — replaced by that player's position. Two rounds that compare equal this
 * way are the same round scored by the same people, whatever ids they carry.
 */
function shape(round: Round): unknown {
  const at = new Map(round.players.map((p, i) => [p.id, `#${i}`]));
  const swap = (v: unknown): unknown => {
    if (typeof v === 'string') return at.get(v) ?? v;
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).map(([k, value]) => [at.get(k) ?? k, swap(value)])
      );
    }
    return v;
  };
  return swap({ ...round, players: round.players.map(({ id: _id, ...rest }) => rest) });
}

describe('packing a round', () => {
  it('survives a round trip with every field intact', async () => {
    const round = fullRound();
    const payload = await encodeRound(round);
    expect(payload).not.toBeNull();
    const result = await decodeRound(payload!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.round.id).toBe(round.id);
    expect(result.round.date).toBe(round.date);
    expect(result.round.players.map((p) => p.name)).toEqual(['Alex', 'Sam', 'Jordan', 'Casey']);
    expect(shape(result.round)).toEqual(shape(round));
  });

  it('settles for exactly the same money on the other phone', async () => {
    // The test that matters. Everything above could pass while a stroke index
    // or a team landed a field out, and the group would settle up wrong.
    const round = { ...fullRound(), status: 'finished' as const };
    const result = await decodeRound((await encodeRound(round))!);
    if (!result.ok) throw new Error(result.error);

    const mine = computeSettlement(round);
    const theirs = computeSettlement(result.round);
    expect(theirs.active).toBe(mine.active);
    expect(theirs.transactions.map((t) => `${t.from}->${t.to} ${t.amount}`)).toEqual(
      mine.transactions.map((t) => `${t.from}->${t.to} ${t.amount}`)
    );
    expect(activeResults(result.round).map((r) => r.status)).toEqual(
      activeResults(round).map((r) => r.status)
    );
  });

  it('leaves no original player id anywhere in the payload', () => {
    // The guard for the one failure this format has: a player id lives in five
    // places besides the player list, and a sixth added later that nobody
    // remaps would ship a link whose Nassau has no teams.
    for (const round of [withEverything(), leagueRound()]) {
      const json = JSON.stringify(packRound(round));
      for (const id of ID) expect(json).not.toContain(id);
    }
  });

  it('carries the teams, the wolf and the presses to the right players', async () => {
    const result = await decodeRound((await encodeRound(withEverything()))!);
    if (!result.ok) throw new Error(result.error);
    const name = (id: string) => result.round.players.find((p) => p.id === id)?.name;

    expect(result.round.options.nassau?.teamA.map(name)).toEqual(['Alex', 'Sam']);
    expect(result.round.options.nassau?.teamB.map(name)).toEqual(['Jordan', 'Casey']);
    expect(result.round.options.vegas?.teamA.map(name)).toEqual(['Alex', 'Jordan']);
    expect(name(result.round.wolf[1].wolfPlayerId)).toBe('Casey');
    expect(result.round.wolf[1].choice).toEqual({
      type: 'partner',
      partnerId: result.round.players[0].id,
    });
    expect(result.round.wolf[2].choice).toEqual({ type: 'lone' });
    expect(result.round.presses).toEqual([7, 12]);
  });

  it('keeps a league night\u2019s pairings pointing at the right players', async () => {
    const result = await decodeRound((await encodeRound(leagueRound()))!);
    if (!result.ok) throw new Error(result.error);
    const name = (id: string) => result.round.players.find((p) => p.id === id)?.name;
    const league = result.round.options.league!;

    expect(league.pointsPerMatch).toBe(3);
    expect(league.teams.map((t) => t.name)).toEqual(['The Hackers', 'Fore Play']);
    expect(league.teams.map((t) => [name(t.aId), name(t.bId)])).toEqual([
      ['Alex', 'Sam'],
      ['Jordan', 'Casey'],
    ]);
    expect(computeLeague(result.round).teams.map((t) => t.points)).toEqual(
      computeLeague(leagueRound()).teams.map((t) => t.points)
    );
  });

  it('keeps a hole nobody has finished blank rather than guessing', async () => {
    const hs = holes18();
    const round = makeRound({
      players: [player(ID[0], 'Alex'), player(ID[1], 'Sam')],
      holes: hs,
      scores: scoresFrom(hs, {
        [ID[0]]: [4, 5, null, 4],
        [ID[1]]: [5, 4, 4, null],
      }),
    });
    const result = await decodeRound((await encodeRound(round))!);
    if (!result.ok) throw new Error(result.error);

    expect(result.round.scores[1]).toEqual({ p0: 4, p1: 5 });
    expect(result.round.scores[3].p0).toBeNull();
    expect(result.round.scores[3].p1).toBe(4);
    expect(result.round.scores[4].p1).toBeNull();
    expect(result.round.scores[18].p0).toBeNull();
  });

  it('refuses a score the format cannot carry rather than rounding it', async () => {
    const hs = holes18();
    const round = makeRound({
      players: [player(ID[0], 'Alex')],
      holes: hs,
      scores: scoresFrom(hs, { [ID[0]]: [99] }),
    });
    expect(packRound(round)).toBeNull();
    expect(await encodeRound(round)).toBeNull();
  });
});

/** Every id-carrying option at once, which is what the remap has to cover. */
function withEverything(): Round {
  const round = fullRound();
  return {
    ...round,
    games: ['skins', 'nassau', 'vegas', 'wolf'],
    presses: [7, 12],
    slope: 129,
    rating: 74.6,
    options: {
      ...round.options,
      matchPlay: { mode: '1v1', teamA: [ID[0]], teamB: [ID[2]] },
      vegas: { mode: '2v2', teamA: [ID[0], ID[2]], teamB: [ID[1], ID[3]] },
      vegasFlip: false,
    },
    wolf: {
      1: { wolfPlayerId: ID[3], choice: { type: 'partner', partnerId: ID[0] } },
      2: { wolfPlayerId: ID[0], choice: { type: 'lone' } },
      3: { wolfPlayerId: ID[1], choice: null },
    },
  };
}

/** A league night — the one format that names players outside `options.*` teams. */
function leagueRound(): Round {
  const round = fullRound();
  return {
    ...round,
    games: [],
    options: {
      ...round.options,
      nassau: undefined,
      league: {
        pointsPerMatch: 3,
        teams: [
          { name: 'The Hackers', aId: ID[0], bId: ID[1] },
          { name: 'Fore Play', aId: ID[2], bId: ID[3] },
        ],
      },
    },
  };
}

describe('reading a payload that cannot be trusted', () => {
  const payload = (over: Record<string, unknown>) => ({
    ...packRound(fullRound()),
    ...over,
  });

  it('refuses one written by a newer Trunk', () => {
    const result = unpackRound(payload({ v: SHARE_FORMAT + 1 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('newer version');
    // The app reads this as "fetch the newer build and try again".
    if (!result.ok) expect(result.newer).toBe(true);
  });

  it('refuses a game this build has no engine for', () => {
    // Dropping the game instead would settle the round for less money than it
    // was played for, with nothing on screen to say a game went missing.
    const result = unpackRound(payload({ g: ['skins', 'bingoBangoBongo'] }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('newer version');
    if (!result.ok) expect(result.newer).toBe(true);
  });

  it('refuses a score string that is the wrong length for the card', () => {
    const packed = packRound(fullRound())!;
    const result = unpackRound({ ...packed, s: [...packed.s.slice(1), '444'] });
    expect(result.ok).toBe(false);
    // Damaged is damaged: no newer build will read it either.
    if (!result.ok) expect(result.newer).toBeUndefined();
  });

  it('refuses a payload that is not a Trunk round at all', () => {
    expect(unpackRound(null).ok).toBe(false);
    expect(unpackRound('hello').ok).toBe(false);
    expect(unpackRound({}).ok).toBe(false);
    expect(unpackRound(payload({ p: [] })).ok).toBe(false);
    expect(unpackRound(payload({ h: [] })).ok).toBe(false);
  });

  it('falls back to the default for an option it cannot read', () => {
    const result = unpackRound(
      payload({
        o: {
          stablefordMode: 'banana',
          loneWolfMultiplier: 'lots',
          stakes: { skins: 'five', nassau: 20, bingoBangoBongo: 10 },
          useNet: 'yes',
        },
      })
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.round.options.stablefordMode).toBe('standard');
    expect(result.round.options.loneWolfMultiplier).toBe(2);
    expect(result.round.options.useNet).toBe(false);
    // The one readable stake survives; the string and the unknown game do not.
    expect(result.round.options.stakes).toEqual({ nassau: 20 });
  });

  it('drops a team that names a player who is not in the round', () => {
    // A phantom team member scores as a side that never holes out, handing
    // every hole to the opposition. Better to have no teams and say so.
    const result = unpackRound(
      payload({ o: { ...packRound(fullRound())!.o, nassau: { mode: '2v2', teamA: ['0', '9'], teamB: ['2', '3'] } } })
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.round.options.nassau).toBeUndefined();
  });

  it('drops a wolf hole whose wolf is not in the round', () => {
    const result = unpackRound(
      payload({ w: { 1: { wolfPlayerId: '9', choice: null }, 2: { wolfPlayerId: '0', choice: null } } })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.round.wolf[1]).toBeUndefined();
      expect(result.round.wolf[2].wolfPlayerId).toBe('p0');
    }
  });

  it('reports a damaged link instead of throwing', async () => {
    expect((await decodeRound('')).ok).toBe(false);
    expect((await decodeRound('!!!!')).ok).toBe(false);
    expect((await decodeRound('AAAAAAAAAAAA')).ok).toBe(false);

    // The realistic break: a messaging app wraps the link and only the first
    // line is copied.
    const whole = (await encodeRound(fullRound()))!;
    const result = await decodeRound(whole.slice(0, Math.floor(whole.length / 2)));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('damaged');
  });
});

describe('base32', () => {
  it('round-trips at every bit alignment', () => {
    for (let n = 0; n <= 16; n += 1) {
      const bytes = new Uint8Array(Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255));
      expect([...fromBase32(toBase32(bytes))!]).toEqual([...bytes]);
    }
  });

  it('round-trips the whole byte range', () => {
    const bytes = new Uint8Array(Array.from({ length: 256 }, (_, i) => i));
    expect([...fromBase32(toBase32(bytes))!]).toEqual([...bytes]);
  });

  it('uses only characters a QR code can spend eleven bits on two of', () => {
    const bytes = new Uint8Array(Array.from({ length: 64 }, (_, i) => (i * 7) & 255));
    expect(toBase32(bytes)).toMatch(/^[A-Z2-7]*$/);
  });

  it('reads back a payload that was upper-cased on the way through a QR', () => {
    const bytes = new Uint8Array([1, 2, 3, 250, 251, 252]);
    const text = toBase32(bytes);
    expect([...fromBase32(text.toLowerCase())!]).toEqual([...bytes]);
  });

  it('refuses characters that are not in the alphabet', () => {
    expect(fromBase32('ABC!')).toBeNull();
    expect(fromBase32('ABC1')).toBeNull(); // 0/1/8/9 are excluded by design
  });
});

describe('the link itself', () => {
  it('puts the round in the fragment, which never reaches a server', () => {
    const url = shareUrl('https://trunk.golf/', 'ABC234');
    expect(url).toBe('https://trunk.golf/#r=ABC234');
    expect(url.split('#')[0]).not.toContain('ABC234');
  });

  it('replaces a fragment already on the page rather than appending one', () => {
    expect(shareUrl('https://trunk.golf/#r=OLD', 'NEW')).toBe(
      'https://trunk.golf/#r=NEW'
    );
  });

  it('capitalises the whole URL for the QR, which still addresses the same page', () => {
    expect(shareUrlQR('https://trunk.golf/', 'ABC234')).toBe(
      'HTTPS://TRUNK.GOLF/#R=ABC234'
    );
  });

  it('reads the payload back out of a fragment, in either case', () => {
    expect(sharedFromHash('#r=ABC234')).toEqual({ kind: 'round', payload: 'ABC234' });
    expect(sharedFromHash('#R=ABC234')).toEqual({ kind: 'round', payload: 'ABC234' });
    expect(sharedFromHash('r=ABC234')).toEqual({ kind: 'round', payload: 'ABC234' });
    expect(sharedFromHash('')).toBeNull();
    expect(sharedFromHash('#play')).toBeNull();
    expect(sharedFromHash('#r=')).toBeNull();
  });

  it('tells a course apart from a round by the key', () => {
    expect(sharedFromHash('#c=ABC234')).toEqual({ kind: 'course', payload: 'ABC234' });
    expect(sharedFromHash('#C=ABC234')).toEqual({ kind: 'course', payload: 'ABC234' });
    // An unfamiliar key is not ours. Guessing at one would open a stranger's
    // link as a round.
    expect(sharedFromHash('#x=ABC234')).toBeNull();
  });

  it('writes a course link under its own key', () => {
    expect(shareUrl('https://trunk.golf/', 'ABC234', 'c')).toBe(
      'https://trunk.golf/#c=ABC234'
    );
    expect(shareUrlQR('https://trunk.golf/', 'ABC234', 'c')).toBe(
      'HTTPS://TRUNK.GOLF/#C=ABC234'
    );
  });
});

describe('how big the link gets', () => {
  it('keeps a four-ball on eighteen holes inside a scannable QR code', async () => {
    // Not a style preference: a QR code's size is set by how much it carries,
    // and past roughly a thousand alphanumeric characters it stops being
    // something a phone can read off another phone's screen. This is the
    // budget that keeps the format honest when a field is added to it. The
    // old origin still serves the app and is the longer of the two, so the
    // budget is measured against it.
    const url = shareUrlQR('https://pressgolf.netlify.app/', (await encodeRound(fullRound()))!);
    expect(url.length).toBeLessThan(900);
    expect(url).toMatch(/^[A-Z0-9:/.#=]+$/);
  });

  it('is far smaller than the round it carries', async () => {
    const round = fullRound();
    const payload = (await encodeRound(round))!;
    expect(payload.length).toBeLessThan(JSON.stringify(round).length / 2);
  });
});

describe('junk over a link', () => {
  const four = ['Al', 'Bo', 'Cy', 'Di'];

  /** A round with junk on it, players carrying ids a receiver will not reuse. */
  const withJunk = (): Round => ({
    ...makeRound({
      players: four.map((name, i) => player(`mine-${i}`, name)),
      holes: holes18(),
      games: ['junk'],
      options: { stakes: { junk: 2 } },
    }),
    junk: {
      3: { 'mine-0': ['greenie', 'sandie'], 'mine-2': ['polie'] },
      11: { 'mine-1': ['barkie'] },
    },
  });

  it('arrives claimed against the same people it left', () => {
    // Junk is keyed by player id, and the receiver mints their own — so a
    // round that keeps the sender's ids pays the wrong people, or nobody.
    const result = unpackRound(packRound(withJunk())!);
    if (!result.ok) throw new Error(result.error);
    const { round } = result;

    const by = (name: string) => round.players.find((p) => p.name === name)!.id;
    expect(round.junk?.[3]?.[by('Al')]).toEqual(['greenie', 'sandie']);
    expect(round.junk?.[3]?.[by('Cy')]).toEqual(['polie']);
    expect(round.junk?.[11]?.[by('Bo')]).toEqual(['barkie']);
    expect(computeSettlement(round).totals[by('Al')]).toBe(
      computeSettlement(withJunk()).totals['mine-0']
    );
  });

  it('costs nothing in a round with no junk on it', () => {
    const packed = packRound(makeRound({ players: [player('a', 'Al'), player('b', 'Bo')] }));
    expect(packed).not.toBeNull();
    expect('j' in packed!).toBe(false);
  });

  it('drops a claim on a player position nobody occupies', () => {
    // A truncated or hand-edited link: counted, it would pay a phantom.
    const packed = packRound(withJunk())!;
    packed.j = { 3: { '9': ['greenie'], '0': ['sandie'] } } as typeof packed.j;
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    const ids = Object.keys(result.round.junk?.[3] ?? {});
    expect(ids).toEqual([result.round.players[0].id]);
  });

  it('drops a kind this version cannot name', () => {
    const packed = packRound(withJunk())!;
    packed.j = { 3: { '0': ['sandie', 'moonshot'] } } as typeof packed.j;
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.junk?.[3]?.[result.round.players[0].id]).toEqual(['sandie']);
  });

  it('leaves the round with no junk at all rather than an empty shell', () => {
    const packed = packRound(withJunk())!;
    packed.j = { 3: { '9': ['greenie'] } } as typeof packed.j;
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.junk).toBeUndefined();
  });
});

describe('league pick-ups over a link', () => {
  const withPickups = (): Round => ({
    ...makeRound({
      players: ['Al', 'Bo', 'Cy', 'Di'].map((name, i) => player(`mine-${i}`, name, 5)),
      holes: holes18().slice(0, 9),
      options: {
        league: {
          pointsPerMatch: 1,
          teams: [
            { aId: 'mine-0', bId: 'mine-1' },
            { aId: 'mine-2', bId: 'mine-3' },
          ],
        },
      },
      scores: { 1: { 'mine-0': 9, 'mine-1': 4, 'mine-2': 5, 'mine-3': 4 } },
    }),
    pickups: { 1: ['mine-0'] },
  });

  it('arrives against the same player it left', () => {
    const result = unpackRound(packRound(withPickups())!);
    if (!result.ok) throw new Error(result.error);
    const al = result.round.players.find((p) => p.name === 'Al')!.id;
    expect(result.round.pickups).toEqual({ 1: [al] });
  });

  it('costs nothing in a round with no pick-ups', () => {
    const packed = packRound(makeRound({ players: [player('a', 'Al'), player('b', 'Bo')] }));
    expect('x' in packed!).toBe(false);
  });

  it('drops a pick-up on a player position nobody occupies', () => {
    const packed = packRound(withPickups())!;
    packed.x = { 1: ['9', '2'] };
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.pickups).toEqual({ 1: [result.round.players[2].id] });
  });
});

describe('a league night one short, called for darkness, over a link', () => {
  const round = (): Round =>
    makeRound({
      players: [player('mine-a', 'Al', 6), player('mine-c', 'Cy', 2), player('mine-d', 'Di', 8)],
      holes: holes18().slice(0, 9),
      options: {
        league: {
          pointsPerMatch: 1,
          ended: true,
          teams: [
            { aId: 'mine-a', bId: '', absent: 'b', absentName: 'Bo' },
            { aId: 'mine-c', bId: 'mine-d' },
          ],
        },
      },
    });

  it('keeps the absent slot empty rather than turning it into the first player', () => {
    const result = unpackRound(packRound(round())!);
    if (!result.ok) throw new Error(result.error);
    const [t1, t2] = result.round.options.league!.teams;
    const name = (id: string) => result.round.players.find((p) => p.id === id)?.name;
    expect(t1.bId).toBe('');
    expect(t1.absent).toBe('b');
    expect(t1.absentName).toBe('Bo');
    expect(name(t1.aId)).toBe('Al');
    expect([name(t2.aId), name(t2.bId)]).toEqual(['Cy', 'Di']);
    expect(result.round.options.league!.ended).toBe(true);
  });

  it("carries a first-night player's flag against the same player", () => {
    const r = round();
    r.options.league!.firstNight = ['mine-d'];
    const result = unpackRound(packRound(r)!);
    if (!result.ok) throw new Error(result.error);
    const di = result.round.players.find((p) => p.name === 'Di')!;
    expect(result.round.options.league!.firstNight).toEqual([di.id]);
  });
});

describe('hole numbers over a link', () => {
  const backNine = (): Round => ({
    ...makeRound({
      players: ['Al', 'Bo', 'Cy', 'Di'].map((name, i) => player(`mine-${i}`, name, 5)),
      // A league night on the back nine: holes 10–18, with everything keyed
      // by those numbers.
      holes: holes18().slice(9),
      options: {
        league: {
          pointsPerMatch: 1,
          teams: [
            { aId: 'mine-0', bId: 'mine-1' },
            { aId: 'mine-2', bId: 'mine-3' },
          ],
        },
      },
      scores: { 12: { 'mine-0': 9, 'mine-1': 4, 'mine-2': 5, 'mine-3': 4 } },
    }),
    pickups: { 12: ['mine-0'] },
  });

  it('keeps a back nine on holes 10–18, so an X on the 12th is still on the 12th', () => {
    const result = unpackRound(packRound(backNine())!);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.holes.map((h) => h.number)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    const al = result.round.players.find((p) => p.name === 'Al')!.id;
    expect(result.round.pickups).toEqual({ 12: [al] });
    expect(result.round.scores[12][al]).toBe(9);
    expect(computeLeague(result.round).teams.map((t) => t.points)).toEqual(
      computeLeague(backNine()).teams.map((t) => t.points)
    );
  });

  it('costs nothing on a round whose holes are 1..N', () => {
    expect('hn' in packRound(fullRound())!).toBe(false);
  });

  it('falls back to 1..N when the numbers it is handed are not sound', () => {
    const packed = packRound(backNine())!;
    packed.hn = [10, 10, 12, 13, 14, 15, 16, 17, 18];
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.holes.map((h) => h.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe('a nine played off an eighteen-hole rating, over a link', () => {
  it('still turns each Index into the same strokes on the other phone', () => {
    const round = makeRound({
      players: [
        { id: 'mine-0', name: 'Al', index: 18.0 },
        { id: 'mine-1', name: 'Bo', index: 4.2 },
      ],
      holes: holes18().slice(0, 9),
      slope: 125,
      rating: 72.0,
      ratingHoles: 18,
      options: { useNet: true },
    });
    const before = round.players.map((p) => courseHandicapFor(round, p));
    expect(before[0]).toBeGreaterThan(0);
    const result = unpackRound(packRound(round)!);
    if (!result.ok) throw new Error(result.error);
    expect(result.round.ratingHoles).toBe(18);
    expect(result.round.players.map((p) => courseHandicapFor(result.round, p))).toEqual(before);
  });

  it('costs nothing when the rating covers the holes played', () => {
    const packed = packRound(makeRound({ holes: holes18(), slope: 125, rating: 72.0, ratingHoles: 18 }))!;
    expect('rh' in packed).toBe(false);
  });
});

describe('what a link may carry', () => {
  const payload = (over: Record<string, unknown>) => ({ ...packRound(fullRound()), ...over });
  const withPar = (par: unknown) => {
    const packed = packRound(fullRound())!;
    return { ...packed, h: [[par, 1], ...packed.h.slice(1)] };
  };

  it('refuses a par that is not a hole', () => {
    // A par of 0 or 72 — the course total leaking into a hole — reaches every
    // net score, Stableford point and Quota target in the round. The old
    // check was `typeof number`, which all of these pass.
    for (const bad of [0, 1, 8, 72, -4, 4.5, '4', null]) {
      expect(unpackRound(withPar(bad)).ok, String(bad)).toBe(false);
    }
  });

  it('keeps the rare pars the course checker only flags', () => {
    for (const par of [MIN_SHARE_PAR, 3, 4, 5, 6, MAX_SHARE_PAR]) {
      const result = unpackRound(withPar(par));
      expect(result.ok, String(par)).toBe(true);
      if (result.ok) expect(result.round.holes[0].par).toBe(par);
    }
  });

  it('refuses a date that is not a yyyy-mm-dd', () => {
    // History shelves rounds by the year and month in this string.
    for (const bad of ['2026-13-45', '2026-02-30', 'yesterday', '2026-7-1', '', 20260701]) {
      expect(unpackRound(payload({ d: bad })).ok, String(bad)).toBe(false);
    }
  });

  it('reads a date the way the rest of the app writes one', () => {
    const result = unpackRound(payload({ d: '2026-02-28' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.round.date).toBe('2026-02-28');
  });

  it('holds a course link to the same pars', () => {
    const packed = { v: 1, n: 'Links', h: [[4, 1], [3, 2]] };
    expect(unpackCourse(packed).ok).toBe(true);
    expect(unpackCourse({ ...packed, h: [[0, 1], [3, 2]] }).ok).toBe(false);
    expect(unpackCourse({ ...packed, h: [[4, 1], [9, 2]] }).ok).toBe(false);
  });
});

describe('a browser that cannot deflate', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is not the one the suite runs in', () => {
    expect(linksSupported()).toBe(true);
  });

  it('says which browser to update, rather than rejecting a promise nobody catches', async () => {
    // Safari before 16.4 has no CompressionStream. The decoder used to throw
    // a ReferenceError from inside the stream, and the arrival screen sat on
    // "Opening round…" for good.
    vi.stubGlobal('DecompressionStream', undefined);
    expect(linksSupported()).toBe(false);
    expect(await fromPayload('ABC234')).toBeNull();

    const round = await decodeRound('ABC234');
    expect(round.ok).toBe(false);
    if (!round.ok) expect(round.error).toMatch(/Safari 16\.4/);

    const course = await decodeCourse('ABC234');
    expect(course.ok).toBe(false);
    if (!course.ok) expect(course.error).toMatch(/Safari 16\.4/);
  });

  it('needs both halves of the pair', () => {
    vi.stubGlobal('CompressionStream', undefined);
    expect(linksSupported()).toBe(false);
  });
});

describe('a scramble over a link', () => {
  /**
   * Three teams on a shotgun start from the 7th — holes 7..18 then 1..6, so
   * the `hn` path carries them — with real-looking ids, a minimum, a stake
   * and credits on holes either side of the turn.
   */
  const shotgun = (): Round => {
    const hs = holes18();
    const rotated = [...hs.slice(6), ...hs.slice(0, 6)];
    const [a, b, c] = ID;
    let r = scrambleRound({
      holes: rotated,
      teams: [
        { id: a, name: 'Jesse & Sam', members: ['Jesse', 'Sam', 'Al', 'Cy'] },
        { id: b, name: 'The Bombers', members: ['Di', 'Ed'] },
        { id: c, name: 'Flo & Gus', members: ['Flo', 'Gus', 'Hal'] },
      ],
      minDrives: 3,
      stake: 10,
      scores: {
        7: { [a]: 4, [b]: 5, [c]: 4 },
        8: { [a]: 3, [b]: 4, [c]: 5 },
        1: { [a]: 4, [b]: 4 },
      },
    });
    const taps: [number, string, number, number][] = [
      [7, a, 0, 3],
      [7, a, 3, 1],
      [8, a, 0, 0],
      [8, a, 2, 2],
      [7, b, 0, 1],
      [8, c, 1, 2],
      [1, a, 0, 3],
      [1, b, 2, 0],
    ];
    for (const [hole, team, shot, member] of taps) r = creditShot(r, hole, team, shot, member);
    return r;
  };

  it('arrives with the same teams, members, minimum and credits', () => {
    const packed = packRound(shotgun())!;
    expect(packed.hn).toBeDefined();
    const result = unpackRound(packed);
    if (!result.ok) throw new Error(result.error);
    const { round } = result;
    expect(round.holes.map((h) => h.number)).toEqual(shotgun().holes.map((h) => h.number));
    // Scores aside (a link writes every unplayed cell as null), the same round.
    expect(shape({ ...round, scores: {} })).toEqual(shape({ ...shotgun(), scores: {} }));
    const by = (name: string) => round.players.find((p) => p.name === name)!.id;
    expect(round.options.scramble?.teams.map((t) => [t.id, t.members])).toEqual([
      [by('Jesse & Sam'), ['Jesse', 'Sam', 'Al', 'Cy']],
      [by('The Bombers'), ['Di', 'Ed']],
      [by('Flo & Gus'), ['Flo', 'Gus', 'Hal']],
    ]);
    expect(round.options.scramble?.minDrives).toBe(3);
    expect(round.shots?.[7]?.[by('Jesse & Sam')]).toEqual([3, -1, -1, 1]);
    expect(round.shots?.[1]?.[by('The Bombers')]).toEqual([-1, -1, 0]);
    expect(round.scores[8][by('Jesse & Sam')]).toBe(3);
    expect(round.scores[1][by('Flo & Gus')]).toBeNull();
  });

  it('tells the same story about the drives, and settles for the same money', () => {
    const mine = shotgun();
    const result = unpackRound(packRound(mine)!);
    if (!result.ok) throw new Error(result.error);
    mine.players.forEach((p, i) => {
      const theirs = result.round.players[i].id;
      expect(driveStatus(result.round, theirs)).toEqual(driveStatus(mine, p.id));
      expect({ ...teamShotStats(result.round, theirs), teamId: '' }).toEqual({
        ...teamShotStats(mine, p.id),
        teamId: '',
      });
    });
    const money = (r: Round) =>
      computeSettlement(r).transactions.map((t) => `${t.from}->${t.to} ${t.amount}`);
    expect(money(result.round)).toEqual(money(mine));
    expect(activeResults(result.round)[0].title).toBe('Scramble');
  });

  it('leaves no original team id anywhere in the payload', () => {
    // The guard on `mapPlayerIds`, for the two places a scramble adds.
    const json = JSON.stringify(packRound(shotgun()));
    for (const id of ID) expect(json).not.toContain(id);
  });

  it('packs credits as one character a shot, and costs nothing without them', () => {
    const packed = packRound(shotgun())!;
    expect(packed.sh?.[7]).toEqual({ 0: '3..1', 1: '1' });
    const bare = packRound(scrambleRound())!;
    expect('sh' in bare).toBe(false);
    expect('sh' in packRound(fullRound())!).toBe(false);
    expect('scramble' in packRound(fullRound())!.o).toBe(false);
  });

  describe('from a payload that cannot be trusted', () => {
    /** The shotgun round's payload with its scramble setup replaced. */
    const withSetup = (scramble: unknown) => {
      const packed = packRound(shotgun())!;
      return { ...packed, o: { ...packed.o, scramble } as typeof packed.o };
    };
    const open = (payload: unknown): Round => {
      const result = unpackRound(payload);
      if (!result.ok) throw new Error(result.error);
      return result.round;
    };
    const teams = (...members: unknown[]) => members.map((m, i) => ({ id: String(i), members: m }));

    it.each([
      ['a team index nobody occupies', { teams: [{ id: '9', members: ['Al', 'Bo'] }] }],
      ['a team of one', { teams: teams(['Al']) }],
      ['a team of five', { teams: teams(['A', 'B', 'C', 'D', 'E']) }],
      ['a member who is not a name', { teams: teams(['Al', 7]) }],
      ['one team listed twice', { teams: [{ id: '0', members: ['Al', 'Bo'] }, { id: '0', members: ['Cy', 'Di'] }] }],
      ['no teams', { teams: [] }],
      ['five teams', { teams: teams(['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h'], ['i', 'j']) }],
      ['a minimum of none', { teams: teams(['Al', 'Bo']), minDrives: 0 }],
      ['a minimum past eighteen', { teams: teams(['Al', 'Bo']), minDrives: 19 }],
      ['a fractional minimum', { teams: teams(['Al', 'Bo']), minDrives: 2.5 }],
      ['a minimum in words', { teams: teams(['Al', 'Bo']), minDrives: '3' }],
      ['teams that are not a list', { teams: 'Al & Bo' }],
    ])('drops a setup with %s, and still opens the round', (_, scramble) => {
      const round = open(withSetup(scramble));
      expect(round.options.scramble).toBeUndefined();
      // Without the setup the credits refer to nothing, so they go too.
      expect(round.shots).toBeUndefined();
      expect(round.players.map((p) => p.name)).toEqual(['Jesse & Sam', 'The Bombers', 'Flo & Gus']);
      expect(round.games).toEqual(['strokePlay']);
    });

    it('keeps a sound setup with no minimum', () => {
      const round = open(withSetup({ teams: teams(['Al', 'Bo'], ['Cy', 'Di', 'Ed']) }));
      expect(round.options.scramble).toEqual({
        teams: [
          { id: 'p0', members: ['Al', 'Bo'] },
          { id: 'p1', members: ['Cy', 'Di', 'Ed'] },
        ],
      });
    });

    it('reads a credit to a member the team does not have, or a stray character, as not said', () => {
      const packed = packRound(shotgun())!;
      // Team 1 is The Bombers: two members, so 2 and 3 are not theirs.
      packed.sh = { 7: { 0: '3x.1', 1: '2.0' }, 8: { 1: '3' } };
      const round = open(packed);
      expect(round.shots).toEqual({ 7: { p0: [3, -1, -1, 1], p1: [-1, -1, 0] } });
    });

    it('drops credits for a team the setup does not have, or that are not text', () => {
      const packed = packRound(shotgun())!;
      packed.sh = { 7: { 9: '0', 0: [1] as unknown as string }, 8: { 2: '1' } };
      const round = open(packed);
      expect(round.shots).toEqual({ 8: { p2: [1] } });
    });

    it('drops credits that arrive without a setup', () => {
      const packed = packRound(shotgun())!;
      const { scramble: _s, ...o } = packed.o;
      const round = open({ ...packed, o });
      expect(round.options.scramble).toBeUndefined();
      expect(round.shots).toBeUndefined();
    });
  });
});

describe('sixes and bingo bango bongo over a link', () => {
  it('remaps bbb player ids and preserves sixes & bbb settlement', async () => {
    const base = fullRound();
    const round: Round = {
      ...base,
      games: ['sixes', 'bbb'],
      options: { ...base.options, stakes: { sixes: 10, bbb: 2 } },
      bbb: {
        1: { bingo: ID[0], bango: ID[2], bongo: ID[3] },
        5: { bingo: ID[1], bongo: ID[0] },
      },
    };
    const packed = packRound(round)!;
    const raw = JSON.stringify(packed);
    for (const id of ID) expect(raw).not.toContain(id);

    const payload = await encodeRound(round);
    const decoded = await decodeRound(payload!);
    if (!decoded.ok) throw new Error(decoded.error);
    expect(decoded.round.bbb).toEqual({
      1: { bingo: 'p0', bango: 'p2', bongo: 'p3' },
      5: { bingo: 'p1', bongo: 'p0' },
    });
    const beforeNet = Object.values(computeSettlement(round).totals);
    const afterNet = Object.values(computeSettlement(decoded.round).totals);
    expect(afterNet).toEqual(beforeNet);
  });
});
