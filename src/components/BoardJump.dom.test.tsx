// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { BoardJump } from './BoardJump';
import { bandMargin } from './boardJumpBand';
import { PINNED_HEADER_HEIGHT_EVENT } from '../pinnedHeaderHeight';

describe('bandMargin', () => {
  it('starts the band just below the stuck chip row and ends it a third of the way down', () => {
    // Portrait iPhone: 62px inset + 52px pinned header + 60px chip row.
    expect(bandMargin(174, 844)).toBe('-178px 0px -557px 0px');
    // 844 - 178 - 557 = 109px of band, the top third less the row.
  });

  it('rounds a fractional row edge up, so the card behind it is never counted', () => {
    expect(bandMargin(173.2, 844)).toBe(bandMargin(174, 844));
  });

  it('keeps a usable band when the header and chips fill the top third', () => {
    // A phone on its side: 390px tall, chip row ending at 60 (header unpinned)
    // or, were the header still pinned, at 112.
    for (const stuck of [60, 112, 300]) {
      const [top, , bottom] = bandMargin(stuck, 390).split(' ').map((v) => -parseFloat(v));
      expect(390 - top - bottom).toBeGreaterThanOrEqual(80);
      expect(bottom).toBeGreaterThanOrEqual(0);
    }
  });
});

/** A stand-in IntersectionObserver that records how each one was built and whether it was let go. */
class FakeObserver {
  static made: FakeObserver[] = [];
  observed: Element[] = [];
  disconnected = false;
  constructor(
    public cb: IntersectionObserverCallback,
    public options: IntersectionObserverInit
  ) {
    FakeObserver.made.push(this);
  }
  observe(el: Element) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected = true;
  }
}

const setHeight = (h: number) =>
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });

describe('BoardJump', () => {
  const realHeight = window.innerHeight;
  let rafQueue: FrameRequestCallback[];
  let nextRafId: number;
  let canceledIds: number[];

  const flushRaf = () => {
    const q = rafQueue;
    rafQueue = [];
    q.forEach((cb) => cb(16));
  };

  beforeEach(() => {
    FakeObserver.made = [];
    rafQueue = [];
    nextRafId = 1;
    canceledIds = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return nextRafId++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      canceledIds.push(id);
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    setHeight(realHeight);
  });

  const mount = () =>
    render(
      <>
        <BoardJump
          targets={[
            { id: 'a', label: 'Money' },
            { id: 'b', label: 'Skins' },
          ]}
        />
        <div id="a" />
        <div id="b" />
      </>
    );

  it('measures the band again when the phone turns, and lets the old one go', () => {
    setHeight(844);
    const { container } = mount();
    const nav = container.querySelector<HTMLElement>('.board-jump')!;
    expect(FakeObserver.made).toHaveLength(1);
    // happy-dom lays nothing out: no sticky top and no height, so the row ends at 0.
    expect(FakeObserver.made[0].options.rootMargin).toBe(bandMargin(0, 844));

    // Turned on its side: the header unpins, so the row sticks at the inset alone.
    nav.style.top = '0px';
    setHeight(390);
    act(() => {
      window.dispatchEvent(new Event('resize'));
      flushRaf();
    });
    expect(FakeObserver.made).toHaveLength(2);
    expect(FakeObserver.made[0].disconnected).toBe(true);
    expect(FakeObserver.made[1].options.rootMargin).toBe(bandMargin(0, 390));
    expect(FakeObserver.made[1].observed.map((el) => el.id)).toEqual(['a', 'b']);

    // And back upright, under a pinned header again.
    nav.style.top = '114px';
    setHeight(844);
    act(() => {
      window.dispatchEvent(new Event('orientationchange'));
      flushRaf();
    });
    expect(FakeObserver.made[1].disconnected).toBe(true);
    expect(FakeObserver.made.at(-1)?.options.rootMargin).toBe(bandMargin(114, 844));
  });

  it('coalesces rapid resize events into a single rAF measurement', () => {
    setHeight(844);
    mount();
    expect(FakeObserver.made).toHaveLength(1);

    setHeight(700);
    window.dispatchEvent(new Event('resize'));
    setHeight(600);
    window.dispatchEvent(new Event('resize'));
    setHeight(500);
    window.dispatchEvent(new Event('resize'));

    expect(rafQueue).toHaveLength(1);
    expect(FakeObserver.made).toHaveLength(1);

    act(() => flushRaf());
    expect(FakeObserver.made).toHaveLength(2);
    expect(FakeObserver.made[0].disconnected).toBe(true);
    expect(FakeObserver.made[1].options.rootMargin).toBe(bandMargin(0, 500));
  });

  it('skips recreating the IntersectionObserver when the computed rootMargin is unchanged', () => {
    setHeight(844);
    mount();
    expect(FakeObserver.made).toHaveLength(1);

    // Resize without changing height or nav position/height -> identical rootMargin.
    act(() => {
      window.dispatchEvent(new Event('resize'));
      flushRaf();
    });
    expect(FakeObserver.made).toHaveLength(1);
    expect(FakeObserver.made[0].disconnected).toBe(false);
  });

  it('recreates the IntersectionObserver when sticky top, nav height, or header height changes', () => {
    setHeight(844);
    const { container } = mount();
    const nav = container.querySelector<HTMLElement>('.board-jump')!;
    expect(FakeObserver.made).toHaveLength(1);

    // Header grows at 200% text size and notifies BoardJump.
    nav.style.top = '88px';
    act(() => {
      window.dispatchEvent(new Event(PINNED_HEADER_HEIGHT_EVENT));
      flushRaf();
    });
    expect(FakeObserver.made).toHaveLength(2);
    expect(FakeObserver.made[0].disconnected).toBe(true);
    expect(FakeObserver.made[1].options.rootMargin).toBe(bandMargin(88, 844));

    // Nav itself grows taller (e.g. chips wrap).
    Object.defineProperty(nav, 'offsetHeight', { configurable: true, value: 72 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
      flushRaf();
    });
    expect(FakeObserver.made).toHaveLength(3);
    expect(FakeObserver.made[1].disconnected).toBe(true);
    expect(FakeObserver.made[2].options.rootMargin).toBe(bandMargin(160, 844));
  });

  it('cancels a pending rAF cleanly when unmounted before it fires', () => {
    setHeight(844);
    const { unmount } = mount();
    expect(FakeObserver.made).toHaveLength(1);

    setHeight(600);
    window.dispatchEvent(new Event('resize'));
    expect(rafQueue).toHaveLength(1);

    unmount();
    expect(canceledIds).toEqual([1]);
    expect(FakeObserver.made[0].disconnected).toBe(true);
  });

  it('lights the chip of the first card in the band', () => {
    const { getByRole } = mount();
    const io = FakeObserver.made[0];
    act(() => {
      io.cb(
        [
          { target: document.getElementById('a')!, isIntersecting: false },
          { target: document.getElementById('b')!, isIntersecting: true },
        ] as unknown as IntersectionObserverEntry[],
        io as unknown as IntersectionObserver
      );
    });
    expect(getByRole('button', { name: 'Skins' }).getAttribute('aria-current')).toBe('true');
    expect(getByRole('button', { name: 'Money' }).getAttribute('aria-current')).toBeNull();
  });

  it('stops listening once the Board tab goes', () => {
    const { unmount } = mount();
    unmount();
    expect(FakeObserver.made[0].disconnected).toBe(true);
    window.dispatchEvent(new Event('resize'));
    expect(rafQueue).toHaveLength(0);
    expect(FakeObserver.made).toHaveLength(1);
  });
});
