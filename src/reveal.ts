/**
 * A ref callback for something a header control opens in the flow at the top
 * of the screen: the "Discard your changes?" prompt behind Back on the setup
 * screens, Rename on a trip.
 *
 * The header is pinned (04-layout.css .bar), so it can be tapped from anywhere
 * down a long screen — and what it opened then mounted above the viewport,
 * with nothing on screen to say it had happened. This brings it into view as
 * it mounts and puts focus in it. `nearest`, so one already in view does not
 * move; html's scroll-padding-top keeps it clear of the header it lands under.
 * Focus first and without its own scroll, so a smooth scroll is not cut short.
 * A text field is the exception: focusing one raises the iOS keyboard, which
 * scrolls the page itself and would fight a glide still running. So it jumps
 * into view first, then takes focus and lets the keyboard settle the rest.
 *
 * Built once per use at module level: a ref callback that is a new function on
 * every render is detached and re-run on every render.
 */
export function revealOnMount(focusSelector: string) {
  return (node: HTMLElement | null) => {
    if (!node) return;
    const target = node.querySelector<HTMLElement>(focusSelector);
    if (target?.matches('input, textarea')) {
      node.scrollIntoView?.({ behavior: 'auto', block: 'nearest' });
      target.focus();
      return;
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target?.focus({ preventScroll: true });
    node.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
  };
}

/** The setup screens' "Discard your changes?" prompt: Keep editing, the safe answer, takes focus. */
export const revealDiscardPrompt = revealOnMount('.same-person-actions .btn-ghost');
