import { Suspense, useState } from 'react';
import type { Round } from '../types';
import { listRounds } from '../storage';
import { count } from '../plural';
import { HomeScreenCard, HomeScreenTip, InstallPrompt, homeScreenCardDue } from '../components/InstallPrompt';
import { RoundCard } from '../components/RoundCard';
import { ResumeCard } from '../components/ResumeCard';
import { TripCard } from '../components/TripCard';
import { PlayAgainCard } from '../components/PlayAgainCard';
import { SeasonPulse } from '../components/SeasonPulse';
import { playAgainRound } from '../playAgain';
import { activeTrip } from '../trips';
import { liveRound } from '../roundSummary';
import {
  EmptyFlagArt,
  TrunkMark,
  ModeLeagueArt,
  GearIcon,
  ChartIcon,
  ModeScrambleArt,
  ModeTripArt,
  ModeEventArt,
} from '../icons';
import { KeepRoundsPrompt, keepRoundsPromptDue } from '../components/KeepRoundsPrompt';
import { MovedNotice } from '../components/MovedNotice';
import { BringRoundsOver } from '../components/BringRoundsOver';
import { countsForStats } from '../stats';
import { computeWrapped, wrappedYearDue } from '../wrapped';
import { Walkthrough, WrappedSheet } from '../lazyScreens';
import { SettingsSheet } from '../components/SettingsSheet';
import { formatMoney } from '../games/settlement';

/**
 * How many rounds Home shows before handing over to the history.
 *
 * Home is a launcher: Start New Round and the formats under it are what
 * somebody opened the app to press, and an unbounded archive underneath them pushes those further
 * from the thumb with every round played. Five covers the round you are
 * part-way through and the last few you might want to look at again; anything
 * older is a search, which is what the history screen is for.
 */
const ON_HOME = 5;

/**
 * The one message about keeping rounds that Home shows on this visit.
 *
 * The backup card, the Home Screen card and the grey tip each made sense
 * alone; stacked, they were three warnings before the user's own rounds. So
 * Home picks one when it opens, in this order: a due backup, then (in a
 * Safari tab that can be wiped) how to add Trunk to the Home Screen, then the
 * browser one-liner, which is null wherever it does not apply.
 *
 * Picked once rather than on every render, so answering one card never
 * uncovers another in the same visit.
 */
type Surface = 'backup' | 'home-screen' | 'tip';

function pickSurface(): Surface {
  if (keepRoundsPromptDue()) return 'backup';
  if (homeScreenCardDue()) return 'home-screen';
  return 'tip';
}

interface Props {
  onNew: () => void;
  onNewLeague: () => void;
  /** Absent where there is nowhere to go, e.g. in tests that do not need it. */
  onNewScramble?: () => void;
  /** Opens New Round ready to name a trip. Absent, Home offers no Trip row. */
  onNewTrip?: () => void;
  onResume: (round: Round) => void;
  onViewResults: (round: Round) => void;
  onStats: () => void;
  onHistory: () => void;
  onTrip?: (tripId: string) => void;
  /** Opens New Round filled in from this round. Absent, Home offers no Play again. */
  onPlayAgain?: (round: Round) => void;
  /** Opens New Event. Absent, Home offers no Event row. */
  onNewEvent?: () => void;
  /** Opens the sample round. Absent, an empty Home does not offer one. */
  onSample?: () => void;
}

