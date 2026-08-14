/**
 * Shared constants for quick filters used by both Findings.tsx and QuickFiltersPopover.tsx
 */

import type { AgentId } from '@/lib/agents';

import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import emberAvatar from '@/assets/agents/ember.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';

export interface TeamOption {
  id: string;
  name: string;
}

export interface PipelineOption {
  id: string;
  name: string;
}

export const AGENT_AVATARS: Record<AgentId, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
  'deal-resurrection': emberAvatar,
  'lead-resurrection': phoenixAvatar,
};

// Signal types for filter
export const SIGNAL_OPTIONS = [
  'At Risk',
  'Stalled',
  'Potential Opportunities',
  'Reviewed (Not Flagged)',
] as const;
export type SignalOption = (typeof SIGNAL_OPTIONS)[number];

// Map URL params to display names and vice versa
export const SIGNAL_URL_MAP: Record<string, SignalOption> = {
  'at-risk': 'At Risk',
  stalled: 'Stalled',
  opportunities: 'Potential Opportunities',
  'not-flagged': 'Reviewed (Not Flagged)',
};

export const SIGNAL_TO_URL: Record<SignalOption, string> = {
  'At Risk': 'at-risk',
  Stalled: 'stalled',
  'Potential Opportunities': 'opportunities',
  'Reviewed (Not Flagged)': 'not-flagged',
};

// Map filter option to API signal value
export const SIGNAL_TO_DATA: Record<SignalOption, string> = {
  'At Risk': 'at_risk',
  Stalled: 'stalled',
  'Potential Opportunities': 'resurface,opportunity',
  'Reviewed (Not Flagged)': 'not_flagged',
};

// Outcome types for filter
export const OUTCOME_OPTIONS = [
  'Pending',
  'No Change',
  'Engaged',
  'Progressed',
  'Won',
  'Reopened',
  'Dismissed',
] as const;
export type OutcomeOption = (typeof OUTCOME_OPTIONS)[number];

export const OUTCOME_URL_MAP: Record<string, OutcomeOption> = {
  still_flagged: 'Pending',
  no_activity: 'No Change',
  engaged: 'Engaged',
  progressed: 'Progressed',
  won: 'Won',
  reopened: 'Reopened',
  dismissed: 'Dismissed',
};

export const OUTCOME_TO_DATA: Record<OutcomeOption, string> = {
  Pending: 'still_flagged',
  'No Change': 'no_activity',
  Engaged: 'engaged',
  Progressed: 'progressed',
  Won: 'won',
  Reopened: 'reopened',
  Dismissed: 'dismissed',
};

export const ALL_TEAMS_LABEL = 'All Teams';
export const ALL_PIPELINES_LABEL = 'All Pipelines';
export const ALL_OUTCOMES_LABEL = 'All Outcomes';
