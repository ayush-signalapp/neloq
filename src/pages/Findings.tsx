/**
 * Findings Page
 *
 * Displays paginated findings list with filter-based navigation:
 * - Agent filter (single-select with avatars)
 * - Risk/Opportunity Type filter (multi-select)
 * - Teams filter (multi-select)
 * - Full table with bulk actions & cross-page selection
 *
 * Supports drill-down from Outcomes page via:
 * - month: '2026-01-01' (for active monitoring)
 * - cohort_id: uuid (for resurrection runs)
 */

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { apiPost } from '@/lib/api';
import { useFindingsFiltered } from '@/hooks/queries/useFindingsList';
import type { Finding, FindingOutcome, AdvancedFilterGroup } from '@/hooks/queries/useFindingsList';
import { useActiveMonitoringOutcomes } from '@/hooks/queries/useActiveMonitoringOutcomes';
import { useResurrectionOutcomes } from '@/hooks/queries/useResurrectionOutcomes';
import { Mail, Loader2 } from 'lucide-react';
import { Header } from '@/components/Header';
import { AppSidebar } from '@/components/AppSidebar';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import { cn } from '@/lib/utils';
import { AGENT_METADATA, type AgentId } from '@/lib/agents';
import { BulkEmailModal } from '@/components/findings/BulkEmailModal';
import { useToast } from '@/hooks/use-toast';
import { FindingsFilterBuilder } from '@/components/findings/FindingsFilterBuilder';
import { useFilterFromUrl, useSetFilterUrl } from '@/components/findings/useFilterUrlSync';
import { useCrmFilterOptions } from '@/hooks/queries/useCrmFilterOptions';
import { useCustomFilterFields } from '@/hooks/queries/useCustomFilterFields';
import { useColumnConfig } from '@/hooks/queries/useColumnConfig';
import type { PersistedViewState } from '@/hooks/queries/useColumnConfig';
import { useSavedViewState } from '@/hooks/queries/useSavedViewState';
import { VALID_FILTER_FIELD_KEYS } from '@/components/findings/filter-definitions';
import { ColumnConfigPopover } from '@/components/findings/ColumnConfigPopover';
import { ColumnHeaderMenu } from '@/components/findings/ColumnHeaderMenu';
import { AddColumnPicker } from '@/components/findings/AddColumnPicker';
import type { RenderContext } from '@/components/findings/column-definitions';

// Re-export for external use
export type { Finding, FindingOutcome };

import { QuickFiltersPopover } from '@/components/findings/QuickFiltersPopover';
import {
  SIGNAL_URL_MAP,
  SIGNAL_TO_URL,
  SIGNAL_TO_DATA,
  OUTCOME_URL_MAP,
  OUTCOME_TO_DATA,
  ALL_TEAMS_LABEL,
  ALL_PIPELINES_LABEL,
  ALL_OUTCOMES_LABEL,
  type SignalOption,
  type OutcomeOption,
  type TeamOption,
  type PipelineOption,
} from '@/components/findings/quick-filter-constants';
const PAGE_SIZE = 25;

const parseParamList = (param?: string | null): string[] => {
  if (!param) return [];
  const trimmed = param.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => {
            if (typeof item === 'string' || typeof item === 'number') return String(item);
            if (!item) return '';
            return String(
              item.id ??
                item.value ??
                item.crm_id ??
                item.pipeline_id ??
                item.team_id ??
                item.name ??
                item.label ??
                ''
            );
          })
          .filter(Boolean);
      }
    } catch {
      // Fall through to CSV parsing
    }
  }
  return trimmed
    .split(',')
    .map((value) => decodeURIComponent(value).trim())
    .filter(Boolean);
};

// Map frontend agent slugs to API agent types
const AGENT_TYPE_MAP: Record<string, string> = {
  atlas: 'active_deal_guardian',
  iris: 'active_lead_monitor',
  phoenix: 'deal_resurrection',
  ember: 'lead_resurrection',
  'deal-guardian': 'active_deal_guardian',
  'lead-monitor': 'active_lead_monitor',
  'deal-resurrection': 'deal_resurrection',
  'lead-resurrection': 'lead_resurrection',
};

/**
 * Generate page numbers with ellipsis for pagination
 */
function getPageNumbers(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages: (number | 'ellipsis')[] = [1];

  if (current > 3) pages.push('ellipsis');

  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);

  for (let i = start; i <= end; i++) pages.push(i);

  if (current < total - 2) pages.push('ellipsis');

  pages.push(total);
  return pages;
}

