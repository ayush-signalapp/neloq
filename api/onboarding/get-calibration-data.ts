import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { toCanonicalCrmOptions } from '../_lib/shared/crm-options.js';
import { debugLog } from '../_lib/logging.js';

// ============================================================================
// Types
// ============================================================================

interface StageOption {
  value: string;
  label: string;
  pipeline_id: string;
  pipeline_label: string;
  is_closed: boolean;
}

interface PipelineOption {
  value: string;
  label: string;
  displayOrder?: number;
}

interface LeadStatusOption {
  value: string;
  label: string;
}

interface CrmAttributeRow {
  attribute_schema_key: string;
  attribute_label: string;
  data_type: string;
  options: any[] | null;
  onboarding_operators: string[] | null;
  resource_type: string;
}

interface OnboardingAttribute {
  key: string;
  label: string;
  data_type: string;
  options: any[] | null;
  onboarding_operators: string[] | null;
}

interface NestedAttribute extends OnboardingAttribute {
  nested_attributes?: OnboardingAttribute[];
}

interface AgentRule {
  status_id?: string;
  stage_id?: string;
  label: string;
  bucket: string;
  conditions: Array<{
    property: string;
    operator: string;
    value: number | boolean;
    unit?: string;
    window_value?: number;
  }>;
}

interface DealGuardianDefaults {
  pipeline_id: string;
  pipeline_label: string;
  active_stages: string[];
  rule_set: AgentRule[];
  default_rule_structure: RuleStructure;
}

// Rule Structure types (matches src/lib/ruleGeneration.ts)
interface RuleCondition {
  type: 'time_in_stage' | 'human_touchpoints' | 'no_future_task';
  operator?: 'gt' | 'gte' | 'lt' | 'lte' | 'eq';
  value?: number;
  unit?: 'days' | 'weeks';
  touchpointOperator?: 'is' | 'gt' | 'lt';
  touchpointCount?: number;
  touchpointType?: 'all_human' | 'calls' | 'emails' | 'meetings';
  sinceTrigger?: 'last_stage_change' | 'created_date';
}

interface RuleStructure {
  atRisk: RuleCondition[];
  stalled: RuleCondition[];
  trackCompetitorMentions: boolean;
  trackOtherKeywords: boolean;
}

// ============================================================================
// Resurrection Agent Types (Phoenix & Ember)
// ============================================================================

interface AttributeFilterRule {
  id: string;
  field: string;
  operator: string;
  value: string;
}

interface ActivityFilterRule {
  id: string;
  activityField: string;
  operator: string;
  count: number;
  timeframe: string;
}

interface ResurrectionRuleSetConfig {
  name: string;
  sectionLogic: 'AND' | 'OR';
  semanticFilters: {
    lossReasons: string[];
    lossReasonKeywords: Record<string, string[]>;
    customLossReasons: { name: string; keywords: string[] }[];
    relationshipQuality: string[];
    relationshipQualityKeywords: Record<string, string[]>;
    dealQuality: string[];
    dealQualityKeywords: Record<string, string[]>;
    leadQuality: string[];
    leadQualityKeywords: Record<string, string[]>;
  };
  attributeFilters: {
    rules: AttributeFilterRule[];
    activityRules: ActivityFilterRule[];
  };
  exclusions: {
    lossReasons: string[];
    personas: string[];
    attributeRules: AttributeFilterRule[];
  };
}

