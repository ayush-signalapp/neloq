import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { ActiveMonitoringOutcome } from '@/components/outcomes/shared/OutcomeRow';

const AGENT_TYPE_MAP: Record<string, string> = {
  'deal-guardian': 'active_deal_guardian',
  'lead-monitor': 'active_lead_monitor',
};

export function useActiveMonitoringOutcomes(
  selectedAgent: string,
  timeRange: string,
  pipelineId?: string | null
) {
  const { workspaceId } = useAuth();

  return useQuery({
    queryKey: queryKeys.outcomes.activeMonitoring(selectedAgent, timeRange, pipelineId),
    queryFn: () => {
      const agentType = AGENT_TYPE_MAP[selectedAgent];
      const params = new URLSearchParams();
      params.set('agent_type', agentType);
      params.set('time_range', timeRange);
      if (timeRange !== 'all') {
        params.set('limit', timeRange);
      }
      if (pipelineId) {
        params.set('pipeline_id', pipelineId);
      }

      return apiGet<{
        outcomes: ActiveMonitoringOutcome[];
        pipelines: Array<{ id: string; name: string }>;
      }>(`/api/outcomes/active-monitoring?${params.toString()}`);
    },
    staleTime: 5 * 60_000,
    enabled: !!workspaceId,
    placeholderData: keepPreviousData,
  });
}
