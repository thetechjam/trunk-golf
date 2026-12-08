import { useState } from 'react';
import type { GameOptions, GameType, Player, StakeMode } from '../../types';
import { GAMES, gameMeta, type GameMeta } from '../../games';
import { GAME_RULES } from '../../games/rules';
import { recommendGamesForSpread } from '../../games/recommendations';
import { canScoreNet } from '../../games/scoring';
import { MATCH_ALLOWANCE } from '../../games/handicap';
import { TeamPicker, type Assign } from '../../components/TeamPicker';
import { wolfMultiplier, MAX_WOLF_MULTIPLIER } from '../../numberInput';
import { StakeInput } from '../../components/StakeInput';
import { STAKE_UNIT } from '../../games/settlement';
import { handicapSummary, stakesPrompt } from '../../setupSummary';
import { useEdgeFade } from '../../useEdgeFade';

/** How one side-based game's teams are being picked: 1v1 sides or 2v2 assignments. */
export interface SidePick {
  mode: '1v1' | '2v2';
  sideA: string;
  sideB: string;
  assign: Assign;
}

interface Props {
  games: GameType[];
  onToggleGame: (game: GameType) => void;
  /** Optional 1-tap preset packs that pick games + suggested stakes together. */
  onApplyPack?: (
    games: GameType[],
    stakes: Partial<Record<GameType, number>>,
    stakeMode?: StakeMode
  ) => void;
  namedPlayers: Player[];
  canTeams: boolean;
  /** Whether the gross/net and allowance rows are shown at all. */
  showScoring: boolean;
  allowanceGames: GameType[];
  netByGame: Partial<Record<GameType, boolean>>;
  onNetByGame: (game: GameType, net: boolean) => void;
  allowanceByGame: Partial<Record<GameType, number>>;
  onAllowance: (game: GameType, pct: number) => void;
  match: SidePick;
  onMatch: (patch: Partial<SidePick>) => void;
  nassau: SidePick;
  onNassau: (patch: Partial<SidePick>) => void;
  // Vegas is 2v2 only — there is no side to choose, just who is with whom.
  vegasAssign: Assign;
  onVegasAssign: (id: string, v: 'A' | 'B' | '-') => void;
  onVegasAssignAll?: (next: Assign) => void;
  options: GameOptions;
  onOptions: (next: GameOptions) => void;
  /** True when setting up a foursome inside a multi-group Event. */
  isEvent?: boolean;
}

/**
 * The body of New Round's Games row: the picks (each selected one carrying its
 * stake), a nudge while a selected game has none, the folded-away handicap
 * options, the teams, the options.
 */
const GAME_PACKS: {
  id: string;
  label: string;
  title: string;
  games: GameType[];
  stakes: Partial<Record<GameType, number>>;
  stakeMode?: StakeMode;
}[] = [
  {
    // First, because it is the one for somebody who has never played a side
    // game: the card, a points game that forgives a bad hole, and no money.
    id: 'scoreOnly',
    label: 'Just keep score',
    title: 'Just keep score: Stroke Play and Stableford for points, no money',
    games: ['strokePlay', 'stableford'],
    stakes: {},
    stakeMode: 'points',
  },
  {
    id: 'classic',
    label: 'Classic · $5/$10',
    title: 'Classic Saturday: $5 Skins and $10 Nassau',
    games: ['skins', 'nassau'],
    stakes: { skins: 5, nassau: 10 },
  },
  {
    id: 'casual',
    label: 'Casual',
    title: 'Casual Fun: Stroke Play and Skins, no stakes',
    games: ['strokePlay', 'skins'],
    stakes: {},
  },
  {
    id: 'equalizer',
    label: 'Mixed Skill',
    title: 'Mixed Skill: Bingo Bango Bongo and Stableford',
    games: ['bbb', 'stableford'],
    stakes: {},
  },
  {
    id: 'wolf',
    label: 'Wolf Pack',
    title: 'Wolf Pack: $2 Wolf and $5 Skins',
    games: ['wolf', 'skins'],
    stakes: { wolf: 2, skins: 5 },
  },
];

