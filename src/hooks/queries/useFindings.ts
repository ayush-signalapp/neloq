import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

// ============================================================================
// Types (shared with AgentSummaryPanel)
// ============================================================================

export interface TeamOption {
  id: string;
  name: string;
}

export interface PipelineOption {
  id: string;
  name: string;
}

export interface InboxFinding {
  id: string;
  entityType: string;
  entityName: string;
  value: number;
  signalCategory: string;
  aiDescription: string;
  flaggedAt: string;
  pipelineId?: string | null;
}

export interface FindingsMetrics {
  atRiskCount: number;
  stalledCount: number;
  resurfaceCount: number;
  atRiskValue: number;
  stalledValue: number;
  resurfaceValue: number;
}

export interface FindingsResponse {
  findings: InboxFinding[];
  overallMetrics: FindingsMetrics;
  filteredMetrics: FindingsMetrics;
  teams: TeamOption[];
  pipelines?: PipelineOption[];
}

export const EMPTY_METRICS: FindingsMetrics = {
  atRiskCount: 0,
  stalledCount: 0,
  resurfaceCount: 0,
  atRiskValue: 0,
  stalledValue: 0,
  resurfaceValue: 0,
};

// ============================================================================
// Hook
// ============================================================================

const ALL_TEAMS_ID = 'all';
const ALL_PIPELINES_ID = 'all';

interface UseFindingsOptions {
  agentId: string | undefined;
  teamIds: string[];
  pipelineIds: string[];
}

export function useFindings({ agentId, teamIds, pipelineIds }: UseFindingsOptions) {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.findings.filtered(agentId ?? '', teamIds, pipelineIds),
    queryFn: async () => {
      const teamParam = teamIds.includes(ALL_TEAMS_ID)
        ? ''
        : `&team=${teamIds
            .filter((id) => id !== ALL_TEAMS_ID)
            .map((id) => encodeURIComponent(id))
            .join(',')}`;
      const pipelineParam =
        agentId === 'deal-guardian' && !pipelineIds.includes(ALL_PIPELINES_ID)
          ? `&pipeline=${pipelineIds
              .filter((id) => id !== ALL_PIPELINES_ID)
              .map((id) => encodeURIComponent(id))
              .join(',')}`
          : '';

      return apiGet<FindingsResponse>(
        `/api/inbox/findings?agent_id=${agentId}&limit=10${teamParam}${pipelineParam}`
      );
    },
    staleTime: 60_000,
    enabled:
      !!session && !!agentId && agentId !== 'deal-resurrection' && agentId !== 'lead-resurrection',
    placeholderData: keepPreviousData,
  });
}
