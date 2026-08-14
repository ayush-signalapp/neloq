import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet, apiPost } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { FilterOperator } from '../../../api/_lib/findings/filter-types';

// ============================================================================
// Types
// ============================================================================

export type FindingOutcome =
  | 'won'
  | 'progressed'
  | 'engaged'
  | 'dismissed'
  | 'no_activity'
  | 'still_flagged'
  | 'reopened';

export interface Finding {
  id: string;
  entityType: string;
  entityName: string;
  companyName: string;
  value: number;
  signal: string;
  signalCategory: string;
  confidenceScore: number;
  explanation: string;
  status: string;
  createdAt: string;
  ownerName: string;
  ownerInitials: string;
  teamId?: string | null;
  teamName?: string | null;
  pipelineId?: string | null;
  dealId?: string;
  leadId?: string;
  crmRecordUrl?: string | null;
  outcome: FindingOutcome;
  ownerNotifiedAt: string | null;
  customProperties?: Record<string, unknown> | null;
}

export interface TeamOption {
  id: string;
  name: string;
}

export interface PipelineOption {
  id: string;
  name: string;
}

export interface FindingsListResponse {
  findings: Finding[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  teams: TeamOption[];
  pipelines: PipelineOption[];
  /** Available filter attributes + options. Populated by POST /api/findings/query (Phase 3). */
  filterMeta?: {
    attributes?: Array<{
      key: string;
      label: string;
      type: string;
      options?: { label: string; value: string }[];
      hasData?: boolean;
    }>;
  };
}

// ============================================================================
// Hook
// ============================================================================

interface UseFindingsListOptions {
  agentType: string;
  month?: string | null;
  cohortId?: string | null;
  signals: string[];
  teamIds: string[];
  pipelineIds: string[];
  outcomeIds: string[];
  page: number;
  pageSize: number;
}

export function useFindingsList(options: UseFindingsListOptions) {
  const { session } = useAuth();

  const filters = {
    month: options.month ?? null,
    cohortId: options.cohortId ?? null,
    signals: options.signals,
    teamIds: options.teamIds,
    pipelineIds: options.pipelineIds,
    outcomeIds: options.outcomeIds,
  };

  return useQuery({
    queryKey: queryKeys.findings.paginated(
      options.agentType,
      filters,
      options.page,
      options.pageSize
    ),
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('agent_type', options.agentType);
      params.set('page', String(options.page));
      params.set('page_size', String(options.pageSize));

      if (options.month) params.set('month', options.month);
      if (options.cohortId) params.set('cohort_id', options.cohortId);
      if (options.signals.length > 0) params.set('signal', options.signals.join(','));
      if (options.teamIds.length > 0) params.set('teams', options.teamIds.join(','));
      if (options.pipelineIds.length > 0) params.set('pipeline', options.pipelineIds.join(','));
      if (options.outcomeIds.length > 0) params.set('outcome', options.outcomeIds.join(','));

      return apiGet<FindingsListResponse>(`/api/findings/list?${params.toString()}`);
    },
    staleTime: 60_000,
    enabled: !!session && !!options.agentType,
  });
}

// ============================================================================
// Filtered Hook (Phase 1 — new POST endpoint with advanced filters)
//
// This hook calls POST /api/findings/query instead of GET /api/findings/list.
// It supports the same quick filters as the existing hook PLUS advanced
// attribute-based filters (deal stage, lead email, etc.).
//
// Phase 2 note: when the filter builder UI ships, Findings.tsx should
// switch from useFindingsList to useFindingsFiltered. The payload object
// should be wrapped in useMemo to avoid unnecessary refetches from
// React Query's deep comparison (review item #13).
// ============================================================================

export interface AdvancedFilterCondition {
  field: string;
  operator: FilterOperator;
  value: unknown;
}

export interface AdvancedFilterGroup {
  conjunction: 'and'; // Phase 1: AND only. Phase 4 adds 'or'.
  conditions: (AdvancedFilterCondition | AdvancedFilterGroup)[];
}

interface UseFindingsFilteredOptions {
  agentType: string;
  month?: string | null;
  cohortId?: string | null;
  quickFilters?: {
    signals?: string[];
    teams?: string[];
    pipelines?: string[];
    outcomes?: string[];
  };
  advancedFilters?: AdvancedFilterGroup;
  sort?: { field: string; direction: 'asc' | 'desc' };
  page: number;
  pageSize: number;
}

export function useFindingsFiltered(options: UseFindingsFilteredOptions) {
  const { session } = useAuth();

  // Build a stable payload object for the query key.
  // Phase 2: wrap this in useMemo in the calling component to avoid
  // unnecessary deep comparisons on every render (review item #13).
  const payload = {
    month: options.month ?? null,
    cohortId: options.cohortId ?? null,
    quickFilters: options.quickFilters ?? {},
    advancedFilters: options.advancedFilters ?? null,
    sort: options.sort ?? null,
  };

  return useQuery({
    queryKey: queryKeys.findings.queried(
      options.agentType,
      payload,
      options.page,
      options.pageSize
    ),
    queryFn: () => {
      return apiPost<FindingsListResponse>('/api/findings/query', {
        agentType: options.agentType,
        month: options.month ?? undefined,
        cohortId: options.cohortId ?? undefined,
        quickFilters: options.quickFilters,
        advancedFilters: options.advancedFilters,
        sort: options.sort,
        page: options.page,
        pageSize: options.pageSize,
      });
    },
    staleTime: 60_000,
    enabled: !!session && !!options.agentType,
  });
}
