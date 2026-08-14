import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';

// ============================================================================
// Types (shared with AgentSummaryPanel)
// ============================================================================

export interface ResurrectionRun {
  id: string;
  timestamp: string;
  timestampFormatted?: string;
  segmentName: string;
  displayName?: string;
  cohortName?: string;
  ruleSetName: string;
  status: 'completed' | 'running' | 'failed';
  progressPercent?: number;
  opportunitiesFound: number;
  totalValue?: number;
  currency?: string;
  aiSummaryBullets: string[];
}

interface ResurrectionRunsResponse {
  runs: ResurrectionRun[];
}

// ============================================================================
// Hook
// ============================================================================

export function useResurrectionRuns(agentId: string | undefined) {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.resurrectionRuns(agentId ?? ''),
    queryFn: () =>
      apiGet<ResurrectionRunsResponse>(`/api/inbox/resurrection-runs?agent_id=${agentId}&limit=10`),
    staleTime: 30_000,
    enabled: !!session && !!agentId,
    refetchInterval: (query) => {
      const runs = query.state.data?.runs;
      if (runs?.some((r) => r.status === 'running')) return 4000;
      return false;
    },
  });
}
