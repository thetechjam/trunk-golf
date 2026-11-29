import { useState } from 'react';
import type { GameType, Player, Round, TeamSetup } from '../types';
import { GAMES } from '../games';
import { GAME_RULES } from '../games/rules';
import {
  applyGames,
  gameLockReason,
  validateGames,
  validateTeamSetup,
  type GameTeamEdits,
} from '../games/roundEdits';
import { Sheet } from './Sheet';
import { TeamPicker, assignmentOf, effectiveSide, type Assign } from './TeamPicker';

interface SidePick {
  mode: '1v1' | '2v2';
  sideA: string;
  sideB: string;
  assign: Assign;
}

interface Props {
  round: Round;
  onChange: (round: Round) => void;
  onClose: () => void;
}

function initialPick(
  players: Player[],
  existing: TeamSetup | undefined,
  defaultMode: '1v1' | '2v2',
  teamsOnly = false
): SidePick {
  const mode: '1v1' | '2v2' = teamsOnly ? '2v2' : (existing?.mode ?? defaultMode);
  const ids = new Set(players.map((p) => p.id));
  if (existing && [...existing.teamA, ...existing.teamB].every((id) => ids.has(id))) {
    if (existing.mode === '2v2') {
      const assign: Assign = {};
      for (const p of players) {
        assign[p.id] = existing.teamA.includes(p.id)
          ? 'A'
          : existing.teamB.includes(p.id)
            ? 'B'
            : '-';
      }
      return { mode, sideA: '', sideB: '', assign };
    }
    if (!teamsOnly) {
      return {
        mode,
        sideA: existing.teamA[0] ?? '',
        sideB: existing.teamB[0] ?? '',
        assign: {},
      };
    }
  }
  return { mode, sideA: '', sideB: '', assign: {} };
}

function toTeamSetup(players: Player[], pick: SidePick, teamsOnly = false): TeamSetup {
  if (teamsOnly || pick.mode === '2v2') {
    const teamA = players
      .filter((p, i) => assignmentOf(pick.assign, p.id, i) === 'A')
      .map((p) => p.id);
    const teamB = players
      .filter((p, i) => assignmentOf(pick.assign, p.id, i) === 'B')
      .map((p) => p.id);
    return { mode: '2v2', teamA, teamB };
  }
  const a = effectiveSide(players, pick.sideA, 0);
  const b = effectiveSide(players, pick.sideB, 1);
  return { mode: '1v1', teamA: a ? [a] : [], teamB: b ? [b] : [] };
}

