// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { useState } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Round } from '../types';
import { Settlement } from './Settlement';
import { holes, makeRound, player, scoresFrom } from '../games/testFixtures';

/**
 * A single drinks round marks its drinks settled in its own `paid` list under
 * the plain key. Only a trip, which settles cash and drinks side by side,
 * puts `drinks|` in front: one round has one mode and nothing to collide with.
 */

afterEach(cleanup);

describe('a single drinks round’s settle-up', () => {
  it('saves a settled mark under the plain key', async () => {
    const hs = holes(9);
    const start = makeRound({
      players: [player('p1', 'Al'), player('p2', 'Bo')],
      holes: hs,
      games: ['skins'],
      options: { stakes: { skins: 1 }, stakeMode: 'drinks' },
      scores: scoresFrom(hs, { p1: Array(9).fill(3), p2: Array(9).fill(5) }),
      status: 'finished',
    });
    let latest = start;
    function Harness() {
      const [round, setRound] = useState<Round>(start);
      return (
        <Settlement
          round={round}
          onChange={(r) => {
            latest = r;
            setRound(r);
          }}
        />
      );
    }
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Mark Bo owes Al 9 drinks as settled' }));
    expect(latest.paid).toEqual(['bo>al:900']);
    expect(screen.getByText('Settled')).toBeTruthy();
  });
});
