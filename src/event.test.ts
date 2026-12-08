import { describe, it, expect } from 'vitest';
import type { Round } from './types';
import {
  computeEventBoard,
  eventField,
  eventSummary,
  groupLabel,
  groupProgress,
  payoutPlaces,
  type EventInfo,
} from './event';
import { eventFromHash, eventShareUrl, eventTemplate, parseEventCode } from './eventSync';
import { makeRound, player, holes, scoresFrom } from './games/testFixtures';

const HOLES = holes(3);

/** A group whose players each shoot the same score on every hole. */
function group(room: string, cards: Record<string, number[]>, over: Partial<Round> = {}): EventInfo['groups'][number] {
  const ps = Object.keys(cards).map((name, i) => player(`p${i}`, name));
  const per: Record<string, number[]> = {};
  ps.forEach((p) => (per[p.id] = cards[p.name]));
  return {
    room,
    label: `${ps[0].name}’s group`,
    round: { ...makeRound({ players: ps, holes: HOLES, scores: scoresFrom(HOLES, per) }), ...over },
  };
}

const event = (groups: EventInfo['groups'], pots: EventInfo['pots'] = {}): EventInfo => ({
  code: 'EVENT123',
  version: 1,
  expiresAt: 0,
  name: 'Saturday Game',
  course: 'Pine Hollow',
  holes: HOLES,
  pots,
  groups,
});

describe('payoutPlaces', () => {
  it('pays deeper as the field grows', () => {
    expect(payoutPlaces(4)).toEqual([100]);
    expect(payoutPlaces(5)).toEqual([100]);
    expect(payoutPlaces(6)).toEqual([60, 40]);
    expect(payoutPlaces(11)).toEqual([60, 40]);
    expect(payoutPlaces(12)).toEqual([50, 30, 20]);
  });
});

describe('eventField', () => {
  it('puts every group on one card under ids that cannot collide', () => {
    // Both groups use p0/p1 for their own players, as any two phones might.
    const field = eventField(
      event([group('ROOMA', { Al: [4, 4, 4], Bo: [5, 5, 5] }), group('ROOMB', { Cy: [3, 4, 5], Di: [4, 4, 4] })])
    );
    expect(field.players.map((p) => p.id)).toEqual(['ROOMA:p0', 'ROOMA:p1', 'ROOMB:p0', 'ROOMB:p1']);
    expect(field.scores[1]['ROOMB:p0']).toBe(3);
    expect(field.scores[1]['ROOMA:p0']).toBe(4);
  });

  it('leaves out a group whose live room has gone', () => {
    const field = eventField(
      event([group('ROOMA', { Al: [4, 4, 4] }), { room: 'ROOMB', label: 'Gone', round: null }])
    );
    expect(field.players.map((p) => p.name)).toEqual(['Al']);
  });

  it('copies pickups onto the field card so X holes stay ineligible for skins', () => {
    const a = group('ROOMA', { Al: [4, 4, 4] }, { pickups: { 1: ['p0'] } });
    const b = group('ROOMB', { Cy: [5, 4, 4] });
    const field = eventField(event([a, b]));
    expect(field.pickups).toEqual({ 1: ['ROOMA:p0'] });
    const board = computeEventBoard(event([a, b]));
    // Al picked up on hole 1, so Cy's 5 wins hole 1's skin instead.
    expect(board.rows.find((r) => r.name === 'Cy')!.skins).toBe(1);
    expect(board.rows.find((r) => r.name === 'Al')!.skins).toBe(0);
  });

  it('is finished only when every group that is still there has finished', () => {
    const a = group('ROOMA', { Al: [4, 4, 4] }, { status: 'finished' });
    const b = group('ROOMB', { Cy: [4, 4, 4] });
    expect(eventField(event([a, b])).status).toBe('in_progress');
    expect(eventField(event([a, { ...b, round: { ...b.round!, status: 'finished' } }])).status).toBe('finished');
    expect(eventField(event([])).status).toBe('in_progress');
  });
});

