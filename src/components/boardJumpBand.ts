/** The least of the screen the lit-chip band keeps, however little the header and chips leave. */
const MIN_BAND = 80;

/**
 * The IntersectionObserver rootMargin for the band a card has to be in for its
 * chip to light: from just below where the chip row ends once stuck
 * (`stuckBottom`) down to the top third of a `height`-tall viewport. On a
 * short landscape the header and chips alone can reach past that third, and
 * the band would close up and light nothing, so it never gets thinner than
 * MIN_BAND.
 */
export function bandMargin(stuckBottom: number, height: number): string {
  const top = Math.ceil(stuckBottom) + 4;
  const band = Math.max(MIN_BAND, Math.round(height * 0.34) - top);
  const bottom = Math.max(0, height - top - band);
  return `-${top}px 0px -${bottom}px 0px`;
}