export function Home({
  onNew,
  onNewLeague,
  onNewScramble,
  onNewTrip,
  onResume,
  onViewResults,
  onStats,
  onHistory,
  onTrip,
  onPlayAgain,
  onNewEvent,
  onSample,
}: Props) {
  const [rounds, setRounds] = useState<Round[]>(listRounds);
  // Bumped when Settings backs up or restores, so the backup reminder
  // re-reads its status rather than showing a stale count.
  const [nudgeKey, setNudgeKey] = useState(0);
  const [surface, setSurface] = useState<Surface>(pickSurface);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsView, setSettingsView] = useState<'settings' | 'help'>('settings');
  const [showWalk, setShowWalk] = useState(false);
  const [showWrapped, setShowWrapped] = useState(false);
  // The year's Wrapped, from mid-November to the end of January. Worked out
  // once per visit: it reads every round, and the date does not move.
  const [wrapped] = useState(() => {
    const y = wrappedYearDue(rounds);
    return y == null ? null : computeWrapped(rounds, y);
  });

  const openHelp = () => {
    setSettingsView('help');
    setShowSettings(true);
  };

  // The live round gets its own card up top, so it is not listed twice; the
  // list gives up one slot for it and Home stays at ON_HOME rounds in all.
  const live = liveRound(rounds);
  const rest = live ? rounds.filter((r) => r !== live) : rounds;
  const listed = rest.slice(0, live ? ON_HOME - 1 : ON_HOME);
  const trip = activeTrip(rounds);
  // Never beside the Resume card: playAgainRound is null while a round is live.
  const again = onPlayAgain ? playAgainRound(rounds) : null;

  return (
    <div className="screen home">
      <header className="hero">
        <button
          className="hero-settings"
          onClick={() => {
            setSettingsView('settings');
            setShowSettings(true);
          }}
          aria-label="Settings"
        >
          <GearIcon size={20} />
        </button>
        {/* The wordmark is Home's page title, so it is the <h1> — every other
            screen has one, and without this Home's outline opened at <h2>.
            The word is real text beside a decorative mark, so the heading's
            accessible name is simply "Trunk". tabIndex so App can move focus
            here on navigation. */}
        <h1 className="logo" tabIndex={-1}>
          <TrunkMark size={42} className="logo-mark" />
          <span className="logo-type">Trunk</span>
        </h1>
        <p className="tagline">Settle it at the trunk.</p>
      </header>

      {/* Only on the old pressgolf.netlify.app address; nothing anywhere else. */}
      <MovedNotice />

      {/* In its season the Wrapped stands in for the pulse strip: the same
          figures, with something to send. Never over a round being played. */}
      {!live && wrapped && (
        <button type="button" className="wrapped-open" onClick={() => setShowWrapped(true)}>
          <span className="wrapped-open-eyebrow">
            {wrapped.rounds} rounds
            {wrapped.moneyMoved > 0 ? ` · ${formatMoney(wrapped.moneyMoved)} moved` : ''}
          </span>
          <span className="wrapped-open-title">Your {wrapped.year} Wrapped ›</span>
        </button>
      )}
      {!live && !wrapped && <SeasonPulse rounds={rounds} onOpenStats={onStats} />}

      {live && <ResumeCard round={live} onResume={() => onResume(live)} />}

      {trip && onTrip && <TripCard trip={trip} onOpen={() => onTrip(trip.id)} />}

      {/* Mid-round, the Resume card is the thing to press; a second filled
          button under it would be two primaries arguing, so Start New Round
          steps down to secondary while a round is live. */}
      <button className={live ? 'btn-secondary big' : 'btn-primary big'} onClick={onNew}>
        Start New Round
      </button>

      {/* Directly under Start New Round, above the list: it is the more
          frequent tap, and "Or start something else" reads right after both. */}
      {again && onPlayAgain && <PlayAgainCard round={again} onPlay={() => onPlayAgain(again)} />}

      {rounds.length === 0 && (
        <div className="empty-state">
          <div className="empty-icon">
            <EmptyFlagArt size={76} className="art-lift" />
          </div>
          <p className="empty-title">No rounds yet</p>
          <p className="empty-sub">Start your first round and Trunk keeps score for you.</p>
          {/* The app only explains itself with scores in it, so a newcomer
              gets some: nine holes, six already played, nothing saved. */}
          {onSample && (
            <button className="btn-secondary empty-sample" onClick={onSample}>
              Try a sample round
            </button>
          )}
          <button className="btn-ghost empty-help" onClick={() => setShowWalk(true)}>
            New here? See how it works ›
          </button>
          {/* An empty Home Screen app on Apple devices: the rounds may be in Safari. */}
          <BringRoundsOver onRestored={() => setRounds(listRounds())} />
        </div>
      )}

      <StartSomethingElse
        live={!!live}
        onNewTrip={onNewTrip}
        onNewScramble={onNewScramble}
        onNewLeague={onNewLeague}
        onNewEvent={onNewEvent}
      />

      <InstallPrompt />

      {/* Home already offers Install above. The prompt's own button would be a second one. */}
      {surface === 'backup' && <KeepRoundsPrompt key={nudgeKey} offerInstall={false} />}

      {rest.length > 0 && (
        <section className="saved">
          <div className="saved-head">
            <h2>Your rounds</h2>
            {/* Offered only once there is a round finished enough to count —
                a Stats screen that can only say "nothing yet" is a dead end
                dressed up as a destination. */}
            {rounds.some(countsForStats) && (
              <button className="btn-ghost saved-stats" onClick={onStats}>
                <ChartIcon size={15} /> Stats
              </button>
            )}
          </div>
          {listed.map((r) => (
            <RoundCard
              key={r.id}
              round={r}
              onOpen={() => (r.status === 'finished' ? onViewResults(r) : onResume(r))}
            />
          ))}

          {/* Always offered, not only past ON_HOME: deleting lives in the
              history now, so it has to be reachable with two rounds saved. */}
          {rest.length > 0 && (
            <button className="btn-ghost saved-all" onClick={onHistory}>
              All {count(rounds.length, 'round')} ›
            </button>
          )}
        </section>
      )}

      {/* In the flow under the rounds (or the empty state), never a banner above them. */}
      {surface === 'home-screen' && <HomeScreenCard hasRounds={rounds.length > 0} />}
      {surface === 'tip' && <HomeScreenTip />}

      {showWalk && (
        <Suspense fallback={null}>
          <Walkthrough
            onClose={() => setShowWalk(false)}
            onStart={() => {
              setShowWalk(false);
              onNew();
            }}
            onRules={() => {
              setShowWalk(false);
              openHelp();
            }}
          />
        </Suspense>
      )}

      {showWrapped && wrapped && (
        <Suspense fallback={null}>
          <WrappedSheet wrapped={wrapped} onClose={() => setShowWrapped(false)} />
        </Suspense>
      )}

      {showSettings && (
        <SettingsSheet
          onClose={() => setShowSettings(false)}
          screen="home"
          initialView={settingsView}
          // A restore from this sheet used to leave "No rounds yet" on the
          // screen behind it until the next navigation.
          onDataChanged={() => {
            setRounds(listRounds());
            setNudgeKey((k) => k + 1);
            setSurface(pickSurface());
          }}
        />
      )}
    </div>
  );
}

