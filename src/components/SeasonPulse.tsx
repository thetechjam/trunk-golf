import type { Round } from '../types';
import { computeStats, countsForStats } from '../stats';
import { formatMoney, formatSignedMoney } from '../games/settlement';
import { count } from '../plural';
import { ChartIcon } from '../icons';

interface Props {
  rounds: Round[];
  onOpenStats: () => void;
}

/**
 * Compact clubhouse pulse strip on Home once at least one round counts toward
 * stats. Surfaces season activity and money leader at a glance and opens Stats.
 */
export function SeasonPulse({ rounds, onOpenStats }: Props) {
  if (!rounds.some(countsForStats)) return null;
  const stats = computeStats(rounds);
  if (stats.rounds === 0) return null;

  const moneyLeader = [...stats.players]
    .filter((p) => p.money > 0)
    .sort((a, b) => b.money - a.money)[0];

  const subParts = [
    count(stats.rounds, 'round'),
    count(stats.holes, 'hole'),
    stats.moneyMoved > 0 ? `${formatMoney(stats.moneyMoved)} moved` : null,
  ].filter(Boolean);

  return (
    <button
      type="button"
      className="season-pulse"
      onClick={onOpenStats}
      aria-label={`Season stats: ${subParts.join(', ')}${moneyLeader ? `, ${moneyLeader.name} leads ${formatSignedMoney(moneyLeader.money)}` : ''}`}
    >
      <span className="season-pulse-icon" aria-hidden="true">
        <ChartIcon size={18} />
      </span>
      <span className="season-pulse-body">
        <span className="season-pulse-eyebrow">Season pulse</span>
        <span className="season-pulse-meta">{subParts.join(' · ')}</span>
      </span>
      {moneyLeader && (
        <span className="season-pulse-pill" aria-hidden="true">
          {moneyLeader.name.split(/\s+/)[0]} {formatSignedMoney(moneyLeader.money)}
        </span>
      )}
      <span className="season-pulse-chev" aria-hidden="true">
        ›
      </span>
    </button>
  );
}
