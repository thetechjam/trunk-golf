// @vitest-environment happy-dom
import { useEffect } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { useEdgeFade } from './useEdgeFade';

function Scroller({ mounted }: { mounted: boolean }) {
  const { ref, edge } = useEdgeFade<HTMLDivElement>();
  return (
    <div>
      <span data-testid="edge">{edge}</span>
      {mounted && (
        <div data-testid="scroller" ref={ref}>
          content
        </div>
      )}
    </div>
  );
}

describe('useEdgeFade', () => {
  let rafQueue: FrameRequestCallback[] = [];
  let nextRafId = 1;
  let canceledIds: number[] = [];
  let resizeCallbacks: ResizeObserverCallback[] = [];
  let mutationCallbacks: MutationCallback[] = [];
  let disconnectResize = vi.fn();
  let disconnectMutation = vi.fn();

  beforeEach(() => {
    rafQueue = [];
    nextRafId = 1;
    canceledIds = [];
    resizeCallbacks = [];
    mutationCallbacks = [];
    disconnectResize = vi.fn();
    disconnectMutation = vi.fn();

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      canceledIds.push(id);
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: ResizeObserverCallback) {
          resizeCallbacks.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {
          disconnectResize();
        }
      }
    );
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(cb: MutationCallback) {
          mutationCallbacks.push(cb);
        }
        observe() {}
        disconnect() {
          disconnectMutation();
        }
      }
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const flushRaf = () => {
    const q = rafQueue;
    rafQueue = [];
    q.forEach((cb) => cb(16));
  };

  it('attaches observers when a conditionally mounted element appears and coalesces scroll measurements', () => {
    const { rerender } = render(<Scroller mounted={false} />);
    expect(screen.getByTestId('edge').textContent).toBe('none');
    expect(resizeCallbacks).toHaveLength(0);
    expect(rafQueue).toHaveLength(0);

    rerender(<Scroller mounted={true} />);
    const el = screen.getByTestId('scroller');
    Object.defineProperty(el, 'scrollWidth', { configurable: true, value: 300 });
    Object.defineProperty(el, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(el, 'scrollLeft', { configurable: true, value: 0 });

    expect(resizeCallbacks).toHaveLength(1);
    expect(mutationCallbacks).toHaveLength(1);
    expect(rafQueue).toHaveLength(1);

    act(() => flushRaf());
    expect(screen.getByTestId('edge').textContent).toBe('right');

    // Scroll to middle -> schedules coalesced rAF
    Object.defineProperty(el, 'scrollLeft', { configurable: true, value: 50 });
    fireEvent.scroll(el);
    fireEvent.scroll(el);
    expect(rafQueue).toHaveLength(1);
    act(() => flushRaf());
    expect(screen.getByTestId('edge').textContent).toBe('both');

    // Unmount conditional element -> disconnects and resets edge to 'none'
    rerender(<Scroller mounted={false} />);
    expect(disconnectResize).toHaveBeenCalledTimes(1);
    expect(disconnectMutation).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('edge').textContent).toBe('none');
  });

  it('cancels pending requestAnimationFrame and disconnects observers on unmount', () => {
    const { unmount } = render(<Scroller mounted={true} />);
    expect(rafQueue).toHaveLength(1);
    unmount();
    expect(canceledIds).toEqual([1]);
    expect(disconnectResize).toHaveBeenCalledTimes(1);
    expect(disconnectMutation).toHaveBeenCalledTimes(1);
  });

  it('keeps ref.current updated for callers that read container dimensions in effects', () => {
    const onSeen = vi.fn();
    function Reader() {
      const { ref, edge } = useEdgeFade<HTMLDivElement>();
      useEffect(() => {
        onSeen(ref.current);
      }, [ref]);
      return (
        <div ref={ref} data-testid="reader" data-fade={edge}>
          hi
        </div>
      );
    }
    render(<Reader />);
    expect(onSeen).toHaveBeenCalledWith(screen.getByTestId('reader'));
  });
});
