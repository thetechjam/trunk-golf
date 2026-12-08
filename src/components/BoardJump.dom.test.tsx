// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { BoardJump } from './BoardJump';
import { bandMargin } from './boardJumpBand';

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
  beforeEach(() => {
    FakeObserver.made = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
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
    });
    expect(FakeObserver.made[1].disconnected).toBe(true);
    expect(FakeObserver.made.at(-1)?.options.rootMargin).toBe(bandMargin(114, 844));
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
    expect(FakeObserver.made).toHaveLength(1);
  });
});
