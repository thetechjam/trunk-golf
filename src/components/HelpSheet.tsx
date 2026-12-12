import { GAMES } from '../games';
import { GAME_RULES, SCRAMBLE_RULES } from '../games/rules';

interface Props {
  onBack: () => void;
}

export function HelpSheet({ onBack }: Props) {
  return (
    <div className="help-sheet">
      <button className="btn-ghost fb-back" onClick={onBack}>
        ‹ Settings
      </button>

      <section className="help-section">
        <h3>The basics</h3>
        <p>
          Start a round, add players, and pick which games to track — you can run
          several at once. Enter scores hole by hole and every game's standings
          update live.
        </p>
        <p>
          Type a <strong>handicap</strong> beside a player — or a Handicap Index,
          on a course with a slope and rating — and games score net for
          everyone, with each game set to gross or net under Handicap
          options. Blank handicaps play gross. In Match Play and Nassau the lowest handicap plays
          off scratch and the others take the difference — 90% of it in a
          four-ball — as the Rules of Handicapping recommend.
        </p>
        <p>
          Type a <strong>stake</strong> on a game's tile and Trunk keeps a
          running total through the round, then settles the group up in the
          fewest payments. Games, rules, stakes and handicaps can be adjusted
          mid-round, and you can mark transfers Paid or open Venmo straight
          from the settle-up.
        </p>
        <p>
          A round can be <strong>sent by link or QR code</strong>: the whole card
          travels inside the link and never touches a server. The link is
          compressed, not encrypted — anyone who has it can read the names,
          scores and stakes inside, so share it as you would the scorecard.
        </p>
      </section>

      <section className="help-section">
        <h3>Games</h3>
        {/* Leaves the app, so it opens beside it as the privacy link in
            Settings does — the round on screen stays where it was. */}
        <p>
          Each game also has a page on the web with a worked example and the
          questions people ask about it:{' '}
          <a href="/games/" target="_blank" rel="noopener noreferrer">
            Rules for every game
          </a>
          .
        </p>
        {GAMES.map((g) => (
          <div key={g.id} className="help-game">
            <div className="help-game-label">{g.label}</div>
            <p>{GAME_RULES[g.id] ?? g.blurb}</p>
          </div>
        ))}
      </section>

      <section className="help-section">
        <h3>Trips</h3>
        <p>
          Playing several rounds over a long weekend? Put them on a trip and
          settle the money once at the end, instead of after every round. Tap{' '}
          <strong>Trip</strong> on Home (under Or start something else), or{' '}
          <strong>Add to a trip</strong> at the bottom of New Round, and name
          it. While the trip is going, the next round you start is already on
          it — New Round says which trip, with <strong>Change</strong> beside
          it.
        </p>
        <p>
          Each round still shows its own settlement. The trip screen — from the
          trip card on Home, or the link under a round's results — adds every
          round up by player and works out the fewest payments for the whole
          trip, with a button to send them to the group. Rounds can be put on a
          trip or taken off it later, and league nights stay out of trips.
        </p>
        <p>
          Players are matched by name from round to round. If somebody was typed
          two ways — Al and Alex — Trunk asks whether they are the same person
          before adding their money together.
        </p>
      </section>

      <section className="help-section">
        <h3>Golf League</h3>
        <p>
          A separate mode for a weekly league night: two teams of two. The low
          handicaps play each other in the A match, the others in the B match,
          and each team plays a team match — a point for each, three a night. By
          default it follows classic Thursday-league rules: strokes off the
          lowest handicap of the four (max 9 a match, one a hole), better ball
          for the team point, and a max score of 9 — all adjustable under{' '}
          <strong>League rules</strong>, and shareable as a league preset link
          or QR code for the whole league. A player who picks up takes an X
          (behind "…") and loses the hole in their match. A team one player
          short still plays: the missing player's match is forfeited, and the
          partner plays their own match and the team point. Called for darkness
          or weather after five holes, the Board ends every match as it stands —
          and can resume it on another day. The built-in handicap helper works
          out 90% of the last five over-par averages (70% until a player has
          three).
        </p>
      </section>

      <section className="help-section">
        <h3>Scramble</h3>
        <p>A separate mode from Home for a scramble. {SCRAMBLE_RULES}</p>
        <p>
          Under each team's score, tap whose ball was played: the tee shot
          first, and the rest of the hole under <strong>All shots</strong>.
          Tap a name again to clear it. If the event says every player's drive
          has to be used a set number of times, set the{' '}
          <strong>tee shot minimum</strong> in Format; the Board keeps count of
          who is still owed one and says when the holes left can no longer
          cover it. Par 3s count. A shotgun start is the Starting hole in the
          same row.
        </p>
      </section>

      <section className="help-section">
        <h3>Course data</h3>
        <p>
          Course search is powered by OpenGolfAPI. Course data ©{' '}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
            OpenStreetMap
          </a>{' '}
          contributors (ODbL 1.0) via{' '}
          <a href="https://opengolfapi.org" target="_blank" rel="noopener noreferrer">
            OpenGolfAPI
          </a>
          . Check a card before you play off it — open data is sometimes a par
          out — and save the checked one.
        </p>
        <p>
          When the service does not answer, search uses an offline course list
          that ships with Trunk instead, and says so. It is the same open data,
          searched on your phone, and most of its scorecards are missing a few
          holes: those are set to par 4 and named on New Round so you can fix
          them from the card. The list is published under the same licence at
          trunk.golf/courses/opengolfapi-us.json.
        </p>
      </section>
    </div>
  );
}