describe('computeEventBoard', () => {
  it('ranks the whole field against par, with ties sharing a position', () => {
    const board = computeEventBoard(
      event([group('ROOMA', { Al: [4, 4, 4], Bo: [5, 5, 5] }), group('ROOMB', { Cy: [3, 4, 4], Di: [4, 4, 4] })])
    );
    expect(board.rows.map((r) => [r.pos, r.name, r.toPar])).toEqual([
      ['1', 'Cy', -1],
      ['T2', 'Al', 0],
      ['T2', 'Di', 0],
      ['4', 'Bo', 3],
    ]);
    expect(board.rows[0].group).toBe('Cy’s group');
  });

  it('counts a skin only on a hole every group has played', () => {
    // Cy has hole 1 alone at 3; nobody has hole 2 alone; group B has not
    // played hole 3, so Al's lone 3 there is not a skin yet.
    const board = computeEventBoard(
      event([group('ROOMA', { Al: [4, 4, 3], Bo: [5, 4, 5] }), group('ROOMB', { Cy: [3, 4], Di: [4, 5] })])
    );
    expect(board.skinsWon).toBe(1);
    expect(board.rows.find((r) => r.name === 'Cy')!.skins).toBe(1);
    expect(board.rows.find((r) => r.name === 'Al')!.skins).toBe(0);
  });

  it('splits the skins pot by skins won, to the cent', () => {
    // Hole 1 Cy alone, hole 2 halved and carried, hole 3 Al alone for two.
    const board = computeEventBoard(
      event(
        [group('ROOMA', { Al: [4, 4, 3], Bo: [5, 4, 5] }), group('ROOMB', { Cy: [3, 4, 4], Di: [4, 5, 5] })],
        { skins: 10 }
      )
    );
    expect(board.skinsPot).toBe(40);
    expect(board.skinsWon).toBe(3);
    const pay = Object.fromEntries(board.rows.map((r) => [r.name, r.skinsPay]));
    expect(pay.Al).toBeCloseTo(26.67, 2);
    expect(pay.Cy).toBeCloseTo(13.33, 2);
    expect(pay.Al + pay.Cy).toBeCloseTo(40, 2);
  });

  it('pays the low pot winner-take-all in a small field and nets off the buy-in', () => {
    const board = computeEventBoard(
      event(
        [group('ROOMA', { Al: [4, 4, 4], Bo: [5, 5, 5] }), group('ROOMB', { Cy: [3, 4, 4], Di: [4, 4, 4] })],
        { low: 5 }
      )
    );
    expect(board.lowPot).toBe(20);
    const net = Object.fromEntries(board.rows.map((r) => [r.name, r.net]));
    expect(net).toEqual({ Cy: 15, Al: -5, Di: -5, Bo: -5 });
    expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('has tied players split the places they cover between them', () => {
    // Six players pay 60/40. Two tie for first: they share first and second.
    const board = computeEventBoard(
      event(
        [
          group('ROOMA', { Al: [3, 4, 4], Bo: [3, 4, 4], Ed: [5, 5, 5] }),
          group('ROOMB', { Cy: [4, 4, 4], Di: [4, 4, 5], Fay: [5, 5, 6] }),
        ],
        { low: 10 }
      )
    );
    expect(board.places).toEqual([60, 40]);
    const pay = Object.fromEntries(board.rows.map((r) => [r.name, r.lowPay]));
    expect(pay.Al).toBe(30);
    expect(pay.Bo).toBe(30);
    expect(pay.Cy).toBe(0);
  });

  it('scores net off each group’s own handicaps when the event is net', () => {
    const a = group('ROOMA', { Al: [5, 5, 5] });
    a.round = { ...a.round!, players: [player('p0', 'Al', 3)] };
    const b = group('ROOMB', { Cy: [4, 4, 5] });
    const gross = computeEventBoard(event([a, b]));
    const net = computeEventBoard(event([a, b], { net: true }));
    expect(gross.rows[0].name).toBe('Cy');
    // Three strokes over three holes: Al's 15 is a net 12, level par.
    expect(net.rows[0].name).toBe('Al');
    expect(net.rows[0].toPar).toBe(0);
    expect(net.rows[0].gross).toBe(15);
  });

  it('puts somebody yet to score at the bottom, unranked', () => {
    const board = computeEventBoard(
      event([group('ROOMA', { Al: [6] }), group('ROOMB', { Cy: [] })])
    );
    expect(board.rows.map((r) => [r.name, r.pos, r.thru])).toEqual([
      ['Al', '1', 1],
      ['Cy', '', 0],
    ]);
  });

  it('keeps net zero-sum when no skins have been won', () => {
    // Every hole is tied so 0 skins are won; skins buy-ins must not leave everyone negative.
    const board = computeEventBoard(
      event(
        [group('ROOMA', { Al: [4, 4, 4], Bo: [5, 5, 5] }), group('ROOMB', { Cy: [4, 4, 4], Di: [5, 5, 5] })],
        { skins: 10, low: 5 }
      )
    );
    expect(board.skinsWon).toBe(0);
    const net = Object.fromEntries(board.rows.map((r) => [r.name, r.net]));
    // Low pot ($20) splits between Al and Cy ($10 each), minus only the $5 low buy-in.
    expect(net).toEqual({ Al: 5, Cy: 5, Bo: -5, Di: -5 });
    expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);

    const skinsOnly = computeEventBoard(
      event(
        [group('ROOMA', { Al: [4, 4, 4], Bo: [5, 5, 5] }), group('ROOMB', { Cy: [4, 4, 4], Di: [5, 5, 5] })],
        { skins: 10 }
      )
    );
    expect(skinsOnly.rows.every((r) => r.net === 0)).toBe(true);
  });

  it('scores a scramble event by team, showing members under each team name', () => {
    const makeTeamRound = (id: string, teamName: string, members: string[], scores: number[]): Round => ({
      ...makeRound({
        players: [player('t1', teamName)],
        holes: HOLES,
        scores: scoresFrom(HOLES, { t1: scores }),
      }),
      id,
      options: {
        useNet: false,
        stablefordMode: 'standard',
        loneWolfMultiplier: 2,
        blindWolfMultiplier: 3,
        stakes: {},
        scramble: { teams: [{ id: 't1', members }], minDrives: 2 },
      },
    });
    const rA = makeTeamRound('rA', 'Team Eagle', ['Al', 'Bo', 'Cy', 'Di'], [3, 4, 4]);
    const rB = makeTeamRound('rB', 'Fairway Crew', ['Ed', 'Fay', 'Gus', 'Hal'], [4, 4, 4]);
    expect(groupLabel(rA)).toBe('Team Eagle');

    const info: EventInfo = {
      ...event(
        [
          { room: 'ROOMA', label: groupLabel(rA), round: rA },
          { room: 'ROOMB', label: groupLabel(rB), round: rB },
        ],
        { skins: 20, low: 40 }
      ),
      format: 'scramble',
      minDrives: 2,
    };
    const board = computeEventBoard(info);
    expect(board.scramble).toBe(true);
    expect(board.lowPot).toBe(80);
    expect(board.skinsPot).toBe(40);
    expect(board.rows.map((r) => [r.pos, r.name, r.group, r.toPar, r.skins])).toEqual([
      ['1', 'Team Eagle', 'Al, Bo, Cy, Di', -1, 1],
      ['2', 'Fairway Crew', 'Ed, Fay, Gus, Hal', 0, 0],
    ]);

    const summary = eventSummary(info, board);
    expect(summary).toContain('Scramble · 2 teams');
  });

  it('is an empty board, not an error, before any group has joined', () => {
    const board = computeEventBoard(event([], { skins: 10, low: 5 }));
    expect(board.rows).toEqual([]);
    expect(board.lowPot).toBe(0);
    expect(board.final).toBe(false);
  });

  it('computes net board cleanly when per-group holes were stripped on the wire', () => {
    const info = event(
      [
        {
          room: 'ROOMA',
          label: 'Group 1',
          round: {
            id: 'r1',
            players: [{ id: 'p1', name: 'Al', index: 18.0 }],
            scores: { 1: { p1: 4 }, 2: { p1: 4 }, 3: { p1: 4 } },
            slope: 113,
            rating: 12,
            status: 'in_progress',
          } as unknown as Round,
        },
      ],
      { net: true }
    );
    const board = computeEventBoard(info);
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0].thru).toBe(3);
  });
});

