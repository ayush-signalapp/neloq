import { useState, useEffect, useMemo, useCallback } from 'react';
import { Loader2, Settings2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';

import { useQueryClient } from '@tanstack/react-query';
import { fetchWithAuth } from '@/lib/api';
import { useSettingsAgentsData } from '@/hooks/queries/useSettings';
import { queryKeys } from '@/lib/queryKeys';
import { AGENT_METADATA, AGENT_COLORS, type AgentId } from '@/lib/agents';
import { toCanonicalCrmOptions } from '@/lib/crm-options';
import { AgentAdjustModal } from '@/components/onboarding/AgentAdjustModal';
import {
  ResurrectionAdjustModal,
  type PresetRuleSet,
  type CustomRuleSet,
} from '@/components/onboarding/ResurrectionAdjustModal';
import {
  ResurrectionRuleBuilderModal,
  type ResurrectionRuleSetConfig,
  getDefaultConfig,
} from '@/components/onboarding/ResurrectionRuleBuilderModal';
import { IrisRulesModal } from '@/components/IrisRulesModal';
import { AtlasRulesModal } from '@/components/AtlasRulesModal';
import type { SignalConfig } from '@/components/natural-language-builder/EnhancedMagicMultiSelect';
import type { SentenceRuleData } from '@/components/natural-language-builder/types';
import {
  DEFAULT_LEAD_RULE_STRUCTURE,
  DEFAULT_DEAL_RULE_STRUCTURE,
  type RuleStructure,
  type PipelineRuleSet,
  type RuleCondition,
  buildSignalsFromList,
  generateUIRulesFromStructure,
  generateDealUIRulesFromStructure,
} from '@/lib/ruleGeneration';

// Import avatar images
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

const AGENT_AVATARS: Record<AgentId, string> = {
  'deal-guardian': atlasAvatar,
  'lead-monitor': irisAvatar,
  'deal-resurrection': phoenixAvatar,
  'lead-resurrection': emberAvatar,
};

const GET_AGENTS_SETTINGS_URL = '/api/settings/agents';

const SEMANTIC_TAGS = [
  'Negative Sentiment',
  'Competitor Mention',
  'Price Objection',
  'Feature Request',
  'Urgency Signal',
  'Evaluating Competition',
  'Track other keywords',
];

const DEAL_SEMANTIC_TAGS = [
  'Evaluating Competition',
  'Sentiment Change',
  'Price Negotiation',
  'Timeline Pressure',
  'Track other keywords',
];

type TeamScope = {
  mode: 'all' | 'selected';
  included_ids: string[];
};

interface CalibrationDataResponse {
  pipelines: Array<{
    id: string;
    label?: string;
    name?: string;
    stages: Array<{ id: string; label: string; is_active?: boolean; is_closed?: boolean }>;
  }>;
  lead_statuses: Array<{ id: string; label: string; is_active?: boolean }>;
  teams: Array<{ id: string; name: string }>;
  team_scope?: TeamScope;
  activity_types: Array<{ type: string; label: string; is_human: boolean }>;
  lead_attributes?: Array<{
    key: string;
    label: string;
    data_type: string;
    options: Array<{
      value: string;
      label: string;
      pipeline_label?: string;
      pipeline_id?: string;
    }> | null;
    onboarding_operators?: string[] | null;
    nested_attributes?: Array<{
      key: string;
      label: string;
      data_type: string;
      options: Array<{
        value: string;
        label: string;
        pipeline_label?: string;
        pipeline_id?: string;
      }> | null;
      onboarding_operators?: string[] | null;
    }>;
  }>;
  deal_attributes?: Array<{
    key: string;
    label: string;
    data_type: string;
    options: Array<{
      value: string;
      label: string;
      pipeline_label?: string;
      pipeline_id?: string;
    }> | null;
    onboarding_operators?: string[] | null;
    nested_attributes?: Array<{
      key: string;
      label: string;
      data_type: string;
      options: Array<{
        value: string;
        label: string;
        pipeline_label?: string;
        pipeline_id?: string;
      }> | null;
      onboarding_operators?: string[] | null;
    }>;
  }>;
  default_rules?: {
    lead_monitor?: {
      active_statuses: string[];
      default_rules?: unknown[];
      default_rule_structure?: RuleStructure;
    };
    deal_guardians?: Array<{
      pipeline_id: string;
      pipeline_label: string;
      active_stages: string[];
      default_rules?: unknown[];
      default_rule_structure?: RuleStructure;
    }>;
    deal_resurrection?: {
      presets: PresetRuleSet[];
    };
    lead_resurrection?: {
      presets: PresetRuleSet[];
    };
  };
  filterable_attributes?: FilterableAttribute[];
}

interface ActiveAgentRuleRecord {
  id: string;
  agent_id: string | null;
  pipeline_id: string | null;
  rule_type: string;
  target_status_or_stage: string;
  time_in_stage_value: number | null;
  time_in_stage_unit: string | null;
  activity_count: number | null;
  activity_operator: string | null;
  activity_scope: string | null;
  activity_type_filters: string[] | null;
  activity_window_basis: string | null;
  activity_window_value: number | null;
  activity_window_unit: string | null;
  check_future_task: boolean | null;
  overdue_task_value: number | null;
  overdue_task_unit: string | null;
}

interface ResurrectionRuleSetRecord {
  id: string;
  agent_configuration_id: string;
  name: string;
  enabled: boolean | null;
  is_preset: boolean | null;
  preset_id: string | null;
  is_modified: boolean | null;
  config: ResurrectionRuleSetConfig;
}

type GenericFilter = Record<string, unknown>;
type FilterableAttributeOption = {
  value: string;
  label: string;
  pipeline_label?: string;
  pipeline_id?: string;
};
interface FilterableAttribute {
  attribute_schema_key: string;
  attribute_label: string;
  resource_type: string;
  is_filterable?: boolean;
  data_type?: 'string' | 'number' | 'datetime' | 'enumeration' | 'nested';
  options?: FilterableAttributeOption[] | null;
  nested_attributes?: FilterableAttribute[];
}

interface LeadScope {
  active_statuses: string[];
  date_filters: GenericFilter[];
  custom_filters: GenericFilter[];
}

interface DealScope {
  pipeline_id: string;
  is_active: boolean;
  active_stages: string[];
  date_filters: GenericFilter[];
  custom_filters: GenericFilter[];
}

import {
  normalizeValue,
  normalizeActivityTypeForApi,
  mapBucketToOutcome,
  buildApiRulesFromSentenceRules,
} from '@/lib/ruleTransform';

function areConfigsEqual(
  a: ResurrectionRuleSetConfig | undefined,
  b: ResurrectionRuleSetConfig | undefined
): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

const toGenericFilters = (value: unknown): GenericFilter[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is GenericFilter => typeof item === 'object' && item !== null);
};

