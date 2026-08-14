import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { OutcomeFilters } from './OutcomeFilters';
import { ActiveMonitoringRow, ActiveMonitoringOutcome } from './shared/OutcomeRow';
import { MetricWithTooltip } from './shared/MetricWithTooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useActiveMonitoringOutcomes } from '@/hooks/queries/useActiveMonitoringOutcomes';
import { useAgentStates } from '@/hooks/queries/useAgentStates';
import { queryKeys } from '@/lib/queryKeys';
import { Button } from '@/components/ui/button';
import { BarChart3, Loader2 } from 'lucide-react';

// Import agent avatars
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';

// =============================================================================
// TYPES
// =============================================================================

interface ActiveMonitoringSectionProps {
  selectedAgent: 'deal-guardian' | 'lead-monitor';
  onAgentChange: (agent: 'deal-guardian' | 'lead-monitor') => void;
  timeRange: string;
  onTimeRangeChange: (range: string) => void;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const AGENT_OPTIONS = [
  { id: 'deal-guardian', label: 'Atlas (Deals)', avatar: atlasAvatar },
  { id: 'lead-monitor', label: 'Iris (Leads)', avatar: irisAvatar },
];

// Tooltip content for column headers
const HEADER_TOOLTIPS = {
  monitored: 'Unique deals/leads analyzed by the agent this month',
  flagged: 'Deals/leads where a risk signal was detected',
  dismissed: 'Findings marked as not requiring action',
  progressed: 'Deals that moved to a later stage after being flagged',
  engaged: 'Deals/leads with new human activity after being flagged',
  won: 'Deals that closed won after being flagged',
  noChange: 'Notified records with no stage change or activity',
  pending: 'Notified records awaiting resolution',
};

// =============================================================================
// COMPONENT
// =============================================================================

export function ActiveMonitoringSection({
  selectedAgent,
  onAgentChange,
  timeRange,
  onTimeRangeChange,
}: ActiveMonitoringSectionProps) {
  const navigate = useNavigate();
  const { currency } = useWorkspace();
  const queryClient = useQueryClient();
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [selectedPipeline, setSelectedPipeline] = useState<string | null>(null); // null = All Pipelines

  // Fetch outcomes via React Query (cached, 5min staleness)
  const {
    data,
    isPending: loading,
    error: queryError,
  } = useActiveMonitoringOutcomes(selectedAgent, timeRange, selectedPipeline);
  const outcomes = data?.outcomes ?? [];
  const pipelines = data?.pipelines ?? [];
  const error = queryError ? 'Failed to load outcomes. Please try again.' : null;

  // Derive agentHasRun from shared agent-states cache (no extra API call)
  const { agentStates } = useAgentStates();
  const agentHasRun =
    outcomes.length === 0 ? agentStates[selectedAgent]?.lastRun !== 'Never run' : null;

  // Reset row expansion and pipeline when switching agents
  useEffect(() => {
    setExpandedRowId(null);
    setSelectedPipeline(null);
  }, [selectedAgent]);

  const handleRowToggle = (rowId: string) => {
    setExpandedRowId((prev) => (prev === rowId ? null : rowId));
  };

  const handleViewFindings = (outcome: ActiveMonitoringOutcome) => {
    const pipelineParam = selectedPipeline ? `&pipeline=${selectedPipeline}` : '';
    navigate(
      `/findings/${selectedAgent}?month=${outcome.monthStart}&signal=at-risk&from=outcomes${pipelineParam}`
    );
  };

  return (
    <section className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Active Monitoring</h2>
          <p className="text-sm text-slate-500">
            Track flagged deals and leads, from engagement to conversion.
          </p>
        </div>
        <OutcomeFilters
          agents={AGENT_OPTIONS}
          selectedAgent={selectedAgent}
          onAgentChange={(id) => onAgentChange(id as 'deal-guardian' | 'lead-monitor')}
          selectedTimeRange={timeRange}
          onTimeRangeChange={onTimeRangeChange}
          pipelines={pipelines}
          selectedPipeline={selectedPipeline}
          onPipelineChange={setSelectedPipeline}
          showPipelineFilter={selectedAgent === 'deal-guardian'}
        />
      </div>

      {/* Outcomes Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Table Header */}
        <div className="flex items-center px-4 py-3 bg-slate-50 border-b border-slate-200">
          {/* Cohort */}
          <div className="w-[140px] flex-shrink-0 text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Cohort
          </div>

          {/* Discovery - 3 columns */}
          <div className="flex-[3] flex items-center justify-around pr-4">
            <MetricWithTooltip
              label="Monitored"
              tooltip={HEADER_TOOLTIPS.monitored}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Flagged"
              tooltip={HEADER_TOOLTIPS.flagged}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Dismissed"
              tooltip={HEADER_TOOLTIPS.dismissed}
              className="justify-center"
            />
          </div>

          {/* Divider */}
          <div className="w-px h-6 bg-slate-200" />

          {/* Outcomes - 5 columns */}
          <div className="flex-[5] flex items-center justify-around pl-4">
            <MetricWithTooltip
              label="Progressed"
              tooltip={HEADER_TOOLTIPS.progressed}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Engaged"
              tooltip={HEADER_TOOLTIPS.engaged}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Won"
              tooltip={HEADER_TOOLTIPS.won}
              className="justify-center"
            />
            <MetricWithTooltip
              label="No Change"
              tooltip={HEADER_TOOLTIPS.noChange}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Pending"
              tooltip={HEADER_TOOLTIPS.pending}
              className="justify-center"
            />
          </div>

          {/* Spacer for chevron */}
          <div className="w-12 flex-shrink-0" />
        </div>

        {/* Table Body */}
        <div>
          {loading ? (
            <div className="px-4 py-12 flex items-center justify-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm">Analyzing outcomes...</span>
            </div>
          ) : error ? (
            <div className="px-4 py-12 text-center">
              <p className="text-red-500 mb-3">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  queryClient.invalidateQueries({
                    queryKey: queryKeys.outcomes.activeMonitoring(
                      selectedAgent,
                      timeRange,
                      selectedPipeline
                    ),
                  })
                }
              >
                Retry
              </Button>
            </div>
          ) : outcomes.length === 0 ? (
            <div className="px-6 py-16 text-center">
              {agentHasRun === true ? (
                // Agent ran but found nothing
                <div className="max-w-sm mx-auto flex flex-col items-center gap-4">
                  <div className="p-3 rounded-full bg-slate-100">
                    <BarChart3 className="h-6 w-6 text-slate-400" />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium text-slate-700">No risks flagged yet.</p>
                    <p className="text-sm text-slate-400">
                      {selectedAgent === 'deal-guardian' ? 'Atlas' : 'Iris'} completed its analysis
                      but found no risks to flag. This could indicate a healthy pipeline, or your
                      active filters and rule sets may be too restrictive.
                    </p>
                  </div>
                </div>
              ) : (
                // Agent hasn't run yet (first sync in progress)
                <div className="max-w-sm mx-auto flex flex-col items-center gap-4">
                  <div className="p-3 rounded-full bg-slate-100">
                    <BarChart3 className="h-6 w-6 text-slate-400" />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium text-slate-700">
                      Your first insights are on the way.
                    </p>
                    <p className="text-sm text-slate-400">
                      Atlas and Iris are analyzing your pipeline right now. Once complete, this
                      table will show every deal and lead they flagged, and what happened next.
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : (
            outcomes.map((outcome) => (
              <ActiveMonitoringRow
                key={outcome.id}
                data={outcome}
                isExpanded={expandedRowId === outcome.id}
                onToggle={() => handleRowToggle(outcome.id)}
                onViewFindings={() => handleViewFindings(outcome)}
                entityType={selectedAgent === 'lead-monitor' ? 'leads' : 'deals'}
                currency={currency}
              />
            ))
          )}
        </div>
      </div>
    </section>
  );
}
