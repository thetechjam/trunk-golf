// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { observePinnedHeaderHeight, PINNED_HEADER_HEIGHT_EVENT } from './pinnedHeaderHeight';

function setRectHeight(el: HTMLElement, height: number) {
  el.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 375,
      bottom: height,
      width: 375,
      height,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('observePinnedHeaderHeight', () => {
  let root: HTMLDivElement;
  let rafQueue: FrameRequestCallback[];
  let nextRafId: number;
  let canceledIds: number[];
  let resizeCallbacks: ResizeObserverCallback[];
  let observedEls: Element[];
  let unobservedEls: Element[];
  let roDisconnected: number;
  let mutationCallbacks: MutationCallback[];
  let moDisconnected: number;

  const flushRaf = () => {
    const q = rafQueue;
    rafQueue = [];
    q.forEach((cb) => cb(16));
  };

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    document.documentElement.style.removeProperty('--bar-pinned-h');

    rafQueue = [];
    nextRafId = 1;
    canceledIds = [];
    resizeCallbacks = [];
    observedEls = [];
    unobservedEls = [];
    roDisconnected = 0;
    mutationCallbacks = [];
    moDisconnected = 0;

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
        observe(el: Element) {
          observedEls.push(el);
        }
        unobserve(el: Element) {
          unobservedEls.push(el);
        }
        disconnect() {
          roDisconnected += 1;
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
          moDisconnected += 1;
        }
      }
    );
  });

  afterEach(() => {
    root.remove();
    document.documentElement.style.removeProperty('--bar-pinned-h');
    vi.unstubAllGlobals();
  });

  function mountBar(height: number, position: 'sticky' | 'static' = 'sticky') {
    const screen = document.createElement('div');
    screen.className = 'screen';
    const bar = document.createElement('header');
    bar.className = 'bar';
    bar.style.position = position;
    setRectHeight(bar, height);
    screen.appendChild(bar);
    root.appendChild(screen);
    return { screen, bar };
  }

  it('sets --bar-pinned-h for a sticky 52px header and updates when 200% text grows it to 88px', () => {
    const { bar } = mountBar(52, 'sticky');
    const events = vi.fn();
    window.addEventListener(PINNED_HEADER_HEIGHT_EVENT, events);
    const setSpy = vi.spyOn(document.documentElement.style, 'setProperty');

    const stop = observePinnedHeaderHeight(root);
    try {
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('52px');
      expect(observedEls).toEqual([bar]);
      expect(events).toHaveBeenCalledTimes(1);
      expect(setSpy).toHaveBeenCalledTimes(1);

      // Re-measuring the same height is a no-op (no DOM write, no event).
      resizeCallbacks[0]([], {} as ResizeObserver);
      flushRaf();
      expect(setSpy).toHaveBeenCalledTimes(1);
      expect(events).toHaveBeenCalledTimes(1);

      // 200% text size wraps/grows the header (fractional px rounds up).
      setRectHeight(bar, 87.3);
      resizeCallbacks[0]([], {} as ResizeObserver);
      flushRaf();
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('88px');
      expect(setSpy).toHaveBeenCalledTimes(2);
      expect(events).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      setSpy.mockRestore();
      window.removeEventListener(PINNED_HEADER_HEIGHT_EVENT, events);
    }
  });

  it('removes the inline override when the header unpins in short landscape', () => {
    const { bar } = mountBar(88, 'sticky');
    const events = vi.fn();
    window.addEventListener(PINNED_HEADER_HEIGHT_EVENT, events);

    const stop = observePinnedHeaderHeight(root);
    try {
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('88px');
      expect(events).toHaveBeenCalledTimes(1);

      // Short landscape media query makes .bar position: static and sets --bar-pinned-h: 0px.
      bar.style.position = 'static';
      window.dispatchEvent(new Event('orientationchange'));
      flushRaf();
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('');
      expect(events).toHaveBeenCalledTimes(2);

      // Repeated resize while static does not emit redundant events.
      window.dispatchEvent(new Event('resize'));
      flushRaf();
      expect(events).toHaveBeenCalledTimes(2);

      // Rotating back to portrait restores the measured sticky height.
      bar.style.position = 'sticky';
      window.dispatchEvent(new Event('resize'));
      flushRaf();
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('88px');
      expect(events).toHaveBeenCalledTimes(3);
    } finally {
      stop();
      window.removeEventListener(PINNED_HEADER_HEIGHT_EVENT, events);
    }
  });

  it('tracks screen swaps and clears the override when no header is mounted', () => {
    const stop = observePinnedHeaderHeight(root);
    try {
      // Home screen (no .screen > .bar): leaves :root untouched.
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('');
      expect(observedEls).toEqual([]);

      // Screen with a sticky header mounts.
      const first = mountBar(64, 'sticky');
      mutationCallbacks[0]([], {} as MutationObserver);
      flushRaf();
      expect(observedEls).toEqual([first.bar]);
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('64px');

      // Unrelated DOM mutation inside the same screen does not schedule a rAF.
      const note = document.createElement('p');
      first.screen.appendChild(note);
      mutationCallbacks[0]([], {} as MutationObserver);
      expect(rafQueue).toHaveLength(0);

      // Screen swaps to a taller header.
      first.screen.remove();
      const second = mountBar(76, 'sticky');
      mutationCallbacks[0]([], {} as MutationObserver);
      flushRaf();
      expect(unobservedEls).toEqual([first.bar]);
      expect(observedEls).toEqual([first.bar, second.bar]);
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('76px');

      // Back to Home: header unmounts, inline property is removed.
      second.screen.remove();
      mutationCallbacks[0]([], {} as MutationObserver);
      flushRaf();
      expect(unobservedEls).toEqual([first.bar, second.bar]);
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('');
    } finally {
      stop();
    }
  });

  it('coalesces rapid resizes into one rAF and cleans up pending work and inline style on unmount', () => {
    const { bar } = mountBar(72, 'sticky');
    const stop = observePinnedHeaderHeight(root);
    expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('72px');

    setRectHeight(bar, 90);
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('orientationchange'));
    expect(rafQueue).toHaveLength(1);

    stop();
    expect(canceledIds).toEqual([1]);
    expect(roDisconnected).toBe(1);
    expect(moDisconnected).toBe(1);
    expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('');

    // Late rAF callback or resize after cleanup does nothing.
    flushRaf();
    window.dispatchEvent(new Event('resize'));
    expect(rafQueue).toHaveLength(0);
    expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('');
  });

  it('falls back to offsetHeight and resize listeners when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    const { bar } = mountBar(0, 'sticky');
    Object.defineProperty(bar, 'offsetHeight', { configurable: true, value: 84 });

    const stop = observePinnedHeaderHeight(root);
    try {
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('84px');

      Object.defineProperty(bar, 'offsetHeight', { configurable: true, value: 96 });
      window.dispatchEvent(new Event('resize'));
      flushRaf();
      expect(document.documentElement.style.getPropertyValue('--bar-pinned-h')).toBe('96px');
    } finally {
      stop();
    }
  });
});