const normalizeActivityTypeForUi = (value: string): string => {
  const normalized = normalizeValue(value);
  if (['call', 'calls'].includes(normalized)) return 'Call';
  if (['email', 'emails'].includes(normalized)) return 'Email';
  if (['meeting', 'meetings'].includes(normalized)) return 'Meeting';
  if (
    [
      'all human touchpoints',
      'all_human',
      'all_human_touchpoints',
      'all_human_touchpoint',
    ].includes(normalized)
  ) {
    return 'All human touchpoints';
  }
  return value;
};

const mapDbActivityOperatorToUi = (operator: string | null): 'is' | 'is_greater' | 'is_less' => {
  if (!operator) return 'is';
  if (operator === 'gt' || operator === 'gte') return 'is_greater';
  if (operator === 'lt' || operator === 'lte') return 'is_less';
  return 'is';
};

const getSignalLabels = (
  signals:
    | Array<string | { label: string; keywords?: string[]; rulebroadmatch?: boolean }>
    | null
    | undefined
): string[] => {
  if (!Array.isArray(signals)) return [];
  return signals
    .map((signal) => (typeof signal === 'string' ? signal : signal?.label))
    .filter((label): label is string => Boolean(label && label.trim().length > 0));
};

const mergeSignalKeywords = (
  base: Record<string, SignalConfig>,
  signals:
    | Array<string | { label: string; keywords?: string[]; rulebroadmatch?: boolean }>
    | null
    | undefined
): Record<string, SignalConfig> => {
  if (!Array.isArray(signals)) return base;

  const next = { ...base };
  for (const signal of signals) {
    if (typeof signal === 'string') continue;
    if (!signal?.label) continue;

    const current = next[signal.label] || { keywords: [], trackOther: false };
    next[signal.label] = {
      keywords:
        signal.keywords && signal.keywords.length > 0 ? [...signal.keywords] : current.keywords,
      trackOther: signal.rulebroadmatch ?? current.trackOther ?? false,
    };
  }

  return next;
};

const getCriteriaPartsFromDbRule = (
  rule: ActiveAgentRuleRecord
): Array<Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>> => {
  const criteria: Array<
    Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>
  > = [];

  if (typeof rule.time_in_stage_value === 'number') {
    criteria.push({
      criteriaType: 'time_in_stage',
      timeValue: rule.time_in_stage_value,
      timeUnit: rule.time_in_stage_unit === 'hours' ? 'hours' : 'days',
    });
  }

  if (typeof rule.activity_count === 'number') {
    const selectedTypes = Array.isArray(rule.activity_type_filters)
      ? rule.activity_type_filters.map(normalizeActivityTypeForUi)
      : [];

    criteria.push({
      criteriaType: 'rep_activity',
      activityOperator: mapDbActivityOperatorToUi(rule.activity_operator),
      activityCount: rule.activity_count,
      activityTypes:
        rule.activity_scope === 'selected' && selectedTypes.length > 0
          ? selectedTypes
          : ['All human touchpoints'],
      activityTimeRef: rule.activity_window_basis === 'n_days' ? 'n_days' : 'last_stage_change',
      ...(rule.activity_window_basis === 'n_days'
        ? {
            activityTimeValue: rule.activity_window_value || 14,
            activityTimeUnit: rule.activity_window_unit === 'hours' ? 'hours' : 'days',
          }
        : {}),
    });
  }

  const hasTaskCondition =
    rule.check_future_task !== null || typeof rule.overdue_task_value === 'number';

  if (hasTaskCondition) {
    const isOverdueTask =
      rule.check_future_task === false || typeof rule.overdue_task_value === 'number';

    criteria.push({
      criteriaType: 'task_hygiene',
      taskCondition: isOverdueTask ? 'overdue_task' : 'no_future_task',
      ...(isOverdueTask
        ? {
            overdueValue: rule.overdue_task_value || 1,
            overdueUnit: rule.overdue_task_unit === 'hours' ? 'hours' : 'days',
          }
        : {}),
    });
  }

  if (criteria.length === 0) {
    criteria.push({
      criteriaType: 'time_in_stage',
      timeValue: 7,
      timeUnit: 'days',
    });
  }

  return criteria;
};

const buildSentenceRulesFromDb = (
  rules: ActiveAgentRuleRecord[],
  labelById: Map<string, string>
): SentenceRuleData[] => {
  return rules.map((rule) => {
    const targetId = String(rule.target_status_or_stage || '');
    const targetLabel = labelById.get(targetId) || targetId;
    const criteria = getCriteriaPartsFromDbRule(rule);

    return {
      id: rule.id,
      whereStatuses: [targetLabel],
      ...criteria[0],
      andConditions: criteria.slice(1),
      outcome: mapBucketToOutcome(rule.rule_type),
    };
  });
};

const getStructureConditionsFromDbRule = (rule: ActiveAgentRuleRecord): RuleCondition[] => {
  const conditions: RuleCondition[] = [];

  if (typeof rule.time_in_stage_value === 'number') {
    conditions.push({
      type: 'time_in_stage',
      operator: 'gte',
      value: rule.time_in_stage_value,
      unit: rule.time_in_stage_unit === 'hours' ? 'hours' : 'days',
      enabled: true,
    });
  }

  if (typeof rule.activity_count === 'number') {
    const touchpointOperator =
      rule.activity_operator === 'gt' || rule.activity_operator === 'gte'
        ? 'gt'
        : rule.activity_operator === 'lt' || rule.activity_operator === 'lte'
          ? 'lt'
          : 'is';

    conditions.push({
      type: 'human_touchpoints',
      touchpointOperator,
      touchpointCount: rule.activity_count,
      ...(rule.activity_scope === 'selected' &&
      Array.isArray(rule.activity_type_filters) &&
      rule.activity_type_filters.length > 0
        ? { touchpointTypes: rule.activity_type_filters.map(normalizeActivityTypeForApi) }
        : { touchpointType: 'all_human' }),
      sinceTrigger: rule.activity_window_basis === 'n_days' ? 'n_days' : 'last_stage_change',
      ...(rule.activity_window_basis === 'n_days'
        ? {
            sinceNDaysValue: rule.activity_window_value || 14,
            sinceNDaysUnit: rule.activity_window_unit === 'hours' ? 'hours' : 'days',
          }
        : {}),
      enabled: true,
    } as RuleCondition);
  }

  const hasTaskCondition =
    rule.check_future_task !== null || typeof rule.overdue_task_value === 'number';

  if (hasTaskCondition) {
    const isOverdueTask =
      rule.check_future_task === false || typeof rule.overdue_task_value === 'number';

    conditions.push({
      type: 'no_future_task',
      taskCondition: isOverdueTask ? 'overdue_task' : 'no_future_task',
      ...(isOverdueTask
        ? {
            overdueValue: rule.overdue_task_value || 1,
            overdueUnit: rule.overdue_task_unit === 'hours' ? 'hours' : 'days',
          }
        : {}),
      enabled: true,
    } as RuleCondition);
  }

  return conditions;
};

