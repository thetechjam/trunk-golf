import { useEffect, useMemo, useState } from 'react';

export type FadeEdge = 'none' | 'left' | 'right' | 'both';

export type EdgeFadeRef<T extends HTMLElement> = ((node: T | null) => void) & {
  readonly current: T | null;
};

/**
 * Reports which edges of a horizontal scroller still hide content, so CSS can
 * fade exactly those and only those.
 *
 * The hole strip and the money ticker both hide their scrollbars, so at 375px
 * the 18th dot and the last player's money were cut off mid-glyph with nothing
 * to suggest more existed. A permanent mask is the wrong fix: in landscape both
 * strips fit, and an unconditional fade would dim a fully-visible last dot for
 * no reason. This measures instead of guessing.
 *
 * Uses a callback ref so conditional mounts (such as MoneyTicker appearing when
 * stakes become active) attach listeners and observers immediately, and
 * coalesces measurements in a canceled-on-cleanup requestAnimationFrame.
 */
export function useEdgeFade<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [edge, setEdge] = useState<FadeEdge>('none');

  const ref = useMemo<EdgeFadeRef<T>>(() => {
    const box: { node: T | null } = { node: null };
    const callback = (node: T | null) => {
      if (node === box.node) return;
      box.node = node;
      setEl(node);
    };
    Object.defineProperty(callback, 'current', {
      get: () => box.node,
    });
    return callback as EdgeFadeRef<T>;
  }, []);

  useEffect(() => {
    if (!el) return;
    let active = true;
    let rafId: number | null = null;

    const measure = () => {
      rafId = null;
      if (!active) return;
      // Sub-pixel layout leaves ~1px of phantom overflow on strips that visually
      // fit; 2px of slack keeps those reporting 'none'.
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 2) {
        setEdge((prev) => (prev === 'none' ? prev : 'none'));
        return;
      }
      const atStart = el.scrollLeft <= 2;
      const atEnd = el.scrollLeft >= max - 2;
      const next: FadeEdge = atStart ? 'right' : atEnd ? 'left' : 'both';
      setEdge((prev) => (prev === next ? prev : next));
    };

    const schedule = () => {
      if (!active || rafId != null) return;
      rafId = requestAnimationFrame(measure);
    };

    schedule();
    el.addEventListener('scroll', schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    const mo = new MutationObserver(schedule);
    mo.observe(el, { childList: true, subtree: true, characterData: true });

    return () => {
      active = false;
      if (rafId != null) cancelAnimationFrame(rafId);
      el.removeEventListener('scroll', schedule);
      ro.disconnect();
      mo.disconnect();
    };
  }, [el]);

  return { ref, edge: el ? edge : 'none' };
}
