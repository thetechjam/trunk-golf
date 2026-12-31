/**
 * Keeps `:root`'s `--bar-pinned-h` in sync with the rendered height of the
 * sticky screen header (`.screen > .bar`).
 *
 * `01-base.css` seeds `--bar-pinned-h: 52px` for zero-jump first paint at the
 * default text size, and `04-layout.css` resets it to `0px` in short landscape
 * where `.bar` unpins (`position: static`). At 200% text size, however, the
 * header can grow taller than 52px, which would leave `.board-jump` and
 * `scroll-padding-top` tucked behind the bottom of the bar.
 *
 * When `.screen > .bar` is mounted and `position: sticky`, we measure its
 * actual height and set an inline `--bar-pinned-h` on `<html>` only when the
 * value changes. When `.bar` is not sticky (short landscape) or no screen
 * header is mounted, we remove the inline property so the stylesheet's media
 * query (`0px`) and default (`52px`) remain authoritative.
 */

export const PINNED_HEADER_HEIGHT_EVENT = 'trunk:pinned-header-height';

const BAR_SELECTOR = '.screen > .bar';
const PROP = '--bar-pinned-h';

function isSticky(bar: HTMLElement): boolean {
  const pos = getComputedStyle(bar).position;
  return pos === 'sticky' || pos === '-webkit-sticky';
}

function measureHeight(bar: HTMLElement): number {
  const rectHeight = bar.getBoundingClientRect().height;
  return rectHeight > 0 ? rectHeight : bar.offsetHeight;
}

export function observePinnedHeaderHeight(root: Element = document.body): () => void {
  let active = true;
  let rafId: number | null = null;
  let observedBar: HTMLElement | null = null;
  let applied: string | null = null;

  const clear = (notify: boolean) => {
    const style = document.documentElement.style;
    const hadInline = applied !== null || style.getPropertyValue(PROP) !== '';
    if (!hadInline) return;
    style.removeProperty(PROP);
    applied = null;
    if (notify) window.dispatchEvent(new Event(PINNED_HEADER_HEIGHT_EVENT));
  };

  const sync = () => {
    rafId = null;
    if (!active) return;
    const bar = root.querySelector<HTMLElement>(BAR_SELECTOR);
    if (bar !== observedBar) {
      if (observedBar) ro?.unobserve(observedBar);
      observedBar = bar;
      if (bar) ro?.observe(bar);
    }
    if (bar && isSticky(bar)) {
      const height = measureHeight(bar);
      if (height > 0) {
        const next = `${Math.ceil(height)}px`;
        if (applied !== next) {
          document.documentElement.style.setProperty(PROP, next);
          applied = next;
          window.dispatchEvent(new Event(PINNED_HEADER_HEIGHT_EVENT));
        }
        return;
      }
    }
    clear(true);
  };

  const schedule = () => {
    if (!active || rafId !== null) return;
    rafId = requestAnimationFrame(sync);
  };

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
  const mo =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          const bar = root.querySelector<HTMLElement>(BAR_SELECTOR);
          // Ignore unrelated subtree mutations (e.g. score taps) while the
          // same header element is already watched by ResizeObserver.
          if (bar === observedBar && ro) return;
          schedule();
        })
      : null;

  sync();
  mo?.observe(root, { childList: true, subtree: true });
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);

  return () => {
    active = false;
    if (rafId !== null) cancelAnimationFrame(rafId);
    ro?.disconnect();
    mo?.disconnect();
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    clear(false);
  };
}