function playerCountHint(
  meta: GameMeta,
  count: number
): { reason: string; locked: boolean } | null {
  if (count === 0) {
    if (meta.minPlayers >= 3) {
      return {
        reason:
          meta.maxPlayers != null && meta.minPlayers === meta.maxPlayers
            ? `${meta.minPlayers}-player game.`
            : `Needs ${meta.minPlayers}+ players.`,
        locked: false,
      };
    }
    return null;
  }
  if (meta.maxPlayers != null && meta.minPlayers === meta.maxPlayers && count !== meta.minPlayers) {
    return { reason: `${meta.label} is a ${meta.minPlayers}-player game.`, locked: true };
  }
  if (count < meta.minPlayers) {
    return { reason: `${meta.label} needs at least ${meta.minPlayers} players.`, locked: true };
  }
  if (meta.maxPlayers != null && count > meta.maxPlayers) {
    return { reason: `${meta.label} is for up to ${meta.maxPlayers} players.`, locked: true };
  }
  return null;
}

export function GamesSection({
  games,
  onToggleGame,
  onApplyPack,
  namedPlayers,
  canTeams,
  showScoring,
  allowanceGames,
  netByGame,
  onNetByGame,
  allowanceByGame,
  onAllowance,
  match,
  onMatch,
  nassau,
  onNassau,
  vegasAssign,
  onVegasAssign,
  onVegasAssignAll,
  options,
  onOptions,
  isEvent = false,
}: Props) {
  const [expandedGame, setExpandedGame] = useState<GameType | null>(null);
  const { ref: packsRef, edge: packsEdge } = useEdgeFade<HTMLDivElement>();
  const showSkins = games.includes('skins');
  const showStableford = games.includes('stableford');
  const showWolf = games.includes('wolf');
  const showNassau = games.includes('nassau');
  const showMatchPlay = games.includes('matchPlay');
  const showVegas = games.includes('vegas');
  // Folded away by default: the defaults are right for most groups, and five
  // lines of handicap prose sat between the tiles and the teams. Component
  // state only, so it closes again whenever the Games row does.
  const [hcpOpen, setHcpOpen] = useState(false);

  // One pass over the handicap games, shared by the rows and their summary so
  // the closed head can never disagree with what opening it shows.
  const hcpRows = allowanceGames.map((g) => {
    const canNet = canScoreNet(g);
    const net = canNet ? (netByGame[g] ?? true) : false;
    // An allowance cuts handicap strokes, so it only means
    // anything where handicap strokes are being used: a game set
    // to gross has none to cut. Quota has no gross/net choice at
    // all and always spends the handicap, so it always asks.
    const showAllowance = canNet ? net : true;
    // What the match is played off when nothing is chosen: the
    // handbook's 90% for a four-ball, 100% otherwise — the same
    // fallback `matchAllowanceFor` uses, so the row tells the truth.
    const fourBall =
      (g === 'matchPlay' && match.mode === '2v2') ||
      (g === 'nassau' && nassau.mode === '2v2') ||
      g === 'sixes';
    const fallback =
      g === 'matchPlay' || g === 'nassau' || g === 'sixes'
        ? fourBall
          ? MATCH_ALLOWANCE.fourBall
          : MATCH_ALLOWANCE.singles
        : 100;
    const allowance = allowanceByGame[g] ?? fallback;
    return { game: g, canNet, net, showAllowance, fallback, allowance };
  });
  const stakeMode: StakeMode = options.stakeMode ?? 'cash';
  const hcpSummary = handicapSummary(hcpRows);
  const prompt = stakesPrompt(games, options.stakes, stakeMode);

  const isPackActive = (packGames: GameType[]) =>
    packGames.length === games.length && packGames.every((g) => games.includes(g));
  const recommendation = onApplyPack ? recommendGamesForSpread(namedPlayers, games) : null;

  const applyRecommendation = () => {
    if (!onApplyPack || !recommendation) return;
    const keptStakes: Partial<Record<GameType, number>> = {};
    for (const g of recommendation.games) {
      const existing = options.stakes[g];
      if (existing && existing > 0) keptStakes[g] = existing;
    }
    onApplyPack(recommendation.games, keptStakes);
  };

  return (
    <>
      <section className="card">
        {isEvent && (
          <p className="hint">
            Optional side games just within your foursome — separate from the event pots.
          </p>
        )}
        {onApplyPack && (
          <div className="game-packs-wrap">
            <span className="game-packs-label">Quick picks</span>
            <div
              className="game-packs"
              ref={packsRef}
              data-fade={packsEdge}
              role="group"
              aria-label="Quick game packs"
            >
              {GAME_PACKS.map((pk) => {
                const active = isPackActive(pk.games);
                const blocker =
                  namedPlayers.length > 0
                    ? pk.games
                        .map((id) => playerCountHint(gameMeta(id), namedPlayers.length))
                        .find((h) => h?.locked)?.reason ?? null
                    : null;
                return (
                  <button
                    key={pk.id}
                    type="button"
                    className={`pack-chip${active ? ' active' : ''}`}
                    aria-pressed={active}
                    disabled={blocker !== null && !active}
                    title={blocker ? `${pk.title} (${blocker})` : pk.title}
                    onClick={() => onApplyPack(pk.games, pk.stakes, pk.stakeMode)}
                  >
                    {pk.label}
                  </button>
                );
              })}
            </div>
            {recommendation && (
              <div className="spread-rec" role="region" aria-label="Recommended games for handicap spread">
                <div className="spread-rec-copy">
                  <strong className="spread-rec-head">{recommendation.headline}</strong>
                  <span className="spread-rec-reason">{recommendation.reason}</span>
                </div>
                <button
                  type="button"
                  className="spread-rec-btn"
                  onClick={applyRecommendation}
                >
                  Use these
                </button>
              </div>
            )}
          </div>
        )}
        <div className="game-list">
          {GAMES.map((g) => {
            const active = games.includes(g.id);
            const hint = playerCountHint(g, namedPlayers.length);
            const locked = hint?.locked ?? false;
            return (
              <div
                key={g.id}
                className={`game-card${active ? ' active' : ''}${locked ? ' locked' : ''}${expandedGame === g.id ? ' expanded' : ''}`}
              >
                {/* Two buttons side by side, not one inside the other: the
                    card used to be a role="button" wrapping the real ⓘ
                    button, a control nested in a control, which assistive
                    tech exposes unreliably. The card itself is now only a
                    box; the pick and the rules are each a button. */}
                <div className="game-card-row">
                  <button
                    type="button"
                    className="game-card-btn"
                    aria-pressed={active}
                    disabled={locked && !active}
                    onClick={() => onToggleGame(g.id)}
                  >
                    <span className="game-check" aria-hidden="true">
                      {active ? '✓' : ''}
                    </span>
                    <span className="game-text">
                      <strong>{g.label}</strong>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="game-info-btn"
                    aria-label={`${g.label} rules`}
                    aria-expanded={expandedGame === g.id}
                    onClick={() => setExpandedGame((cur) => (cur === g.id ? null : g.id))}
                  >
                    ⓘ
                  </button>
                </div>
                {hint && <p className="game-lock-reason">{hint.reason}</p>}
                {/* The stake sits on the tile it belongs to, under the name,
                    so picking a game and pricing it are one place. A sibling
                    of the row, never inside the pick button, and above the
                    rules so opening ⓘ does not move it. */}
                {active && (
                  <label className="game-stake">
                    {stakeMode === 'cash' && (
                      <span className="dollar" aria-hidden="true">
                        $
                      </span>
                    )}
                    <StakeInput
                      value={options.stakes[g.id]}
                      onCommit={(v) =>
                        onOptions({ ...options, stakes: { ...options.stakes, [g.id]: v } })
                      }
                      aria-label={
                        stakeMode === 'cash'
                          ? `${g.label} stake, $ per ${STAKE_UNIT[g.id]}`
                          : `${g.label} stake, ${stakeMode} per ${STAKE_UNIT[g.id]}`
                      }
                    />
                    <span className="per">
                      {stakeMode === 'cash'
                        ? `per ${STAKE_UNIT[g.id]}`
                        : `${stakeMode === 'points' ? 'pts' : 'drinks'} / ${STAKE_UNIT[g.id]}`}
                    </span>
                  </label>
                )}
                {/* The blurb lives behind the ⓘ with the rules: nine cards
                    each carrying a sentence made this row the longest part
                    of setup, and the name is what a regular picks by. */}
                {expandedGame === g.id && (
                  <p className="game-info-text">
                    <strong>{g.blurb}</strong> {GAME_RULES[g.id]}
                  </p>
                )}
              </div>
            );
          })}
        </div>
        {games.length > 0 && (
          <div className="stake-mode-bar" role="group" aria-label="Stakes unit">
            <span className="stake-mode-label">Play for</span>
            <div className="seg small">
              {(
                [
                  ['cash', 'Cash ($)'],
                  ['points', 'Points'],
                  ['drinks', 'Drinks'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={`seg-btn${stakeMode === m ? ' active' : ''}`}
                  aria-pressed={stakeMode === m}
                  onClick={() => onOptions({ ...options, stakeMode: m })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Gentle, not an error: a round at $0 starts exactly as before.
            No role — a live region would re-announce on every tile tap. */}
        {prompt && <p className="stakes-prompt">{prompt}</p>}
      </section>

      {showScoring && (
        <section className={`card hcp-options${hcpOpen ? ' open' : ''}`}>
          {/* Its own head, not .setup-row-head: that chevron rotates under
              any open .setup-row, and this sits inside the open Games row. */}
          <button
            type="button"
            className="hcp-options-head"
            aria-expanded={hcpOpen}
            onClick={() => setHcpOpen((o) => !o)}
          >
            <span className="hcp-options-text">
              <span className="hcp-options-label">Handicap options</span>
              <span className="hcp-options-summary">{hcpSummary}</span>
            </span>
            <span className="hcp-options-chevron" aria-hidden="true">
              ›
            </span>
          </button>
          {hcpOpen && (
            <div id="hcp-options-body" className="hcp-options-body">
              <p className="hint-inline">
                Handicaps apply at full allowance by default. Match Play and Nassau play off the
                low handicap — the lowest plays scratch and the rest take the difference, 90% of
                it in a four-ball. Set a game to gross to play it off the card, or change an
                allowance the way your group plays — 85% for four-ball stroke play, 95% for
                Stableford.
              </p>
              {hcpRows.map(({ game: g, canNet, net, showAllowance, allowance }) => (
                <div key={g} className="score-mode-row">
                  <span className="score-mode-name">{gameMeta(g).label}</span>
                  {canNet && (
                    <div className="seg small">
                      {([false, true] as const).map((v) => (
                        <button
                          key={String(v)}
                          type="button"
                          className={`seg-btn${net === v ? ' active' : ''}`}
                          aria-pressed={net === v}
                          onClick={() => onNetByGame(g, v)}
                        >
                          {v ? 'Net' : 'Gross'}
                        </button>
                      ))}
                    </div>
                  )}
                  {showAllowance && (
                    <select
                      className="allowance-select"
                      value={allowance}
                      onChange={(e) => onAllowance(g, Number(e.target.value))}
                      aria-label={`Handicap allowance for ${gameMeta(g).label}`}
                    >
                      {[100, 95, 90, 85, 75, 50].map((pct) => (
                        <option key={pct} value={pct}>
                          {pct}%
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {showMatchPlay && (
        <TeamPicker
          label="Match Play teams"
          players={namedPlayers}
          canTeams={canTeams}
          mode={match.mode}
          onMode={(mode) => onMatch({ mode })}
          sideA={match.sideA}
          sideB={match.sideB}
          onSideA={(sideA) => onMatch({ sideA })}
          onSideB={(sideB) => onMatch({ sideB })}
          assign={match.assign}
          onAssign={(id, v) => onMatch({ assign: { ...match.assign, [id]: v } })}
          onAssignAll={(assign) => onMatch({ assign })}
        />
      )}

      {showVegas && (
        <TeamPicker
          label="Vegas teams"
          players={namedPlayers}
          canTeams={canTeams}
          teamsOnly
          mode="2v2"
          onMode={() => {}}
          sideA=""
          sideB=""
          onSideA={() => {}}
          onSideB={() => {}}
          assign={vegasAssign}
          onAssign={onVegasAssign}
          onAssignAll={onVegasAssignAll}
        />
      )}

      {showNassau && (
        <TeamPicker
          label="Nassau teams"
          players={namedPlayers}
          canTeams={canTeams}
          mode={nassau.mode}
          onMode={(mode) => onNassau({ mode })}
          sideA={nassau.sideA}
          sideB={nassau.sideB}
          onSideA={(sideA) => onNassau({ sideA })}
          onSideB={(sideB) => onNassau({ sideB })}
          assign={nassau.assign}
          onAssign={(id, v) => onNassau({ assign: { ...nassau.assign, [id]: v } })}
          onAssignAll={(assign) => onNassau({ assign })}
        />
      )}

      {(showSkins || showStableford || showWolf || showVegas || showNassau) && (
        <section className="card">
          <h2>Options</h2>
          {showSkins && (
            <>
              <label className="set-row">
                <span>
                  <span className="set-label">Skins carryovers</span>
                  <span className="set-hint">Tied holes roll the skin onto the next hole</span>
                </span>
                <input
                  className="switch"
                  type="checkbox"
                  checked={options.skinsCarry !== false}
                  onChange={(e) => onOptions({ ...options, skinsCarry: e.target.checked })}
                />
              </label>
              <label className="set-row">
                <span>
                  <span className="set-label">Skins par or better</span>
                  <span className="set-hint">A bogey can’t win a skin</span>
                </span>
                <input
                  className="switch"
                  type="checkbox"
                  checked={options.skinsParOrBetter === true}
                  onChange={(e) => onOptions({ ...options, skinsParOrBetter: e.target.checked })}
                />
              </label>
            </>
          )}
          {showStableford && (
            <label className="field">
              <span>Stableford scoring</span>
              <select
                value={options.stablefordMode}
                onChange={(e) =>
                  onOptions({
                    ...options,
                    stablefordMode: e.target.value as 'standard' | 'modified',
                  })
                }
              >
                <option value="standard">Standard (par = 2 pts)</option>
                <option value="modified">Modified (eagle = 5 pts)</option>
              </select>
            </label>
          )}
          {showNassau && (
            <label className="set-row">
              <span>
                <span className="set-label">Nassau auto-press</span>
                <span className="set-hint">Press automatically when a side goes 2 down</span>
              </span>
              <input
                className="switch"
                type="checkbox"
                checked={options.autoPress === true}
                onChange={(e) => onOptions({ ...options, autoPress: e.target.checked })}
              />
            </label>
          )}
          {showVegas && (
            <label className="set-row">
              <span>
                <span className="set-label">Vegas birdie flip</span>
                <span className="set-hint">A birdie turns the other side's number around</span>
              </span>
              <input
                className="switch"
                type="checkbox"
                checked={options.vegasFlip !== false}
                onChange={(e) => onOptions({ ...options, vegasFlip: e.target.checked })}
              />
            </label>
          )}
          {showWolf && (
            <div className="wolf-opts">
              <MultiplierField
                label="Lone Wolf ×"
                value={options.loneWolfMultiplier}
                onCommit={(n) => onOptions({ ...options, loneWolfMultiplier: n })}
              />
              <MultiplierField
                label="Blind Wolf ×"
                value={options.blindWolfMultiplier}
                onCommit={(n) => onOptions({ ...options, blindWolfMultiplier: n })}
              />
            </div>
          )}
        </section>
      )}
    </>
  );
}

/**
 * A Wolf multiplier field. What is typed is shown as typed while the field
 * has focus, and only a whole number from 1 up is stored: a cleared box used
 * to store 0 (a lone wolf worth nothing) and a "-" or "1.5" went straight
 * into the round and on into next week's. Leaving the field shows what was
 * kept.
 */
function MultiplierField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="field small">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_WOLF_MULTIPLIER}
        step={1}
        value={draft ?? value}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = wolfMultiplier(e.target.value);
          if (n != null) onCommit(n);
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  );
}
