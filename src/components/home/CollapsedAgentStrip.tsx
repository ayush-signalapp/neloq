/**
 * CollapsedAgentStrip Component
 *
 * A narrow vertical strip showing only agent avatars when in trigger mode.
 * Used when the Trigger Run wizard is active to maximize space.
 */

import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import type { AgentState } from '@/lib/findings';

// Import avatars
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

const AGENT_AVATARS: Record<AgentId, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
  'deal-resurrection': phoenixAvatar,
  'lead-resurrection': emberAvatar,
};

// Fixed order for display
const AGENT_ORDER: AgentId[] = [
  'deal-guardian',
  'lead-monitor',
  'deal-resurrection',
  'lead-resurrection',
];

interface CollapsedAgentStripProps {
  agentStates: Record<AgentId, AgentState>;
  selectedAgentId: AgentId;
  onSelectAgent?: (agentId: AgentId) => void;
  disabled?: boolean;
}

export const CollapsedAgentStrip = ({
  agentStates,
  selectedAgentId,
  onSelectAgent,
  disabled = true,
}: CollapsedAgentStripProps) => {
  return (
    <div className="w-16 flex-shrink-0 flex flex-col gap-3 py-2">
      {AGENT_ORDER.map((agentId) => {
        const agentState = agentStates[agentId];
        const metadata = AGENT_METADATA[agentId];
        const isSelected = selectedAgentId === agentId;
        const isLive = agentState?.status === 'LIVE';

        return (
          <Tooltip key={agentId}>
            <TooltipTrigger asChild>
              <button
                onClick={() => !disabled && onSelectAgent?.(agentId)}
                disabled={disabled}
                className={cn(
                  'relative w-12 h-12 mx-auto rounded-full overflow-hidden transition-all duration-200',
                  'ring-2 ring-offset-2',
                  isSelected
                    ? 'ring-primary ring-offset-white'
                    : 'ring-transparent ring-offset-transparent',
                  !disabled && 'hover:ring-border cursor-pointer',
                  disabled && 'cursor-default opacity-70'
                )}
              >
                <img
                  src={AGENT_AVATARS[agentId]}
                  alt={metadata.name}
                  className="w-full h-full object-cover"
                />

                {/* Live status indicator */}
                {isLive && (
                  <span className="absolute bottom-0.5 right-0.5 flex h-2.5 w-2.5">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border border-white" />
                  </span>
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>{metadata.name}</p>
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
};