const inferRuleStructureFromDb = (
  rules: ActiveAgentRuleRecord[],
  fallback: RuleStructure,
  signalLabels: string[]
): RuleStructure => {
  const atRiskRule = rules.find((rule) => rule.rule_type === 'at_risk');
  const stalledRule = rules.find((rule) => rule.rule_type === 'stalled');

  const atRiskConditions = atRiskRule ? getStructureConditionsFromDbRule(atRiskRule) : [];
  const stalledConditions = stalledRule ? getStructureConditionsFromDbRule(stalledRule) : [];

  return {
    atRisk: atRiskConditions.length > 0 ? atRiskConditions : fallback.atRisk,
    stalled: stalledConditions.length > 0 ? stalledConditions : fallback.stalled,
    trackCompetitorMentions: signalLabels.includes('Evaluating Competition'),
    trackOtherKeywords: signalLabels.includes('Track other keywords'),
  };
};

const summarizeResurrectionConfig = (config?: ResurrectionRuleSetConfig): string[] => {
  if (!config) return [];

  const rules: string[] = [
    ...(config.semanticFilters?.lossReasons || []).map((reason) => `Loss reason: ${reason}`),
    ...(config.semanticFilters?.relationshipQuality || []).map(
      (quality) => `Relationship: ${quality}`
    ),
    ...(config.semanticFilters?.dealQuality || []).map((quality) => `Deal quality: ${quality}`),
    ...(config.semanticFilters?.leadQuality || []).map((quality) => `Lead quality: ${quality}`),
    ...(config.attributeFilters?.rules || []).map(
      (rule) => `${rule.field} ${rule.operator} ${rule.value}`
    ),
  ];

  return rules.slice(0, 4);
};

const buildFilterableAttributes = (
  calibration: CalibrationDataResponse | null
): FilterableAttribute[] => {
  if (!calibration) return [];

  const attributes: FilterableAttribute[] = [];

  for (const attr of calibration.lead_attributes || []) {
    if (attr.key === 'hs_lead_status') {
      attributes.push({
        attribute_schema_key: attr.key,
        attribute_label: attr.label,
        resource_type: 'contact',
        is_filterable: true,
        data_type: attr.data_type as FilterableAttribute['data_type'],
        options: (calibration.lead_statuses || []).map((status) => ({
          value: status.id,
          label: status.label,
        })),
      });
      continue;
    }

    attributes.push({
      attribute_schema_key: attr.key,
      attribute_label: attr.label,
      resource_type: 'contact',
      is_filterable: true,
      data_type: attr.data_type as FilterableAttribute['data_type'],
      options: toCanonicalCrmOptions(attr.options) as FilterableAttributeOption[],
    });
  }

  for (const attr of calibration.deal_attributes || []) {
    if (attr.key === 'dealstage') {
      attributes.push({
        attribute_schema_key: attr.key,
        attribute_label: attr.label,
        resource_type: 'deal',
        is_filterable: true,
        data_type: attr.data_type as FilterableAttribute['data_type'],
        options: (calibration.pipelines || []).flatMap((pipeline) =>
          (pipeline.stages || []).map((stage) => ({
            value: stage.id,
            label: stage.label,
            pipeline_id: pipeline.id,
            pipeline_label: pipeline.label || pipeline.name || pipeline.id,
          }))
        ),
      });
      continue;
    }

    if (attr.key === 'pipeline') {
      attributes.push({
        attribute_schema_key: attr.key,
        attribute_label: attr.label,
        resource_type: 'deal',
        is_filterable: true,
        data_type: attr.data_type as FilterableAttribute['data_type'],
        options: (calibration.pipelines || []).map((pipeline) => ({
          value: pipeline.id,
          label: pipeline.label || pipeline.name || pipeline.id,
        })),
      });
      continue;
    }

    if (attr.key === 'associated_contacts') {
      continue;
    }

    attributes.push({
      attribute_schema_key: attr.key,
      attribute_label: attr.label,
      resource_type: 'deal',
      is_filterable: true,
      data_type: attr.data_type as FilterableAttribute['data_type'],
      options: toCanonicalCrmOptions(attr.options) as FilterableAttributeOption[],
    });
  }

  return attributes;
};

const hydrateResurrectionRules = (
  defaultPresets: PresetRuleSet[],
  persistedRuleSets: ResurrectionRuleSetRecord[]
): {
  presets: PresetRuleSet[];
  custom: CustomRuleSet[];
  defaultConfigs: Record<string, ResurrectionRuleSetConfig>;
  modifiedConfigs: Record<string, ResurrectionRuleSetConfig>;
} => {
  const persistedByPresetId = new Map<string, ResurrectionRuleSetRecord>();
  const extraPresetRows: ResurrectionRuleSetRecord[] = [];

  for (const row of persistedRuleSets) {
    if (!row.is_preset) continue;
    if (row.preset_id) {
      persistedByPresetId.set(row.preset_id, row);
    } else {
      extraPresetRows.push(row);
    }
  }

  const defaultConfigs: Record<string, ResurrectionRuleSetConfig> = {};
  const modifiedConfigs: Record<string, ResurrectionRuleSetConfig> = {};

  const presets: PresetRuleSet[] = defaultPresets.map((preset) => {
    const persisted = persistedByPresetId.get(preset.id);
    const config = (persisted?.config ||
      preset.config ||
      getDefaultConfig()) as ResurrectionRuleSetConfig;

    if (preset.config) {
      defaultConfigs[preset.id] = preset.config;
    }

    if (persisted?.is_modified) {
      modifiedConfigs[preset.id] = config;
    }

    return {
      ...preset,
      name: persisted?.name || config.name || preset.name,
      enabled: persisted?.enabled ?? preset.enabled,
      config,
      isModified: persisted?.is_modified ?? false,
    };
  });

  for (const row of extraPresetRows) {
    const config = row.config || getDefaultConfig();
    const presetId = row.preset_id || row.id;
    if (row.is_modified) {
      modifiedConfigs[presetId] = config;
    }

    presets.push({
      id: presetId,
      name: row.name || config.name,
      description: '',
      enabled: row.enabled ?? true,
      rules: summarizeResurrectionConfig(config),
      config,
      isModified: row.is_modified ?? false,
    });
  }

  const custom: CustomRuleSet[] = persistedRuleSets
    .filter((row) => !row.is_preset)
    .map((row) => {
      const config = row.config || getDefaultConfig();
      return {
        id: row.id,
        name: row.name || config.name,
        enabled: row.enabled ?? true,
        rules: summarizeResurrectionConfig(config),
        config,
      };
    });

  return { presets, custom, defaultConfigs, modifiedConfigs };
};

