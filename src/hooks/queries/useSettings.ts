import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet, apiPut, apiPost, apiDelete } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type {
  AgentsSettingsResponse,
  CalibrationDataResponse,
  SettingsAgentsQueryData,
  SettingsAgentsUpdatePayload,
  SettingsAgentsUpdateResponse,
} from '@/types/settings-agents';

// ============================================================================
// Types (shared with SettingsModal)
// ============================================================================

export interface SettingsData {
  user: {
    id: string;
    email: string;
    full_name: string | null;
    role: string | null;
    avatar_url: string | null;
  };
  workspace: {
    id: string;
    name: string;
    timezone: string | null;
    currency: string;
  };
  notifications: {
    daily_briefing_enabled: boolean;
    daily_briefing_time: string;
    weekly_summary_enabled: boolean;
  };
}

export interface IntegrationData {
  integration: {
    provider: string;
    display_name: string;
    portal_id: string | null;
    is_active: boolean;
    status: 'connected' | 'token_expired' | 'disconnected';
    connected_at: string | null;
    last_synced_at: string | null;
    is_sync_stale: boolean;
    entity_sync: Array<{
      entity_type: string;
      last_synced_at: string;
    }>;
    expires_at: string | null;
  } | null;
}

export interface TeamMember {
  id: string;
  email: string;
  full_name: string | null;
  role: string | null;
  avatar_url: string | null;
  status: 'active' | 'invited' | 'shadow';
  crm_owner_name?: string | null;
}

export interface TeamData {
  members: TeamMember[];
  crm_users: TeamMember[];
}

export interface UsageData {
  current_period: { start: string; end: string };
  active_agents: { used: number; limit: number; percentage: number };
  resurrection: { used: number; limit: number; percentage: number };
}

// ============================================================================
// Query Hooks
// ============================================================================

export function useSettingsMain() {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.settings.main,
    queryFn: () => apiGet<SettingsData>('/api/settings'),
    staleTime: 2 * 60_000,
    enabled: !!session,
  });
}

export function useSettingsIntegrations() {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.settings.integrations,
    queryFn: () => apiGet<IntegrationData>('/api/settings/integrations'),
    staleTime: 2 * 60_000,
    enabled: !!session,
  });
}

export function useSettingsAgentsData() {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.settings.agents,
    queryFn: async () => {
      const [calibration, settings] = await Promise.all([
        apiGet<CalibrationDataResponse>('/api/onboarding/get-calibration-data'),
        apiGet<AgentsSettingsResponse>('/api/settings/agents'),
      ]);
      return { calibration, settings } satisfies SettingsAgentsQueryData;
    },
    staleTime: 2 * 60_000,
    enabled: !!session,
  });
}

export function useSettingsTeam() {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.settings.team,
    queryFn: () => apiGet<TeamData>('/api/settings/team'),
    staleTime: 60_000,
    enabled: !!session,
  });
}

export function useSettingsBilling() {
  const { session } = useAuth();

  return useQuery({
    queryKey: queryKeys.settings.billing,
    queryFn: () => apiGet<UsageData>('/api/settings/usage'),
    staleTime: 5 * 60_000,
    enabled: !!session,
  });
}

// ============================================================================
// Mutation Hooks
// ============================================================================

export function useUpdateProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: { full_name: string }) => apiPut('/api/settings/profile', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.main });
    },
  });
}

export function useUpdateWorkspace() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: { name: string }) => apiPut('/api/settings/workspace', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.main });
    },
  });
}

export function useUpdateNotifications() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: {
      daily_briefing_enabled: boolean;
      daily_briefing_time: string;
      weekly_summary_enabled: boolean;
    }) => apiPut('/api/settings/notifications', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.main });
    },
  });
}

export function useInviteTeamMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: { user_id: string }) =>
      apiPost<{
        success: boolean;
        email_sent?: boolean;
        email_error?: string;
        message?: string;
      }>('/api/settings/team/invite', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.team });
    },
  });
}

export function useRemoveTeamMember() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (userId: string) => apiDelete(`/api/settings/team/member?userId=${userId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.team });
    },
  });
}

export function useSaveAgentsSettings() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: SettingsAgentsUpdatePayload) =>
      apiPut<SettingsAgentsUpdateResponse>('/api/settings/agents', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.agents });
    },
  });
}
