import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  getDistinct,
  listRounds,
  markDistinct,
  mergePeople,
  saveRounds,
  ALIASES_KEY,
  DISTINCT_KEY,
  ROUNDS_KEY,
} from '../storage';
import { notSavedReason } from '../notSaved';
import { MergeInto, SamePersonNudge } from '../components/SamePerson';
import { likelySame, pairKey } from '../people';
import { computeStats, countsForStats, formatToPar, type PlayerStats } from '../stats';
import { computeRunningTab, settleTabRounds } from '../runningTab';
import { PaymentList } from '../components/PaymentList';
import {
  searchRounds,
  searchPlayers,
  roundYears,
  filterByYear,
  describeNoMatches,
} from '../history';
import { formatMoney, formatSignedMoney } from '../games/settlement';
import { formatRoundDate } from '../roundDate';
import { PlayerAvatar } from '../components/PlayerAvatar';
import { seatColor } from '../player';
import { ChartIcon, CoinIcon, XIcon } from '../icons';
import { MixBar, TrendLine } from '../components/StatCharts';
import { nameKey } from '../people';
import { computeSeason, seasonYear } from '../season';
import { SeasonCard } from '../components/SeasonCard';
import { computeWrapped } from '../wrapped';
import { WrappedSheet } from '../lazyScreens';

