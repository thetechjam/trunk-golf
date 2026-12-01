import type { Hole, SavedLeaguePreset } from '../types';
import type { LeaguePresetClash } from '../shareLeague';
import { leagueRulesSummary, resolveLeagueRules } from '../games/league';
import { scorecardIssues } from '../courses/validate';

function nines(holes: Hole[]): Hole[][] {
  const out: Hole[][] = [];
  for (let i = 0; i < holes.length; i += 9) out.push(holes.slice(i, i + 9));
  return out;
}

export type LeaguePresetChoice = 'save' | 'replace' | 'both' | 'open' | 'skip';

interface Props {
  preset: SavedLeaguePreset;
  clash: LeaguePresetClash;
  onChoose: (choice: LeaguePresetChoice) => void;
}

/**
 * Shown when a shared league preset arrives via `#l=PAYLOAD` (e.g. from a
 * pro-shop flyer QR code or a text from the league director).
 */
export function ArrivingLeague({ preset, clash, onChoose }: Props) {
  const rules = resolveLeagueRules(preset.rules);
  const course = preset.course;
  const issues = course ? scorecardIssues(course.holes) : [];
  const par = course ? course.holes.reduce((sum, h) => sum + h.par, 0) : 0;
  const ranked = course ? course.holes.every((h) => typeof h.strokeIndex === 'number') : false;

  return (
    <div className="screen arriving arriving-wide">
      <h1 tabIndex={-1}>
        {clash.kind === 'new' ? 'A league setup was sent to you' : 'You already have this league'}
      </h1>

      <div className="arriving-round">
        <div className="arriving-course">{preset.name}</div>
        <div className="arriving-sub">{leagueRulesSummary(preset.rules)}</div>
        {course && (
          <div className="arriving-sub">
            {course.name} · {course.holes.length} holes · par {par}
            {ranked ? ' · stroke index set' : ' · no stroke index'}
          </div>
        )}
      </div>

      <div className="course-issues">
        <strong>League rules</strong>
        <ul>
          <li>
            Strokes:{' '}
            {rules.strokeBaseline === 'foursome'
              ? 'off lowest handicap in the foursome'
              : 'each singles match off its own low player'}
          </li>
          <li>
            Team match: {rules.teamFormat === 'bestBall' ? 'better ball' : 'combined net'}
          </li>
          <li>
            Caps:{' '}
            {rules.maxScore == null && rules.maxStrokes == null
              ? 'no score or stroke cap'
              : `max ${rules.maxStrokes ?? 'unlimited'} strokes, max score ${rules.maxScore ?? 'none'}`}
          </li>
          <li>
            A/B slots: {rules.autoOrderAB ? 'lower handicap plays A automatically' : 'as entered'}
          </li>
        </ul>
      </div>

      {course &&
        nines(course.holes).map((nine) => (
          <div className="course-card-preview" key={nine[0].number}>
            <table>
              <thead>
                <tr>
                  <th scope="row">Hole</th>
                  {nine.map((h) => (
                    <th key={h.number}>{h.number}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Par</th>
                  {nine.map((h) => (
                    <td key={h.number}>{h.par}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">SI</th>
                  {nine.map((h) => (
                    <td key={h.number}>{h.strokeIndex ?? '—'}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        ))}

      {issues.length > 0 && (
        <div className="course-issues" role="status">
          <strong>Worth checking against the card</strong>
          <ul>
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {clash.kind === 'differs' && (
        <div className="course-issues course-diff">
          <strong>This differs from the one you have</strong>
          <ul>
            {clash.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </div>
      )}

      {clash.kind === 'new' && (
        <button className="btn-primary big" onClick={() => onChoose('save')}>
          Save &amp; open Golf League
        </button>
      )}

      {clash.kind === 'same' && (
        <>
          <p className="arriving-note">Your saved league already matches this setup.</p>
          <button className="btn-primary big" onClick={() => onChoose('open')}>
            Open in Golf League
          </button>
        </>
      )}

      {clash.kind === 'differs' && (
        <>
          <button className="btn-primary big" onClick={() => onChoose('replace')}>
            Update mine &amp; open
          </button>
          <button className="btn-secondary" onClick={() => onChoose('both')}>
            Keep both &amp; open
          </button>
        </>
      )}

      <button className="btn-ghost" onClick={() => onChoose('skip')}>
        {clash.kind === 'same' ? 'Go to Trunk' : 'No thanks'}
      </button>
    </div>
  );
}