export function AgentsSettingsPanel() {
  const queryClient = useQueryClient();
  const [adjustModalAgent, setAdjustModalAgent] = useState<
    'deal-guardian' | 'lead-monitor' | 'deal-resurrection' | 'lead-resurrection' | null
  >(null);
  const [irisRulesOpen, setIrisRulesOpen] = useState(false);
  const [atlasRulesOpen, setAtlasRulesOpen] = useState(false);
  const [previousAdjustModal, setPreviousAdjustModal] = useState<
    'deal-guardian' | 'lead-monitor' | null
  >(null);

  const [calibrationData, setCalibrationData] = useState<CalibrationDataResponse | null>(null);
  const [teamScope, setTeamScope] = useState<TeamScope>({ mode: 'all', included_ids: [] });
  const { data: agentsQueryData, isPending: isLoading } = useSettingsAgentsData();
  const [isSaving, setIsSaving] = useState(false);
  const [hasPendingChanges, setHasPendingChanges] = useState(false);

  const [dealGuardianEnabled, setDealGuardianEnabled] = useState(true);
  const [leadMonitorEnabled, setLeadMonitorEnabled] = useState(true);

  const [leadRuleStructure, setLeadRuleStructure] = useState<RuleStructure>(
    DEFAULT_LEAD_RULE_STRUCTURE
  );
  const [dealRuleStructure, setDealRuleStructure] = useState<RuleStructure>(
    DEFAULT_DEAL_RULE_STRUCTURE
  );

  const [globalSignalConfig, setGlobalSignalConfig] = useState<Record<string, SignalConfig>>({
    'Track other keywords': { keywords: [], trackOther: false },
    'Evaluating Competition': { keywords: [], trackOther: false },
  });

  const [userLeadScope, setUserLeadScope] = useState<LeadScope | null>(null);

  const [userDealScopes, setUserDealScopes] = useState<DealScope[] | null>(null);

  const [savedLeadMonitorRules, setSavedLeadMonitorRules] = useState<SentenceRuleData[]>([]);
  const [savedLeadMonitorSignals, setSavedLeadMonitorSignals] = useState<string[]>(() => [
    ...SEMANTIC_TAGS,
  ]);
  const [savedDealGuardianRuleSets, setSavedDealGuardianRuleSets] = useState<PipelineRuleSet[]>([]);

  const [phoenixPresetRules, setPhoenixPresetRules] = useState<PresetRuleSet[]>([]);
  const [phoenixCustomRules, setPhoenixCustomRules] = useState<CustomRuleSet[]>([]);
  const [phoenixModifiedConfigs, setPhoenixModifiedConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});

  const [emberPresetRules, setEmberPresetRules] = useState<PresetRuleSet[]>([]);
  const [emberCustomRules, setEmberCustomRules] = useState<CustomRuleSet[]>([]);
  const [emberModifiedConfigs, setEmberModifiedConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});

  const [resurrectionBuilderModal, setResurrectionBuilderModal] = useState<{
    open: boolean;
    agentType: 'phoenix' | 'ember';
    mode: 'create' | 'edit-preset' | 'edit-custom';
    presetId?: string;
    editingConfig?: ResurrectionRuleSetConfig;
    editingId?: string;
  }>({ open: false, agentType: 'phoenix', mode: 'create' });

  const [phoenixDefaultConfigs, setPhoenixDefaultConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});
  const [emberDefaultConfigs, setEmberDefaultConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});

  const markDirty = useCallback(() => {
    setHasPendingChanges(true);
  }, []);

  useEffect(() => {
    if (!agentsQueryData) return;

    try {
      const calibration = agentsQueryData.calibration;
      const settings = agentsQueryData.settings;

      setCalibrationData(calibration);
      setTeamScope(calibration.team_scope || { mode: 'all', included_ids: [] });

      const leadStatusesById = new Map(
        (calibration.lead_statuses || []).map((status) => [String(status.id), status.label])
      );

      const pipelineById = new Map(
        (calibration.pipelines || []).map((pipeline) => [String(pipeline.id), pipeline])
      );

      const organized = settings?.organized;
      const leadMonitor = organized?.lead_monitor;
      const dealGuardians = organized?.deal_guardians || [];

      if (leadMonitor?.config?.configuration?.scope) {
        setUserLeadScope({
          active_statuses: leadMonitor.config.configuration.scope.active_statuses || [],
          date_filters: toGenericFilters(leadMonitor.config.configuration.scope.date_filters),
          custom_filters: toGenericFilters(leadMonitor.config.configuration.scope.custom_filters),
        });
      }

      if (dealGuardians.length > 0) {
        const scopes = dealGuardians
          .map((item) => ({
            pipeline_id: String(item.config.pipeline_id || ''),
            is_active: item.config.configuration?.is_active ?? true,
            active_stages: item.config.configuration?.scope?.active_stages || [],
            date_filters: toGenericFilters(item.config.configuration?.scope?.date_filters),
            custom_filters: toGenericFilters(item.config.configuration?.scope?.custom_filters),
          }))
          .filter((scope) => scope.pipeline_id.length > 0);

        setUserDealScopes(scopes);
      }

      const leadSignals = getSignalLabels(leadMonitor?.config?.signals_to_watch);

      let mergedSignalConfig: Record<string, SignalConfig> = {
        'Track other keywords': { keywords: [], trackOther: false },
        'Evaluating Competition': { keywords: [], trackOther: false },
      };

      mergedSignalConfig = mergeSignalKeywords(
        mergedSignalConfig,
        leadMonitor?.config?.signals_to_watch
      );
      for (const guardian of dealGuardians) {
        mergedSignalConfig = mergeSignalKeywords(
          mergedSignalConfig,
          guardian.config.signals_to_watch
        );
      }

      setGlobalSignalConfig(mergedSignalConfig);
      setSavedLeadMonitorSignals(leadSignals.length > 0 ? leadSignals : [...SEMANTIC_TAGS]);

      const leadRules = leadMonitor?.rules || [];
      if (leadRules.length > 0) {
        setSavedLeadMonitorRules(buildSentenceRulesFromDb(leadRules, leadStatusesById));
        setLeadRuleStructure(
          inferRuleStructureFromDb(leadRules, DEFAULT_LEAD_RULE_STRUCTURE, leadSignals)
        );
      } else if (calibration.default_rules?.lead_monitor?.default_rule_structure) {
        setLeadRuleStructure(calibration.default_rules.lead_monitor.default_rule_structure);
      }

      setLeadMonitorEnabled(leadMonitor?.config?.configuration?.is_active ?? false);
      setDealGuardianEnabled(
        dealGuardians.some((guardian) => guardian.config.configuration?.is_active ?? false)
      );

      const dealRuleSets: PipelineRuleSet[] = dealGuardians
        .map((guardian) => {
          const pipelineId = String(guardian.config.pipeline_id || '');
          const pipeline = pipelineById.get(pipelineId);
          const stageLabelMap = new Map(
            (pipeline?.stages || []).map((stage) => [String(stage.id), stage.label])
          );

          const guardianSignals = getSignalLabels(guardian.config.signals_to_watch);

          return {
            id: guardian.config.id,
            pipeline: pipeline?.label || pipeline?.name || pipelineId,
            pipeline_id: pipelineId,
            rules: buildSentenceRulesFromDb(guardian.rules || [], stageLabelMap),
            signals: guardianSignals.length > 0 ? guardianSignals : [...DEAL_SEMANTIC_TAGS],
          };
        })
        .filter((ruleSet) => Boolean(ruleSet.pipeline_id));

      if (dealRuleSets.length > 0) {
        setSavedDealGuardianRuleSets(dealRuleSets);

        const firstRuleSetWithRules = dealGuardians.find(
          (guardian) => (guardian.rules || []).length > 0
        );
        if (firstRuleSetWithRules) {
          const firstSignals = getSignalLabels(firstRuleSetWithRules.config.signals_to_watch);
          setDealRuleStructure(
            inferRuleStructureFromDb(
              firstRuleSetWithRules.rules,
              DEFAULT_DEAL_RULE_STRUCTURE,
              firstSignals
            )
          );
        }
      } else if (calibration.default_rules?.deal_guardians?.[0]?.default_rule_structure) {
        setDealRuleStructure(calibration.default_rules.deal_guardians[0].default_rule_structure);
      }

      const phoenixDefaults = calibration.default_rules?.deal_resurrection?.presets || [];
      const emberDefaults = calibration.default_rules?.lead_resurrection?.presets || [];

      const phoenixPersisted = organized?.phoenix?.rule_sets || [];
      const emberPersisted = organized?.ember?.rule_sets || [];

      const hydratedPhoenix = hydrateResurrectionRules(phoenixDefaults, phoenixPersisted);
      const hydratedEmber = hydrateResurrectionRules(emberDefaults, emberPersisted);

      setPhoenixPresetRules(hydratedPhoenix.presets);
      setPhoenixCustomRules(hydratedPhoenix.custom);
      setPhoenixDefaultConfigs(hydratedPhoenix.defaultConfigs);
      setPhoenixModifiedConfigs(hydratedPhoenix.modifiedConfigs);

      setEmberPresetRules(hydratedEmber.presets);
      setEmberCustomRules(hydratedEmber.custom);
      setEmberDefaultConfigs(hydratedEmber.defaultConfigs);
      setEmberModifiedConfigs(hydratedEmber.modifiedConfigs);

      setHasPendingChanges(false);
    } catch (error) {
      console.error('[AgentsSettingsPanel] Error processing settings data:', error);
      toast.error('Failed to load agent configuration data.');
    }
  }, [agentsQueryData]);

  const handleGlobalSignalConfigChange = (
    signalName: string,
    keywords: string[],
    trackOther: boolean
  ) => {
    setGlobalSignalConfig((prev) => ({
      ...prev,
      [signalName]: { keywords, trackOther },
    }));
    markDirty();
  };

  const filterableAttributes = useMemo(
    () => buildFilterableAttributes(calibrationData),
    [calibrationData]
  );
  const activityTypes = useMemo(() => calibrationData?.activity_types || [], [calibrationData]);
  const pipelines = useMemo(
    () =>
      calibrationData?.pipelines?.map((pipeline) => ({
        id: pipeline.id,
        name: pipeline.label || pipeline.name || pipeline.id,
      })) || [],
    [calibrationData]
  );

  const currentLeadScope = useMemo(() => {
    if (userLeadScope) {
      return userLeadScope;
    }

    if (calibrationData?.default_rules?.lead_monitor) {
      return {
        active_statuses: calibrationData.default_rules.lead_monitor.active_statuses || [],
        date_filters: [],
        custom_filters: [],
      };
    }

    return { active_statuses: [], date_filters: [], custom_filters: [] };
  }, [calibrationData, userLeadScope]);

  const currentDealScope = useMemo(() => {
    if (userDealScopes) {
      return { pipelines: userDealScopes };
    }

    if (calibrationData?.default_rules?.deal_guardians) {
      return {
        pipelines: calibrationData.default_rules.deal_guardians.map((guardian) => ({
          pipeline_id: guardian.pipeline_id,
          is_active: true,
          active_stages: guardian.active_stages || [],
          date_filters: [],
          custom_filters: [],
        })),
      };
    }

    return { pipelines: [] };
  }, [calibrationData, userDealScopes]);

  const generatedLeadRules = useMemo(() => {
    const activeStatusIds = currentLeadScope.active_statuses || [];
    if (activeStatusIds.length === 0) return [];

    const statusesWithLabels = activeStatusIds.map((id) => {
      const status = calibrationData?.lead_statuses?.find((item) => String(item.id) === String(id));
      return { id, label: status?.label || id };
    });

    return generateUIRulesFromStructure(statusesWithLabels, leadRuleStructure);
  }, [currentLeadScope.active_statuses, calibrationData?.lead_statuses, leadRuleStructure]);

  const generatedDealRuleSets = useMemo((): PipelineRuleSet[] => {
    const pipelineScopes = currentDealScope.pipelines || [];
    if (pipelineScopes.length === 0) return [];

    const pipelinesWithStages = pipelineScopes
      .filter((scope) => scope.is_active !== false)
      .map((scope) => {
        const pipeline = calibrationData?.pipelines?.find(
          (item) => String(item.id) === String(scope.pipeline_id)
        );
        const stages = (scope.active_stages || []).map((stageId: string) => {
          const stage = pipeline?.stages?.find((item) => String(item.id) === String(stageId));
          return { id: stageId, label: stage?.label || stageId };
        });

        return {
          pipeline_id: scope.pipeline_id,
          pipeline_label: pipeline?.label || pipeline?.name || scope.pipeline_id,
          stages,
        };
      });

    return generateDealUIRulesFromStructure(pipelinesWithStages, dealRuleStructure, [
      ...DEAL_SEMANTIC_TAGS,
    ]);
  }, [currentDealScope.pipelines, calibrationData?.pipelines, dealRuleStructure]);

  const handleAdvancedRules = (type: 'leads' | 'deals') => {
    if (type === 'leads') {
      setPreviousAdjustModal('lead-monitor');
      setIrisRulesOpen(true);
      return;
    }

    setPreviousAdjustModal('deal-guardian');
    setAtlasRulesOpen(true);
  };

  const handlePhoenixPresetToggle = (id: string, enabled: boolean) => {
    setPhoenixPresetRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
    );
    markDirty();
  };

  const handlePhoenixCustomToggle = (id: string, enabled: boolean) => {
    setPhoenixCustomRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
    );
    markDirty();
  };

  const handleEmberPresetToggle = (id: string, enabled: boolean) => {
    setEmberPresetRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
    );
    markDirty();
  };

  const handleEmberCustomToggle = (id: string, enabled: boolean) => {
    setEmberCustomRules((prev) =>
      prev.map((rule) => (rule.id === id ? { ...rule, enabled } : rule))
    );
    markDirty();
  };

  const handleResurrectionSave = () => async (): Promise<boolean> => {
    markDirty();
    return true;
  };

  const handleSaveResurrectionRuleSet = (config: ResurrectionRuleSetConfig) => {
    const agentType = resurrectionBuilderModal.agentType;
    const editingId = resurrectionBuilderModal.editingId;

    if (agentType === 'phoenix') {
      if (editingId) {
        setPhoenixCustomRules((prev) =>
          prev.map((rule) =>
            rule.id === editingId
              ? { ...rule, name: config.name, rules: summarizeResurrectionConfig(config), config }
              : rule
          )
        );
      } else {
        setPhoenixCustomRules((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            name: config.name,
            enabled: true,
            rules: summarizeResurrectionConfig(config),
            config,
          },
        ]);
      }
    } else if (editingId) {
      setEmberCustomRules((prev) =>
        prev.map((rule) =>
          rule.id === editingId
            ? { ...rule, name: config.name, rules: summarizeResurrectionConfig(config), config }
            : rule
        )
      );
    } else {
      setEmberCustomRules((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          name: config.name,
          enabled: true,
          rules: summarizeResurrectionConfig(config),
          config,
        },
      ]);
    }

    markDirty();
    setResurrectionBuilderModal({ open: false, agentType: 'phoenix', mode: 'create' });
  };

  const handlePresetClick = (ruleSet: PresetRuleSet, agentType: 'phoenix' | 'ember') => {
    const modifiedConfigs = agentType === 'phoenix' ? phoenixModifiedConfigs : emberModifiedConfigs;
    const defaultConfigs = agentType === 'phoenix' ? phoenixDefaultConfigs : emberDefaultConfigs;
    const config = modifiedConfigs[ruleSet.id] || ruleSet.config || defaultConfigs[ruleSet.id];

    setResurrectionBuilderModal({
      open: true,
      agentType,
      mode: 'edit-preset',
      presetId: ruleSet.id,
      editingConfig: config,
    });
  };

  const handleSavePresetModification = (presetId: string, config: ResurrectionRuleSetConfig) => {
    const agentType = resurrectionBuilderModal.agentType;

    if (agentType === 'phoenix') {
      const originalConfig = phoenixDefaultConfigs[presetId];
      const isActuallyModified = !areConfigsEqual(config, originalConfig);

      if (isActuallyModified) {
        setPhoenixModifiedConfigs((prev) => ({ ...prev, [presetId]: config }));
      } else {
        setPhoenixModifiedConfigs((prev) => {
          const { [presetId]: _omitted, ...rest } = prev;
          return rest;
        });
      }

      setPhoenixPresetRules((prev) =>
        prev.map((preset) =>
          preset.id === presetId
            ? { ...preset, name: config.name, config, isModified: isActuallyModified }
            : preset
        )
      );
    } else {
      const originalConfig = emberDefaultConfigs[presetId];
      const isActuallyModified = !areConfigsEqual(config, originalConfig);

      if (isActuallyModified) {
        setEmberModifiedConfigs((prev) => ({ ...prev, [presetId]: config }));
      } else {
        setEmberModifiedConfigs((prev) => {
          const { [presetId]: _omitted, ...rest } = prev;
          return rest;
        });
      }

      setEmberPresetRules((prev) =>
        prev.map((preset) =>
          preset.id === presetId
            ? { ...preset, name: config.name, config, isModified: isActuallyModified }
            : preset
        )
      );
    }

    markDirty();
    setResurrectionBuilderModal({ open: false, agentType: 'phoenix', mode: 'create' });
  };

  const handleResetPresetToDefaults = (presetId: string) => {
    const agentType = resurrectionBuilderModal.agentType;
    const defaultConfigs = agentType === 'phoenix' ? phoenixDefaultConfigs : emberDefaultConfigs;
    return defaultConfigs[presetId];
  };

  const handleSaveAll = async () => {
    if (!calibrationData) return;

    setIsSaving(true);

    try {
      const leadIdByLabel = new Map<string, string>();
      const leadLabelById = new Map<string, string>();
      for (const status of calibrationData.lead_statuses || []) {
        leadIdByLabel.set(normalizeValue(status.label), String(status.id));
        leadLabelById.set(String(status.id), status.label);
      }

      const pipelineMap = new Map(
        (calibrationData.pipelines || []).map((pipeline) => [String(pipeline.id), pipeline])
      );

      const leadRulesSource =
        savedLeadMonitorRules.length > 0 ? savedLeadMonitorRules : generatedLeadRules;
      const leadSignalLabels =
        savedLeadMonitorSignals.length > 0 ? savedLeadMonitorSignals : [...SEMANTIC_TAGS];

      const leadMonitorPayload = {
        active_statuses: currentLeadScope.active_statuses || [],
        date_filters: currentLeadScope.date_filters || [],
        custom_filters: currentLeadScope.custom_filters || [],
        rule_set: buildApiRulesFromSentenceRules(
          leadRulesSource,
          'lead',
          leadIdByLabel,
          leadLabelById
        ),
        signals_to_watch: buildSignalsFromList(leadSignalLabels, globalSignalConfig),
      };

      const savedRuleSetByPipelineId = new Map(
        savedDealGuardianRuleSets.map((ruleSet) => [String(ruleSet.pipeline_id), ruleSet])
      );
      const generatedRuleSetByPipelineId = new Map(
        generatedDealRuleSets.map((ruleSet) => [String(ruleSet.pipeline_id), ruleSet])
      );

      const baseDealScopes = currentDealScope.pipelines || [];
      const scopesForPayload = dealGuardianEnabled
        ? baseDealScopes.filter((scope) => scope.is_active !== false)
        : baseDealScopes.length > 0
          ? baseDealScopes
          : (calibrationData.default_rules?.deal_guardians || []).map((guardian) => ({
              pipeline_id: guardian.pipeline_id,
              is_active: true,
              active_stages: guardian.active_stages || [],
              date_filters: [],
              custom_filters: [],
            }));

      const dealGuardiansPayload = scopesForPayload.map((scope) => {
        const pipelineId = String(scope.pipeline_id);
        const pipeline = pipelineMap.get(pipelineId);

        const stageIdByLabel = new Map<string, string>();
        const stageLabelById = new Map<string, string>();

        for (const stage of pipeline?.stages || []) {
          stageIdByLabel.set(normalizeValue(stage.label), String(stage.id));
          stageLabelById.set(String(stage.id), stage.label);
        }

        const matchedRuleSet =
          savedRuleSetByPipelineId.get(pipelineId) || generatedRuleSetByPipelineId.get(pipelineId);
        const stageRulesSource = matchedRuleSet?.rules || [];
        const signals = matchedRuleSet?.signals?.length
          ? matchedRuleSet.signals
          : [...DEAL_SEMANTIC_TAGS];

        return {
          pipeline_id: pipelineId,
          pipeline_label: pipeline?.label || pipeline?.name || pipelineId,
          active_stages: scope.active_stages || [],
          date_filters: scope.date_filters || [],
          custom_filters: scope.custom_filters || [],
          rule_set: buildApiRulesFromSentenceRules(
            stageRulesSource,
            'deal',
            stageIdByLabel,
            stageLabelById
          ),
          signals_to_watch: buildSignalsFromList(signals, globalSignalConfig),
        };
      });

      const payload = {
        team_scope: teamScope,
        agents: {
          deal_guardian_enabled: dealGuardianEnabled,
          lead_monitor_enabled: leadMonitorEnabled,
          lead_monitor: leadMonitorPayload,
          deal_guardians: dealGuardiansPayload,
          phoenix: {
            presets: phoenixPresetRules.map((preset) => ({
              id: preset.id,
              enabled: preset.enabled,
              is_modified: preset.isModified || false,
              config: phoenixModifiedConfigs[preset.id] || preset.config || getDefaultConfig(),
            })),
            custom: phoenixCustomRules.map((custom) => ({
              name: custom.name,
              enabled: custom.enabled,
              config:
                custom.config ||
                (custom.rules?.[0] as ResurrectionRuleSetConfig) ||
                getDefaultConfig(),
            })),
          },
          ember: {
            presets: emberPresetRules.map((preset) => ({
              id: preset.id,
              enabled: preset.enabled,
              is_modified: preset.isModified || false,
              config: emberModifiedConfigs[preset.id] || preset.config || getDefaultConfig(),
            })),
            custom: emberCustomRules.map((custom) => ({
              name: custom.name,
              enabled: custom.enabled,
              config:
                custom.config ||
                (custom.rules?.[0] as ResurrectionRuleSetConfig) ||
                getDefaultConfig(),
            })),
          },
        },
      };

      const response = await fetchWithAuth(GET_AGENTS_SETTINGS_URL, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.error || `Failed to save agent settings (${response.status})`);
      }

      toast.success('Agent settings update queued.');
      setHasPendingChanges(false);
      await queryClient.refetchQueries({ queryKey: queryKeys.settings.agents });
    } catch (error) {
      console.error('[AgentsSettingsPanel] Save failed:', error);
      toast.error(error instanceof Error ? error.message : 'Failed to save agent settings.');
    } finally {
      setIsSaving(false);
    }
  };

  const agents = [
    {
      id: 'deal-guardian' as const,
      enabled: dealGuardianEnabled,
      setEnabled: setDealGuardianEnabled,
    },
    { id: 'lead-monitor' as const, enabled: leadMonitorEnabled, setEnabled: setLeadMonitorEnabled },
    { id: 'deal-resurrection' as const, enabled: true, setEnabled: () => {} },
    { id: 'lead-resurrection' as const, enabled: true, setEnabled: () => {} },
  ];

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Your AI Team</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <Skeleton className="w-10 h-10 rounded-full" />
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-3 w-48" />
                  </div>
                </div>
                <Skeleton className="h-9 w-24" />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Your AI Team</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {agents.map((agent) => {
            const meta = AGENT_METADATA[agent.id];
            const colors = AGENT_COLORS[meta.color as keyof typeof AGENT_COLORS];
            const isResurrection =
              agent.id === 'deal-resurrection' || agent.id === 'lead-resurrection';

            return (
              <div
                key={agent.id}
                className="flex items-center justify-between py-4 border-b border-border last:border-b-0"
              >
                <div className="flex items-center gap-4">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center ${colors.bg}`}
                  >
                    <img
                      src={AGENT_AVATARS[agent.id]}
                      alt={meta.name}
                      className="w-8 h-8 rounded-full object-cover"
                    />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{meta.name}</p>
                    <p className="text-xs text-muted-foreground">{meta.subtitle}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {!isResurrection && (
                    <Switch
                      checked={agent.enabled}
                      onCheckedChange={(checked) => {
                        agent.setEnabled(checked);
                        markDirty();
                      }}
                    />
                  )}
                  <Button variant="outline" size="sm" onClick={() => setAdjustModalAgent(agent.id)}>
                    <Settings2 className="h-4 w-4 mr-1.5" />
                    Configure
                  </Button>
                </div>
              </div>
            );
          })}
          <div className="flex justify-end pt-4">
            <Button size="sm" onClick={handleSaveAll} disabled={isSaving || !hasPendingChanges}>
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Changes'
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      <AgentAdjustModal
        open={adjustModalAgent === 'deal-guardian'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="deal-guardian"
        ruleStructure={dealRuleStructure}
        onRuleStructureChange={(structure) => {
          setDealRuleStructure(structure);
          markDirty();
        }}
        attributes={filterableAttributes}
        pipelines={pipelines}
        currentDealScope={currentDealScope}
        onAdvancedRules={() => handleAdvancedRules('deals')}
        onDealScopeChange={(scope) => {
          setUserDealScopes(scope);
          markDirty();
        }}
        onSaveDealGuardian={() => markDirty()}
      />

      <AgentAdjustModal
        open={adjustModalAgent === 'lead-monitor'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="lead-monitor"
        ruleStructure={leadRuleStructure}
        onRuleStructureChange={(structure) => {
          setLeadRuleStructure(structure);
          markDirty();
        }}
        attributes={filterableAttributes}
        currentLeadScope={currentLeadScope}
        onAdvancedRules={() => handleAdvancedRules('leads')}
        onLeadScopeChange={(scope) => {
          setUserLeadScope(scope);
          markDirty();
        }}
        onSaveLeadMonitor={() => markDirty()}
      />

      <ResurrectionAdjustModal
        open={adjustModalAgent === 'deal-resurrection'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="deal-resurrection"
        presetRuleSets={phoenixPresetRules}
        customRuleSets={phoenixCustomRules}
        onPresetToggle={handlePhoenixPresetToggle}
        onCustomToggle={handlePhoenixCustomToggle}
        onPresetClick={(ruleSet) => handlePresetClick(ruleSet, 'phoenix')}
        onAddCustomRuleGroup={() =>
          setResurrectionBuilderModal({ open: true, agentType: 'phoenix', mode: 'create' })
        }
        onEditCustomRuleGroup={(ruleSet) =>
          setResurrectionBuilderModal({
            open: true,
            agentType: 'phoenix',
            mode: 'edit-custom',
            editingId: ruleSet.id,
            editingConfig: ruleSet.config || (ruleSet.rules[0] as ResurrectionRuleSetConfig),
          })
        }
        onSave={handleResurrectionSave()}
      />

      <ResurrectionAdjustModal
        open={adjustModalAgent === 'lead-resurrection'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="lead-resurrection"
        presetRuleSets={emberPresetRules}
        customRuleSets={emberCustomRules}
        onPresetToggle={handleEmberPresetToggle}
        onCustomToggle={handleEmberCustomToggle}
        onPresetClick={(ruleSet) => handlePresetClick(ruleSet, 'ember')}
        onAddCustomRuleGroup={() =>
          setResurrectionBuilderModal({ open: true, agentType: 'ember', mode: 'create' })
        }
        onEditCustomRuleGroup={(ruleSet) =>
          setResurrectionBuilderModal({
            open: true,
            agentType: 'ember',
            mode: 'edit-custom',
            editingId: ruleSet.id,
            editingConfig: ruleSet.config || (ruleSet.rules[0] as ResurrectionRuleSetConfig),
          })
        }
        onSave={handleResurrectionSave()}
      />

      <IrisRulesModal
        open={irisRulesOpen}
        onOpenChange={(open) => {
          setIrisRulesOpen(open);
          if (!open && previousAdjustModal === 'lead-monitor') {
            setAdjustModalAgent('lead-monitor');
            setPreviousAdjustModal(null);
          }
        }}
        onSave={() => markDirty()}
        initialRules={generatedLeadRules}
        savedRules={savedLeadMonitorRules}
        initialSignals={savedLeadMonitorSignals}
        savedSignals={savedLeadMonitorSignals}
        onRulesChange={(rules) => {
          setSavedLeadMonitorRules(rules as SentenceRuleData[]);
          markDirty();
        }}
        onSignalsChange={(signals) => {
          setSavedLeadMonitorSignals(signals);
          markDirty();
        }}
        signalConfig={globalSignalConfig}
        onSignalConfigChange={handleGlobalSignalConfigChange}
        leadStatuses={
          calibrationData?.lead_statuses
            ?.filter((status) => status.is_active !== false)
            .map((status) => ({ id: status.id, label: status.label })) || []
        }
        activeLeadStatuses={currentLeadScope.active_statuses}
      />

      <AtlasRulesModal
        open={atlasRulesOpen}
        onOpenChange={(open) => {
          setAtlasRulesOpen(open);
          if (!open && previousAdjustModal === 'deal-guardian') {
            setAdjustModalAgent('deal-guardian');
            setPreviousAdjustModal(null);
          }
        }}
        onSave={() => markDirty()}
        initialRuleSets={generatedDealRuleSets}
        savedRuleSets={savedDealGuardianRuleSets}
        onRuleSetsChange={(ruleSets) => {
          setSavedDealGuardianRuleSets(ruleSets as PipelineRuleSet[]);
          markDirty();
        }}
        signalConfig={globalSignalConfig}
        onSignalConfigChange={handleGlobalSignalConfigChange}
        dealStagesByPipeline={
          calibrationData?.pipelines?.reduce(
            (acc, pipeline) => {
              acc[pipeline.id] = (pipeline.stages || [])
                .filter((stage) => stage.is_active !== false && stage.is_closed !== true)
                .map((stage) => ({ id: stage.id, label: stage.label }));
              return acc;
            },
            {} as Record<string, Array<{ id: string; label: string }>>
          ) || {}
        }
        activeStagesByPipeline={
          currentDealScope.pipelines?.reduce((acc: Record<string, string[]>, scope) => {
            if (scope.is_active !== false) {
              acc[scope.pipeline_id] = scope.active_stages || [];
            }
            return acc;
          }, {}) || {}
        }
        attributes={filterableAttributes}
        availablePipelines={pipelines}
      />

      <ResurrectionRuleBuilderModal
        open={resurrectionBuilderModal.open}
        onOpenChange={(open) => {
          if (!open) {
            setResurrectionBuilderModal({ open: false, agentType: 'phoenix', mode: 'create' });
          }
        }}
        agentType={resurrectionBuilderModal.agentType}
        mode={resurrectionBuilderModal.mode}
        presetId={resurrectionBuilderModal.presetId}
        onSave={handleSaveResurrectionRuleSet}
        onSavePreset={handleSavePresetModification}
        onResetToDefaults={handleResetPresetToDefaults}
        initialConfig={resurrectionBuilderModal.editingConfig}
        attributes={filterableAttributes}
        activityTypes={activityTypes}
      />
    </div>
  );
}

export default AgentsSettingsPanel;
