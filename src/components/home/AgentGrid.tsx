/**
 * AgentGrid Component
 *
 * Displays a vertical grid of agent cards.
 * Order: Deal Guardian, Lead Monitor, Deal Resurrection, Lead Resurrection
 *
 * When `animateEntrance` is true, cards cascade in with staggered delay
 * (used during welcome → workstation transition).
 */

import { AgentCard } from './AgentCard';
import { cn } from '@/lib/utils';
import type { AgentId } from '@/lib/agents';
import type { AgentState } from '@/lib/findings';

interface AgentGridProps {
  agentStates: Record<AgentId, AgentState>;
  selectedAgentId: AgentId | null;
  onSelectAgent: (agentId: AgentId) => void;
  /** Trigger staggered cascade-in animation on cards */
  animateEntrance?: boolean;
}

// Fixed order for display
const AGENT_ORDER: AgentId[] = [
  'deal-guardian',
  'lead-monitor',
  'deal-resurrection',
  'lead-resurrection',
];

export const AgentGrid = ({
  agentStates,
  selectedAgentId,
  onSelectAgent,
  animateEntrance = false,
}: AgentGridProps) => {
  return (
    <div className="grid grid-cols-1 gap-4">
      {AGENT_ORDER.map((agentId, index) => (
        <div
          key={agentId}
          className={cn(animateEntrance && 'animate-cascade-in')}
          style={animateEntrance ? { animationDelay: `${index * 80}ms` } : undefined}
        >
          <AgentCard
            agentState={agentStates[agentId]}
            isSelected={selectedAgentId === agentId}
            onSelect={() => onSelectAgent(agentId)}
          />
        </div>
      ))}
    </div>
  );
};
