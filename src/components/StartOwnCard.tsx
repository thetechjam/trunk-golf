interface Props {
  onStart: () => void;
  /** The line under the heading. The default suits somebody watching a round. */
  text?: string;
}

/**
 * "Start your own round", for somebody looking at a round that is not theirs.
 *
 * A live link, a round sent by link and an event board are how most people
 * first see Trunk: they are in another cart, or at home, and have never opened
 * the app on purpose. Each of those screens used to end in a Back arrow. This
 * is the one thing to press next, said once, under the round they came for —
 * never above it, because the round is why they are here.
 */
export function StartOwnCard({
  onStart,
  text = 'Trunk keeps score and settles the money for your group. Free, with no account and nothing to install.',
}: Props) {
  return (
    <section className="card start-own" aria-labelledby="start-own-h">
      <h2 id="start-own-h">Playing this weekend?</h2>
      <p className="start-own-text">{text}</p>
      <button type="button" className="btn-secondary" onClick={onStart}>
        Start your own round
      </button>
    </section>
  );
}