interface MoreProps {
  live: boolean;
  onNewTrip?: () => void;
  onNewScramble?: () => void;
  onNewLeague: () => void;
  onNewEvent?: () => void;
}

/**
 * The occasions that are not the everyday round — a trip, a scramble, league
 * night — as a short list under Start New Round, each with a line saying what
 * it is.
 *
 * Mid-round the Resume card is the thing to press, so the list folds behind a
 * single "Or start something else" disclosure (closed on each visit) rather
 * than putting three more buttons beside it. With no live round there is no
 * toggle and the rows always show.
 *
 * Each row's name is its visible word ("Golf League" keeps the League tile's
 * old name, which contains it), so voice control finds it; the line under it
 * is the description, not part of the name.
 */
function StartSomethingElse({ live, onNewTrip, onNewScramble, onNewLeague, onNewEvent }: MoreProps) {
  const [open, setOpen] = useState(false);
  const shown = !live || open;
  return (
    <section className={`home-more${live ? ' folded' : ''}${open ? ' open' : ''}`} aria-labelledby="home-more-title">
      <h2 className="home-more-title" id="home-more-title">
        {live ? (
          <button
            className="home-more-toggle"
            aria-expanded={open}
            aria-controls="home-more-rows"
            onClick={() => setOpen((o) => !o)}
          >
            <span>Or start something else</span>
            <span className="home-more-toggle-chev" aria-hidden="true">
              ›
            </span>
          </button>
        ) : (
          'Or start something else'
        )}
      </h2>
      {shown && (
        <div className="home-more-rows" id="home-more-rows">
          {onNewTrip && (
            <MoreRow
              id="home-trip-sub"
              label="Trip"
              icon={<ModeTripArt size={36} className="art-lift" />}
              name="Trip"
              sub="Several rounds this weekend. Keep score each day, settle the money once at the end."
              onClick={onNewTrip}
            />
          )}
          {onNewScramble && (
            <MoreRow
              id="home-scramble-sub"
              label="Scramble"
              icon={<ModeScrambleArt size={36} className="art-lift" />}
              name="Scramble"
              sub="Everyone hits, best shot"
              onClick={onNewScramble}
            />
          )}
          <MoreRow
            id="home-golf-league-sub"
            label="Golf League"
            icon={<ModeLeagueArt size={36} className="art-lift" />}
            name="League"
            sub={
              <>
                A weekly <span className="home-more-keep">2-on-2</span> night
              </>
            }
            onClick={onNewLeague}
          />
          {onNewEvent && (
            <MoreRow
              id="home-event-sub"
              label="Event"
              icon={<ModeEventArt size={36} className="art-lift" />}
              name="Event"
              sub="Several groups or scramble teams, one leaderboard and skins pot."
              onClick={onNewEvent}
            />
          )}
        </div>
      )}
    </section>
  );
}

interface RowProps {
  id: string;
  label: string;
  icon: React.ReactNode;
  name: string;
  sub: React.ReactNode;
  onClick: () => void;
}

function MoreRow({ id, label, icon, name, sub, onClick }: RowProps) {
  return (
    <button className="home-more-row" onClick={onClick} aria-label={label} aria-describedby={id}>
      <span className="home-more-icon">{icon}</span>
      <span className="home-more-text">
        <span className="home-more-name">{name}</span>
        <span className="home-more-sub" id={id}>
          {sub}
        </span>
      </span>
      <span className="home-more-chev" aria-hidden="true">
        ›
      </span>
    </button>
  );
}