interface PresetRuleSet {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  rules: string[];
  config: ResurrectionRuleSetConfig;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Generate default lead monitor rules for given statuses
 */
function generateDefaultLeadRules(
  activeStatuses: Array<{ id: string; label: string }>
): AgentRule[] {
  const rules: AgentRule[] = [];

  activeStatuses.forEach((status) => {
    // At Risk rule - no activity and no future task
    rules.push({
      status_id: status.id,
      label: status.label,
      bucket: 'At Risk',
      conditions: [
        { property: 'time_in_status', operator: 'gte', value: 7, unit: 'days' },
        { property: 'human_activity_count', operator: 'eq', value: 0, window_value: 7 },
        { property: 'has_future_task', operator: 'eq', value: false },
      ],
    });

    // Stalled rule - has activity but no progress
    rules.push({
      status_id: status.id,
      label: status.label,
      bucket: 'Stalled',
      conditions: [
        { property: 'time_in_status', operator: 'gte', value: 21, unit: 'days' },
        { property: 'human_activity_count', operator: 'gte', value: 4, window_value: 21 },
      ],
    });
  });

  return rules;
}

/**
 * Generate default deal guardian rules for given stages
 */
function generateDefaultDealRules(activeStages: Array<{ id: string; label: string }>): AgentRule[] {
  const rules: AgentRule[] = [];

  activeStages.forEach((stage) => {
    // At Risk rule - no activity and no future task
    rules.push({
      stage_id: stage.id,
      label: stage.label,
      bucket: 'At Risk',
      conditions: [
        { property: 'time_in_stage', operator: 'gte', value: 7, unit: 'days' },
        { property: 'human_activity_count', operator: 'eq', value: 0, window_value: 7 },
        { property: 'has_future_task', operator: 'eq', value: false },
      ],
    });

    // Stalled rule - has activity but no progress
    rules.push({
      stage_id: stage.id,
      label: stage.label,
      bucket: 'Stalled',
      conditions: [
        { property: 'time_in_stage', operator: 'gte', value: 21, unit: 'days' },
        { property: 'human_activity_count', operator: 'gte', value: 4, window_value: 21 },
      ],
    });
  });

  return rules;
}

/**
 * Default rule structure for Lead Monitor agent
 */
const DEFAULT_LEAD_RULE_STRUCTURE: RuleStructure = {
  atRisk: [
    { type: 'time_in_stage', operator: 'gte', value: 7, unit: 'days' },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'is',
      touchpointCount: 0,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
    },
    { type: 'no_future_task' },
  ],
  stalled: [
    { type: 'time_in_stage', operator: 'gte', value: 21, unit: 'days' },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'gt',
      touchpointCount: 4,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
    },
  ],
  trackCompetitorMentions: true,
  trackOtherKeywords: false,
};

/**
 * Default rule structure for Deal Guardian agent
 */
const DEFAULT_DEAL_RULE_STRUCTURE: RuleStructure = {
  atRisk: [
    { type: 'time_in_stage', operator: 'gte', value: 7, unit: 'days' },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'is',
      touchpointCount: 0,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
    },
    { type: 'no_future_task' },
  ],
  stalled: [
    { type: 'time_in_stage', operator: 'gte', value: 21, unit: 'days' },
    {
      type: 'human_touchpoints',
      touchpointOperator: 'gt',
      touchpointCount: 4,
      touchpointType: 'all_human',
      sinceTrigger: 'last_stage_change',
    },
  ],
  trackCompetitorMentions: true,
  trackOtherKeywords: false,
};

// ============================================================================
// Phoenix (Deal Resurrection) Preset Configurations
// ============================================================================

