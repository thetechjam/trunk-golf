import type { Round } from './types';
import { DEFAULT_OPTIONS } from './types';
import { todayIso } from './roundDate';

/** The id every sample round carries, so one is recognisable without the flag. */
export const SAMPLE_ID = 'sample-round';

const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5];
const INDEXES = [3, 7, 9, 1, 5, 2, 8, 6, 4];

/**
 * Six holes already played, in player order. Chosen so the first screen shows
 * every part of skins at once: two holes won outright, a carry that was
 * collected, and two ties in a row that leave three skins riding on the hole
 * the newcomer is about to score.
 */
const PLAYED: number[][] = [
  [4, 5, 5, 6],
  [5, 5, 4, 6],
  [3, 3, 4, 4],
  [6, 5, 6, 7],
  [4, 4, 5, 5],
  [5, 4, 4, 5],
];

/**
 * A nine-hole round, two-thirds played, for somebody to try before they have
 * a group or a tee time.
 *
 * Trunk only explains itself with scores in it — the money moving is the
 * whole pitch — and until now the first chance to see that was a real first
 * tee, with three people waiting. This is the same app on invented scores:
 * three holes left to tap, then the settle-up. It is marked `sample` and is
 * never saved, so nothing has to be cleaned up afterwards.
 */
export function sampleRound(now: Date = new Date()): Round {
  const players = ['Al', 'Bo', 'Cy', 'Di'].map((name, i) => ({ id: `sample-p${i + 1}`, name }));
  const scores: Round['scores'] = {};
  PLAYED.forEach((row, h) => {
    scores[h + 1] = Object.fromEntries(players.map((p, i) => [p.id, row[i]]));
  });
  const ts = now.getTime();
  return {
    id: SAMPLE_ID,
    sample: true,
    course: 'Sample round',
    date: todayIso(now),
    createdAt: ts,
    updatedAt: ts,
    players,
    holes: PARS.map((par, i) => ({ number: i + 1, par, strokeIndex: INDEXES[i] })),
    games: ['skins', 'strokePlay'],
    options: { ...DEFAULT_OPTIONS, stakes: { skins: 2 } },
    scores,
    wolf: {},
    presses: [],
    status: 'in_progress',
  };
}
