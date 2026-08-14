/**
 * Agent Metadata Constants
 *
 * Defines the identities, names, avatars, and metadata for all agents
 * in the Revenue Matrix platform.
 */

export type AgentId = 'deal-guardian' | 'lead-monitor' | 'deal-resurrection' | 'lead-resurrection';

export interface AgentMetadata {
  id: AgentId;
  name: string;
  subtitle: string;
  mission: string;
  avatarPath: string;
  color: 'blue' | 'green' | 'orange' | 'purple';
  isManual?: boolean;
}

/**
 * Agent metadata with human-sounding names.
 *
 * Names chosen:
 * - Atlas: Strong, reliable guardian (Deal Guardian)
 * - Iris: Watchful observer (Lead Monitor)
 * - Phoenix: Rebirth/resurrection (Deal Resurrection)
 * - Ember: From ashes, warmth (Lead Resurrection)
 */
export const AGENT_METADATA: Record<AgentId, AgentMetadata> = {
  'deal-guardian': {
    id: 'deal-guardian',
    name: 'Atlas',
    subtitle: 'Active Deal Guardian',
    mission: 'Watches over your active deals and alerts you when something needs attention',
    avatarPath: '/agents/atlas.svg',
    color: 'blue',
  },
  'lead-monitor': {
    id: 'lead-monitor',
    name: 'Iris',
    subtitle: 'Active Lead Monitor',
    mission: 'Keeps watch on your leads and catches the ones going cold',
    avatarPath: '/agents/iris.svg',
    color: 'green',
  },
  'deal-resurrection': {
    id: 'deal-resurrection',
    name: 'Phoenix',
    subtitle: 'Deal Resurrection',
    mission: 'Mines your closed deals for second-chance opportunities',
    avatarPath: '/agents/phoenix.svg',
    color: 'orange',
    isManual: true,
  },
  'lead-resurrection': {
    id: 'lead-resurrection',
    name: 'Ember',
    subtitle: 'Lead Resurrection',
    mission: 'Resurfaces cold leads that may be ready to engage',
    avatarPath: '/agents/ember.svg',
    color: 'purple',
    isManual: true,
  },
};

/**
 * Get agent metadata by ID
 */
export const getAgentMetadata = (id: AgentId): AgentMetadata => {
  return AGENT_METADATA[id];
};

/**
 * Get all active (non-manual) agents
 */
export const getActiveAgents = (): AgentMetadata[] => {
  return Object.values(AGENT_METADATA).filter((agent) => !agent.isManual);
};

/**
 * Get all manual (resurrection) agents
 */
export const getManualAgents = (): AgentMetadata[] => {
  return Object.values(AGENT_METADATA).filter((agent) => agent.isManual);
};

/**
 * Agent avatar colors for styling
 */
export const AGENT_COLORS: Record<
  AgentMetadata['color'],
  { bg: string; text: string; border: string }
> = {
  blue: {
    bg: 'bg-blue-50',
    text: 'text-blue-600',
    border: 'border-blue-200',
  },
  green: {
    bg: 'bg-emerald-50',
    text: 'text-emerald-600',
    border: 'border-emerald-200',
  },
  orange: {
    bg: 'bg-orange-50',
    text: 'text-orange-600',
    border: 'border-orange-200',
  },
  purple: {
    bg: 'bg-purple-50',
    text: 'text-purple-600',
    border: 'border-purple-200',
  },
};