const PHOENIX_PRESET_CONFIGS: Record<string, ResurrectionRuleSetConfig> = {
  'budget-timing-recovery': {
    name: 'Budget/Timing Recovery',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Budget Constraints', 'Timing Issue'],
      lossReasonKeywords: {
        'Budget Constraints': ['too expensive', 'over budget', "can't afford", 'pricing issue'],
        'Timing Issue': ['revisit later', 'next quarter', 'not ready', 'bad timing'],
      },
      customLossReasons: [],
      relationshipQuality: ['Decision Maker Engaged'],
      relationshipQualityKeywords: {
        'Decision Maker Engaged': ['had contact with decision maker', 'executive meeting held'],
      },
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: ['Product Mismatch', 'Went Dark'],
      personas: [],
      attributeRules: [],
    },
  },
  'ghost-activity-alert': {
    name: 'Ghost Activity Alert',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Went Dark'],
      lossReasonKeywords: {
        'Went Dark': ['no response', 'stopped replying', 'unresponsive'],
      },
      customLossReasons: [],
      relationshipQuality: ['Multi-Threaded'],
      relationshipQualityKeywords: {
        'Multi-Threaded': ['multiple stakeholders involved', 'cross-team engagement'],
      },
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [
        {
          id: '1',
          activityField: 'All human touchpoints',
          operator: 'gt',
          count: 0,
          timeframe: 'last_30_days',
        },
      ],
    },
    exclusions: {
      lossReasons: ['Do Not Contact'],
      personas: [],
      attributeRules: [],
    },
  },
  'competitor-winback': {
    name: 'Competitor Win-Back',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Competitor Win'],
      lossReasonKeywords: {
        'Competitor Win': ['went with competitor', 'chose alternative', 'competitor selected'],
      },
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: ['Almost Closed'],
      dealQualityKeywords: {
        'Almost Closed': ['reached late stages before loss', 'contract negotiation phase'],
      },
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: ['Churned Customer'],
      personas: [],
      attributeRules: [],
    },
  },
  'high-intent-recoverable': {
    name: 'High Intent Recoverable',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: [],
      lossReasonKeywords: {},
      customLossReasons: [],
      relationshipQuality: ['Executive Sponsor'],
      relationshipQualityKeywords: {
        'Executive Sponsor': ['C-level engagement', 'VP sponsor identified'],
      },
      dealQuality: ['High Intent Shown', 'Budget Approved'],
      dealQualityKeywords: {
        'High Intent Shown': ['strong buying signals observed', 'expressed urgency'],
        'Budget Approved': ['budget confirmed', 'funding secured'],
      },
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [
        {
          id: '1',
          activityField: 'All human touchpoints',
          operator: 'gt',
          count: 5,
          timeframe: 'since_creation',
        },
      ],
    },
    exclusions: {
      lossReasons: ['Product Mismatch'],
      personas: [],
      attributeRules: [],
    },
  },
  'stalled-deal-revival': {
    name: 'Stalled Deal Revival',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Went Dark'],
      lossReasonKeywords: {
        'Went Dark': ['no response', 'stopped replying', 'unresponsive'],
      },
      customLossReasons: [],
      relationshipQuality: ['Technical Champion'],
      relationshipQualityKeywords: {
        'Technical Champion': ['technical advocate', 'internal champion'],
      },
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: ['Out of Business'],
      personas: [],
      attributeRules: [],
    },
  },
  'feature-gap-closure': {
    name: 'Feature Gap Closure',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Feature Gap'],
      lossReasonKeywords: {
        'Feature Gap': ["doesn't have X", 'need Y feature', 'missing capability'],
      },
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: ['Clear Use Case'],
      dealQualityKeywords: {
        'Clear Use Case': ['defined use case', 'specific requirements documented'],
      },
      leadQuality: [],
      leadQualityKeywords: {},
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: ['Acquired'],
      personas: [],
      attributeRules: [],
    },
  },
};

// Phoenix preset metadata with display strings
const PHOENIX_PRESETS: PresetRuleSet[] = [
  {
    id: 'budget-timing-recovery',
    name: 'Budget/Timing Recovery',
    description: 'Resurface deals lost due to budget or timing constraints',
    enabled: true,
    rules: ['Loss reason: Budget or Timing', 'Decision Maker Engaged'],
    config: PHOENIX_PRESET_CONFIGS['budget-timing-recovery'],
  },
  {
    id: 'ghost-activity-alert',
    name: 'Ghost Activity Alert',
    description: 'Re-engage deals that went dark but show recent activity signals',
    enabled: true,
    rules: ['Lost reason: Went Dark', 'Multi-Threaded relationship', 'Recent activity detected'],
    config: PHOENIX_PRESET_CONFIGS['ghost-activity-alert'],
  },
  {
    id: 'competitor-winback',
    name: 'Competitor Win-Back',
    description: 'Target high-value deals lost to competitors for win-back campaigns',
    enabled: true,
    rules: ['Lost to competitor', 'Almost Closed'],
    config: PHOENIX_PRESET_CONFIGS['competitor-winback'],
  },
  {
    id: 'high-intent-recoverable',
    name: 'High Intent Recoverable',
    description: 'Recover deals with strong buying signals and executive engagement',
    enabled: true,
    rules: ['High Intent Shown', 'Budget Approved', 'Executive Sponsor', 'Activities > 5'],
    config: PHOENIX_PRESET_CONFIGS['high-intent-recoverable'],
  },
  {
    id: 'stalled-deal-revival',
    name: 'Stalled Deal Revival',
    description: 'Revive deals that stalled with internal champions',
    enabled: false,
    rules: ['Went Dark', 'Technical Champion identified', 'Exclude: Out of Business'],
    config: PHOENIX_PRESET_CONFIGS['stalled-deal-revival'],
  },
  {
    id: 'feature-gap-closure',
    name: 'Feature Gap Closure',
    description: 'Re-engage deals lost due to missing features that may now exist',
    enabled: false,
    rules: ['Lost reason: Feature Gap', 'Clear Use Case documented', 'Exclude: Acquired'],
    config: PHOENIX_PRESET_CONFIGS['feature-gap-closure'],
  },
];

