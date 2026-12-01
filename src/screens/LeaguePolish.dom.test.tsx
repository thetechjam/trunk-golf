// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Round } from '../types';
import { makeRound, holes, player, scoresFrom } from '../games/testFixtures';
import { Play } from './Play';
import { Results } from './Results';
import { History } from './History';
import { LiveViewer } from './LiveViewer';
import { packRound, unpackRound } from '../shareLink';

vi.mock('../liveSync', async (orig) => {
  const actual = await orig<typeof import('../liveSync')>();
  return {
    ...actual,
    fetchLiveRoom: vi.fn(),
  };
});

import { fetchLiveRoom } from '../liveSync';

function makeLeagueRound(overrides: Partial<Round> = {}): Round {
  const hs = holes(9);
  const base = makeRound({
    players: [
      player('p1', 'Al', 2),
      player('p2', 'Bo', 6),
      player('p3', 'Cy', 4),
      player('p4', 'Di', 8),
    ],
    holes: hs,
    games: [],
    options: {
      league: {
        pointsPerMatch: 1,
        teams: [
          { aId: 'p1', bId: 'p2' },
          { aId: 'p3', bId: 'p4' },
        ],
      },
    },
    scores: scoresFrom(hs, {
      p1: [4, 4, 4, 4, 4, 4, 4, 4, 4],
      p2: [5, 5, 5, 5, 5, 5, 5, 5, 5],
      p3: [5, 5, 5, 5, 5, 5, 5, 5, 5],
      p4: [5, 5, 5, 5, 5, 5, 5, 5, 5],
    }),
    status: 'finished',
  });
  return {
    ...base,
    id: 'lg-1',
    course: 'Deerfield',
    date: '2026-06-11',
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('LiveViewer with a league round', () => {
  it('renders the LeagueBoard instead of an empty Board tab', async () => {
    const round = makeLeagueRound({ status: 'in_progress' });
    vi.mocked(fetchLiveRoom).mockResolvedValue({
      status: 'ok',
      room: { code: 'ABCD', version: 1, updatedAt: Date.now(), round },
    });

    render(<LiveViewer code="ABCD" onExit={() => {}} onKeepCopy={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('A Match')).toBeTruthy();
    });
    expect(screen.getByText('B Match')).toBeTruthy();
    expect(screen.getByText('Team Match')).toBeTruthy();
  });
});

describe('Play HoleView LeagueStrip', () => {
  it('shows live A, B, and Team status on the Hole tab and jumps to Board on tap', async () => {
    const user = userEvent.setup();
    const round = makeLeagueRound({ status: 'in_progress' });
    render(<Play round={round} onChange={() => {}} onFinish={() => {}} onExit={() => {}} />);

    const strip = screen.getByRole('button', { name: 'Open league board' });
    expect(strip.textContent).toContain('A');
    expect(strip.textContent).toContain('B');
    expect(strip.textContent).toContain('Team');

    await user.click(strip);
    expect(screen.getByText('A Match')).toBeTruthy();
    expect(screen.getByText('Team Match')).toBeTruthy();
  });
});

describe('Results & History league navigation polish', () => {
  it('shows LeagueBoard before Awards and links straight to Season standings', async () => {
    const user = userEvent.setup();
    const onStandings = vi.fn();
    const round = makeLeagueRound();
    const { container } = render(
      <Results
        round={round}
        onChange={() => {}}
        onHome={() => {}}
        onBackToPlay={() => {}}
        onStandings={onStandings}
      />
    );

    const standingsBtn = screen.getByRole('button', { name: /Season standings/ });
    const leagueBoard = container.querySelector('.league-board')!;
    expect(leagueBoard).toBeTruthy();
    // LeagueBoard precedes the standings link in document order.
    expect(leagueBoard.compareDocumentPosition(standingsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await user.click(standingsBtn);
    expect(onStandings).toHaveBeenCalledTimes(1);
  });

  it('offers Season standings in History when viewing league nights', async () => {
    const user = userEvent.setup();
    const onStandings = vi.fn();
    localStorage.setItem('press.rounds.v1', JSON.stringify([makeLeagueRound()]));

    render(
      <History
        onBack={() => {}}
        onResume={() => {}}
        onViewResults={() => {}}
        onStandings={onStandings}
      />
    );

    const btn = screen.getByRole('button', { name: /Season standings/ });
    await user.click(btn);
    expect(onStandings).toHaveBeenCalledTimes(1);
  });
});

describe('shareLink league rules round-trip', () => {
  it('preserves non-default league rules in packed round links', () => {
    const round = makeLeagueRound({
      options: {
        useNet: false,
        stablefordMode: 'standard',
        loneWolfMultiplier: 2,
        blindWolfMultiplier: 3,
        stakes: {},
        league: {
          pointsPerMatch: 1,
          teams: [
            { aId: 'p1', bId: 'p2' },
            { aId: 'p3', bId: 'p4' },
          ],
          rules: {
            strokeBaseline: 'match',
            teamFormat: 'combined',
            maxStrokes: null,
            maxScore: null,
            autoOrderAB: false,
          },
        },
      },
    });
    const packed = packRound(round);
    expect(packed).not.toBeNull();
    const unpacked = unpackRound(packed);
    expect(unpacked.ok).toBe(true);
    if (!unpacked.ok) return;
    expect(unpacked.round.options.league?.rules).toEqual({
      strokeBaseline: 'match',
      teamFormat: 'combined',
      maxStrokes: null,
      maxScore: null,
      autoOrderAB: false,
    });
  });
});
