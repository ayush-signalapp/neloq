/**
 * Registry of all Neloq Inngest functions with friendly aliases.
 *
 * Function IDs in Inngest are composite: "<app-id>-<function-id>"
 * The app ID is "neloq-app", so all function IDs are prefixed with "neloq-app-".
 */

export type FunctionCategory =
  | 'agents'
  | 'sync'
  | 'dispatch'
  | 'outcome'
  | 'notification'
  | 'metadata';

export type NeloqFunction = {
  /** Short alias used in CLI commands */
  alias: string;
  /** Full Inngest function ID (without app prefix — Inngest API usually uses just the function id) */
  functionId: string;
  /** Event name or cron schedule that triggers this function */
  trigger: string;
  /** Human-readable description */
  description: string;
  /** Category for grouping in output */
  category: FunctionCategory;
  /** The event name to send when triggering via CLI (if applicable) */
  triggerEvent?: string;
  /** Required event data fields beyond workspaceId */
  requiredData?: string[];
};

export const NELOQ_FUNCTIONS: NeloqFunction[] = [
  // ─── Iris Agent (Lead Monitor) ─────────────────────────────────────────
  {
    alias: 'iris-daily',
    functionId: 'iris-daily-sync',
    trigger: 'iris/daily-analysis',
    description: 'Iris daily lead analysis (fan-out orchestrator)',
    category: 'agents',
    triggerEvent: 'iris/daily-analysis',
    requiredData: ['agentConfigurationId'],
  },
  {
    alias: 'iris-initial',
    functionId: 'iris-initial-sync',
    trigger: 'iris/initial-sync',
    description: 'Iris initial lead analysis (first run)',
    category: 'agents',
    triggerEvent: 'iris/initial-sync',
    requiredData: ['agentConfigurationId'],
  },
  {
    alias: 'iris-analyze',
    functionId: 'iris-analyze-lead',
    trigger: 'iris/analyze-lead',
    description: 'Iris per-lead worker (fan-out target)',
    category: 'agents',
  },

  // ─── Atlas Agent (Deal Guardian) ────────────────────────────────────────
  {
    alias: 'atlas-daily',
    functionId: 'atlas-daily-sync',
    trigger: 'atlas/daily-analysis',
    description: 'Atlas daily deal analysis (fan-out orchestrator)',
    category: 'agents',
    triggerEvent: 'atlas/daily-analysis',
    requiredData: ['agentConfigurationId'],
  },
  {
    alias: 'atlas-initial',
    functionId: 'atlas-initial-sync',
    trigger: 'atlas/initial-sync',
    description: 'Atlas initial deal analysis (first run)',
    category: 'agents',
    triggerEvent: 'atlas/initial-sync',
    requiredData: ['agentConfigurationId'],
  },
  {
    alias: 'atlas-analyze',
    functionId: 'atlas-analyze-deal',
    trigger: 'atlas/analyze-deal',
    description: 'Atlas per-deal worker (fan-out target)',
    category: 'agents',
  },
  {
    alias: 'atlas-iris-trigger',
    functionId: 'atlas-trigger-on-iris-complete',
    trigger: 'iris/initial-sync-complete, iris/daily-sync-complete',
    description: 'Triggers Atlas when Iris completes',
    category: 'agents',
  },

  // ─── Resurrection Agents (Phoenix/Ember) ─────────────────────────────
  {
    alias: 'resurrection',
    functionId: 'resurrection-orchestrator',
    trigger: 'resurrection/run-requested',
    description: 'Resurrection orchestrator (cohort → filter → chunks)',
    category: 'agents',
    triggerEvent: 'resurrection/run-requested',
    requiredData: ['agentType', 'agentConfigId'],
  },
  {
    alias: 'phoenix-chunk',
    functionId: 'phoenix-chunk-processor',
    trigger: 'phoenix/chunk-process',
    description: 'Phoenix deal resurrection chunk worker',
    category: 'agents',
  },
  {
    alias: 'ember-chunk',
    functionId: 'ember-chunk-processor',
    trigger: 'ember/chunk-process',
    description: 'Ember lead resurrection chunk worker',
    category: 'agents',
  },
  {
    alias: 'resurrection-notify',
    functionId: 'resurrection-run-notifier',
    trigger: 'resurrection/run-completed, resurrection/run-failed',
    description: 'Resurrection run email notifier',
    category: 'notification',
  },

  // ─── Initial Sync ──────────────────────────────────────────────────────
  {
    alias: 'initial-sync',
    functionId: 'crm-hubspot-initial-sync-orchestrator',
    trigger: 'crm/hubspot/initial-sync-start',
    description: 'Initial CRM sync orchestrator (multi-phase)',
    category: 'sync',
    triggerEvent: 'crm/initial-sync-start',
  },
  {
    alias: 'fetch-leads',
    functionId: 'crm-hubspot-initial-sync-fetch-leads',
    trigger: 'crm/hubspot/initial-sync/fetch-leads',
    description: 'Fetch leads from HubSpot',
    category: 'sync',
  },
  {
    alias: 'fetch-deals',
    functionId: 'crm-hubspot-initial-sync-fetch-deals',
    trigger: 'crm/hubspot/initial-sync/fetch-deals',
    description: 'Fetch deals from HubSpot',
    category: 'sync',
  },
  {
    alias: 'fetch-activities',
    functionId: 'crm-hubspot-initial-sync-fetch-activities-orchestrator',
    trigger: 'crm/hubspot/initial-sync/fetch-activities',
    description: 'Fetch activities orchestrator',
    category: 'sync',
    triggerEvent: 'crm/hubspot/initial-sync/fetch-activities',
    requiredData: ['jobId', 'invocationToken'],
  },

  // ─── Nightly Sync ──────────────────────────────────────────────────────
  {
    alias: 'nightly-sync',
    functionId: 'crm-nightly-sync-orchestrator',
    trigger: 'cron: 0 * * * *',
    description: 'Nightly CRM sync cron (hourly check)',
    category: 'sync',
    triggerEvent: 'crm/nightly-sync-start',
  },
  {
    alias: 'nightly-hubspot',
    functionId: 'hubspot-nightly-sync-orchestrator',
    trigger: 'crm/hubspot/nightly-sync-start',
    description: 'HubSpot nightly sync worker',
    category: 'sync',
  },

  // ─── Dispatch Layer ────────────────────────────────────────────────────
  {
    alias: 'dispatch-fetch-metadata',
    functionId: 'crm-fetch-metadata-dispatch',
    trigger: 'crm/fetch-metadata',
    description: 'CRM dispatch → fetch metadata',
    category: 'dispatch',
    triggerEvent: 'crm/fetch-metadata',
  },
  {
    alias: 'dispatch-calculate-counts',
    functionId: 'crm-calculate-counts-dispatch',
    trigger: 'crm/calculate-counts',
    description: 'CRM dispatch → calculate counts',
    category: 'dispatch',
    triggerEvent: 'crm/calculate-counts',
  },
  {
    alias: 'dispatch-save-rules',
    functionId: 'crm-save-agent-rules-dispatch',
    trigger: 'crm/save-agent-rules',
    description: 'CRM dispatch → save agent rules',
    category: 'dispatch',
    triggerEvent: 'crm/save-agent-rules',
  },

  // ─── Outcome Tracking ──────────────────────────────────────────────────
  {
    alias: 'outcome-refresh',
    functionId: 'outcome-data-refresh',
    trigger: 'hubspot/outcome-data-refresh-requested',
    description: 'Refresh HubSpot data before outcome detection',
    category: 'outcome',
    triggerEvent: 'crm/outcome-data-refresh',
  },
  {
    alias: 'outcome-tracker',
    functionId: 'outcome-tracker',
    trigger: 'outcome/track-requested',
    description: 'Detect deal/lead outcomes from CRM changes',
    category: 'outcome',
    triggerEvent: 'outcome/track-requested',
  },

  // ─── Cohort Snapshots ──────────────────────────────────────────────────
  {
    alias: 'cohort-snapshot',
    functionId: 'hubspot-cohort-generate-snapshot',
    trigger: 'hubspot/cohort-generate-snapshot',
    description: 'Generate cohort snapshot for workspace',
    category: 'outcome',
    triggerEvent: 'crm/cohort-generate-snapshot',
  },
  {
    alias: 'cohort-refresh',
    functionId: 'hubspot-cohort-monthly-refresh',
    trigger: 'hubspot/cohort-monthly-refresh',
    description: 'Monthly cohort refresh',
    category: 'outcome',
    triggerEvent: 'crm/cohort-monthly-refresh',
  },

  // ─── Metadata & Agent Rules ────────────────────────────────────────────
  {
    alias: 'fetch-metadata',
    functionId: 'hubspot-fetch-metadata',
    trigger: 'hubspot/fetch-metadata',
    description: 'Fetch HubSpot pipeline/property metadata',
    category: 'metadata',
  },
  {
    alias: 'calculate-counts',
    functionId: 'hubspot-calculate-counts',
    trigger: 'hubspot/calculate-counts',
    description: 'Calculate lead/deal counts in scope',
    category: 'metadata',
  },
  {
    alias: 'save-agent-rules',
    functionId: 'hubspot-save-agent-rules',
    trigger: 'hubspot/save-agent-rules',
    description: 'Persist agent configuration rules',
    category: 'metadata',
  },

  // ─── Notifications ─────────────────────────────────────────────────────
  {
    alias: 'daily-briefing',
    functionId: 'send-daily-briefing',
    trigger: 'cron: 0 * * * *',
    description: 'Daily email briefing (hourly cron)',
    category: 'notification',
    triggerEvent: 'daily-briefing/send',
  },
  {
    alias: 'onboarding-notify',
    functionId: 'onboarding-complete-notifier',
    trigger: 'iris/initial-sync-complete, atlas/initial-sync-complete',
    description: 'Onboarding completion email notifier',
    category: 'notification',
  },
];

/**
 * Resolve a function alias or partial match to a full function entry.
 */
export function resolveFunction(aliasOrId: string): NeloqFunction | undefined {
  // Exact alias match
  const exact = NELOQ_FUNCTIONS.find((f) => f.alias === aliasOrId);
  if (exact) return exact;

  // Exact function ID match
  const byId = NELOQ_FUNCTIONS.find((f) => f.functionId === aliasOrId);
  if (byId) return byId;

  // Partial match on alias or functionId
  const partial = NELOQ_FUNCTIONS.find(
    (f) => f.alias.includes(aliasOrId) || f.functionId.includes(aliasOrId)
  );
  return partial;
}

/**
 * Get all triggerable functions (ones with a triggerEvent defined).
 */
export function getTriggerableFunctions(): NeloqFunction[] {
  return NELOQ_FUNCTIONS.filter((f) => f.triggerEvent);
}
