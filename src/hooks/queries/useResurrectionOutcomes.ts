import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { ResurrectionOutcome } from '@/components/outcomes/shared/OutcomeRow';

export function useResurrectionOutcomes(selectedAgent: string, timeRange: string) {
  const { workspaceId } = useAuth();

  return useQuery({
    queryKey: queryKeys.outcomes.resurrection(selectedAgent, timeRange),
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('agent_type', selectedAgent.replace('-', '_'));
      params.set('time_range', timeRange);

      return apiGet<{ runs: ResurrectionOutcome[] }>(
        `/api/outcomes/resurrection?${params.toString()}`
      );
    },
    staleTime: 30_000,
    enabled: !!workspaceId,
    refetchInterval: (query) => {
      const runs = query.state.data?.runs;
      if (runs?.some((r) => r.status === 'running')) return 15_000;
      return false;
    },
  });
}
