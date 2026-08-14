import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { SettingsData, IntegrationData, TeamData, UsageData } from './useSettings';
import type {
  AgentsSettingsResponse,
  CalibrationDataResponse,
  SettingsAgentsQueryData,
} from '@/types/settings-agents';

/**
 * Prefetch all settings data on app mount so the settings modal
 * opens instantly with no loading state. Runs silently in the
 * background — no UI impact.
 */
export function usePrefetchSettings() {
  const queryClient = useQueryClient();
  const { session } = useAuth();

  useEffect(() => {
    if (!session) return;

    queryClient.prefetchQuery({
      queryKey: queryKeys.settings.main,
      queryFn: () => apiGet<SettingsData>('/api/settings'),
      staleTime: 2 * 60_000,
    });

    queryClient.prefetchQuery({
      queryKey: queryKeys.settings.integrations,
      queryFn: () => apiGet<IntegrationData>('/api/settings/integrations'),
      staleTime: 2 * 60_000,
    });

    queryClient.prefetchQuery({
      queryKey: queryKeys.settings.team,
      queryFn: () => apiGet<TeamData>('/api/settings/team'),
      staleTime: 60_000,
    });

    queryClient.prefetchQuery({
      queryKey: queryKeys.settings.billing,
      queryFn: () => apiGet<UsageData>('/api/settings/usage'),
      staleTime: 5 * 60_000,
    });

    queryClient.prefetchQuery({
      queryKey: queryKeys.settings.agents,
      queryFn: async () => {
        const [calibration, settings] = await Promise.all([
          apiGet<CalibrationDataResponse>('/api/onboarding/get-calibration-data'),
          apiGet<AgentsSettingsResponse>('/api/settings/agents'),
        ]);
        return { calibration, settings } satisfies SettingsAgentsQueryData;
      },
      staleTime: 2 * 60_000,
    });
  }, [session, queryClient]);
}
