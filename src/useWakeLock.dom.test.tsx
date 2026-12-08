// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { useWakeLock } from './useWakeLock';

function Harness({ enabled }: { enabled: boolean }) {
  useWakeLock(enabled);
  return null;
}

describe('useWakeLock', () => {
  let visibility: DocumentVisibilityState = 'visible';

  const setVisibility = (state: DocumentVisibilityState) => {
    visibility = state;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
  };

  beforeEach(() => {
    setVisibility('visible');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('releases the sentinel if the page becomes hidden while request() is in flight', async () => {
    let resolveReq!: (s: { release: () => Promise<void> }) => void;
    const release = vi.fn(async () => {});
    const request = vi.fn(
      () =>
        new Promise<{ release: () => Promise<void> }>((res) => {
          resolveReq = res;
        })
    );
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    render(<Harness enabled={true} />);
    expect(request).toHaveBeenCalledTimes(1);

    // Page hides while request() is still pending.
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));

    await act(async () => {
      resolveReq({ release });
    });

    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases a superseded sentinel when a newer generation request starts before it resolves', async () => {
    const resolvers: ((s: { release: () => Promise<void> }) => void)[] = [];
    const s1Release = vi.fn(async () => {});
    const s2Release = vi.fn(async () => {});
    const request = vi.fn(
      () =>
        new Promise<{ release: () => Promise<void> }>((res) => {
          resolvers.push(res);
        })
    );
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const { unmount } = render(<Harness enabled={true} />);
    expect(request).toHaveBeenCalledTimes(1);

    // Rapid hide + show before first request resolves starts generation 2.
    setVisibility('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);

    // First (superseded) sentinel resolves -> must be released immediately.
    await act(async () => {
      resolvers[0]({ release: s1Release });
    });
    expect(s1Release).toHaveBeenCalledTimes(1);
    expect(s2Release).not.toHaveBeenCalled();

    // Second (current) sentinel resolves -> kept until unmount.
    await act(async () => {
      resolvers[1]({ release: s2Release });
    });
    expect(s2Release).not.toHaveBeenCalled();

    unmount();
    expect(s2Release).toHaveBeenCalledTimes(1);
  });
});