// ============================================================================
// Ember (Lead Resurrection) Preset Configurations
// ============================================================================

const EMBER_PRESET_CONFIGS: Record<string, ResurrectionRuleSetConfig> = {
  'timing-reset': {
    name: 'Timing Reset',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Timing Issue', 'Budget Constraints'],
      lossReasonKeywords: {
        'Timing Issue': [
          'revisit later',
          'next quarter',
          'not ready',
          'bad timing',
          'maybe next year',
        ],
        'Budget Constraints': [
          'too expensive',
          'over budget',
          "can't afford",
          'no budget',
          'cost prohibitive',
        ],
      },
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: ['Budget Indicated'],
      leadQualityKeywords: {
        'Budget Indicated': [
          'have budget',
          'allocated funds',
          'approved spend',
          'money set aside',
          'funded project',
        ],
      },
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: [],
      personas: ['Student/Researcher'],
      attributeRules: [],
    },
  },
  'ghost-activity-alert': {
    name: 'Ghost Activity Alert',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['No Response'],
      lossReasonKeywords: {
        'No Response': [
          'no response',
          'stopped replying',
          'ghosted',
          'unresponsive',
          'went silent',
        ],
      },
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: ['High Engagement'],
      leadQualityKeywords: {
        'High Engagement': [
          'multiple visits',
          'downloaded content',
          'attended webinar',
          'requested demo',
          'active on site',
        ],
      },
    },
    attributeFilters: {
      rules: [],
      activityRules: [
        {
          id: '1',
          activityField: 'All human touchpoints',
          operator: 'gt',
          count: 0,
          timeframe: 'last_30_days',
        },
      ],
    },
    exclusions: {
      lossReasons: [],
      personas: ['Competitor'],
      attributeRules: [],
    },
  },
  'underworked-opportunities': {
    name: 'Under-worked Opportunities',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: [],
      lossReasonKeywords: {},
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: ['Decision Maker'],
      leadQualityKeywords: {
        'Decision Maker': [
          'I make the decision',
          'budget owner',
          'final say',
          'authorized to purchase',
          'signing authority',
        ],
      },
    },
    attributeFilters: {
      rules: [],
      activityRules: [
        {
          id: '1',
          activityField: 'All human touchpoints',
          operator: 'lt',
          count: 3,
          timeframe: 'since_creation',
        },
      ],
    },
    exclusions: {
      lossReasons: [],
      personas: ['Student/Researcher'],
      attributeRules: [],
    },
  },
  'pricing-contract-resolution': {
    name: 'Pricing/Contract Resolution',
    sectionLogic: 'AND',
    semanticFilters: {
      lossReasons: ['Pricing Concerns'],
      lossReasonKeywords: {
        'Pricing Concerns': [
          'too expensive',
          'outside our range',
          'pricing issue',
          'need discount',
          'not in budget',
        ],
      },
      customLossReasons: [],
      relationshipQuality: [],
      relationshipQualityKeywords: {},
      dealQuality: [],
      dealQualityKeywords: {},
      leadQuality: ['Budget Indicated', 'Active Evaluation'],
      leadQualityKeywords: {
        'Budget Indicated': [
          'have budget',
          'allocated funds',
          'approved spend',
          'money set aside',
          'funded project',
        ],
        'Active Evaluation': [
          'evaluating vendors',
          'in buying cycle',
          'shortlist',
          'RFP process',
          'comparing solutions',
        ],
      },
    },
    attributeFilters: {
      rules: [],
      activityRules: [],
    },
    exclusions: {
      lossReasons: [],
      personas: ['Personal Use', 'Consultant'],
      attributeRules: [],
    },
  },
};

