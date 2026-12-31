import { useEffect, useRef, useState } from 'react';
import { bandMargin } from './boardJumpBand';
import { PINNED_HEADER_HEIGHT_EVENT } from '../pinnedHeaderHeight';

export interface JumpTarget {
  id: string;
  label: string;
}

/**
 * A row of chips at the top of the Board tab, one per card below it.
 *
 * The Board is the money card plus one card per game, and with three or four
 * games the one you want is several thumb-lengths down a list that is the
 * same shape all the way. The chip for whichever card is at the top of the
 * screen is lit, so the row also says where you are.
 */
export function BoardJump({ targets }: { targets: JumpTarget[] }) {
  const [current, setCurrent] = useState(targets[0]?.id);
  const navRef = useRef<HTMLElement>(null);

  // Keyed on the ids rather than the array, which is rebuilt every render.
  const ids = targets.map((t) => t.id).join('|');

  useEffect(() => {
    // Lighting the chip is a nicety; jumping works without it.
    const nav = navRef.current;
    if (typeof IntersectionObserver === 'undefined' || !nav) return;
    const order = ids.split('|');
    // The card nearest the top of the viewport, below the sticky row, is the
    // one being read. The band starts where the row ends once stuck, read from
    // the CSS: its sticky top is the status bar inset plus the pinned header,
    // neither of which is a constant, and both of which change when the phone
    // turns (the header stops pinning in a short landscape). So the observer
    // is built again whenever the viewport changes size. A fixed 64px left
    // the card above a jump's target still "in view" behind the header, and
    // lit its chip instead.
    let io: IntersectionObserver | undefined;
    let lastMargin: string | undefined;
    let rafId: number | undefined;
    const build = () => {
      const stuckBottom = (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight;
      const margin = bandMargin(stuckBottom, window.innerHeight);
      if (io && margin === lastMargin) return;
      lastMargin = margin;
      io?.disconnect();
      const seen = new Map<string, boolean>();
      io = new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => seen.set(e.target.id, e.isIntersecting));
          const first = order.find((id) => seen.get(id));
          if (first) setCurrent(first);
        },
        { rootMargin: margin }
      );
      order.forEach((id) => {
        const el = document.getElementById(id);
        if (el) io?.observe(el);
      });
    };
    const schedule = () => {
      if (rafId !== undefined) return;
      rafId = requestAnimationFrame(() => {
        rafId = undefined;
        build();
      });
    };
    build();
    window.addEventListener('resize', schedule);
    window.addEventListener('orientationchange', schedule);
    window.addEventListener(PINNED_HEADER_HEIGHT_EVENT, schedule);
    return () => {
      if (rafId !== undefined) {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      window.removeEventListener('resize', schedule);
      window.removeEventListener('orientationchange', schedule);
      window.removeEventListener(PINNED_HEADER_HEIGHT_EVENT, schedule);
      io?.disconnect();
    };
  }, [ids]);

  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    setCurrent(id);
  };

  return (
    <nav ref={navRef} className="board-jump" aria-label="Jump to">
      {targets.map((t) => (
        <button
          key={t.id}
          className={`board-jump-chip${current === t.id ? ' active' : ''}`}
          aria-current={current === t.id ? 'true' : undefined}
          onClick={() => jump(t.id)}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}
