import { useEffect, useRef, useState, type Ref } from 'react';
import { CourseTimeoutError, type CourseHit, type FetchedCourse } from '../courses/openGolfApi';
import { findCourses, loadCourse } from '../courses/findCourses';

interface Props {
  /** The course name (owned by the parent screen). */
  value: string;
  /** Called as the user types — the text doubles as the manual course name. */
  onChange: (name: string) => void;
  /** Called with the full scorecard once the user picks a search result. */
  onPick: (course: FetchedCourse) => void;
  label?: string;
  placeholder?: string;
  /** The text field, for a parent that moves focus to it. */
  inputRef?: Ref<HTMLInputElement>;
}

/**
 * Combined course field: one input that is both the course name and a
 * debounced search against OpenGolfAPI. Typing 3+ characters shows matching
 * courses; picking one fetches the full scorecard and hands it to the parent
 * (which also sets the name). Ignoring the results — or getting no matches —
 * simply leaves the typed text as a manually entered course name. When the
 * service does not answer, the matches come from the offline course list
 * (src/courses/findCourses.ts) and the status line says so.
 */
export function CourseSearch({
  value,
  onChange,
  onPick,
  label = 'Course (optional)',
  placeholder = 'e.g. Pebble Beach',
  inputRef,
}: Props) {
  const [hits, setHits] = useState<CourseHit[]>([]);
  const [offline, setOffline] = useState(false);
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  // The last text the user typed into this input. Any value change that
  // doesn't match (picking a result, loading a saved course, any external
  // set) must not open — and should close — the search dropdown.
  const typed = useRef<string | null>(null);
  const pickSeq = useRef(0);
  const pickCtrl = useRef<AbortController | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      pickCtrl.current?.abort();
      if (blurTimer.current !== null) clearTimeout(blurTimer.current);
    },
    []
  );

  useEffect(() => {
    if (value !== typed.current) {
      setHits([]);
      setOpen(false);
      setSearching(false);
      setError('');
      return;
    }
    const term = value.trim();
    if (term.length < 3) {
      setHits([]);
      setOpen(false);
      setError('');
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    setError('');
    const t = setTimeout(() => {
      findCourses(term, ctrl.signal)
        .then((results) => {
          setHits(results.hits.slice(0, 8));
          setOffline(results.offline);
          setOpen(true);
        })
        .catch((err: unknown) => {
          if (!ctrl.signal.aborted)
            setError(
              err instanceof CourseTimeoutError
                ? err.message
                : 'Search unavailable — your typed course name still works.'
            );
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearching(false);
        });
    }, 350);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [value]);

  const dismiss = () => {
    setHits([]);
    setOpen(false);
  };

  const pick = (hit: CourseHit) => {
    pickCtrl.current?.abort();
    const ctrl = new AbortController();
    pickCtrl.current = ctrl;
    const seq = ++pickSeq.current;
    setLoadingId(hit.id);
    setError('');
    loadCourse(hit, ctrl.signal)
      .then((course) => {
        if (ctrl.signal.aborted || seq !== pickSeq.current) return;
        typed.current = null;
        if (!course.holes.length) {
          onChange(hit.name);
          setHits([]);
          setOpen(false);
          setError('No scorecard data for that course — kept the name; enter pars below.');
          return;
        }
        onPick(course);
        setHits([]);
        setOpen(false);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || seq !== pickSeq.current) return;
        setError(
          err instanceof CourseTimeoutError
            ? err.message
            : 'Could not load that course. Pick another or keep your typed name.'
        );
      })
      .finally(() => {
        if (seq === pickSeq.current) setLoadingId(null);
      });
  };

  return (
    <div className="course-search">
      <label className="field">
        <span>{label}</span>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => {
            pickCtrl.current?.abort();
            pickSeq.current += 1;
            setLoadingId(null);
            typed.current = e.target.value;
            onChange(e.target.value);
          }}
          onFocus={() => {
            if (blurTimer.current !== null) {
              clearTimeout(blurTimer.current);
              blurTimer.current = null;
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') dismiss();
          }}
          onBlur={() => {
            // Delay so a tap on a result registers before the list closes.
            if (blurTimer.current !== null) clearTimeout(blurTimer.current);
            blurTimer.current = setTimeout(() => {
              blurTimer.current = null;
              dismiss();
            }, 200);
          }}
          placeholder={placeholder}
          autoCorrect="off"
          autoCapitalize="words"
        />
      </label>
      <p className="hint">
        Typing searches the course database — pick a match to auto-fill the scorecard, or keep
        typing to use your own course name.
      </p>

      {/* One always-mounted live region rather than four conditional lines:
          inserting an element that already has text in it is missed by many
          screen readers, so the node has to be there before the text changes.
          The states it carries are mutually exclusive anyway — the no-matches
          line only exists when there is no result list to sit under, and the
          offline line only when there is one — so merging them costs nothing
          visually. */}
      <p className={`cs-status${error ? ' cs-error' : ''}`} role="status">
        {searching
          ? 'Searching…'
          : error
            ? error
            : open && hits.length === 0 && value.trim().length >= 3
              ? offline
                ? 'Course search is not answering and the offline course list has no match — your typed name will be used as-is.'
                : 'No matches — your typed name will be used as-is.'
              : open && offline
                ? 'From the offline course list — live search came up empty or did not answer. Most of these cards are missing holes, so check the pars.'
                : ''}
      </p>

      {open && hits.length > 0 && (
        <ul className="cs-results">
          {hits.map((h) => (
            <li key={h.id}>
              <button className="cs-hit" onClick={() => pick(h)} disabled={loadingId !== null}>
                <span className="cs-hit-name">{h.name}</span>
                <span className="cs-hit-meta">
                  {[h.city, h.state].filter(Boolean).join(', ') || 'Location n/a'}
                  {h.par ? ` · par ${h.par}` : ''}
                  {loadingId === h.id ? ' · loading…' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <p className="cs-attribution">
        ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
          OpenStreetMap
        </a>{' '}
        contributors (ODbL 1.0) via{' '}
        <a href="https://opengolfapi.org" target="_blank" rel="noopener noreferrer">
          OpenGolfAPI
        </a>
      </p>
    </div>
  );
}
