interface Props {
  /** Row title, e.g. "Holes & pars". */
  label: string;
  /** Current value, e.g. "18 holes · par 72". Never empty — see setupSummary.ts. */
  summary: string;
  /**
   * A second part of the summary that must stay whole, e.g. the stakes after
   * the game names ("Nassau, Skins · $5 / $2"). When the line is tight the
   * summary truncates and the tail does not. Absent, the markup is unchanged.
   */
  tail?: string;
  open: boolean;
  onToggle: () => void;
  /** Read-only row (e.g. an event's locked course): displays label + summary, cannot expand. */
  locked?: boolean;
  children?: React.ReactNode;
}

/**
 * One collapsible section of New Round: a tappable header showing the
 * section's current value, with its controls revealed in place.
 *
 * Expansion is controlled by the parent so rows toggle independently — this
 * is deliberately not an accordion. Opening Games must not silently close
 * Course; someone comparing two rows should not have to fight the screen.
 */
export function SetupRow({ label, summary, tail, open, onToggle, locked = false, children }: Props) {
  const summaryNode = tail ? (
    <span className="setup-row-summary has-tail">
      <span className="setup-row-summary-main">{summary}</span>
      <span className="setup-row-tail"> · {tail}</span>
    </span>
  ) : (
    <span className="setup-row-summary">{summary}</span>
  );

  if (locked) {
    return (
      <div className="setup-row locked">
        <div className="setup-row-head locked">
          <span className="setup-row-label">{label}</span>
          {summaryNode}
        </div>
      </div>
    );
  }

  return (
    <div className={`setup-row${open ? ' open' : ''}`}>
      <button
        className="setup-row-head"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="setup-row-label">{label}</span>
        {summaryNode}
        <span className="setup-row-chevron" aria-hidden="true">
          ›
        </span>
      </button>
      {open && <div className="setup-row-body">{children}</div>}
    </div>
  );
}
