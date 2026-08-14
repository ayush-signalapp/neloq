import type { ResurrectionRuleSetConfig } from '@/components/onboarding/ResurrectionRuleBuilderModal';
import type { RuleStructure } from '@/lib/ruleGeneration';

export interface TeamScope {
  mode: 'all' | 'selected';
  included_ids: string[];
}

export type AgentSignal =
  | string
  | {
      label: string;
      keywords?: string[];
      rulebroadmatch?: boolean;
    };

export interface ScopeDateFilter {
  property: string;
  duration_days?: number;
  operator?: string;
  value?: string;
  value_end?: string;
}

export interface ScopeCustomFilter {
  field: string;
  operator: string;
  value: unknown;
}

export interface RuleConditionPayload {
  property: string;
  operator?: string;
  [key: string]: unknown;
}

export interface LeadMonitorRulePayload {
  status_id: string;
  label: string;
  bucket: string;
  conditions: RuleConditionPayload[];
}

export interface DealGuardianRulePayload {
  stage_id: string;
  label: string;
  bucket: string;
  conditions: RuleConditionPayload[];
}

export interface LeadMonitorPayload {
  active_statuses: string[];
  date_filters?: ScopeDateFilter[];
  custom_filters?: ScopeCustomFilter[];
  rule_set: LeadMonitorRulePayload[];
  signals_to_watch: AgentSignal[];
}

export interface DealGuardianPayload {
  pipeline_id: string;
  pipeline_label: string;
  active_stages: string[];
  date_filters?: ScopeDateFilter[];
  custom_filters?: ScopeCustomFilter[];
  rule_set: DealGuardianRulePayload[];
  signals_to_watch: AgentSignal[];
}

export interface ResurrectionRuleSetPayload {
  id?: string;
  name?: string;
  enabled?: boolean;
  is_modified?: boolean;
  config: Record<string, unknown>;
}

export interface ResurrectionPayload {
  presets: ResurrectionRuleSetPayload[];
  custom: ResurrectionRuleSetPayload[];
}

export interface SettingsAgentsUpdatePayload {
  team_scope: TeamScope;
  agents: {
    deal_guardian_enabled: boolean;
    lead_monitor_enabled: boolean;
    lead_monitor?: LeadMonitorPayload;
    deal_guardians?: DealGuardianPayload[];
    phoenix?: ResurrectionPayload;
    ember?: ResurrectionPayload;
  };
}

export interface SettingsAgentsUpdateResponse {
  success: boolean;
  message: string;
  event_id?: string;
  mode?: 'queued' | 'direct';
}

export interface CalibrationOption {
  value: string;
  label: string;
  pipeline_id?: string;
  pipeline_label?: string;
  is_closed?: boolean;
}

export type FilterableAttributeOption = {
  value: string;
  label: string;
  pipeline_label?: string;
  pipeline_id?: string;
};

export interface FilterableAttribute {
  attribute_schema_key: string;
  attribute_label: string;
  resource_type: string;
  is_filterable?: boolean;
  data_type?: 'string' | 'number' | 'datetime' | 'enumeration' | 'nested';
  options?: FilterableAttributeOption[] | null;
  nested_attributes?: FilterableAttribute[];
}

export interface CalibrationAttribute {
  key: string;
  label: string;
  data_type: string;
  options: CalibrationOption[] | null;
  onboarding_operators?: string[] | null;
  nested_attributes?: CalibrationAttribute[];
}

export interface CalibrationPipeline {
  id: string;
  label?: string;
  name?: string;
  stages: Array<{ id: string; label: string; is_active?: boolean; is_closed?: boolean }>;
}

export interface CalibrationPresetRuleSet {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  rules: string[];
  config?: ResurrectionRuleSetConfig;
  isModified?: boolean;
}

export interface CalibrationDataResponse {
  success?: boolean;
  pipelines: CalibrationPipeline[];
  lead_statuses: Array<{ id: string; label: string; is_active?: boolean }>;
  teams: Array<{ id: string; name: string }>;
  team_scope?: TeamScope;
  activity_types: Array<{ type: string; label: string; is_human: boolean }>;
  lead_attributes?: CalibrationAttribute[];
  deal_attributes?: CalibrationAttribute[];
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
      presets: CalibrationPresetRuleSet[];
    };
    lead_resurrection?: {
      presets: CalibrationPresetRuleSet[];
    };
  };
  filterable_attributes?: FilterableAttribute[];
}

export interface AgentConfigurationRecord {
  id: string;
  agent_type: string;
  pipeline_id: string | null;
  configuration: {
    is_active?: boolean;
    teams?: TeamScope;
    scope?: {
      active_statuses?: string[];
      active_stages?: string[];
      date_filters?: unknown[];
      custom_filters?: unknown[];
      teams?: TeamScope;
    };
  } | null;
  signals_to_watch: AgentSignal[] | null;
  updated_at?: string | null;
}

export interface ActiveAgentRuleRecord {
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

export interface ResurrectionRuleSetRecord {
  id: string;
  agent_configuration_id: string;
  name: string;
  enabled: boolean | null;
  is_preset: boolean | null;
  preset_id: string | null;
  is_modified: boolean | null;
  config: ResurrectionRuleSetConfig;
}

export interface AgentsSettingsResponse {
  configurations?: AgentConfigurationRecord[];
  active_rules?: ActiveAgentRuleRecord[];
  resurrection_rules?: ResurrectionRuleSetRecord[];
  organized: {
    lead_monitor: {
      config: AgentConfigurationRecord;
      rules: ActiveAgentRuleRecord[];
      is_enabled: boolean;
    } | null;
    deal_guardians: Array<{
      config: AgentConfigurationRecord;
      rules: ActiveAgentRuleRecord[];
      is_enabled: boolean;
    }>;
    phoenix: {
      config: AgentConfigurationRecord;
      rule_sets: ResurrectionRuleSetRecord[];
    } | null;
    ember: {
      config: AgentConfigurationRecord;
      rule_sets: ResurrectionRuleSetRecord[];
    } | null;
  };
}

export interface SettingsAgentsQueryData {
  calibration: CalibrationDataResponse;
  settings: AgentsSettingsResponse;
}
