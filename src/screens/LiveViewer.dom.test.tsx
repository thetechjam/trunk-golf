// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LiveViewer } from './LiveViewer';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('stops polling malformed data without offering a copy', async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => Response.json({ round: { players: [null] } }));
  vi.stubGlobal('fetch', fetch);
  await act(async () => {
    render(<LiveViewer code="ROOM1234" onExit={vi.fn()} onKeepCopy={vi.fn()} />);
  });
  expect(screen.getByText("That live room data couldn't be read.")).toBeTruthy();
  expect(screen.queryByText('Save copy')).toBeNull();
  window.dispatchEvent(new Event('online'));
  await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
  expect(fetch).toHaveBeenCalledOnce();
});