describe('event labels and text', () => {
  it('names a group after its first player', () => {
    expect(groupLabel(makeRound({ players: [player('a', 'Al'), player('b', 'Bo')] }))).toBe('Al’s group');
  });

  it('says how far a group has got', () => {
    const g = group('ROOMA', { Al: [4, 4], Bo: [4] });
    expect(groupProgress(g.round, HOLES)).toBe('thru 1');
    expect(groupProgress({ ...g.round!, status: 'finished' }, HOLES)).toBe('finished');
    expect(groupProgress(makeRound({ holes: HOLES }), HOLES)).toBe('not started');
    expect(groupProgress(null, HOLES)).toBe('live link ended');
  });

  it('writes the board out for the group chat, with the link last', () => {
    const info = event(
      [group('ROOMA', { Al: [4, 4, 3], Bo: [5, 4, 5] }), group('ROOMB', { Cy: [3, 4, 4], Di: [4, 5, 5] })],
      { skins: 10, low: 5 }
    );
    const text = eventSummary(info, computeEventBoard(info));
    expect(text).toContain('Saturday Game — Pine Hollow');
    expect(text).toContain('4 players · 2 groups');
    expect(text).toContain('Skins — $40 pot');
    expect(text.trim().endsWith('via Trunk · trunk.golf')).toBe(true);
  });
});

describe('event links', () => {
  it('reads an event code from the hash and nothing else', () => {
    expect(eventFromHash('#event=abcd2345')).toBe('ABCD2345');
    expect(eventFromHash('#live=ABCD2345')).toBeNull();
    expect(eventFromHash('#event=no')).toBeNull();
    expect(eventFromHash('')).toBeNull();
  });

  it('extracts a code from bare input, hyphenated text, or a pasted invite URL', () => {
    expect(parseEventCode('abcd2345')).toBe('ABCD2345');
    expect(parseEventCode('abcd-2345')).toBe('ABCD2345');
    expect(parseEventCode('  ab cd 2345  ')).toBe('ABCD2345');
    expect(parseEventCode('https://trunk.golf/#event=abcd2345')).toBe('ABCD2345');
    expect(parseEventCode('#event=ABCD2345')).toBe('ABCD2345');
    expect(parseEventCode('bad')).toBeNull();
    expect(parseEventCode('')).toBeNull();
  });

  it('builds a link that drops whatever fragment the page had', () => {
    expect(eventShareUrl('https://trunk.golf/#live=OLD', 'abcd2345')).toBe(
      'https://trunk.golf/#event=ABCD2345'
    );
  });

  it('makes a template that carries the course and nobody to play it', () => {
    const t = eventTemplate({ ...event([]), slope: 128, rating: 35.4 });
    expect(t.course).toBe('Pine Hollow');
    expect(t.holes).toEqual(HOLES);
    expect(t.slope).toBe(128);
    expect(t.players).toEqual([]);
  });
});
