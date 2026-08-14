import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { OutcomeFilters } from './OutcomeFilters';
import { ResurrectionRow, ResurrectionOutcome } from './shared/OutcomeRow';
import { MetricWithTooltip } from './shared/MetricWithTooltip';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useResurrectionOutcomes } from '@/hooks/queries/useResurrectionOutcomes';
import { queryKeys } from '@/lib/queryKeys';
import { Button } from '@/components/ui/button';
import { Search, Loader2 } from 'lucide-react';

// Import agent avatars
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

// =============================================================================
// TYPES
// =============================================================================

interface ResurrectionRunsSectionProps {
  selectedAgent: 'deal-resurrection' | 'lead-resurrection';
  onAgentChange: (agent: 'deal-resurrection' | 'lead-resurrection') => void;
  timeRange: string;
  onTimeRangeChange: (range: string) => void;
}

// =============================================================================
// CONSTANTS
// =============================================================================

const AGENT_OPTIONS = [
  { id: 'deal-resurrection', label: 'Phoenix (Deals)', avatar: phoenixAvatar },
  { id: 'lead-resurrection', label: 'Ember (Leads)', avatar: emberAvatar },
];

// Tooltip content for column headers
const HEADER_TOOLTIPS = {
  analyzed: 'Total records from this cohort that the agent reviewed',
  opportunities: 'Records identified as worth re-engaging',
  dismissed: 'Findings marked as not worth pursuing',
  engaged: 'Records with new activity after being surfaced',
  won: 'Deals reopened or won after being resurfaced',
  noActivity: 'Surfaced opportunities with no engagement yet',
};

// =============================================================================
// COMPONENT
// =============================================================================

export function ResurrectionRunsSection({
  selectedAgent,
  onAgentChange,
  timeRange,
  onTimeRangeChange,
}: ResurrectionRunsSectionProps) {
  const navigate = useNavigate();
  const { currency } = useWorkspace();
  const queryClient = useQueryClient();
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);

  const entityType = selectedAgent === 'deal-resurrection' ? 'deals' : 'leads';

  // Fetch resurrection outcomes via React Query (cached, with conditional 15s polling)
  const {
    data,
    isPending: loading,
    error: queryError,
  } = useResurrectionOutcomes(selectedAgent, timeRange);
  const runs = data?.runs ?? [];
  const error = queryError ? 'Failed to load resurrection runs. Please try again.' : null;

  // Reset row expansion when switching agents
  useEffect(() => {
    setExpandedRowId(null);
  }, [selectedAgent]);

  const handleRowToggle = (rowId: string) => {
    setExpandedRowId((prev) => (prev === rowId ? null : rowId));
  };

  const handleViewFindings = (run: ResurrectionOutcome) => {
    navigate(
      `/findings/${selectedAgent}?cohort_id=${run.cohortId}&signal=opportunities&from=outcomes`
    );
  };

  return (
    <section className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Resurrection Runs</h2>
          <p className="text-sm text-slate-500">
            Phoenix and Ember mine your CRM for opportunities worth reviving. Track each run from
            discovery through conversion.
          </p>
        </div>
        <OutcomeFilters
          agents={AGENT_OPTIONS}
          selectedAgent={selectedAgent}
          onAgentChange={(id) => onAgentChange(id as 'deal-resurrection' | 'lead-resurrection')}
          selectedTimeRange={timeRange}
          onTimeRangeChange={onTimeRangeChange}
        />
      </div>

      {/* Runs Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Table Header */}
        <div className="flex items-center px-4 py-3 bg-slate-50 border-b border-slate-200">
          {/* Cohort */}
          <div className="w-[180px] flex-shrink-0 text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Cohort
          </div>

          {/* Discovery */}
          <div className="flex-1 flex items-center justify-around pr-4">
            <MetricWithTooltip
              label="Analyzed"
              tooltip={HEADER_TOOLTIPS.analyzed}
              className="justify-center"
            />
            <MetricWithTooltip
              label="Opportunities"
              tooltip={HEADER_TOOLTIPS.opportunities}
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

          {/* Outcomes */}
          <div className="flex-1 flex items-center justify-around pl-4">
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
              label="No Activity"
              tooltip={HEADER_TOOLTIPS.noActivity}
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
              <span className="text-sm">Gathering run data...</span>
            </div>
          ) : error ? (
            <div className="px-4 py-12 text-center">
              <p className="text-red-500 mb-3">{error}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  queryClient.invalidateQueries({
                    queryKey: queryKeys.outcomes.resurrection(selectedAgent, timeRange),
                  })
                }
              >
                Retry
              </Button>
            </div>
          ) : runs.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <div className="max-w-sm mx-auto flex flex-col items-center gap-4">
                <div className="p-3 rounded-full bg-slate-100">
                  <Search className="h-6 w-6 text-slate-400" />
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium text-slate-700">No resurrection runs yet.</p>
                  <p className="text-sm text-slate-400">
                    Phoenix and Ember analyze closed-lost deals and dormant leads on demand. Trigger
                    your first run from the Inbox to surface opportunities worth re-engaging.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            runs.map((run) => (
              <ResurrectionRow
                key={run.id}
                data={run}
                isExpanded={expandedRowId === run.id}
                onToggle={() => handleRowToggle(run.id)}
                onViewFindings={() => handleViewFindings(run)}
                entityType={entityType}
                currency={currency}
              />
            ))
          )}
        </div>
      </div>
    </section>
  );
}