// Ember preset metadata with display strings
const EMBER_PRESETS: PresetRuleSet[] = [
  {
    id: 'timing-reset',
    name: 'Timing Reset',
    description: 'Resurface leads where timing or budget was the primary blocker',
    enabled: true,
    rules: ['Loss reason: Timing or Budget', 'Budget Indicated', 'Exclude: Student/Researcher'],
    config: EMBER_PRESET_CONFIGS['timing-reset'],
  },
  {
    id: 'ghost-activity-alert',
    name: 'Ghost Activity Alert',
    description: 'Re-engage leads that went silent but show recent engagement signals',
    enabled: true,
    rules: ['No Response', 'High Engagement history', 'Recent activity detected'],
    config: EMBER_PRESET_CONFIGS['ghost-activity-alert'],
  },
  {
    id: 'underworked-opportunities',
    name: 'Under-worked Opportunities',
    description: 'Surface decision makers who received insufficient outreach',
    enabled: true,
    rules: ['Decision Maker identified', 'Total activities < 3', 'Exclude: Student/Researcher'],
    config: EMBER_PRESET_CONFIGS['underworked-opportunities'],
  },
  {
    id: 'pricing-contract-resolution',
    name: 'Pricing/Contract Resolution',
    description: 'Re-engage leads with pricing concerns who showed budget signals',
    enabled: false,
    rules: ['Pricing Concerns', 'Budget Indicated', 'Active Evaluation', 'Exclude: Personal Use'],
    config: EMBER_PRESET_CONFIGS['pricing-contract-resolution'],
  },
];

/**
 * Filter active lead statuses (exclude closed/unqualified/bad/not connected)
 */
function filterActiveLeadStatuses(
  options: LeadStatusOption[]
): Array<{ id: string; label: string }> {
  return options
    .filter((option) => {
      const label = option.label.toLowerCase();
      const isInactive =
        label.includes('unqualified') ||
        label.includes('closed') ||
        label.includes('bad') ||
        label.includes('not connected');
      return !isInactive;
    })
    .map((option) => ({
      id: option.value,
      label: option.label,
    }));
}

// ============================================================================
// Handler
// ============================================================================

