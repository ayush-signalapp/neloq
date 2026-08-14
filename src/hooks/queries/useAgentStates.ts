import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/queryKeys';
import { apiGet } from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import type { AgentId } from '@/lib/agents';
import type { AgentState } from '@/lib/findings';

// ============================================================================
// Helpers (moved from Index.tsx)
// ============================================================================

export function hasActiveResurrectionRun(states: Record<AgentId, AgentState>): boolean {
  const phoenixState = states['deal-resurrection']?.runState;
  const emberState = states['lead-resurrection']?.runState;
  return (
    phoenixState === 'pending' ||
    phoenixState === 'running' ||
    emberState === 'pending' ||
    emberState === 'running'
  );
}

/**
 * Check if this is the first run — agents haven't completed their initial analysis yet.
 *
 * Welcome screen stays visible until:
 * 1. The data sync has completed (initialSyncCompleted)
 * 2. Every active monitoring agent (Atlas/Iris) that HAS a config has completed at least one run
 *
 * If an agent has no config (e.g. Atlas when there are 0 pipelines),
 * it's excluded from the check so the welcome screen isn't stuck forever.
 */
export function isFirstRunState(
  states: Record<AgentId, AgentState>,
  initialSyncCompleted?: boolean
): boolean {
  // Once the initial onboarding sync has completed, never show the welcome
  // screen again. Post-onboarding, agents show as "Paused" or "Live" on the
  // normal Inbox — the welcome state is strictly an onboarding concept.
  if (initialSyncCompleted) {
    return false;
  }

  // Before initial sync completes: show welcome if both agents haven't run yet
  const atlas = states['deal-guardian'];
  const iris = states['lead-monitor'];
  return atlas?.lastRun === 'Never run' && iris?.lastRun === 'Never run';
}

// Default agent states for initial/loading state
export const DEFAULT_AGENT_STATES: Record<AgentId, AgentState> = {
  'deal-guardian': {
    agentId: 'deal-guardian',
    status: 'LIVE',
    runState: 'idle',
    lastRun: 'Loading...',
    metrics: { totalFindings: 0, atRiskCount: 0, stalledCount: 0, totalValue: 0, currency: 'INR' },
    topInsight: { text: 'Loading agent data...', priority: 'low' },
    latestFindings: [],
  },
  'lead-monitor': {
    agentId: 'lead-monitor',
    status: 'LIVE',
    runState: 'idle',
    lastRun: 'Loading...',
    metrics: { totalFindings: 0, atRiskCount: 0, stalledCount: 0, totalValue: 0, currency: 'INR' },
    topInsight: { text: 'Loading agent data...', priority: 'low' },
    latestFindings: [],
  },
  'deal-resurrection': {
    agentId: 'deal-resurrection',
    status: 'Manual',
    runState: 'idle',
    lastRun: 'Loading...',
    metrics: { totalFindings: 0, atRiskCount: 0, stalledCount: 0, totalValue: 0, currency: 'INR' },
    topInsight: { text: 'Loading agent data...', priority: 'low' },
    latestFindings: [],
  },
  'lead-resurrection': {
    agentId: 'lead-resurrection',
    status: 'Manual',
    runState: 'idle',
    lastRun: 'Loading...',
    metrics: { totalFindings: 0, atRiskCount: 0, stalledCount: 0, totalValue: 0, currency: 'INR' },
    topInsight: { text: 'Loading agent data...', priority: 'low' },
    latestFindings: [],
  },
};

// ============================================================================
// API response type
// ============================================================================

interface AgentStatesResponse {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agents: Record<string, any>;
  initialSyncCompleted?: boolean;
}

interface TransformedAgentStates {
  states: Record<AgentId, AgentState>;
  initialSyncCompleted: boolean;
}

function transformResponse(response: AgentStatesResponse): TransformedAgentStates {
  const states: Record<AgentId, AgentState> = {} as Record<AgentId, AgentState>;

  for (const [agentId, data] of Object.entries(response.agents)) {
    states[agentId as AgentId] = {
      agentId: agentId as AgentId,
      hasConfig: data.hasConfig ?? false,
      status: data.status,
      runState: data.runState || 'idle',
      lastRun: data.lastRun,
      metrics: {
        totalFindings: data.metrics.totalFindings,
        atRiskCount: data.metrics.atRiskCount,
        stalledCount: data.metrics.stalledCount,
        totalValue: data.metrics.totalValue,
        currency: data.metrics.currency,
      },
      topInsight: {
        text: data.topInsight.text,
        priority: data.topInsight.priority,
      },
      latestFindings: [],
    };
  }

  return {
    states,
    initialSyncCompleted: response.initialSyncCompleted ?? false,
  };
}

// ============================================================================
// Hook
// ============================================================================

const AGENT_STATE_POLL_MS = 4000;

export function useAgentStates() {
  const { session } = useAuth();

  const { data, isPending, isFetching } = useQuery({
    queryKey: queryKeys.agentStates,
    queryFn: async () => {
      const response = await apiGet<AgentStatesResponse>('/api/inbox/agent-states');
      return transformResponse(response);
    },
    staleTime: 30_000,
    enabled: !!session,
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d) return AGENT_STATE_POLL_MS; // poll while loading initial data
      if (isFirstRunState(d.states, d.initialSyncCompleted)) return AGENT_STATE_POLL_MS;
      if (hasActiveResurrectionRun(d.states)) return AGENT_STATE_POLL_MS;
      return false;
    },
  });

  return {
    agentStates: data?.states ?? DEFAULT_AGENT_STATES,
    initialSyncCompleted: data?.initialSyncCompleted ?? false,
    isLoading: isPending,
    isFetching,
  };
}
