import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

interface AgentOption {
  id: string;
  label: string;
  avatar: string;
}

interface PipelineOption {
  id: string;
  name: string;
}

interface OutcomeFiltersProps {
  agents: AgentOption[];
  selectedAgent: string;
  onAgentChange: (agentId: string) => void;
  selectedTimeRange: string;
  onTimeRangeChange: (range: string) => void;
  // Pipeline filter (Atlas only)
  pipelines?: PipelineOption[];
  selectedPipeline?: string | null;
  onPipelineChange?: (pipelineId: string | null) => void;
  showPipelineFilter?: boolean;
}

const TIME_RANGE_OPTIONS = [
  { value: '3', label: 'Last 3 Months' },
  { value: '6', label: 'Last 6 Months' },
  { value: '12', label: 'Last 12 Months' },
  { value: 'all', label: 'All Time' },
];

export function OutcomeFilters({
  agents,
  selectedAgent,
  onAgentChange,
  selectedTimeRange,
  onTimeRangeChange,
  pipelines,
  selectedPipeline,
  onPipelineChange,
  showPipelineFilter,
}: OutcomeFiltersProps) {
  const [agentOpen, setAgentOpen] = useState(false);

  const selectedAgentOption = agents.find((a) => a.id === selectedAgent) || agents[0];

  return (
    <div className="flex items-center gap-3">
      {/* Agent Filter - Popover with avatars matching Findings page */}
      <Popover open={agentOpen} onOpenChange={setAgentOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="h-10 px-3 gap-2 bg-background font-normal">
            <img
              src={selectedAgentOption.avatar}
              alt=""
              className="w-6 h-6 rounded-full object-cover"
            />
            <span>{selectedAgentOption.label}</span>
            <ChevronsUpDown className="w-4 h-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[220px] p-1" align="end">
          {agents.map((agent) => (
            <button
              key={agent.id}
              onClick={() => {
                onAgentChange(agent.id);
                setAgentOpen(false);
              }}
              className={cn(
                'w-full flex items-center gap-3 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors',
                selectedAgent === agent.id && 'bg-slate-100'
              )}
            >
              <img src={agent.avatar} alt="" className="w-7 h-7 rounded-full object-cover" />
              <span className="text-sm">{agent.label}</span>
              {selectedAgent === agent.id && <Check className="w-4 h-4 ml-auto text-primary" />}
            </button>
          ))}
        </PopoverContent>
      </Popover>

      {/* Pipeline Filter (Atlas only) */}
      {showPipelineFilter && pipelines && pipelines.length > 0 && (
        <Select
          value={selectedPipeline ?? 'all'}
          onValueChange={(val) => onPipelineChange?.(val === 'all' ? null : val)}
        >
          <SelectTrigger className="w-[200px] bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Pipelines</SelectItem>
            {pipelines.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {/* Time Range Filter */}
      <Select value={selectedTimeRange} onValueChange={onTimeRangeChange}>
        <SelectTrigger className="w-[160px] bg-background">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TIME_RANGE_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