async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspace_id = auth.workspaceId;
    const supabase = createRlsClient(auth.authToken);

    // Fetch all required data in parallel
    const [
      pipelineAttrResult,
      stageAttrResult,
      leadStatusAttrResult,
      teamsResult,
      activityTypesResult,
      onboardingSelectionsResult,
      contactAttributesResult,
      dealAttributesResult,
    ] = await Promise.all([
      // Pipeline options from crm_attributes
      supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspace_id)
        .eq('attribute_schema_key', 'pipeline')
        .eq('resource_type', 'deal')
        .single(),

      // Stage options from crm_attributes
      supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspace_id)
        .eq('attribute_schema_key', 'dealstage')
        .eq('resource_type', 'deal')
        .single(),

      // Lead status options from crm_attributes
      supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspace_id)
        .eq('attribute_schema_key', 'hs_lead_status')
        .eq('resource_type', 'contact')
        .single(),

      // Teams from teams table
      supabase.from('teams').select('id, name').eq('workspace_id', workspace_id),

      // Activity types from activity_types table
      supabase
        .from('activity_types')
        .select('activity_schema_key, label, is_human')
        .eq('workspace_id', workspace_id),

      // Onboarding selections for team scope
      supabase
        .from('workspace_settings')
        .select('onboarding_selections')
        .eq('workspace_id', workspace_id)
        .single(),

      // All onboarding-visible contact attributes
      supabase
        .from('crm_attributes')
        .select(
          'attribute_schema_key, attribute_label, data_type, options, onboarding_operators, resource_type'
        )
        .eq('workspace_id', workspace_id)
        .eq('resource_type', 'contact')
        .eq('is_onboarding_visible', true),

      // All onboarding-visible deal attributes
      supabase
        .from('crm_attributes')
        .select(
          'attribute_schema_key, attribute_label, data_type, options, onboarding_operators, resource_type'
        )
        .eq('workspace_id', workspace_id)
        .eq('resource_type', 'deal')
        .eq('is_onboarding_visible', true),
    ]);

    // Parse pipeline options
    const pipelineOptions: PipelineOption[] = toCanonicalCrmOptions(
      pipelineAttrResult.data?.options
    ) as PipelineOption[];

    // Parse stage options
    const stageOptions: StageOption[] = toCanonicalCrmOptions(
      stageAttrResult.data?.options
    ) as unknown as StageOption[];

    // Parse lead status options and filter active ones
    const leadStatusOptions: LeadStatusOption[] = toCanonicalCrmOptions(
      leadStatusAttrResult.data?.options
    ) as LeadStatusOption[];
    const activeLeadStatuses = filterActiveLeadStatuses(leadStatusOptions);

    // Build pipelines with their stages
    const pipelines = pipelineOptions
      .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))
      .map((pipeline) => {
        const pipelineStages = stageOptions
          .filter((stage) => stage.pipeline_id === pipeline.value)
          .map((stage) => ({
            id: stage.value,
            label: stage.label,
            is_closed: stage.is_closed,
          }));

        return {
          id: pipeline.value,
          name: pipeline.label,
          stages: pipelineStages,
        };
      });

    // Build lead statuses for display
    const leadStatuses = leadStatusOptions.map((status) => ({
      id: status.value,
      label: status.label,
    }));

    // Parse teams
    const teamsData = teamsResult.data as unknown as { id: string; name: string }[] | null;
    const teams = (teamsData || []).map((team) => ({
      id: team.id,
      name: team.name,
    }));

    // Parse team scope from onboarding_selections
    const selections = (onboardingSelectionsResult.data?.onboarding_selections as any) || {};
    const teamScope = {
      mode: selections.team_scope || 'all',
      included_ids: selections.selected_team_ids || [],
    };

    // Parse activity types
    const activityTypes = (activityTypesResult.data || []).map((activity) => ({
      type: activity.activity_schema_key,
      label: activity.label,
      is_human: activity.is_human,
    }));

    // Build lead attributes from onboarding-visible contact attributes
    const contactAttrs = (contactAttributesResult.data || []) as CrmAttributeRow[];
    const leadAttributes: OnboardingAttribute[] = contactAttrs.map((attr) => ({
      key: attr.attribute_schema_key,
      label: attr.attribute_label,
      data_type: attr.data_type,
      options: toCanonicalCrmOptions(attr.options),
      onboarding_operators: attr.onboarding_operators,
    }));

    // Build deal attributes from onboarding-visible deal attributes
    const dealAttrs = (dealAttributesResult.data || []) as CrmAttributeRow[];
    const dealAttributes: NestedAttribute[] = dealAttrs.map((attr) => ({
      key: attr.attribute_schema_key,
      label: attr.attribute_label,
      data_type: attr.data_type,
      options: toCanonicalCrmOptions(attr.options),
      onboarding_operators: attr.onboarding_operators,
    }));

    // Add nested "Associated Contacts" attribute with all contact attributes
    dealAttributes.push({
      key: 'associated_contacts',
      label: 'Associated Contacts',
      data_type: 'nested',
      options: null,
      onboarding_operators: null,
      nested_attributes: leadAttributes,
    });

    // Build default rules with rule structures
    const defaultRules = {
      lead_monitor: {
        active_statuses: activeLeadStatuses.map((s) => s.id),
        rule_set: generateDefaultLeadRules(activeLeadStatuses),
        default_rule_structure: DEFAULT_LEAD_RULE_STRUCTURE,
      },
      deal_guardians: pipelines.map((pipeline) => {
        // Filter to only non-closed stages
        const activeStages = pipeline.stages
          .filter((stage) => !stage.is_closed)
          .map((stage) => ({ id: stage.id, label: stage.label }));

        return {
          pipeline_id: pipeline.id,
          pipeline_label: pipeline.name,
          active_stages: activeStages.map((s) => s.id),
          rule_set: generateDefaultDealRules(activeStages),
          default_rule_structure: DEFAULT_DEAL_RULE_STRUCTURE,
        } as DealGuardianDefaults;
      }),
      // Phoenix (Deal Resurrection) presets
      deal_resurrection: {
        presets: PHOENIX_PRESETS,
      },
      // Ember (Lead Resurrection) presets
      lead_resurrection: {
        presets: EMBER_PRESETS,
      },
    };

    debugLog('[get-calibration-data] Success', {
      pipelinesCount: pipelines.length,
      leadStatusesCount: leadStatuses.length,
      teamsCount: teams.length,
      activityTypesCount: activityTypes.length,
      dealGuardiansCount: defaultRules.deal_guardians?.length || 0,
    });

    return res.status(200).json({
      success: true,
      pipelines,
      lead_statuses: leadStatuses,
      lead_attributes: leadAttributes,
      deal_attributes: dealAttributes,
      teams,
      team_scope: teamScope,
      activity_types: activityTypes,
      default_rules: defaultRules,
    });
  } catch (error) {
    console.error('[get-calibration-data] Error:', error);

    return res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error occurred',
    });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
