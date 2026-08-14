import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

type AgentId =
  | 'active-deal-guardian'
  | 'deal-resurrection-agent'
  | 'active-lead-monitor'
  | 'lead-resurrection-agent';

interface AgentPersonaHeaderProps {
  agent: AgentId;
}

const AGENT_META: Record<AgentId, { name: string; mission: string }> = {
  'active-deal-guardian': {
    name: 'Active Deal Guardian',
    mission: 'Enforces velocity and process hygiene on open deals.',
  },
  'deal-resurrection-agent': {
    name: 'Deal Resurrection Agent',
    mission: 'Mining closed lost deals for second-chance opportunities.',
  },
  'active-lead-monitor': {
    name: 'Active Lead Monitor',
    mission: 'Ensuring timely follow-up and persistence on active leads.',
  },
  'lead-resurrection-agent': {
    name: 'Lead Resurrection Agent',
    mission: 'Mining historical data to identify second-chance opportunities.',
  },
};

export const AgentPersonaHeader = ({ agent }: AgentPersonaHeaderProps) => {
  const [isLive, setIsLive] = useState(true);
  const meta = AGENT_META[agent];

  const isAdHocAgent = agent === 'lead-resurrection-agent' || agent === 'deal-resurrection-agent';

  return (
    <div className="flex items-center justify-between">
      <p className="text-gray-600 text-base">{meta.mission}</p>
      {isAdHocAgent ? (
        <span className="bg-gray-100 text-gray-600 text-xs font-medium px-2.5 py-1 rounded-full">
          Ad-Hoc Agent
        </span>
      ) : (
        <div className="flex items-center gap-3">
          <span className={cn('text-sm font-medium', isLive ? 'text-green-600' : 'text-gray-500')}>
            {isLive ? 'Monitoring Active' : 'Monitoring Paused'}
          </span>
          <Switch
            checked={isLive}
            onCheckedChange={setIsLive}
            className="data-[state=checked]:bg-green-500"
          />
        </div>
      )}
    </div>
  );
};