interface Props {
  onBack: () => void;
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "Alex", "Alex and Casey", "Alex, Casey and Jordan". */
const listNames = (names: string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** The scoring-mix chips. Zero counts are dropped rather than shown as "0". */
function Tally({ tally }: { tally: PlayerStats['tally'] }) {
  const chips: [string, string, number, string][] = [
    ['Eagle', 'Eagles', tally.eagles, 'eagles'],
    ['Birdie', 'Birdies', tally.birdies, 'birdies'],
    ['Par', 'Pars', tally.pars, 'pars'],
    ['Bogey', 'Bogeys', tally.bogeys, 'bogeys'],
    ['Worse', 'Worse', tally.others, 'others'],
  ];
  const shown = chips.filter(([, , n]) => n > 0);
  if (shown.length === 0) return null;
  return (
    <ul className="stat-tally">
      {shown.map(([one, many, n, k]) => (
        <li key={many}>
          {/* The chip is the legend for the mix bar above it. */}
          <span className={`mix-swatch mix-${k}`} aria-hidden="true" />
          <span className="stat-tally-n">{n}</span>
          <span className="stat-tally-l">{n === 1 ? one : many}</span>
        </li>
      ))}
    </ul>
  );
}

function PlayerCard({
  p,
  color,
  others,
  onMerge,
}: {
  p: PlayerStats;
  color: string;
  /** Everybody else on the screen, for merging this player into one of them. */
  others: string[];
  onMerge: (into: string) => void;
}) {
  // Net is only worth a second line when handicaps actually moved the number —
  // in a gross round the two are identical and printing both reads as a bug.
  const showNet = p.netAvgToPar != null && p.avgToPar != null && Math.abs(p.netAvgToPar - p.avgToPar) >= 0.05;
  const [h2hOpen, setH2hOpen] = useState(false);

  return (
    <section className="stat-card">
      <div className="stat-card-head">
        <PlayerAvatar name={p.name} color={color} size={32} />
        <span className="stat-name">{p.name}</span>
        <span className="stat-rounds">{plural(p.rounds, 'round')}</span>
      </div>

      <div className="stat-figures">
        <div className="stat-figure">
          <span className="stat-big">{p.avgToPar == null ? '—' : formatToPar(p.avgToPar, 1)}</span>
          <span className="stat-cap">Avg vs par{showNet ? ' · gross' : ''}</span>
        </div>
        {showNet && (
          <div className="stat-figure">
            <span className="stat-big">{formatToPar(p.netAvgToPar as number, 1)}</span>
            <span className="stat-cap">Avg vs par · net</span>
          </div>
        )}
        {p.moneyRounds > 0 && (
          <div className="stat-figure">
            <span className={`stat-big${p.money > 0 ? ' up' : p.money < 0 ? ' down' : ''}`}>
              {formatMoney(p.money)}
            </span>
            <span className="stat-cap">Over {plural(p.moneyRounds, 'round')}</span>
          </div>
        )}
        {p.skins > 0 && (
          <div className="stat-figure">
            <span className="stat-big">{p.skins}</span>
            <span className="stat-cap">{p.skins === 1 ? 'Skin' : 'Skins'}</span>
          </div>
        )}
      </div>

      <TrendLine points={p.history} moneyPoints={p.moneyHistory} color={color} />

      {(p.parAvg.par3 != null || p.parAvg.par4 != null || p.parAvg.par5 != null) && (
        <div className="stat-pars" aria-label="Scoring average by par">
          {p.parAvg.par3 != null && (
            <span className="stat-par-chip">
              <span className="stat-par-l">Par 3</span>
              <span className="stat-par-n">{p.parAvg.par3.toFixed(2)}</span>
            </span>
          )}
          {p.parAvg.par4 != null && (
            <span className="stat-par-chip">
              <span className="stat-par-l">Par 4</span>
              <span className="stat-par-n">{p.parAvg.par4.toFixed(2)}</span>
            </span>
          )}
          {p.parAvg.par5 != null && (
            <span className="stat-par-chip">
              <span className="stat-par-l">Par 5</span>
              <span className="stat-par-n">{p.parAvg.par5.toFixed(2)}</span>
            </span>
          )}
        </div>
      )}

      <MixBar tally={p.tally} />
      <Tally tally={p.tally} />

      {p.best && (
        <div className="stat-best">
          Best: <strong>{formatToPar(p.best.toPar)}</strong>
          {p.best.holes !== 18 ? ` over ${p.best.holes}` : ''}
          {p.best.course ? ` at ${p.best.course}` : ''} ·{' '}
          {/* A date is one thing: at phone width this line broke it after
              the comma, leaving "Thu," at the end of one line and "Jul 30" at
              the start of the next. */}
          <span className="stat-best-date">{formatRoundDate(p.best.date)}</span>
        </div>
      )}

      {/* The average is per 18 holes however the rounds were actually played,
          so say so wherever a nine is in the mix — otherwise a league player's
          number looks twice as bad as their card. */}
      <div className="stat-foot">
        {plural(p.holes, 'hole')} scored · average shown per 18
      </div>
      {p.rivals.length > 0 && (
        <div className="stat-h2h">
          <button
            type="button"
            className="stat-h2h-toggle"
            aria-expanded={h2hOpen}
            onClick={() => setH2hOpen((o) => !o)}
          >
            <span>Head to head</span>
            <span className="stat-h2h-meta">
              {plural(p.rivals.length, 'opponent')} <span aria-hidden="true">{h2hOpen ? '▾' : '▸'}</span>
            </span>
          </button>
          {h2hOpen && (
            <ul className="stat-h2h-list">
              {p.rivals.map((r) => (
                <li key={r.key} className="stat-h2h-item">
                  <div className="stat-h2h-row">
                    <span className="stat-h2h-who">vs {r.name}</span>
                    <span className="stat-h2h-rec">
                      {r.wins + r.losses + r.ties > 0
                        ? `${r.wins}–${r.losses}${r.ties > 0 ? `–${r.ties}` : ''}`
                        : plural(r.rounds, 'round')}
                    </span>
                  </div>
                  {r.moneyRounds > 0 && (
                    <div className="stat-h2h-sub">
                      {plural(r.moneyRounds, 'money round')} · {p.name}{' '}
                      <span className={r.money > 0 ? 'up' : r.money < 0 ? 'down' : ''}>
                        {r.money === 0 ? 'even' : formatSignedMoney(r.money)}
                      </span>
                      , {r.name}{' '}
                      <span className={r.oppMoney > 0 ? 'up' : r.oppMoney < 0 ? 'down' : ''}>
                        {r.oppMoney === 0 ? 'even' : formatSignedMoney(r.oppMoney)}
                      </span>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <MergeInto name={p.name} others={others} onMerge={onMerge} />
    </section>
  );
}

export function Stats({ onBack }: Props) {
  // Read storage once per mount, and again after a merge — the one thing on
  // this screen that writes rounds.
  //
  // Narrowed to the rounds that count for stats before anything is filtered,
  // even though `computeStats` applies the same test itself: the search and
  // the year have to work over the same population the numbers come from, or
  // "4 of 31 rounds" counts rounds that contributed nothing to a single figure
  // on screen.
  const read = () => listRounds().filter(countsForStats);
  const [counted, setCounted] = useState(read);
  const [distinct, setDistinct] = useState(getDistinct);
  const suggestion = useMemo(() => likelySame(counted, distinct)[0] ?? null, [counted, distinct]);
  // Names that have shared a card. Two players in one round are two people,
  // so neither is offered as the other in a merge.
  const together = useMemo(() => {
    const set = new Set<string>();
    for (const r of counted)
      for (const a of r.players) for (const b of r.players) if (a !== b) set.add(pairKey(a.name, b.name));
    return set;
  }, [counted]);
  // A merge or "different people" the phone refused, and why.
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const merge = (from: string, into: string) => {
    setSaveFailed(
      mergePeople(from, into)
        ? null
        : `Those names were not merged. ${notSavedReason([ALIASES_KEY, ROUNDS_KEY])}`
    );
    setCounted(read());
  };
  const [query, setQuery] = useState('');
  const [year, setYear] = useState<number | 'all'>('all');

  // Years from the counted rounds rather than from everything on the device,
  // so no segment on this row can be tapped into an empty screen.
  const years = useMemo(() => roundYears(counted), [counted]);
  // Three steps, because one word can be two answers: the rounds the query
  // matched, the players it named among them, and — where it named somebody —
  // the rounds those people actually played.
  //
  // The third step is not redundant. "alex" matches Alexandria Country Club as
  // well as Alex, so the rounds the search found are not all rounds Alex was
  // in; without narrowing them the tiles would count holes no card on screen
  // came from, and the round count would be nobody's.
  const { shown, stats, cards, byPlayer } = useMemo(() => {
    const matched = filterByYear(searchRounds(counted, query), year);
    const base = computeStats(matched);
    // The colour is the seat each player had in their latest round — the same
    // badge the Hole tab and Results drew for them — and is read from every
    // counted round, so searching or a year filter does not repaint it.
    const all = base.players.map((p, i) => ({ name: p.name, p, color: seatColor(counted, p.name, i) }));
    const named = searchPlayers(all, query);
    if (named.length === all.length) {
      return { shown: matched, stats: base, cards: all, byPlayer: false };
    }

    // Scored in, not merely listed on: a no-show still on the card is not a
    // round they played, and `computeStats` does not count it as one either.
    const keys = new Set(named.map((c) => c.p.key));
    const theirs = matched.filter((round) =>
      round.players.some(
        (p) =>
          keys.has(nameKey(p.name)) &&
          round.holes.some((h) => round.scores[h.number]?.[p.id] != null)
      )
    );
    const narrowedStats = computeStats(theirs);
    // Their own figures are unchanged by this — every round they scored in is
    // still here — but the cards are re-read from the narrowed stats anyway,
    // so one computation is behind everything on screen.
    const cards = named.flatMap((c) => {
      const p = narrowedStats.players.find((q) => q.key === c.p.key);
      return p ? [{ ...c, p }] : [];
    });
    return { shown: theirs, stats: narrowedStats, cards, byPlayer: true };
  }, [counted, query, year]);

  const narrowed = shown.length !== counted.length;

  // Read once per visit: "This season" is the calendar year on the phone.
  const [thisYear] = useState(() => new Date().getFullYear());
  // The year's money, under the year picked (or the latest with "All"). Not
  // while searching: a search narrows to particular rounds, and a season
  // drawn from those would be a different set of rounds from the season.
  const season = useMemo(() => {
    const y = seasonYear(counted, year);
    return y == null ? null : computeSeason(counted, y);
  }, [counted, year]);
  const seasonShown = query.trim() === '' && season && season.moneyRounds > 0 ? season : null;
  // The same year, as a card for the group chat. Offered whenever the year
  // has enough rounds to be worth one, money or not.
  const wrapped = useMemo(() => {
    if (query.trim() !== '') return null;
    const y = seasonYear(counted, year);
    return y == null ? null : computeWrapped(counted, y);
  }, [counted, year, query]);
  const [showWrapped, setShowWrapped] = useState(false);
  const [confirmSettle, setConfirmSettle] = useState(false);
  useEffect(() => {
    if (!confirmSettle) return;
    const t = setTimeout(() => setConfirmSettle(false), 3000);
    return () => clearTimeout(t);
  }, [confirmSettle]);
  const runningTab = useMemo(
    () => (query.trim() === '' && year === 'all' ? computeRunningTab(counted) : null),
    [counted, query, year]
  );

  const handleSettleTab = () => {
    if (!runningTab || runningTab.roundIds.length === 0) return;
    const changed = settleTabRounds(counted, runningTab.roundIds);
    if (changed.length === 0) return;
    const ok = saveRounds(changed);
    setSaveFailed(
      ok ? null : `Those rounds weren’t marked settled. ${notSavedReason(ROUNDS_KEY)}`
    );
    setCounted(read());
  };

  return (
    <div className="screen stats">
      <header className="bar">
        <button className="btn-ghost icon back" onClick={onBack} aria-label="Back to rounds">
          ‹
        </button>
        <h1 tabIndex={-1}>Stats</h1>
        {/* Balances the back button so the title stays optically centered. */}
        <span className="bar-spacer" aria-hidden="true" />
      </header>

      {saveFailed && (
        <div className="unsaved" role="alert">
          <strong>Not saved.</strong> {saveFailed}
        </div>
      )}

      {counted.length === 0 ? (
        <div className="empty-state">
          <div className="empty-icon">
            <ChartIcon size={40} />
          </div>
          <p className="empty-title">No finished rounds yet</p>
          <p className="empty-sub">
            Play a round through to the last hole and your history starts here — scoring
            average, best round, and who is up on the money.
          </p>
        </div>
      ) : (
        <>
          {/* One round has nothing to be separated from, so the tools only
              appear once there is a set to narrow. Round history uses the same
              search markup and the same styles; the class names say history
              because that is where they were written, not because the chrome
              is specific to it. */}
          {counted.length > 1 && (
            <div className="history-tools">
              <div className="history-search">
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search course, player or game"
                  aria-label="Search rounds"
                />
                {query && (
                  <button
                    className="history-clear"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                  >
                    <XIcon size={14} />
                  </button>
                )}
              </div>

              {/* A lone year is not a choice. */}
              {years.length > 1 && (
                <div className="seg stat-years" role="group" aria-label="Filter by year">
                  <button
                    className={`seg-btn${year === 'all' ? ' active' : ''}`}
                    aria-pressed={year === 'all'}
                    onClick={() => setYear('all')}
                  >
                    All
                  </button>
                  {years.map((y) => (
                    <button
                      key={y}
                      className={`seg-btn${year === y ? ' active' : ''}`}
                      aria-pressed={year === y}
                      onClick={() => setYear(y)}
                    >
                      {y}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {shown.length === 0 ? (
            <p className="history-empty">{describeNoMatches(query, year)}</p>
          ) : (
            <>
              {/* Only while something is filtered out: unfiltered, the summary
                  tile below already says how many rounds these numbers came
                  from, and saying it twice reads as two different counts. */}
              {narrowed && (
                <p className="history-count" role="status">
                  {shown.length} of {counted.length} rounds
                </p>
              )}

              <div className="stat-summary">
                <div className="stat-sum">
                  <span className="stat-sum-n">{stats.rounds}</span>
                  <span className="stat-sum-l">{stats.rounds === 1 ? 'Round' : 'Rounds'}</span>
                </div>
                <div className="stat-sum">
                  <span className="stat-sum-n">{stats.holes}</span>
                  <span className="stat-sum-l">Holes</span>
                </div>
                {stats.moneyMoved > 0 && (
                  <div className="stat-sum">
                    <span className="stat-sum-n">{formatMoney(stats.moneyMoved)}</span>
                    <span className="stat-sum-l">Changed hands</span>
                  </div>
                )}
              </div>

              {suggestion && (
                <SamePersonNudge
                  pair={suggestion}
                  onMerge={() => merge(suggestion.from, suggestion.into)}
                  onDistinct={() => {
                    setSaveFailed(
                      markDistinct(suggestion.from, suggestion.into)
                        ? null
                        : `Trunk will ask about these names again. ${notSavedReason(DISTINCT_KEY)}`
                    );
                    setDistinct(getDistinct());
                  }}
                />
              )}

              {runningTab && runningTab.transactions.length > 0 && (
                <section className="board running-tab" aria-label="Running tab">
                  <div className="board-head">
                    <span className="board-title">
                      <CoinIcon size={16} /> Running Tab
                    </span>
                    <button
                      type="button"
                      className="link-btn"
                      aria-label={
                        confirmSettle ? 'Tap again to mark running tab settled' : 'Mark tab settled'
                      }
                      onBlur={() => setConfirmSettle(false)}
                      onClick={() => {
                        if (confirmSettle) {
                          setConfirmSettle(false);
                          handleSettleTab();
                        } else {
                          setConfirmSettle(true);
                        }
                      }}
                    >
                      {confirmSettle ? 'Tap again to settle?' : 'Mark tab settled'}
                    </button>
                  </div>
                  <p className="running-tab-sub">
                    Open balances across {plural(runningTab.roundCount, 'unpaid round')} (trips settled separately).
                  </p>
                  <PaymentList
                    transactions={runningTab.transactions}
                    label="Trunk running tab"
                  />
                </section>
              )}

              {seasonShown && (
                <SeasonCard
                  season={seasonShown}
                  current={seasonShown.year === thisYear}
                  colorFor={(name, i) => seatColor(counted, name, i)}
                />
              )}

              {wrapped && (
                <button type="button" className="wrapped-open" onClick={() => setShowWrapped(true)}>
                  <span className="wrapped-open-eyebrow">The year in one card</span>
                  <span className="wrapped-open-title">{wrapped.year} Wrapped ›</span>
                </button>
              )}

              {cards.map(({ p, color }) => (
                <PlayerCard
                  key={p.key}
                  p={p}
                  color={color}
                  others={stats.players
                    .filter((q) => q.key !== p.key && !together.has(pairKey(p.name, q.name)))
                    .map((q) => q.name)}
                  onMerge={(into) => merge(p.name, into)}
                />
              ))}

              <p className="hint">
                {byPlayer
                  ? `Counted from the ${plural(shown.length, 'round')} ${listNames(
                      cards.map(({ p }) => p.name)
                    )} played in. Players are matched by name.`
                  : narrowed
                    ? 'Counted from the rounds shown above. Players are matched by name.'
                    : 'Counted from finished rounds on this device. Players are matched by name.'}
              </p>
            </>
          )}
        </>
      )}
      {showWrapped && wrapped && (
        <Suspense fallback={null}>
          <WrappedSheet wrapped={wrapped} onClose={() => setShowWrapped(false)} />
        </Suspense>
      )}
    </div>
  );
}