export function EditGames({ round, onChange, onClose }: Props) {
  const [selected, setSelected] = useState<GameType[]>(() => [...round.games]);
  const [expandedGame, setExpandedGame] = useState<GameType | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canTeams = round.players.length >= 4;
  const defaultMode: '1v1' | '2v2' = round.players.length === 4 ? '2v2' : '1v1';

  const [match, setMatch] = useState<SidePick>(() =>
    initialPick(round.players, round.options.matchPlay, defaultMode)
  );
  const [nassau, setNassau] = useState<SidePick>(() =>
    initialPick(round.players, round.options.nassau, defaultMode)
  );
  const [vegasAssign, setVegasAssign] = useState<Assign>(
    () => initialPick(round.players, round.options.vegas, '2v2', true).assign
  );

  const toggle = (g: GameType) => {
    if (gameLockReason(round, g, selected)) return;
    setError(null);
    setSelected((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));
  };

  // Show TeamPicker when a team game is newly switched on, or was somehow saved
  // without valid teams. Already-active valid team games stay out of the way.
  const needsMatchTeams =
    selected.includes('matchPlay') &&
    (!round.games.includes('matchPlay') ||
      validateTeamSetup(round.players, round.options.matchPlay) != null);
  const needsNassauTeams =
    selected.includes('nassau') &&
    (!round.games.includes('nassau') ||
      validateTeamSetup(round.players, round.options.nassau) != null);
  const needsVegasTeams =
    selected.includes('vegas') &&
    (!round.games.includes('vegas') ||
      validateTeamSetup(round.players, round.options.vegas, true) != null);

  const save = () => {
    const teams: GameTeamEdits = {};
    if (needsMatchTeams) teams.matchPlay = toTeamSetup(round.players, match);
    if (needsNassauTeams) teams.nassau = toTeamSetup(round.players, nassau);
    if (needsVegasTeams) {
      teams.vegas = toTeamSetup(
        round.players,
        { mode: '2v2', sideA: '', sideB: '', assign: vegasAssign },
        true
      );
    }

    const err = validateGames(round, selected, teams);
    if (err) return setError(err);

    onChange(applyGames(round, selected, teams));
    onClose();
  };

  return (
    <Sheet title="Edit games" onClose={onClose}>
      <div className="edit-games-body">
        <div className="game-list">
          {GAMES.map((g) => {
            const active = selected.includes(g.id);
            const lock = gameLockReason(round, g.id, selected);
            const expanded = expandedGame === g.id;
            return (
              <div
                key={g.id}
                className={`game-card${active ? ' active' : ''}${lock ? ' locked' : ''}${expanded ? ' expanded' : ''}`}
              >
                <div className="game-card-row">
                  <button
                    type="button"
                    className="game-card-btn"
                    aria-pressed={active}
                    disabled={lock != null}
                    onClick={() => toggle(g.id)}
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
                    aria-expanded={expanded}
                    onClick={() => setExpandedGame((cur) => (cur === g.id ? null : g.id))}
                  >
                    ⓘ
                  </button>
                </div>
                {lock && <p className="game-lock-reason">{lock}</p>}
                {expanded && (
                  <p className="game-info-text">
                    <strong>{g.blurb}</strong> {GAME_RULES[g.id]}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {needsMatchTeams && (
          <TeamPicker
            label="Match Play teams"
            players={round.players}
            canTeams={canTeams}
            mode={match.mode}
            onMode={(mode) => {
              setError(null);
              setMatch((m) => ({ ...m, mode }));
            }}
            sideA={match.sideA}
            sideB={match.sideB}
            onSideA={(sideA) => {
              setError(null);
              setMatch((m) => ({ ...m, sideA }));
            }}
            onSideB={(sideB) => {
              setError(null);
              setMatch((m) => ({ ...m, sideB }));
            }}
            assign={match.assign}
            onAssign={(id, v) => {
              setError(null);
              setMatch((m) => ({ ...m, assign: { ...m.assign, [id]: v } }));
            }}
          />
        )}

        {needsVegasTeams && (
          <TeamPicker
            label="Vegas teams"
            players={round.players}
            canTeams={canTeams}
            teamsOnly
            mode="2v2"
            onMode={() => {}}
            sideA=""
            sideB=""
            onSideA={() => {}}
            onSideB={() => {}}
            assign={vegasAssign}
            onAssign={(id, v) => {
              setError(null);
              setVegasAssign((a) => ({ ...a, [id]: v }));
            }}
          />
        )}

        {needsNassauTeams && (
          <TeamPicker
            label="Nassau teams"
            players={round.players}
            canTeams={canTeams}
            mode={nassau.mode}
            onMode={(mode) => {
              setError(null);
              setNassau((n) => ({ ...n, mode }));
            }}
            sideA={nassau.sideA}
            sideB={nassau.sideB}
            onSideA={(sideA) => {
              setError(null);
              setNassau((n) => ({ ...n, sideA }));
            }}
            onSideB={(sideB) => {
              setError(null);
              setNassau((n) => ({ ...n, sideB }));
            }}
            assign={nassau.assign}
            onAssign={(id, v) => {
              setError(null);
              setNassau((n) => ({ ...n, assign: { ...n.assign, [id]: v } }));
            }}
          />
        )}

        {error && (
          <p className="warn-banner" role="alert">
            {error}
          </p>
        )}

        <button className="btn-primary big" onClick={save}>
          Save games
        </button>
      </div>
    </Sheet>
  );
}