const Findings = () => {
  const { agentId } = useParams<{ agentId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { currency } = useWorkspace();

  // ─── Selection state (cross-page) ─────────────────────────────
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [selectAllMode, setSelectAllMode] = useState(false);

  // ─── Advanced filter state ──────────────────────────────────────
  const initialAdvancedFilters = useFilterFromUrl();
  const setFilterUrl = useSetFilterUrl();
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedFilterGroup | undefined>(
    initialAdvancedFilters
  );
  const hasAdvancedFilters = !!(advancedFilters && advancedFilters.conditions.length > 0);

  // Handler: advanced filter change — sync to URL and reset selection
  const handleAdvancedFiltersChange = useCallback(
    (group: AdvancedFilterGroup | undefined) => {
      setAdvancedFilters(group);
      setFilterUrl(group);
      setSelectedItems(new Set());
      setSelectAllMode(false);
    },
    [setFilterUrl]
  );

  // Bulk email modal state
  const [emailModalOpen, setEmailModalOpen] = useState(false);

  // Downvote/dismiss state
  const [dismissingIds, setDismissingIds] = useState<Set<string>>(new Set());
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const { toast } = useToast();
  const crmFilterOptions = useCrmFilterOptions();
  const { data: customFieldsData } = useCustomFilterFields();
  const customFilterFields = customFieldsData?.fields ?? [];

  // ─── Saved view state (per-agent, auto-persist) ────────────────
  const agentType = AGENT_TYPE_MAP[agentId || ''] || AGENT_TYPE_MAP['deal-guardian'];
  const {
    savedViewState,
    isResolved: viewStateResolved,
    saveViewState,
  } = useSavedViewState(agentType);

  // Tracks whether the restore/merge effect has run (gates auto-save)
  const restoredRef = useRef(false);

  // Parse initial agent from URL
  const validAgentId =
    agentId && AGENT_METADATA[agentId as AgentId] ? (agentId as AgentId) : 'deal-guardian';

  // Parse initial signals from URL (captured once on mount - intentionally no deps)
  // These values seed the filter state; subsequent changes are managed by state
  const initialSignalsFromUrl = useMemo(() => {
    const param = searchParams.get('signal');
    if (!param) return ['At Risk'] as SignalOption[];
    return param
      .split(',')
      .map((s) => SIGNAL_URL_MAP[s])
      .filter(Boolean) as SignalOption[];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Parse initial teams from URL (captured once on mount - intentionally no deps)
  const initialTeamsFromUrl = useMemo(() => {
    const param = searchParams.get('teams');
    if (!param) return [ALL_TEAMS_LABEL];
    const parsed = parseParamList(param);
    if (parsed.some((value) => value.toLowerCase() === ALL_TEAMS_LABEL.toLowerCase())) {
      return [ALL_TEAMS_LABEL];
    }
    return parsed.length > 0 ? parsed : [ALL_TEAMS_LABEL];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initialPipelinesFromUrl = useMemo(() => {
    const param = searchParams.get('pipeline') || searchParams.get('pipelines');
    if (!param) return [ALL_PIPELINES_LABEL];
    const parsed = parseParamList(param);
    if (parsed.some((value) => value.toLowerCase() === ALL_PIPELINES_LABEL.toLowerCase())) {
      return [ALL_PIPELINES_LABEL];
    }
    return parsed.length > 0 ? parsed : [ALL_PIPELINES_LABEL];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Parse initial outcomes from URL (captured once on mount - intentionally no deps)
  const initialOutcomesFromUrl = useMemo(() => {
    const param = searchParams.get('outcome');
    if (!param) return [ALL_OUTCOMES_LABEL];
    const parsed = param
      .split(',')
      .map((s) => OUTCOME_URL_MAP[s])
      .filter(Boolean) as OutcomeOption[];
    return parsed.length > 0 ? parsed : [ALL_OUTCOMES_LABEL];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filter states
  const [selectedAgent, setSelectedAgent] = useState<AgentId>(validAgentId);

  // Reset restore flag when agent changes (component stays mounted on agent switch)
  useEffect(() => {
    restoredRef.current = false;
  }, [agentType]);

  const [selectedSignals, setSelectedSignals] = useState<SignalOption[]>(
    initialSignalsFromUrl.length > 0 ? initialSignalsFromUrl : ['At Risk']
  );
  const [selectedTeams, setSelectedTeams] = useState<string[]>(
    initialTeamsFromUrl.length > 0 ? initialTeamsFromUrl : [ALL_TEAMS_LABEL]
  );
  const [selectedPipelines, setSelectedPipelines] = useState<string[]>(
    initialPipelinesFromUrl.length > 0 ? initialPipelinesFromUrl : [ALL_PIPELINES_LABEL]
  );
  const [selectedOutcomes, setSelectedOutcomes] = useState<string[]>(initialOutcomesFromUrl);

  // Counter to force FindingsFilterBuilder remount when restoring saved advanced filters
  const [restoreCount, setRestoreCount] = useState(0);

  const [availableTeams, setAvailableTeams] = useState<TeamOption[]>([]);
  const [availablePipelines, setAvailablePipelines] = useState<PipelineOption[]>([]);

  // ─── Merge saved view state with URL params ──────────────────────
  // Runs once per agent when savedViewState resolves. For each filter:
  // URL param present → already set by initial* useMemo (URL wins).
  // URL param absent → restore from saved state.
  // Month/cohortId are NOT restored — they're time-contextual.
  useEffect(() => {
    if (!viewStateResolved || restoredRef.current) return;
    restoredRef.current = true;
    if (!savedViewState) return;

    // Check which URL params are explicitly set
    const urlHasSignal = searchParams.get('signal') !== null;
    const urlHasTeams = searchParams.get('teams') !== null;
    const urlHasPipeline =
      searchParams.get('pipeline') !== null || searchParams.get('pipelines') !== null;
    const urlHasOutcome = searchParams.get('outcome') !== null;
    const urlHasAdvancedFilters = searchParams.get('filters') !== null;

    // Restore filters not set by URL
    if (!urlHasSignal && savedViewState.signals) {
      const restored = savedViewState.signals
        .map((s) => SIGNAL_URL_MAP[s])
        .filter(Boolean) as SignalOption[];
      if (restored.length > 0) setSelectedSignals(restored);
    }

    if (!urlHasTeams && savedViewState.teams) {
      setSelectedTeams(savedViewState.teams);
    }

    if (!urlHasPipeline && savedViewState.pipelines) {
      setSelectedPipelines(savedViewState.pipelines);
    }

    if (!urlHasOutcome && savedViewState.outcomes) {
      const restored = savedViewState.outcomes
        .map((s) => OUTCOME_URL_MAP[s])
        .filter(Boolean) as OutcomeOption[];
      if (restored.length > 0) setSelectedOutcomes(restored);
    }

    if (!urlHasAdvancedFilters && savedViewState.advancedFilters) {
      const validConditions = savedViewState.advancedFilters.conditions.filter(
        (c) =>
          'field' in c && (VALID_FILTER_FIELD_KEYS.has(c.field) || c.field.startsWith('custom.'))
      );
      if (validConditions.length > 0) {
        const restoredGroup: AdvancedFilterGroup = {
          ...savedViewState.advancedFilters,
          conditions: validConditions,
        };
        setAdvancedFilters(restoredGroup);
        setFilterUrl(restoredGroup);
      }
    }

    // Force FindingsFilterBuilder remount with restored advanced filters
    setRestoreCount((c) => c + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewStateResolved]);

  // Check if resurrection agent is selected
  const isResurrectionAgent =
    selectedAgent === 'deal-resurrection' || selectedAgent === 'lead-resurrection';
  const isDealGuardian = selectedAgent === 'deal-guardian';

  // ─── Cohort data (for filter dropdown) ─────────────────────────
  // Active monitoring agents: fetch months; Resurrection agents: fetch runs
  // Both hooks always fire with valid agent types — we only use the relevant one's data
  const activeMonitoringAgent = !isResurrectionAgent ? selectedAgent : 'deal-guardian';
  const resurrectionAgent = isResurrectionAgent ? selectedAgent : 'deal-resurrection';

  const { data: activeOutcomes, isLoading: cohortMonthsLoading } = useActiveMonitoringOutcomes(
    activeMonitoringAgent,
    'all',
    null
  );
  const { data: resurrectionOutcomes, isLoading: cohortRunsLoading } = useResurrectionOutcomes(
    resurrectionAgent,
    'all'
  );

  const monthOptions = (!isResurrectionAgent ? activeOutcomes?.outcomes : undefined) ?? [];
  const runOptions = (isResurrectionAgent ? resurrectionOutcomes?.runs : undefined) ?? [];

  // ─── Pagination ───────────────────────────────────────────────
  const currentPage = parseInt(searchParams.get('page') || '1', 10);

  const setPage = (newPage: number) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (newPage === 1) {
        next.delete('page');
      } else {
        next.set('page', String(newPage));
      }
      return next;
    });
  };

  // Helper to clear selection state
  const clearSelection = () => {
    setSelectedItems(new Set());
    setSelectAllMode(false);
  };

  // ─── Data fetching via React Query ────────────────────────────
  const monthParam = searchParams.get('month');
  const cohortIdParam = searchParams.get('cohort_id');

  const effectiveMonthParam = !isResurrectionAgent
    ? monthParam || new Date().toISOString().slice(0, 7) + '-01'
    : null;

  // ─── Column configuration ──────────────────────────────────────
  const {
    resolvedColumns,
    visibleColumns,
    addableColumns,
    reorder: reorderColumns,
    moveColumn,
    toggleVisibility,
    addColumn,
    removeColumn,
    isSaving: columnsSaving,
    savedAt: columnsSavedAt,
  } = useColumnConfig(agentType);

  // Review fix #12: memoize apiSignals to avoid new array ref on each render.
  // flatMap + split: SIGNAL_TO_DATA values can be comma-delimited (e.g.
  // 'resurface,opportunity' for "Potential Opportunities"). The old GET
  // endpoint split these server-side; the POST endpoint receives arrays
  // directly, so we must split client-side.
  const apiSignals = useMemo(
    () => selectedSignals.flatMap((s) => SIGNAL_TO_DATA[s].split(',')),
    [selectedSignals]
  );
  const apiOutcomes = useMemo(
    () =>
      selectedOutcomes.includes(ALL_OUTCOMES_LABEL)
        ? []
        : selectedOutcomes.map((o) => OUTCOME_TO_DATA[o as OutcomeOption]),
    [selectedOutcomes]
  );

  // Build stable quick filters object (review fix #12: useMemo prevents
  // React Query deep-comparison refetches on every render)
  const quickFilters = useMemo(
    () => ({
      signals: apiSignals.length > 0 ? apiSignals : undefined,
      teams: selectedTeams.includes(ALL_TEAMS_LABEL) ? undefined : selectedTeams,
      pipelines:
        isDealGuardian && !selectedPipelines.includes(ALL_PIPELINES_LABEL)
          ? selectedPipelines
          : undefined,
      outcomes: apiOutcomes.length > 0 ? apiOutcomes : undefined,
    }),
    [apiSignals, selectedTeams, selectedPipelines, apiOutcomes, isDealGuardian]
  );

  const { data, isLoading, isFetching } = useFindingsFiltered({
    agentType,
    month: effectiveMonthParam,
    cohortId: cohortIdParam || null,
    quickFilters,
    advancedFilters,
    page: currentPage,
    pageSize: PAGE_SIZE,
  });

  const findings = data?.findings ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = data?.totalPages ?? 1;

  // Populate filter dropdown options from API response
  useEffect(() => {
    if (data) {
      setAvailableTeams(data.teams || []);
      setAvailablePipelines(data.pipelines || []);
    }
  }, [data]);

  // Auto-redirect if page is out of range
  useEffect(() => {
    if (findings.length === 0 && totalCount > 0 && currentPage > 1) {
      setPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findings.length, totalCount, currentPage]);

  // ─── Filter URL helpers ─────────────────────────────────────────
  // Builds the shared URL search params from current filter state.
  // Callers can override individual values via the `overrides` bag.
  const buildFilterParams = (overrides?: {
    signals?: SignalOption[];
    teams?: string[];
    pipelines?: string[];
    outcomes?: string[];
    month?: string | null;
    cohortId?: string | null;
  }): Record<string, string> => {
    const sigs = overrides?.signals ?? selectedSignals;
    const tms = overrides?.teams ?? selectedTeams;
    const pips = overrides?.pipelines ?? selectedPipelines;
    const ocs = overrides?.outcomes ?? selectedOutcomes;
    const resolvedMonth =
      overrides?.month !== undefined ? overrides.month : resolveMonthParam(selectedAgent);
    const cohort =
      overrides?.cohortId !== undefined ? overrides.cohortId : searchParams.get('cohort_id');

    const params: Record<string, string> = {
      signal: sigs.map((s) => SIGNAL_TO_URL[s]).join(','),
    };
    if (!tms.includes(ALL_TEAMS_LABEL)) params.teams = tms.join(',');
    if (isDealGuardian && !pips.includes(ALL_PIPELINES_LABEL)) params.pipeline = pips.join(',');
    if (!ocs.includes(ALL_OUTCOMES_LABEL)) {
      params.outcome = ocs.map((o) => OUTCOME_TO_DATA[o as OutcomeOption]).join(',');
    }
    if (resolvedMonth) params.month = resolvedMonth;
    if (cohort) params.cohort_id = cohort;
    return params;
  };

  // ─── Auto-persist view state on filter changes ──────────────────
  useEffect(() => {
    // Don't save until view state has resolved and merge is done
    if (!viewStateResolved || !restoredRef.current) return;

    const outcomeValues = selectedOutcomes
      .filter((o): o is OutcomeOption => o !== ALL_OUTCOMES_LABEL)
      .map((o) => OUTCOME_TO_DATA[o]);

    const state: PersistedViewState = {
      signals: selectedSignals.map((s) => SIGNAL_TO_URL[s]),
      teams: selectedTeams,
      pipelines: selectedPipelines,
      ...(outcomeValues.length > 0 ? { outcomes: outcomeValues } : {}),
      ...(advancedFilters ? { advancedFilters } : {}),
    };

    saveViewState(state);
  }, [
    selectedSignals,
    selectedTeams,
    selectedPipelines,
    selectedOutcomes,
    advancedFilters,
    saveViewState,
    viewStateResolved,
  ]);

  // ─── Filter handlers ──────────────────────────────────────────

  // Handler: Change agent (navigates to bare route — per-agent saved state fills in filters)
  const handleAgentChange = (newAgent: AgentId) => {
    setSelectedAgent(newAgent);
    clearSelection();
    // Clear local filter state to defaults — the new agent's saved state will
    // fill them in via the restore effect after the route change triggers a
    // new useSavedViewState fetch.
    setAdvancedFilters(undefined);
    setFilterUrl(undefined);
    setSelectedSignals(['At Risk']);
    setSelectedTeams([ALL_TEAMS_LABEL]);
    setSelectedPipelines([ALL_PIPELINES_LABEL]);
    setSelectedOutcomes([ALL_OUTCOMES_LABEL]);
    navigate(`/findings/${newAgent}`);
  };

  // Handler: Change cohort (single-select)
  const handleCohortChange = (value: string) => {
    clearSelection();

    if (!isResurrectionAgent) {
      // Active monitoring: value is monthStart (e.g., "2026-01-01")
      setSearchParams(buildFilterParams({ month: value, cohortId: null }));
    } else {
      // Resurrection: value is cohortId or 'all'
      setSearchParams(buildFilterParams({ cohortId: value === 'all' ? null : value, month: null }));
    }
  };

  // Handler: Toggle signal (multi-select)
  const toggleSignal = (signal: SignalOption) => {
    let newSelection: SignalOption[];
    if (selectedSignals.includes(signal)) {
      newSelection = selectedSignals.filter((s) => s !== signal);
      if (newSelection.length === 0) newSelection = ['At Risk'];
    } else {
      newSelection = [...selectedSignals, signal];
    }
    setSelectedSignals(newSelection);
    clearSelection();
    setSearchParams(buildFilterParams({ signals: newSelection }));
  };

  // Handler: Toggle team (multi-select)
  const toggleTeam = (team: string) => {
    let newSelection: string[];
    if (team === ALL_TEAMS_LABEL) {
      newSelection = [ALL_TEAMS_LABEL];
    } else {
      if (selectedTeams.includes(team)) {
        newSelection = selectedTeams.filter((t) => t !== team && t !== ALL_TEAMS_LABEL);
        if (newSelection.length === 0) newSelection = [ALL_TEAMS_LABEL];
      } else {
        newSelection = [...selectedTeams.filter((t) => t !== ALL_TEAMS_LABEL), team];
      }
    }
    setSelectedTeams(newSelection);
    clearSelection();
    setSearchParams(buildFilterParams({ teams: newSelection }));
  };

  const togglePipeline = (pipeline: string) => {
    let newSelection: string[];
    if (pipeline === ALL_PIPELINES_LABEL) {
      newSelection = [ALL_PIPELINES_LABEL];
    } else {
      if (selectedPipelines.includes(pipeline)) {
        newSelection = selectedPipelines.filter((p) => p !== pipeline && p !== ALL_PIPELINES_LABEL);
        if (newSelection.length === 0) newSelection = [ALL_PIPELINES_LABEL];
      } else {
        newSelection = [...selectedPipelines.filter((p) => p !== ALL_PIPELINES_LABEL), pipeline];
      }
    }
    setSelectedPipelines(newSelection);
    clearSelection();
    setSearchParams(buildFilterParams({ pipelines: newSelection }));
  };

  // Handler: Toggle outcome (multi-select)
  const toggleOutcome = (outcome: string) => {
    let newSelection: string[];
    if (outcome === ALL_OUTCOMES_LABEL) {
      newSelection = [ALL_OUTCOMES_LABEL];
    } else {
      if (selectedOutcomes.includes(outcome)) {
        newSelection = selectedOutcomes.filter((o) => o !== outcome && o !== ALL_OUTCOMES_LABEL);
        if (newSelection.length === 0) newSelection = [ALL_OUTCOMES_LABEL];
      } else {
        newSelection = [...selectedOutcomes.filter((o) => o !== ALL_OUTCOMES_LABEL), outcome];
      }
    }
    setSelectedOutcomes(newSelection);
    clearSelection();
    setSearchParams(buildFilterParams({ outcomes: newSelection }));
  };

  // Button text helpers
  const getSignalButtonText = () => {
    if (selectedSignals.length === 1) return selectedSignals[0];
    return `${selectedSignals.length} Risk Types`;
  };

  const getTeamButtonText = () => {
    if (selectedTeams.includes(ALL_TEAMS_LABEL)) return 'All Teams';
    if (selectedTeams.length === 1) {
      return availableTeams.find((t) => t.id === selectedTeams[0])?.name || selectedTeams[0];
    }
    return `${selectedTeams.length} teams`;
  };

  const getPipelineButtonText = () => {
    if (selectedPipelines.includes(ALL_PIPELINES_LABEL)) return 'All Pipelines';
    if (selectedPipelines.length === 1) {
      return (
        availablePipelines.find((p) => p.id === selectedPipelines[0])?.name || selectedPipelines[0]
      );
    }
    return `${selectedPipelines.length} pipelines`;
  };

  const getOutcomeButtonText = () => {
    if (selectedOutcomes.includes(ALL_OUTCOMES_LABEL)) return 'All Outcomes';
    if (selectedOutcomes.length === 1) return selectedOutcomes[0];
    return `${selectedOutcomes.length} Outcomes`;
  };

  // Cohort label resolution
  const getCohortButtonText = () => {
    if (!isResurrectionAgent) {
      // Active monitoring: show month label
      const match = monthOptions.find((o) => o.monthStart === effectiveMonthParam);
      if (match) return match.monthYear;
      // Fallback: format the month param
      if (effectiveMonthParam) {
        try {
          const d = new Date(effectiveMonthParam + 'T00:00:00');
          return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        } catch {
          return 'Current Month';
        }
      }
      return 'Current Month';
    }
    // Resurrection: show cohort name or "All Runs"
    if (!cohortIdParam) return 'All Runs';
    const match = runOptions.find((r) => r.cohortId === cohortIdParam);
    return match?.cohortName || 'Selected Run';
  };

  const cohortLoading = !isResurrectionAgent ? cohortMonthsLoading : cohortRunsLoading;

  const resolveMonthParam = (agent: AgentId) => {
    const param = searchParams.get('month');
    if (param) return param;
    if (agent === 'deal-guardian' || agent === 'lead-monitor') {
      return new Date().toISOString().slice(0, 7) + '-01';
    }
    return null;
  };

  const teamOptions: TeamOption[] = [{ id: ALL_TEAMS_LABEL, name: 'All Teams' }, ...availableTeams];

  const pipelineOptions: PipelineOption[] = [
    { id: ALL_PIPELINES_LABEL, name: 'All Pipelines' },
    ...availablePipelines,
  ];

  // ─── Selection handlers (cross-page) ──────────────────────────

  const currentPageIds = findings.map((f) => f.id);
  const allOnPageSelected =
    currentPageIds.length > 0 && currentPageIds.every((id) => selectedItems.has(id));
  const someOnPageSelected =
    currentPageIds.some((id) => selectedItems.has(id)) && !allOnPageSelected;

  // Header checkbox: toggles current page selection
  const handleSelectAllOnPage = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedItems((prev) => {
          const next = new Set(prev);
          currentPageIds.forEach((id) => next.add(id));
          return next;
        });
      } else {
        setSelectedItems((prev) => {
          const next = new Set(prev);
          currentPageIds.forEach((id) => next.delete(id));
          return next;
        });
        setSelectAllMode(false);
      }
    },
    [currentPageIds]
  );

  // Individual row checkbox
  const handleSelectItem = useCallback((id: string, checked: boolean) => {
    setSelectedItems((prev) => {
      const newSelected = new Set(prev);
      if (checked) {
        newSelected.add(id);
      } else {
        newSelected.delete(id);
        setSelectAllMode(false);
      }
      return newSelected;
    });
  }, []);

  // "Select all across pages" handler
  const handleSelectAllAcrossPages = () => {
    setSelectAllMode(true);
    // Also select current page items for visual consistency
    setSelectedItems(new Set(currentPageIds));
  };

  const effectiveSelectedCount = selectAllMode ? totalCount : selectedItems.size;

  // Downvote/dismiss a finding
  const handleDismiss = useCallback(
    async (findingId: string) => {
      setDismissingIds((prev) => new Set(prev).add(findingId));
      try {
        await apiPost('/api/findings/feedback', {
          finding_id: findingId,
          feedback_type: 'finding_not_helpful',
        });
        setDismissedIds((prev) => new Set(prev).add(findingId));
        toast({ description: 'Feedback recorded. Thanks!' });
      } catch {
        toast({ description: 'Failed to record feedback', variant: 'destructive' });
      } finally {
        setDismissingIds((prev) => {
          const next = new Set(prev);
          next.delete(findingId);
          return next;
        });
      }
    },
    [toast]
  );

  // Derive back button configuration from URL params
  const fromPage = searchParams.get('from');
  const backUrl = fromPage === 'outcomes' ? '/outcomes' : `/home?agent=${selectedAgent}`;
  const backLabel = fromPage === 'outcomes' ? 'Outcomes' : 'Inbox';

  // Build selectAll filters for bulk email
  const selectAllFilters = useMemo(
    () => ({
      agent_type: agentType,
      ...(effectiveMonthParam ? { month: effectiveMonthParam } : {}),
      ...(cohortIdParam ? { cohort_id: cohortIdParam } : {}),
      ...(apiSignals.length > 0 ? { signal: apiSignals.join(',') } : {}),
      ...(!selectedTeams.includes(ALL_TEAMS_LABEL) ? { teams: selectedTeams.join(',') } : {}),
      ...(isDealGuardian && !selectedPipelines.includes(ALL_PIPELINES_LABEL)
        ? { pipeline: selectedPipelines.join(',') }
        : {}),
      ...(apiOutcomes.length > 0 ? { outcome: apiOutcomes.join(',') } : {}),
    }),
    [
      agentType,
      effectiveMonthParam,
      cohortIdParam,
      apiSignals,
      apiOutcomes,
      selectedTeams,
      selectedPipelines,
      isDealGuardian,
    ]
  );

  // ─── Column-driven rendering context ──────────────────────────
  const renderContext: RenderContext = useMemo(
    () => ({
      agentType,
      currency,
      selectAllMode,
      selectedItems,
      dismissingIds,
      dismissedIds,
      onSelectItem: handleSelectItem,
      onDismiss: handleDismiss,
      allOnPageSelected,
      someOnPageSelected,
      onSelectAllOnPage: handleSelectAllOnPage,
    }),
    [
      agentType,
      currency,
      selectAllMode,
      selectedItems,
      dismissingIds,
      dismissedIds,
      allOnPageSelected,
      someOnPageSelected,
      handleSelectItem,
      handleDismiss,
      handleSelectAllOnPage,
    ]
  );

  // Split columns so the + Add Column button appears before actions (rightmost)
  const columnsBeforeActions = visibleColumns.filter((c) => c.key !== 'actions');
  const actionsColumn = visibleColumns.find((c) => c.key === 'actions');

  // Sum of all column minWidths — used as the table's min-width so columns
  // never compress below their minWidth. Horizontal scroll appears when
  // this sum exceeds the container width.
  const tableMinWidth = useMemo(() => {
    let total = 48; // selection column (w-12 = 48px)
    for (const col of columnsBeforeActions) {
      total += col.minWidth || 100; // fallback 100px for columns without minWidth
    }
    total += 40; // "+" add column header (w-10 = 40px)
    total += 80; // actions column (w-20 = 80px)
    return total;
  }, [columnsBeforeActions]);

  const renderFindingRow = (finding: Finding) => (
    <TableRow
      key={finding.id}
      className="group/row hover:bg-slate-50 transition-colors border-b border-slate-100"
    >
      {columnsBeforeActions.map((col) => (
        <TableCell
          key={col.key}
          className={cn('py-3', col.width)}
          style={col.minWidth ? { minWidth: col.minWidth } : undefined}
        >
          {col.renderCell(finding, renderContext)}
        </TableCell>
      ))}
      {actionsColumn && (
        <TableCell className="!p-0 !pr-2 sticky right-0 bg-white group-hover/row:bg-slate-50 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] z-[1]">
          <div className="flex items-center justify-end">
            {actionsColumn.renderCell(finding, renderContext)}
          </div>
        </TableCell>
      )}
    </TableRow>
  );

  return (
    <TooltipProvider>
      <div className="h-screen flex flex-col">
        <Header />
        <div className="flex flex-1 overflow-hidden">
          <AppSidebar />
          <main className="flex-1 overflow-hidden bg-slate-50 flex flex-col">
            {/* Fixed Header Section */}
            <div className="flex-shrink-0 px-8 pt-6">
              {/* Filter Bar */}
              <div className="flex items-center justify-between mb-3">
                {/* Left side: View settings + Filter dropdowns */}
                <div className="flex items-center gap-3">
                  <ColumnConfigPopover
                    resolvedColumns={resolvedColumns}
                    addableColumns={addableColumns}
                    onToggleVisibility={toggleVisibility}
                    onReorder={reorderColumns}
                    onAddColumn={addColumn}
                    onRemoveColumn={removeColumn}
                    isSaving={columnsSaving}
                    savedAt={columnsSavedAt}
                  />
                  <QuickFiltersPopover
                    selectedAgent={selectedAgent}
                    onAgentChange={handleAgentChange}
                    isResurrectionAgent={isResurrectionAgent}
                    isDealGuardian={isDealGuardian}
                    cohortLoading={cohortLoading}
                    cohortButtonText={getCohortButtonText()}
                    effectiveMonthParam={effectiveMonthParam}
                    cohortIdParam={cohortIdParam}
                    monthOptions={monthOptions}
                    runOptions={runOptions}
                    onCohortChange={handleCohortChange}
                    selectedSignals={selectedSignals}
                    onToggleSignal={toggleSignal}
                    selectedPipelines={selectedPipelines}
                    pipelineOptions={pipelineOptions}
                    onTogglePipeline={togglePipeline}
                    selectedTeams={selectedTeams}
                    teamOptions={teamOptions}
                    onToggleTeam={toggleTeam}
                    selectedOutcomes={selectedOutcomes}
                    onToggleOutcome={toggleOutcome}
                    signalButtonText={getSignalButtonText()}
                    pipelineButtonText={getPipelineButtonText()}
                    teamButtonText={getTeamButtonText()}
                    outcomeButtonText={getOutcomeButtonText()}
                  />

                  {/* Advanced attribute filters (inline popover) */}
                  <FindingsFilterBuilder
                    key={`${agentType}-${restoreCount}`}
                    agentType={agentType}
                    onChange={handleAdvancedFiltersChange}
                    initialFilters={advancedFilters}
                    dynamicOptions={crmFilterOptions.options}
                    customFields={customFilterFields}
                  />
                </div>

                {/* Right side: Actions */}
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      effectiveSelectedCount === 0 ||
                      (!selectAllMode &&
                        findings
                          .filter((f) => selectedItems.has(f.id))
                          .every((f) => f.signal === 'not_flagged'))
                    }
                    onClick={() => setEmailModalOpen(true)}
                  >
                    <Mail className="w-4 h-4 mr-2" strokeWidth={1.5} />
                    Email Owners
                  </Button>
                </div>
              </div>

              {/* Cross-page selection banner */}
              {allOnPageSelected && totalCount > PAGE_SIZE && !selectAllMode && (
                <div className="bg-blue-50 border border-blue-200 rounded-md px-4 py-2 text-sm text-blue-800 flex items-center justify-between mb-4">
                  <span>
                    All {Math.min(PAGE_SIZE, findings.length)} findings on this page are selected.
                  </span>
                  {hasAdvancedFilters ? (
                    <span className="text-blue-500 text-xs ml-2">
                      Cross-page selection is not available with attribute filters.
                    </span>
                  ) : (
                    <button
                      onClick={handleSelectAllAcrossPages}
                      className="text-blue-600 font-medium hover:underline ml-2"
                    >
                      Select all {totalCount} findings
                    </button>
                  )}
                </div>
              )}

              {selectAllMode && (
                <div className="bg-blue-50 border border-blue-200 rounded-md px-4 py-2 text-sm text-blue-800 flex items-center justify-between mb-4">
                  <span>All {totalCount} findings across all pages are selected.</span>
                  <button
                    onClick={clearSelection}
                    className="text-blue-600 font-medium hover:underline ml-2"
                  >
                    Clear selection
                  </button>
                </div>
              )}
            </div>

            {/* Scrollable Table Container */}
            <div className="flex-1 min-h-0 px-8 flex flex-col">
              <div
                className={cn(
                  'overflow-auto flex-1 bg-white rounded-lg border border-slate-200',
                  isFetching && !isLoading && 'opacity-70 transition-opacity'
                )}
              >
                <Table style={{ minWidth: tableMinWidth }}>
                  <TableHeader className="sticky top-0 bg-white z-10 border-b border-slate-200">
                    <TableRow className="hover:bg-transparent border-0">
                      {columnsBeforeActions.map((col) => {
                        const hideableColumns = columnsBeforeActions.filter((c) => c.hideable);
                        const isFirstMoveable = col.hideable && hideableColumns[0]?.key === col.key;
                        const isLastMoveable =
                          col.hideable &&
                          hideableColumns[hideableColumns.length - 1]?.key === col.key;

                        return (
                          <TableHead
                            key={col.key}
                            className={cn('overflow-hidden', col.width)}
                            style={col.minWidth ? { minWidth: col.minWidth } : undefined}
                          >
                            {col.hideable ? (
                              <ColumnHeaderMenu
                                isFirstMoveable={isFirstMoveable}
                                isLastMoveable={isLastMoveable}
                                onHide={() => toggleVisibility(col.key)}
                                onMoveLeft={() => moveColumn(col.key, 'left')}
                                onMoveRight={() => moveColumn(col.key, 'right')}
                              >
                                {col.renderHeader(agentType, renderContext)}
                              </ColumnHeaderMenu>
                            ) : (
                              col.renderHeader(agentType, renderContext)
                            )}
                          </TableHead>
                        );
                      })}
                      <TableHead className="overflow-hidden">
                        <AddColumnPicker sections={addableColumns} onAdd={addColumn} />
                      </TableHead>
                      {actionsColumn && (
                        <TableHead className="sticky right-0 bg-white z-20 shadow-[-4px_0_8px_-4px_rgba(0,0,0,0.08)] !p-0 !pr-2">
                          {actionsColumn.renderHeader(agentType, renderContext)}
                        </TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      <TableRow>
                        <TableCell colSpan={visibleColumns.length + 1} className="py-12">
                          <div className="sticky left-0 w-fit mx-auto flex items-center justify-center gap-2 text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span className="text-sm">Surfacing insights...</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : findings.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={visibleColumns.length + 1}
                          className="py-12 text-slate-400"
                        >
                          <div className="sticky left-0 w-fit mx-auto text-center">
                            No findings found for the selected filters.
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : (
                      findings.map((finding) => renderFindingRow(finding))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            {/* Footer with Back, Pagination, and Counts */}
            <footer className="flex-shrink-0 bg-white border-t border-slate-200 px-8 py-3">
              <div className="flex items-center justify-between">
                {/* Left: Back button */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link to={backUrl}>
                      <Button
                        variant="ghost"
                        className="text-muted-foreground hover:text-foreground hover:bg-slate-100"
                      >
                        Back
                      </Button>
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="top">Back to {backLabel}</TooltipContent>
                </Tooltip>

                {/* Center: Pagination */}
                {totalPages > 1 && (
                  <Pagination className="mx-0 w-auto">
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationPrevious
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            if (currentPage > 1) setPage(currentPage - 1);
                          }}
                          className={cn(currentPage === 1 && 'pointer-events-none opacity-50')}
                        />
                      </PaginationItem>
                      {getPageNumbers(currentPage, totalPages).map((p, i) => (
                        <PaginationItem key={i}>
                          {p === 'ellipsis' ? (
                            <PaginationEllipsis />
                          ) : (
                            <PaginationLink
                              href="#"
                              isActive={p === currentPage}
                              onClick={(e) => {
                                e.preventDefault();
                                setPage(p);
                              }}
                            >
                              {p}
                            </PaginationLink>
                          )}
                        </PaginationItem>
                      ))}
                      <PaginationItem>
                        <PaginationNext
                          href="#"
                          onClick={(e) => {
                            e.preventDefault();
                            if (currentPage < totalPages) setPage(currentPage + 1);
                          }}
                          className={cn(
                            currentPage === totalPages && 'pointer-events-none opacity-50'
                          )}
                        />
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                )}

                {/* Right: Counts */}
                <div className="flex items-center gap-2">
                  <span className="text-sm text-slate-500">
                    {totalCount} finding{totalCount !== 1 ? 's' : ''}
                  </span>
                  {effectiveSelectedCount > 0 && (
                    <span className="text-sm text-primary">
                      · {effectiveSelectedCount} selected
                    </span>
                  )}
                </div>
              </div>
            </footer>
          </main>
        </div>
      </div>

      {/* Bulk Email Modal */}
      <BulkEmailModal
        open={emailModalOpen}
        onOpenChange={setEmailModalOpen}
        selectedFindingIds={Array.from(selectedItems)}
        findings={findings.filter((f) => selectedItems.has(f.id))}
        selectAllMode={selectAllMode}
        selectAllFilters={selectAllFilters}
        totalCount={totalCount}
        entityType={
          selectedAgent === 'deal-guardian' || selectedAgent === 'deal-resurrection'
            ? 'deal'
            : 'lead'
        }
      />
    </TooltipProvider>
  );
};

export default Findings;
