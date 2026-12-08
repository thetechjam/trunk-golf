// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LiveRoomSheet } from './LiveRoomSheet';
import { makeRound, holes, player } from '../games/testFixtures';

vi.mock('../liveSync', async (orig) => {
  const actual = await orig<typeof import('../liveSync')>();
  return {
    ...actual,
    endLiveRoom: vi.fn(async () => {}),
  };
});

import { endLiveRoom } from '../liveSync';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const liveRound = () => ({
  ...makeRound({ holes: holes(9), players: [player('p1', 'Al'), player('p2', 'Bo')] }),
  live: { code: 'ROOM1234', token: 'tok123' },
});

describe('LiveRoomSheet', () => {
  it('requires 2-step confirmation before ending a live link', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onClose = vi.fn();
    render(
      <LiveRoomSheet
        round={liveRound()}
        syncStatus="synced"
        lastSyncedAt={Date.now()}
        onSyncNow={() => {}}
        onChange={onChange}
        onClose={onClose}
      />
    );

    const endBtn = screen.getByRole('button', { name: 'End live link' });
    await user.click(endBtn);
    expect(endLiveRoom).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Tap again to end live link' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Tap again to end live link' }));
    expect(endLiveRoom).toHaveBeenCalledWith('ROOM1234', 'tok123');
    expect(onChange).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows inline error feedback if clipboard.writeText fails', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => { throw new Error('denied'); }) },
    });

    render(
      <LiveRoomSheet
        round={liveRound()}
        syncStatus="synced"
        lastSyncedAt={Date.now()}
        onSyncNow={() => {}}
        onChange={() => {}}
        onClose={() => {}}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Could not copy link');
  });

  it('renders Restart live link CTA when syncStatus is expired and invokes onRestart', async () => {
    const user = userEvent.setup();
    const onRestart = vi.fn();
    render(
      <LiveRoomSheet
        round={liveRound()}
        syncStatus="expired"
        lastSyncedAt={null}
        onSyncNow={() => {}}
        onChange={() => {}}
        onClose={() => {}}
        onRestart={onRestart}
      />
    );

    const restartBtn = screen.getByRole('button', { name: 'Restart live link' });
    await user.click(restartBtn);
    expect(onRestart).toHaveBeenCalledTimes(1);
  });
});
