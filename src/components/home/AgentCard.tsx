/**
 * AgentCard Component
 *
 * Compact agent card with Master-Detail pattern:
 * - 2px Project Blue left border when selected
 * - Avatar image
 * - Agent name with ping animation for LIVE status
 * - Subtitle (role)
 * - Key metrics
 *
 * Disabled state (Atlas/Iris):
 * - Reduced opacity, desaturated avatar
 * - Static gray dot, "Paused" metrics, muted selected border
 * - Still clickable to show DisabledAgentPanel
 */

import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import type { AgentState } from '@/lib/findings';
import { formatCurrencyWithZero } from '@/lib/currency';

// Import avatar images
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

interface AgentCardProps {
  agentState: AgentState;
  isSelected: boolean;
  onSelect: () => void;
}

// Avatar map
const AGENT_AVATARS: Record<AgentId, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
  'deal-resurrection': phoenixAvatar,
  'lead-resurrection': emberAvatar,
};

export const AgentCard = ({ agentState, isSelected, onSelect }: AgentCardProps) => {
  const metadata = AGENT_METADATA[agentState.agentId];
  const metrics = agentState.metrics;
  const isManual = metadata.isManual;
  const isDisabled = agentState.status === 'Disabled';
  const isManualRunning =
    isManual && (agentState.runState === 'pending' || agentState.runState === 'running');

  // Build the metrics line based on agent type and status
  const renderMetricsLine = () => {
    if (isDisabled) {
      return <span className="text-slate-400">Paused</span>;
    }

    if (agentState.agentId === 'deal-guardian') {
      return (
        <>
          {metrics.totalFindings} Deals flagged, with{' '}
          <span className="font-medium text-slate-900">
            {formatCurrencyWithZero(metrics.totalValue, metrics.currency)}
          </span>{' '}
          value
        </>
      );
    } else if (agentState.agentId === 'lead-monitor') {
      return <>{metrics.totalFindings} Leads flagged</>;
    } else {
      // Phoenix and Ember (resurrection agents)
      return <>{metrics.totalFindings} Potential Opportunities found</>;
    }
  };

  // Determine status indicator
  const renderStatusDot = () => {
    if (isDisabled) {
      return <span className="w-2 h-2 rounded-full bg-muted-foreground/50 flex-shrink-0" />;
    }

    if (!isManual || isManualRunning) {
      return (
        <span className="relative flex h-2 w-2 flex-shrink-0">
          <span className="animate-ping-soft absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
        </span>
      );
    }

    return <span className="w-2 h-2 rounded-full bg-muted-foreground flex-shrink-0" />;
  };

  return (
    <Card
      className={cn(
        'cursor-pointer transition-all duration-200 border-l-2',
        isDisabled && 'opacity-60',
        isSelected
          ? isDisabled
            ? 'border-l-muted-foreground/30 bg-white shadow-sm'
            : 'border-l-primary bg-white shadow-md'
          : 'border-l-transparent border-slate-200 hover:border-l-primary/50 hover:bg-slate-50'
      )}
      onClick={onSelect}
    >
      <CardContent className="p-4">
        {/* Row 1: Avatar + Name/Subtitle */}
        <div className="flex items-start gap-3 mb-3">
          <img
            src={AGENT_AVATARS[agentState.agentId]}
            alt={metadata.name}
            className={cn(
              'w-10 h-10 rounded-full object-cover flex-shrink-0',
              isDisabled && 'grayscale opacity-70'
            )}
          />
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-0.5">
              <h3 className="text-sm font-semibold text-slate-900">{metadata.name}</h3>
              {renderStatusDot()}
            </div>
            <p className="text-xs text-slate-500">{metadata.subtitle}</p>
          </div>
        </div>

        {/* Row 2: Metrics */}
        <p className="text-sm text-slate-500 pl-[52px]">{renderMetricsLine()}</p>
      </CardContent>
    </Card>
  );
};
