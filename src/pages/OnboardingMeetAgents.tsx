import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Users, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { devLog } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { fetchWithAuth } from '@/lib/api';
import { toCanonicalCrmOptions } from '@/lib/crm-options';
import {
  OnboardingAgentCard,
  AgentAdjustModal,
  DealGuardianSettings,
  LeadMonitorSettings,
  ResurrectionAdjustModal,
  PresetRuleSet,
  CustomRuleSet,
  ResurrectionRuleBuilderModal,
  ResurrectionRuleSetConfig,
} from '@/components/onboarding';
import { IrisRulesModal } from '@/components/IrisRulesModal';
import { AtlasRulesModal } from '@/components/AtlasRulesModal';
import { SignalConfig } from '@/components/natural-language-builder/EnhancedMagicMultiSelect';
import { SEMANTIC_TAGS } from '@/components/natural-language-builder/types';
import { DEAL_SEMANTIC_TAGS } from '@/components/natural-language-builder/deal-types';
import { AGENT_METADATA } from '@/lib/agents';
import type { RuleStructure, PipelineRuleSet, SignalForAPI } from '@/lib/ruleGeneration';
import { buildApiRulesFromSentenceRules, normalizeValue } from '@/lib/ruleTransform';
import type { SentenceRuleData } from '@/components/natural-language-builder/types';
import {
  DEFAULT_LEAD_RULE_STRUCTURE,
  DEFAULT_DEAL_RULE_STRUCTURE,
  generateAPIRulesFromStructure,
  generateUIRulesFromStructure,
  generateDealUIRulesFromStructure,
  extractSimpleSettings,
  buildSignalsFromList,
  cloneStructure,
  generateBulletPointsFromStructure,
} from '@/lib/ruleGeneration';

// Agent avatar imports
import atlasAvatar from '@/assets/agents/atlas.svg';
import irisAvatar from '@/assets/agents/iris.svg';
import phoenixAvatar from '@/assets/agents/phoenix.svg';
import emberAvatar from '@/assets/agents/ember.svg';

// API endpoints
const FINISH_SETUP_URL = '/api/onboarding/finish-setup';
const GET_CALIBRATION_DATA_URL = '/api/onboarding/get-calibration-data';

/**
 * Deep comparison for resurrection rule configs.
 * Returns true if configs are equal, false if they differ.
 */
function areConfigsEqual(
  a: ResurrectionRuleSetConfig | undefined,
  b: ResurrectionRuleSetConfig | undefined
): boolean {
  if (!a || !b) return a === b;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Check if a signal requires keyword configuration but hasn't been configured.
 * Returns true if the signal is selected AND requires keywords AND has no keywords configured.
 */
function signalNeedsConfiguration(
  signalName: string,
  signalConfig: Record<string, SignalConfig>,
  selectedSignals: string[]
): boolean {
  const configurableSignals = ['Track other keywords', 'Evaluating Competition'];
  if (!configurableSignals.includes(signalName)) return false;
  if (!selectedSignals.includes(signalName)) return false;
  return (signalConfig[signalName]?.keywords?.length || 0) === 0;
}

// Shared helper types for onboarding data flow
interface CrmOption {
  value: string;
  label: string;
  [key: string]: unknown;
}

/** Filter objects from scope filter modals (date + custom filters) */
interface ScopeFilter {
  field?: string;
  property?: string;
  operator: string;
  value?: string | string[] | number | boolean;
  duration_days?: number;
  unit?: string;
  [key: string]: unknown;
}

/** Individual monitoring rule generated for a lead status or deal stage */
interface MonitoringRule {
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

/** Payload sent to finish-setup API endpoint */
interface OnboardingPayload {
  team_scope: { mode: 'all' | 'selected'; included_ids: string[] };
  agents: {
    deal_guardian_enabled: boolean;
    lead_monitor_enabled: boolean;
    deal_guardians?: Array<{
      pipeline_id: string;
      pipeline_label: string;
      active_stages: string[];
      date_filters: ScopeFilter[];
      custom_filters: ScopeFilter[];
      rule_set: unknown[];
      signals_to_watch: SignalForAPI[] | string[];
    }>;
    lead_monitor?: {
      active_statuses: string[];
      date_filters: ScopeFilter[];
      custom_filters: ScopeFilter[];
      rule_set: unknown[];
      signals_to_watch: SignalForAPI[] | string[];
    };
    phoenix: {
      presets: Array<{
        id: string;
        enabled: boolean;
        is_modified: boolean;
        config: ResurrectionRuleSetConfig | undefined;
      }>;
      custom: Array<{
        name: string;
        enabled: boolean;
        config: ResurrectionRuleSetConfig;
      }>;
    };
    ember: {
      presets: Array<{
        id: string;
        enabled: boolean;
        is_modified: boolean;
        config: ResurrectionRuleSetConfig | undefined;
      }>;
      custom: Array<{
        name: string;
        enabled: boolean;
        config: ResurrectionRuleSetConfig;
      }>;
    };
  };
}

// Types for API response
interface OnboardingAttribute {
  key: string;
  label: string;
  data_type: string;
  options: CrmOption[] | null;
  supported_operators: string[] | null;
  onboarding_operators?: string[] | null;
  nested_attributes?: OnboardingAttribute[];
}

interface CalibrationDataResponse {
  success: boolean;
  pipelines: Array<{
    id: string;
    name: string;
    stages: Array<{ id: string; label: string; is_closed: boolean }>;
  }>;
  lead_statuses: Array<{ id: string; label: string }>;
  lead_attributes: OnboardingAttribute[];
  deal_attributes: OnboardingAttribute[];
  teams: Array<{ id: string; name: string }>;
  team_scope: { mode: 'all' | 'selected'; included_ids: string[] };
  activity_types: Array<{ type: string; label: string; is_human: boolean }>;
  default_rules: {
    lead_monitor: {
      active_statuses: string[];
      rule_set: unknown[];
      default_rule_structure?: RuleStructure;
    };
    deal_guardians: Array<{
      pipeline_id: string;
      pipeline_label: string;
      active_stages: string[];
      rule_set: unknown[];
      default_rule_structure?: RuleStructure;
    }>;
    deal_resurrection?: {
      presets: PresetRuleSet[];
    };
    lead_resurrection?: {
      presets: PresetRuleSet[];
    };
  };
}

const OnboardingMeetAgents = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { workspaceId, onboardingStep, isLoading } = useAuth();

  // Loading state for submit - declared early for route guard
  const [isStarting, setIsStarting] = useState(false);

  // Route guard: redirect based on onboarding step
  // Note: Skip redirect when isStarting is true to allow navigation to success page
  useEffect(() => {
    if (isLoading || isStarting) return;

    if (onboardingStep === 'completed') {
      navigate('/home', { replace: true });
    } else if (onboardingStep === 'connect_crm') {
      navigate('/onboarding/connect-crm', { replace: true });
    } else if (onboardingStep === 'import_scope') {
      navigate('/onboarding/import-scope', { replace: true });
    }
  }, [onboardingStep, isLoading, isStarting, navigate]);

  // Get state from navigation (passed from Step 2)
  const navState = location.state as {
    selectedActivities?: string[];
    teams?: Array<{ id: string; name: string }>;
    teamScope?: { mode: 'all' | 'selected'; included_ids: string[] };
  } | null;

  // Agent enabled states
  const [dealGuardianEnabled, setDealGuardianEnabled] = useState(true);
  const [leadMonitorEnabled, setLeadMonitorEnabled] = useState(true);

  // Agent settings
  const [dealGuardianSettings, setDealGuardianSettings] = useState<DealGuardianSettings>({
    inactivityDays: 7,
    stalledDays: 21,
    valueThreshold: 0,
    competitorMentions: true,
    otherKeywords: false,
  });

  const [leadMonitorSettings, setLeadMonitorSettings] = useState<LeadMonitorSettings>({
    inactivityDays: 7,
    highPotentialInactive: true,
  });

  // Modal states
  const [adjustModalAgent, setAdjustModalAgent] = useState<
    'deal-guardian' | 'lead-monitor' | 'deal-resurrection' | 'lead-resurrection' | null
  >(null);
  const [irisRulesOpen, setIrisRulesOpen] = useState(false);
  const [atlasRulesOpen, setAtlasRulesOpen] = useState(false);
  const [previousAdjustModal, setPreviousAdjustModal] = useState<
    'deal-guardian' | 'lead-monitor' | 'deal-resurrection' | 'lead-resurrection' | null
  >(null);

  // Data from backend API
  const [calibrationData, setCalibrationData] = useState<CalibrationDataResponse | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isRedirecting, setIsRedirecting] = useState(false);

  // Teams and activities (from navState or API fallback)
  const [_teams, setTeams] = useState<Array<{ id: string; name: string }>>([]);
  const [teamScope, setTeamScope] = useState<{ mode: 'all' | 'selected'; included_ids: string[] }>({
    mode: 'all',
    included_ids: [],
  });
  const [monitoredActivities, setMonitoredActivities] = useState<
    Array<{ type: string; label: string; is_human: boolean }>
  >([]);

  // AI Rules saved state (for advanced configuration)
  // Initialize with default semantic tags so sync effects don't override to empty
  const [savedLeadMonitorRules, setSavedLeadMonitorRules] = useState<unknown[]>([]);
  const [savedLeadMonitorSignals, setSavedLeadMonitorSignals] = useState<string[]>(() => [
    ...SEMANTIC_TAGS,
  ]);
  const [savedDealGuardianRuleSets, setSavedDealGuardianRuleSets] = useState<PipelineRuleSet[]>([]);

  // Global signal config shared across all modals (one global set of keywords)
  const [globalSignalConfig, setGlobalSignalConfig] = useState<Record<string, SignalConfig>>({
    'Track other keywords': { keywords: [], trackOther: false },
    'Evaluating Competition': { keywords: [], trackOther: false },
  });

  // User-modified scope state (from filter modals)
  // These override the default scopes from calibrationData when user makes changes
  const [userLeadScope, setUserLeadScope] = useState<{
    active_statuses: string[];
    date_filters: ScopeFilter[];
    custom_filters: ScopeFilter[];
  } | null>(null);

  const [userDealScopes, setUserDealScopes] = useState<Array<{
    pipeline_id: string;
    is_active: boolean;
    active_stages: string[];
    date_filters: ScopeFilter[];
    custom_filters: ScopeFilter[];
  }> | null>(null);

  // NEW: Rule structure state (replaces complex rule sync logic)
  const [leadRuleStructure, setLeadRuleStructure] = useState<RuleStructure>(
    DEFAULT_LEAD_RULE_STRUCTURE
  );

  // Phoenix (Deal Resurrection) state - loaded from API
  const [phoenixPresetRules, setPhoenixPresetRules] = useState<PresetRuleSet[]>([]);
  const [phoenixCustomRules, setPhoenixCustomRules] = useState<CustomRuleSet[]>([]);
  // Track user modifications to preset configs (keyed by preset id)
  const [phoenixModifiedConfigs, setPhoenixModifiedConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});
  // Store original preset configs from API for comparison
  const [phoenixOriginalConfigs, setPhoenixOriginalConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});

  // Ember (Lead Resurrection) state - loaded from API
  const [emberPresetRules, setEmberPresetRules] = useState<PresetRuleSet[]>([]);
  const [emberCustomRules, setEmberCustomRules] = useState<CustomRuleSet[]>([]);
  // Track user modifications to preset configs (keyed by preset id)
  const [emberModifiedConfigs, setEmberModifiedConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});
  // Store original preset configs from API for comparison
  const [emberOriginalConfigs, setEmberOriginalConfigs] = useState<
    Record<string, ResurrectionRuleSetConfig>
  >({});

  // Modal state for resurrection rule builder
  const [resurrectionBuilderModal, setResurrectionBuilderModal] = useState<{
    open: boolean;
    agentType: 'phoenix' | 'ember';
    mode: 'create' | 'edit-preset' | 'edit-custom';
    presetId?: string;
    editingConfig?: ResurrectionRuleSetConfig;
    editingId?: string;
  }>({ open: false, agentType: 'phoenix', mode: 'create' });

  const [dealRuleStructure, setDealRuleStructure] = useState<RuleStructure>(
    DEFAULT_DEAL_RULE_STRUCTURE
  );

  // Track if user has customized rules in Advanced Rules modal
  const [isLeadCustomized, setIsLeadCustomized] = useState(false);
  const [isDealCustomized, setIsDealCustomized] = useState(false);

  // Custom rules from Advanced Rules modal (only set when user makes changes there)
  const [customLeadRules, setCustomLeadRules] = useState<unknown[] | null>(null);
  const [customDealRuleSets, setCustomDealRuleSets] = useState<unknown[] | null>(null);

  // Initialize from navigation state (passed from Step 2)
  useEffect(() => {
    if (navState) {
      if (navState.teams) {
        setTeams(navState.teams);
      }
      if (navState.teamScope) {
        setTeamScope(navState.teamScope);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Only run once on mount — navState is a snapshot from navigation

  // Fetch calibration data from API on mount.
  // Keep polling while CRM metadata is still being written by fetch-metadata.
  useEffect(() => {
    if (!workspaceId) return;

    let retryCount = 0;
    const maxRetries = 20;
    const retryDelay = 2000; // 2 seconds between retries (~40s max wait)
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const fetchCalibrationData = async () => {
      if (cancelled) return;
      setIsLoadingData(true);
      try {
        console.info('[OnboardingMeetAgents] Fetching calibration data...');
        const response = await fetchWithAuth(GET_CALIBRATION_DATA_URL, {
          method: 'GET',
        });

        console.info('[OnboardingMeetAgents] Response status:', response.status);

        if (!response.ok) {
          throw new Error(`Failed to fetch calibration data: ${response.status}`);
        }

        const data: CalibrationDataResponse = await response.json();

        console.info('[OnboardingMeetAgents] Received data:', {
          pipelinesCount: data.pipelines?.length || 0,
          leadStatusesCount: data.lead_statuses?.length || 0,
          teamsCount: data.teams?.length || 0,
          dealGuardiansCount: data.default_rules?.deal_guardians?.length || 0,
        });

        // Check if essential data is missing (Inngest job may still be running)
        const hasPipelines = data.pipelines && data.pipelines.length > 0;
        const hasStages = data.pipelines?.some((p) => p.stages && p.stages.length > 0);

        if (!hasPipelines || !hasStages) {
          console.info(
            '[OnboardingMeetAgents] Missing pipeline/stage data, retry count:',
            retryCount
          );
          if (retryCount < maxRetries) {
            retryCount++;
            console.info(
              `[OnboardingMeetAgents] Retrying in ${retryDelay}ms (attempt ${retryCount}/${maxRetries})...`
            );
            retryTimer = setTimeout(fetchCalibrationData, retryDelay);
            return;
          }
          throw new Error('CRM metadata is still syncing (pipelines/stages unavailable)');
        }

        if (cancelled) return;
        setCalibrationData(data);

        // If navState doesn't have teams/activities, use API fallback
        if (!navState?.teams && data.teams) {
          setTeams(data.teams);
        }
        if (!navState?.teamScope && data.team_scope) {
          setTeamScope(data.team_scope);
        }
        // Always load activity types from API
        if (data.activity_types) {
          setMonitoredActivities(data.activity_types);
        }

        // Initialize rule structures from API response (if available)
        if (data.default_rules?.lead_monitor?.default_rule_structure) {
          setLeadRuleStructure(data.default_rules.lead_monitor.default_rule_structure);
        }
        const firstDealGuardian = data.default_rules?.deal_guardians?.[0];
        if (firstDealGuardian?.default_rule_structure) {
          setDealRuleStructure(firstDealGuardian.default_rule_structure);
        }

        // DON'T initialize savedDealGuardianRuleSets here - let generatedDealRuleSets
        // provide the initial rules via initialRuleSets prop. savedDealGuardianRuleSets
        // should only be populated when user makes changes in the advanced modal.

        // Also sync legacy settings from rule structure for backward compatibility
        if (data.default_rules?.lead_monitor?.default_rule_structure) {
          const leadSettings = extractSimpleSettings(
            data.default_rules.lead_monitor.default_rule_structure
          );
          setLeadMonitorSettings((prev) => ({
            ...prev,
            inactivityDays: leadSettings.atRiskDays,
          }));
        }
        if (firstDealGuardian?.default_rule_structure) {
          const dealSettings = extractSimpleSettings(firstDealGuardian.default_rule_structure);
          setDealGuardianSettings((prev) => ({
            ...prev,
            inactivityDays: dealSettings.atRiskDays,
            stalledDays: dealSettings.stalledDays,
            competitorMentions: dealSettings.competitorMentions,
            otherKeywords: dealSettings.otherKeywords,
          }));
        }

        // Initialize Phoenix presets from API
        if (data.default_rules?.deal_resurrection?.presets) {
          setPhoenixPresetRules(
            data.default_rules.deal_resurrection.presets.map((p) => ({
              ...p,
              isModified: false,
            }))
          );
          // Store original configs for comparison when user saves
          const originalConfigs: Record<string, ResurrectionRuleSetConfig> = {};
          data.default_rules.deal_resurrection.presets.forEach((p) => {
            if (p.config) {
              originalConfigs[p.id] = p.config;
            }
          });
          setPhoenixOriginalConfigs(originalConfigs);
        }

        // Initialize Ember presets from API
        if (data.default_rules?.lead_resurrection?.presets) {
          setEmberPresetRules(
            data.default_rules.lead_resurrection.presets.map((p) => ({
              ...p,
              isModified: false,
            }))
          );
          // Store original configs for comparison when user saves
          const originalConfigs: Record<string, ResurrectionRuleSetConfig> = {};
          data.default_rules.lead_resurrection.presets.forEach((p) => {
            if (p.config) {
              originalConfigs[p.id] = p.config;
            }
          });
          setEmberOriginalConfigs(originalConfigs);
        }

        console.info('[OnboardingMeetAgents] Data loaded successfully');
        setIsLoadingData(false);
      } catch (error) {
        if (cancelled) return;
        devLog.error('[OnboardingMeetAgents] Error fetching calibration data:', error);
        console.error('[OnboardingMeetAgents] Error:', error);
        setIsLoadingData(false);
        setIsRedirecting(true);
        toast.error('Failed to load configuration data. Taking you back...');
        setTimeout(() => {
          navigate('/onboarding/import-scope');
        }, 2000);
      }
    };

    fetchCalibrationData();

    return () => {
      cancelled = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, navigate]); // navState is a snapshot — intentionally excluded to avoid re-fetches

  const handleStartMonitoring = async () => {
    if (!workspaceId) {
      toast.error('Workspace ID is missing. Please try again.');
      return;
    }

    setIsStarting(true);

    try {
      const payload = buildPayload();

      // ========== DEBUG LOGGING ==========
      console.info('[StartMonitoring] Payload Debug');
      console.info('Full Payload:', JSON.stringify(payload, null, 2));
      console.info('Team Scope:', payload.team_scope);
      console.info('Agents Enabled:', {
        deal_guardian: payload.agents.deal_guardian_enabled,
        lead_monitor: payload.agents.lead_monitor_enabled,
      });

      if (payload.agents.deal_guardians) {
        console.info('Deal Guardians (Atlas)');
        payload.agents.deal_guardians.forEach((guardian, idx: number) => {
          console.info(`Pipeline ${idx + 1}:`, {
            pipeline_id: guardian.pipeline_id,
            pipeline_label: guardian.pipeline_label,
            active_stages: guardian.active_stages,
            rule_count: guardian.rule_set?.length || 0,
            signals: guardian.signals_to_watch,
          });
          console.info(`  Rules:`, guardian.rule_set);
        });
      }

      if (payload.agents.lead_monitor) {
        console.info('Lead Monitor (Iris)');
        console.info('Active Statuses:', payload.agents.lead_monitor.active_statuses);
        console.info('Rule Count:', payload.agents.lead_monitor.rule_set?.length || 0);
        console.info('Rules:', payload.agents.lead_monitor.rule_set);
        console.info('Signals:', payload.agents.lead_monitor.signals_to_watch);
      }

      if (payload.agents.phoenix) {
        console.info('Phoenix (Deal Resurrection)');
        console.info('Presets:', payload.agents.phoenix.presets);
        console.info('Custom Rules:', payload.agents.phoenix.custom);
      }

      if (payload.agents.ember) {
        console.info('Ember (Lead Resurrection)');
        console.info('Presets:', payload.agents.ember.presets);
        console.info('Custom Rules:', payload.agents.ember.custom);
      }
      // ========== END DEBUG LOGGING ==========

      const response = await fetchWithAuth(FINISH_SETUP_URL, {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      const result = await response.json();

      // ========== DEBUG LOGGING ==========
      console.info(
        '[StartMonitoring] Response Status:',
        response.status,
        response.ok ? 'OK' : 'FAIL'
      );
      console.info('[StartMonitoring] Result:', result);
      if (result.inngest_run_id) {
        console.info('[StartMonitoring] Inngest Run ID:', result.inngest_run_id);
      }
      // ========== END DEBUG LOGGING ==========

      if (!response.ok) {
        throw new Error(result.message || `Request failed: ${response.status}`);
      }

      navigate('/onboarding/success', {
        state: {
          inngestRunId: result.inngest_run_id,
        },
      });
    } catch (error) {
      devLog.error('[OnboardingMeetAgents] Error:', error);
      console.error('❌ [StartMonitoring] Error:', error);
      toast.error(
        error instanceof Error ? error.message : 'Failed to start monitoring. Please try again.'
      );
    } finally {
      setIsStarting(false);
    }
  };

  const buildPayload = () => {
    const payload: OnboardingPayload = {
      // Team scope for all agents
      team_scope: teamScope,
      // Agents configuration based on enabled state
      agents: {
        deal_guardian_enabled: dealGuardianEnabled,
        lead_monitor_enabled: leadMonitorEnabled,
        // Phoenix (Deal Resurrection) configuration
        phoenix: {
          presets: phoenixPresetRules.map((preset) => ({
            id: preset.id,
            enabled: preset.enabled,
            is_modified: preset.isModified || false,
            config: phoenixModifiedConfigs[preset.id] || preset.config,
          })),
          // Include all custom rules with their enabled status (don't filter out disabled ones)
          custom: phoenixCustomRules.map((custom) => ({
            name: custom.name,
            enabled: custom.enabled,
            config: custom.config,
          })),
        },
        // Ember (Lead Resurrection) configuration
        ember: {
          presets: emberPresetRules.map((preset) => ({
            id: preset.id,
            enabled: preset.enabled,
            is_modified: preset.isModified || false,
            config: emberModifiedConfigs[preset.id] || preset.config,
          })),
          // Include all custom rules with their enabled status (don't filter out disabled ones)
          custom: emberCustomRules.map((custom) => ({
            name: custom.name,
            enabled: custom.enabled,
            config: custom.config,
          })),
        },
      },
    };

    // Use calibration data for default rules
    if (calibrationData) {
      // Build deal_guardians based on enabled state
      if (dealGuardianEnabled) {
        // Use custom rules from Advanced Rules modal if user has customized
        if (isDealCustomized && customDealRuleSets && customDealRuleSets.length > 0) {
          // Transform PipelineRuleSet[] (UI format) → DealGuardianPayload[] (API format)
          const typedRuleSets = customDealRuleSets as PipelineRuleSet[];
          payload.agents.deal_guardians = typedRuleSets.map((ruleSet) => {
            // Build ID↔label maps for this pipeline's stages
            const pipeline = calibrationData.pipelines.find(
              (p) => String(p.id) === String(ruleSet.pipeline_id)
            );
            const stageIdByLabel = new Map<string, string>();
            const stageLabelById = new Map<string, string>();
            for (const stage of pipeline?.stages || []) {
              stageIdByLabel.set(normalizeValue(stage.label), stage.id);
              stageLabelById.set(stage.id, stage.label);
            }

            // Transform sentence rules → API rules
            const apiRules = buildApiRulesFromSentenceRules(
              ruleSet.rules,
              'deal',
              stageIdByLabel,
              stageLabelById
            );

            // Transform signals with keyword enrichment
            const signals = buildSignalsFromList(ruleSet.signals || [], globalSignalConfig);

            // Get active_stages and filters from user scope or effectiveDealGuardiansData
            const effectiveGuardians = effectiveDealGuardiansData();
            const matchingGuardian = effectiveGuardians?.find(
              (g) => String(g.pipeline_id) === String(ruleSet.pipeline_id)
            );
            const userScope = userDealScopes?.find(
              (s) => String(s.pipeline_id) === String(ruleSet.pipeline_id)
            );
            const dateFilters = userScope?.date_filters?.length
              ? userScope.date_filters
              : [{ property: 'hs_lastmodifieddate', duration_days: 30, operator: 'last_n_days' }];
            const customFilters = userScope?.custom_filters || [];

            return {
              pipeline_id: ruleSet.pipeline_id,
              pipeline_label: ruleSet.pipeline || pipeline?.name || ruleSet.pipeline_id,
              active_stages:
                matchingGuardian?.active_stages ||
                pipeline?.stages.filter((s) => !s.is_closed).map((s) => s.id) ||
                [],
              date_filters: dateFilters,
              custom_filters: customFilters,
              rule_set: apiRules,
              signals_to_watch: signals,
            };
          });
        } else {
          // Generate rules from rule structure × active stages
          const effectiveGuardians = effectiveDealGuardiansData();
          if (effectiveGuardians) {
            payload.agents.deal_guardians = effectiveGuardians.map((guardian) => {
              // Get stages with labels for rule generation
              const pipeline = calibrationData.pipelines.find(
                (p) => String(p.id) === String(guardian.pipeline_id)
              );
              const stagesWithLabels = guardian.active_stages
                .map((stageId) => {
                  const stage = pipeline?.stages.find((s) => String(s.id) === String(stageId));
                  return stage ? { id: stageId, label: stage.label } : null;
                })
                .filter(Boolean) as Array<{ id: string; label: string }>;

              // Generate rules from structure
              const generatedRules = generateAPIRulesFromStructure(
                stagesWithLabels,
                dealRuleStructure,
                'deal'
              );

              // Build signals from the full saved signals list with keywords
              // Use DEAL_SEMANTIC_TAGS as the default list for deal guardians
              const signals = buildSignalsFromList(DEAL_SEMANTIC_TAGS, globalSignalConfig);

              // Get date_filters and custom_filters from user scope if available
              const userScope = userDealScopes?.find((s) => s.pipeline_id === guardian.pipeline_id);
              const dateFilters = userScope?.date_filters?.length
                ? userScope.date_filters
                : [{ property: 'hs_lastmodifieddate', duration_days: 30, operator: 'last_n_days' }];
              const customFilters = userScope?.custom_filters || [];

              return {
                pipeline_id: guardian.pipeline_id,
                pipeline_label: guardian.pipeline_label,
                active_stages: guardian.active_stages,
                date_filters: dateFilters,
                custom_filters: customFilters,
                rule_set: generatedRules,
                signals_to_watch: signals,
              };
            });
          }
        }
      }

      // Build lead_monitor based on enabled state
      if (leadMonitorEnabled) {
        const effectiveLead = effectiveLeadMonitorData();

        // Get date_filters and custom_filters from user scope if available
        const leadDateFilters = userLeadScope?.date_filters?.length
          ? userLeadScope.date_filters
          : [{ property: 'lastmodifieddate', duration_days: 30, operator: 'last_n_days' }];
        const leadCustomFilters = userLeadScope?.custom_filters || [];

        // Use custom rules from Advanced Rules modal if user has customized
        if (isLeadCustomized && customLeadRules && customLeadRules.length > 0) {
          // Build ID↔label maps for lead statuses
          const leadIdByLabel = new Map<string, string>();
          const leadLabelById = new Map<string, string>();
          for (const status of calibrationData.lead_statuses) {
            leadIdByLabel.set(normalizeValue(status.label), status.id);
            leadLabelById.set(status.id, status.label);
          }

          // Transform sentence rules → API rules
          const typedLeadRules = customLeadRules as SentenceRuleData[];
          const apiLeadRules = buildApiRulesFromSentenceRules(
            typedLeadRules,
            'lead',
            leadIdByLabel,
            leadLabelById
          );

          // Transform signals with keyword enrichment
          const signals = buildSignalsFromList(savedLeadMonitorSignals, globalSignalConfig);

          payload.agents.lead_monitor = {
            active_statuses:
              effectiveLead?.active_statuses ||
              calibrationData.default_rules.lead_monitor.active_statuses,
            date_filters: leadDateFilters,
            custom_filters: leadCustomFilters,
            rule_set: apiLeadRules,
            signals_to_watch: signals,
          };
        } else if (effectiveLead) {
          // Get statuses with labels for rule generation
          const statusesWithLabels = effectiveLead.active_statuses
            .map((statusId) => {
              const status = calibrationData.lead_statuses.find(
                (s) => String(s.id) === String(statusId)
              );
              return status ? { id: statusId, label: status.label } : null;
            })
            .filter(Boolean) as Array<{ id: string; label: string }>;

          // Generate rules from structure
          const generatedRules = generateAPIRulesFromStructure(
            statusesWithLabels,
            leadRuleStructure,
            'lead'
          );

          // Build signals from the full saved signals list with keywords
          // Use savedLeadMonitorSignals (defaults to SEMANTIC_TAGS if not customized)
          const signals = buildSignalsFromList(savedLeadMonitorSignals, globalSignalConfig);

          payload.agents.lead_monitor = {
            active_statuses: effectiveLead.active_statuses,
            date_filters: leadDateFilters,
            custom_filters: leadCustomFilters,
            rule_set: generatedRules,
            signals_to_watch: signals,
          };
        }
      }
    }

    return payload;
  };

  const handleAdvancedRules = (agent: 'leads' | 'deals') => {
    setPreviousAdjustModal(adjustModalAgent);
    if (agent === 'leads') {
      setIrisRulesOpen(true);
    } else {
      setAtlasRulesOpen(true);
    }
  };

  const handleIrisRulesClose = (open: boolean) => {
    setIrisRulesOpen(open);
    if (!open && previousAdjustModal) {
      setAdjustModalAgent(previousAdjustModal);
      setPreviousAdjustModal(null);
    }
  };

  const handleAtlasRulesClose = (open: boolean) => {
    setAtlasRulesOpen(open);
    if (!open && previousAdjustModal) {
      setAdjustModalAgent(previousAdjustModal);
      setPreviousAdjustModal(null);
    }
  };

  // Handler for signal config changes that updates global state
  const handleGlobalSignalConfigChange = (
    signalName: string,
    keywords: string[],
    trackOther: boolean
  ) => {
    setGlobalSignalConfig((prev) => ({
      ...prev,
      [signalName]: { keywords, trackOther },
    }));
  };

  // Helper: Generate default lead monitor rules for given statuses
  const generateLeadRulesForStatuses = (statusIds: string[]): MonitoringRule[] => {
    if (!calibrationData) return [];

    // Map status IDs to { id, label } using calibrationData.lead_statuses
    const statuses = statusIds
      .map((id) => calibrationData.lead_statuses.find((s) => s.id === id))
      .filter(Boolean)
      .map((s) => ({ id: s!.id, label: s!.label }));

    const rules: MonitoringRule[] = [];
    statuses.forEach((status) => {
      // At Risk rule
      rules.push({
        status_id: status.id,
        label: status.label,
        bucket: 'At Risk',
        conditions: [
          {
            property: 'time_in_status',
            operator: 'gte',
            value: leadMonitorSettings.inactivityDays,
            unit: 'days',
          },
          {
            property: 'human_activity_count',
            operator: 'eq',
            value: 0,
            window_value: leadMonitorSettings.inactivityDays,
          },
          { property: 'has_future_task', operator: 'eq', value: false },
        ],
      });
      // Stalled rule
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
  };

  // Helper: Generate default deal guardian rules for given stages
  const generateDealRulesForStages = (stageIds: string[], pipelineId: string): MonitoringRule[] => {
    if (!calibrationData) return [];

    // Find the pipeline and its stages
    const pipeline = calibrationData.pipelines.find((p) => String(p.id) === String(pipelineId));
    if (!pipeline) {
      devLog.log('[generateDealRulesForStages] Pipeline not found:', pipelineId);
      return [];
    }

    // Map stage IDs to { id, label } - use string comparison for robustness
    const stages = stageIds
      .map((id) => pipeline.stages.find((s) => String(s.id) === String(id)))
      .filter(Boolean)
      .map((s) => ({ id: s!.id, label: s!.label }));

    devLog.log('[generateDealRulesForStages] stageIds:', stageIds, 'mapped stages:', stages);

    const rules: MonitoringRule[] = [];
    stages.forEach((stage) => {
      // At Risk rule
      rules.push({
        stage_id: stage.id,
        label: stage.label,
        bucket: 'At Risk',
        conditions: [
          {
            property: 'time_in_stage',
            operator: 'gte',
            value: dealGuardianSettings.inactivityDays,
            unit: 'days',
          },
          {
            property: 'human_activity_count',
            operator: 'eq',
            value: 0,
            window_value: dealGuardianSettings.inactivityDays,
          },
          { property: 'has_future_task', operator: 'eq', value: false },
        ],
      });
      // Stalled rule
      rules.push({
        stage_id: stage.id,
        label: stage.label,
        bucket: 'Stalled',
        conditions: [
          {
            property: 'time_in_stage',
            operator: 'gte',
            value: dealGuardianSettings.stalledDays,
            unit: 'days',
          },
          {
            property: 'human_activity_count',
            operator: 'gte',
            value: 4,
            window_value: dealGuardianSettings.stalledDays,
          },
        ],
      });
    });
    return rules;
  };

  // Handler: When user changes lead scope from filter modal
  const handleLeadScopeChange = (scope: {
    active_statuses: string[];
    date_filters: ScopeFilter[];
    custom_filters: ScopeFilter[];
  }) => {
    setUserLeadScope(scope);

    // Regenerate rules for the updated statuses (only if Advanced Rules haven't been customized)
    // Rules will be used in initialData for AIRulesConfigurationModal
    // No need to save to savedLeadMonitorRules since user hasn't opened Advanced Rules yet
    if (savedLeadMonitorRules.length === 0) {
      generateLeadRulesForStatuses(scope.active_statuses);
    }
  };

  // Handler: When user changes deal scope from filter modal
  const handleDealScopeChange = (
    scopes: Array<{
      pipeline_id: string;
      is_active: boolean;
      active_stages: string[];
      date_filters: ScopeFilter[];
      custom_filters: ScopeFilter[];
    }>
  ) => {
    setUserDealScopes(scopes);

    // Rules will be regenerated dynamically in the computed initialData for AIRulesConfigurationModal
    // based on the user's scope selections
  };

  // Compute effective lead monitor data for Advanced Rules modal
  // Uses userLeadScope if modified, otherwise falls back to calibrationData defaults
  const effectiveLeadMonitorData = ():
    | { active_statuses: string[]; rule_set: unknown[]; signals_to_watch: string[] }
    | undefined => {
    if (!calibrationData?.default_rules?.lead_monitor) return undefined;

    const defaultSignals =
      (calibrationData.default_rules.lead_monitor as { signals_to_watch?: string[] })
        .signals_to_watch || [];

    // If user has modified the scope, regenerate rules
    if (userLeadScope) {
      // Extract active statuses from various sources:
      // 1. Direct active_statuses array (from is_any_of filter selections)
      // 2. custom_filters with is_any_of (legacy/explicit inclusion)
      // 3. custom_filters with is_none_of (compute by exclusion)
      let activeStatusIds = [...userLeadScope.active_statuses];

      devLog.log(
        '[effectiveLeadMonitorData] Processing userLeadScope:',
        '- active_statuses:',
        userLeadScope.active_statuses,
        '- custom_filters:',
        userLeadScope.custom_filters
      );

      if (userLeadScope.custom_filters?.length > 0) {
        // Check for is_any_of filter on lead status
        const isAnyOfFilter = userLeadScope.custom_filters.find(
          (f) => f.field === 'hs_lead_status' && f.operator === 'is_any_of'
        );
        if (isAnyOfFilter) {
          const rawValue = isAnyOfFilter.value;
          const includedStatusIds = (Array.isArray(rawValue) ? rawValue : [rawValue]).map(String);
          activeStatusIds = includedStatusIds;
          devLog.log(
            '[effectiveLeadMonitorData] Using is_any_of from custom_filters:',
            includedStatusIds
          );
        }
        // If no is_any_of and active_statuses is empty, check for is_none_of (compute by exclusion)
        else if (activeStatusIds.length === 0) {
          const isNoneOfFilter = userLeadScope.custom_filters.find(
            (f) => f.field === 'hs_lead_status' && f.operator === 'is_none_of'
          );
          if (isNoneOfFilter) {
            const excludedStatusIds = Array.isArray(isNoneOfFilter.value)
              ? isNoneOfFilter.value
              : [isNoneOfFilter.value];
            activeStatusIds = calibrationData.lead_statuses
              .filter((s) => !excludedStatusIds.map(String).includes(String(s.id)))
              .map((s) => s.id);
            devLog.log(
              '[effectiveLeadMonitorData] Computed from is_none_of exclusion:',
              activeStatusIds
            );
          }
        }
      }

      // If activeStatusIds is still empty (e.g., user switched to is_any_of but hasn't selected statuses yet),
      // fall back to all lead statuses
      if (activeStatusIds.length === 0) {
        activeStatusIds = calibrationData.lead_statuses.map((s) => s.id);
        devLog.log('[effectiveLeadMonitorData] Fallback to all lead statuses:', activeStatusIds);
      }

      devLog.log('[effectiveLeadMonitorData] Final activeStatusIds:', activeStatusIds);

      return {
        active_statuses: activeStatusIds,
        rule_set: generateLeadRulesForStatuses(activeStatusIds),
        signals_to_watch: defaultSignals,
      };
    }

    // Use default from calibrationData
    return {
      ...calibrationData.default_rules.lead_monitor,
      signals_to_watch: defaultSignals,
    };
  };

  // Compute effective deal guardians data for Advanced Rules modal
  // Uses userDealScopes if modified, otherwise falls back to calibrationData defaults
  const effectiveDealGuardiansData = ():
    | Array<{
        pipeline_id: string;
        pipeline_label: string;
        active_stages: string[];
        rule_set: unknown[];
      }>
    | undefined => {
    if (!calibrationData?.default_rules?.deal_guardians) return undefined;

    // If user has modified the scopes, regenerate rules per pipeline
    if (userDealScopes) {
      devLog.log('[effectiveDealGuardiansData] Processing userDealScopes:', userDealScopes);
      return userDealScopes
        .filter((scope) => scope.is_active) // Only include active pipelines
        .map((scope) => {
          const pipeline = calibrationData.pipelines.find(
            (p) => String(p.id) === String(scope.pipeline_id)
          );

          // Extract active stages from various sources:
          // 1. Direct active_stages array (from is_any_of filter selections)
          // 2. custom_filters with is_any_of (legacy/explicit inclusion)
          // 3. custom_filters with is_none_of (compute by exclusion)
          let activeStageIds = [...scope.active_stages];

          devLog.log(
            '[effectiveDealGuardiansData] Pipeline',
            scope.pipeline_id,
            '- active_stages from scope:',
            scope.active_stages,
            '- custom_filters:',
            scope.custom_filters
          );

          if (scope.custom_filters?.length > 0) {
            // Check for is_any_of filter (user explicitly selected stages to include)
            const isAnyOfFilter = scope.custom_filters.find(
              (f) => f.field === 'dealstage' && f.operator === 'is_any_of'
            );
            if (isAnyOfFilter) {
              const rawStageValue = isAnyOfFilter.value;
              const includedStageIds = (
                Array.isArray(rawStageValue) ? rawStageValue : [rawStageValue]
              ).map(String);
              // Use the explicitly selected stages
              activeStageIds = includedStageIds;
              devLog.log(
                '[effectiveDealGuardiansData] Using is_any_of from custom_filters:',
                includedStageIds
              );
            }
            // If no is_any_of and active_stages is empty, check for is_none_of (compute by exclusion)
            else if (activeStageIds.length === 0) {
              const isNoneOfFilter = scope.custom_filters.find(
                (f) => f.field === 'dealstage' && f.operator === 'is_none_of'
              );
              if (isNoneOfFilter && pipeline) {
                const excludedStageIds = Array.isArray(isNoneOfFilter.value)
                  ? isNoneOfFilter.value
                  : [isNoneOfFilter.value];
                activeStageIds = pipeline.stages
                  .filter((s) => !excludedStageIds.map(String).includes(String(s.id)))
                  .map((s) => s.id);
                devLog.log(
                  '[effectiveDealGuardiansData] Computed from is_none_of exclusion:',
                  activeStageIds
                );
              }
            }
          }

          // If activeStageIds is still empty (e.g., user switched to is_any_of but hasn't selected stages yet),
          // fall back to all non-closed stages for the pipeline
          if (activeStageIds.length === 0 && pipeline) {
            activeStageIds = pipeline.stages.filter((s) => !s.is_closed).map((s) => s.id);
            devLog.log(
              '[effectiveDealGuardiansData] Fallback to all non-closed stages:',
              activeStageIds
            );
          }

          devLog.log(
            '[effectiveDealGuardiansData] Final activeStageIds for pipeline',
            scope.pipeline_id,
            ':',
            activeStageIds
          );

          return {
            pipeline_id: scope.pipeline_id,
            pipeline_label: pipeline?.name || scope.pipeline_id,
            active_stages: activeStageIds,
            rule_set: generateDealRulesForStages(activeStageIds, scope.pipeline_id),
          };
        });
    }

    // Use default from calibrationData
    return calibrationData.default_rules.deal_guardians;
  };

  // Compute active stages by pipeline for AI Rules modal filtering
  // This maps pipeline_id -> array of active stage IDs
  const activeStagesByPipeline = useMemo((): Record<string, string[]> => {
    const effectiveGuardians = effectiveDealGuardiansData();
    if (!effectiveGuardians) return {};

    return effectiveGuardians.reduce(
      (acc, guardian) => {
        acc[guardian.pipeline_id] = guardian.active_stages;
        return acc;
      },
      {} as Record<string, string[]>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userDealScopes, calibrationData]); // effectiveDealGuardiansData reads these same deps

  // Compute active lead statuses for AI Rules modal filtering
  // Uses the same logic as effectiveLeadMonitorData to handle is_none_of
  const activeLeadStatuses = useMemo((): string[] => {
    if (!calibrationData) return [];

    if (userLeadScope) {
      // Extract active statuses from various sources
      let activeStatusIds = [...userLeadScope.active_statuses];

      if (userLeadScope.custom_filters?.length > 0) {
        // Check for is_any_of filter on lead status
        const isAnyOfFilter = userLeadScope.custom_filters.find(
          (f) => f.field === 'hs_lead_status' && f.operator === 'is_any_of'
        );
        if (isAnyOfFilter) {
          const rawVal = isAnyOfFilter.value;
          activeStatusIds = (Array.isArray(rawVal) ? rawVal : [rawVal]).map(String);
        }
        // If no is_any_of and active_statuses is empty, check for is_none_of (compute by exclusion)
        else if (activeStatusIds.length === 0) {
          const isNoneOfFilter = userLeadScope.custom_filters.find(
            (f) => f.field === 'hs_lead_status' && f.operator === 'is_none_of'
          );
          if (isNoneOfFilter) {
            const excludedStatusIds = Array.isArray(isNoneOfFilter.value)
              ? isNoneOfFilter.value
              : [isNoneOfFilter.value];
            activeStatusIds = calibrationData.lead_statuses
              .filter((s) => !excludedStatusIds.map(String).includes(String(s.id)))
              .map((s) => s.id);
          }
        }
      }

      // If still empty, fall back to all lead statuses
      if (activeStatusIds.length === 0) {
        activeStatusIds = calibrationData.lead_statuses.map((s) => s.id);
      }

      return activeStatusIds;
    }

    return calibrationData?.default_rules?.lead_monitor?.active_statuses || [];
  }, [userLeadScope, calibrationData]);

  // Generate UI-format rules from RuleStructure for Iris (Lead Monitor)
  // This ensures OnboardingRuleBuilder changes propagate to the advanced modal
  const generatedLeadRules = useMemo(() => {
    if (!calibrationData) return [];

    // Map status IDs to { id, label }
    const statusesWithLabels = activeLeadStatuses
      .map((id) => {
        const status = calibrationData.lead_statuses.find((s) => String(s.id) === String(id));
        return status ? { id, label: status.label } : null;
      })
      .filter(Boolean) as Array<{ id: string; label: string }>;

    if (statusesWithLabels.length === 0) return [];

    return generateUIRulesFromStructure(statusesWithLabels, leadRuleStructure);
  }, [activeLeadStatuses, calibrationData, leadRuleStructure]);

  // Generate UI-format rule sets from RuleStructure for Atlas (Deal Guardian)
  // This ensures OnboardingRuleBuilder changes propagate to the advanced modal
  const generatedDealRuleSets = useMemo(() => {
    if (!calibrationData) return [];

    const effectiveGuardians = effectiveDealGuardiansData();
    if (!effectiveGuardians || effectiveGuardians.length === 0) return [];

    // Build pipeline data with stages
    const pipelinesWithStages = effectiveGuardians.map((guardian) => {
      const pipeline = calibrationData.pipelines.find(
        (p) => String(p.id) === String(guardian.pipeline_id)
      );

      // Map stage IDs to { id, label }
      const stages = guardian.active_stages
        .map((stageId) => {
          const stage = pipeline?.stages.find((s) => String(s.id) === String(stageId));
          return stage ? { id: stageId, label: stage.label } : null;
        })
        .filter(Boolean) as Array<{ id: string; label: string }>;

      return {
        pipeline_id: guardian.pipeline_id,
        pipeline_label: guardian.pipeline_label,
        stages,
      };
    });

    return generateDealUIRulesFromStructure(pipelinesWithStages, dealRuleStructure, [
      ...DEAL_SEMANTIC_TAGS,
    ]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calibrationData, dealRuleStructure, userDealScopes]); // effectiveDealGuardiansData reads these same deps

  // Check if Deal Guardian (Atlas) has signals that need configuration
  // Returns true if any pipeline has selected a configurable signal without keywords
  const dealGuardianNeedsSignalConfig = useMemo(() => {
    // Check generated rule sets first (before user customization)
    const ruleSetsToCheck =
      savedDealGuardianRuleSets.length > 0 ? savedDealGuardianRuleSets : generatedDealRuleSets;

    return ruleSetsToCheck.some((ruleSet: PipelineRuleSet) => {
      const signals = ruleSet.signals || [];
      return (
        signalNeedsConfiguration('Track other keywords', globalSignalConfig, signals) ||
        signalNeedsConfiguration('Evaluating Competition', globalSignalConfig, signals)
      );
    });
  }, [savedDealGuardianRuleSets, generatedDealRuleSets, globalSignalConfig]);

  // Check if Lead Monitor (Iris) has signals that need configuration
  const leadMonitorNeedsSignalConfig = useMemo(() => {
    const signalsToCheck =
      savedLeadMonitorSignals.length > 0 ? savedLeadMonitorSignals : [...SEMANTIC_TAGS]; // Default signals

    return (
      signalNeedsConfiguration('Track other keywords', globalSignalConfig, signalsToCheck) ||
      signalNeedsConfiguration('Evaluating Competition', globalSignalConfig, signalsToCheck)
    );
  }, [savedLeadMonitorSignals, globalSignalConfig]);

  // Build filterable attributes from calibration data for modals
  // Uses dynamic lead_attributes and deal_attributes from API
  const filterableAttributes = useMemo(() => {
    if (!calibrationData) return [];

    const attributes: Array<{
      attribute_schema_key: string;
      attribute_label: string;
      resource_type: string;
      is_filterable: boolean;
      data_type?: 'string' | 'number' | 'datetime' | 'enumeration' | 'nested';
      options: CrmOption[] | null;
      onboarding_operators?: string[] | null;
      nested_attributes?: Array<{
        attribute_schema_key: string;
        attribute_label: string;
        resource_type: string;
        is_filterable: boolean;
        data_type?: 'string' | 'number' | 'datetime' | 'enumeration' | 'nested';
        options: CrmOption[] | null;
        onboarding_operators?: string[] | null;
      }>;
    }> = [];

    // Add lead/contact attributes from API
    if (calibrationData.lead_attributes) {
      calibrationData.lead_attributes.forEach((attr) => {
        // For lead status, enrich options with the lead_statuses data which has labels
        if (attr.key === 'hs_lead_status') {
          attributes.push({
            attribute_schema_key: attr.key,
            attribute_label: attr.label,
            resource_type: 'contact',
            is_filterable: true,
            data_type: attr.data_type as
              | 'string'
              | 'number'
              | 'datetime'
              | 'enumeration'
              | 'nested',
            options: calibrationData.lead_statuses.map((s) => ({
              value: s.id,
              label: s.label,
            })),
            onboarding_operators: attr.onboarding_operators,
          });
        } else {
          attributes.push({
            attribute_schema_key: attr.key,
            attribute_label: attr.label,
            resource_type: 'contact',
            is_filterable: true,
            data_type: attr.data_type as
              | 'string'
              | 'number'
              | 'datetime'
              | 'enumeration'
              | 'nested',
            options: toCanonicalCrmOptions(attr.options),
            onboarding_operators: attr.onboarding_operators,
          });
        }
      });
    }

    // Add deal attributes from API
    if (calibrationData.deal_attributes) {
      calibrationData.deal_attributes.forEach((attr) => {
        // For dealstage, enrich options with pipeline info
        if (attr.key === 'dealstage') {
          attributes.push({
            attribute_schema_key: attr.key,
            attribute_label: attr.label,
            resource_type: 'deal',
            is_filterable: true,
            data_type: attr.data_type as
              | 'string'
              | 'number'
              | 'datetime'
              | 'enumeration'
              | 'nested',
            options: calibrationData.pipelines.flatMap((p) =>
              p.stages.map((s) => ({
                value: s.id,
                label: s.label,
                pipeline_id: p.id,
                pipeline_label: p.name,
                is_closed: s.is_closed,
              }))
            ),
            onboarding_operators: attr.onboarding_operators,
          });
        } else if (attr.key === 'pipeline') {
          // For pipeline, use pipeline data
          attributes.push({
            attribute_schema_key: attr.key,
            attribute_label: attr.label,
            resource_type: 'deal',
            is_filterable: true,
            data_type: attr.data_type as
              | 'string'
              | 'number'
              | 'datetime'
              | 'enumeration'
              | 'nested',
            options: calibrationData.pipelines.map((p) => ({
              value: p.id,
              label: p.name,
            })),
            onboarding_operators: attr.onboarding_operators,
          });
        } else if (attr.key === 'associated_contacts') {
          // DEPRECATED: Contact attribute filtering for deals
          // HubSpot CRM Search API does not support filtering deals by associated contact properties.
          // This nested attribute is skipped intentionally.
          // See: /Documentation/DEPRECATED_CONTACT_ATTRIBUTE_FILTERING.md for the preserved code structure.
          // Skip this attribute - do nothing
        } else {
          attributes.push({
            attribute_schema_key: attr.key,
            attribute_label: attr.label,
            resource_type: 'deal',
            is_filterable: true,
            data_type: attr.data_type as
              | 'string'
              | 'number'
              | 'datetime'
              | 'enumeration'
              | 'nested',
            options: toCanonicalCrmOptions(attr.options),
            onboarding_operators: attr.onboarding_operators,
          });
        }
      });
    }

    return attributes;
  }, [calibrationData]);

  // Build pipelines list for modal
  const pipelines =
    calibrationData?.pipelines.map((p) => ({
      id: p.id,
      name: p.name,
    })) || [];

  // Build currentLeadScope for the Lead Filter modal
  // Use userLeadScope if modified, otherwise fall back to calibrationData defaults
  const currentLeadScope = (() => {
    // If user has modified the scope, use their changes
    if (userLeadScope) {
      return {
        active_statuses: userLeadScope.active_statuses,
        date_filters:
          userLeadScope.date_filters.length > 0
            ? userLeadScope.date_filters
            : [{ property: 'lastmodifieddate', duration_days: 30, operator: 'last_n_days' }],
        custom_filters: userLeadScope.custom_filters || [],
      };
    }
    // Otherwise use defaults from calibration data
    if (calibrationData?.default_rules?.lead_monitor) {
      return {
        active_statuses: calibrationData.default_rules.lead_monitor.active_statuses,
        date_filters: [
          { property: 'lastmodifieddate', duration_days: 30, operator: 'last_n_days' },
        ],
        custom_filters: [],
      };
    }
    return undefined;
  })();

  // Build currentDealScope for the Deal Filter modal
  // Use userDealScopes if modified, otherwise fall back to calibrationData defaults
  // Format: { pipelines: [{ pipeline_id, label, is_active, active_stages, date_filters, custom_filters }] }
  const currentDealScope = (() => {
    // If user has modified the scopes, use their changes
    if (userDealScopes) {
      return {
        pipelines: userDealScopes.map((scope) => {
          const pipeline = calibrationData?.pipelines.find((p) => p.id === scope.pipeline_id);
          return {
            pipeline_id: scope.pipeline_id,
            label: pipeline?.name || scope.pipeline_id,
            is_active: scope.is_active,
            active_stages: scope.active_stages,
            date_filters:
              scope.date_filters.length > 0
                ? scope.date_filters
                : [{ property: 'hs_lastmodifieddate', duration_days: 30, operator: 'last_n_days' }],
            custom_filters: scope.custom_filters || [],
          };
        }),
      };
    }
    // Otherwise use defaults from calibration data
    // Note: We use custom_filters with is_none_of for closed stages instead of active_stages
    // because the LogicFilterBuilder displays "is none of [closed stages]" more intuitively
    if (calibrationData?.default_rules?.deal_guardians) {
      return {
        pipelines: calibrationData.default_rules.deal_guardians.map((dg) => {
          // Find closed stages for this pipeline (stages NOT in active_stages)
          const pipelineData = calibrationData.pipelines.find((p) => p.id === dg.pipeline_id);
          const closedStages =
            pipelineData?.stages.filter((s) => s.is_closed).map((s) => s.id) || [];

          return {
            pipeline_id: dg.pipeline_id,
            label: dg.pipeline_label,
            is_active: true,
            active_stages: [], // Empty - we'll use custom_filters instead for clearer UI
            date_filters: [
              { property: 'hs_lastmodifieddate', duration_days: 30, operator: 'last_n_days' },
            ],
            custom_filters:
              closedStages.length > 0
                ? [{ field: 'dealstage', operator: 'is_none_of', value: closedStages }]
                : [],
          };
        }),
      };
    }
    return undefined;
  })();

  // Show graceful redirect state on error
  if (isRedirecting) {
    return (
      <div className="min-h-screen bg-muted flex items-center justify-center p-6">
        <div className="w-full max-w-3xl">
          <div className="bg-background rounded-lg shadow-sm border border-border p-6">
            <div className="flex flex-col items-center justify-center py-12">
              <div className="p-3 rounded-full bg-muted mb-4">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
              <h3 className="text-lg font-medium text-foreground mb-2">Something went wrong</h3>
              <p className="text-sm text-muted-foreground text-center max-w-md">
                We couldn't load your agent configuration. Taking you back so you can try again.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Show loading state while fetching data
  if (isLoadingData) {
    return (
      <div className="min-h-screen bg-muted flex items-center justify-center p-6">
        <div className="w-full max-w-3xl">
          <div className="relative bg-background rounded-lg shadow-sm border border-border p-6">
            {/* Header skeleton */}
            <div className="flex flex-col items-center text-center mb-8">
              <div className="w-12 h-12 rounded-lg bg-muted animate-pulse mb-6" />
              <div className="h-7 w-48 bg-muted animate-pulse rounded mb-3" />
              <div className="h-4 w-72 bg-muted animate-pulse rounded" />
            </div>

            {/* Agent cards skeleton - 2x2 grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="bg-background rounded-lg border border-border p-5">
                  <div className="flex items-center justify-between mb-5">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-muted animate-pulse" />
                      <div>
                        <div className="h-4 w-20 bg-muted animate-pulse rounded mb-1" />
                        <div className="h-3 w-28 bg-muted animate-pulse rounded" />
                      </div>
                    </div>
                    <div className="w-12 h-6 rounded-full bg-muted animate-pulse" />
                  </div>
                  <div className="h-3 w-full bg-muted animate-pulse rounded mb-2" />
                  <div className="h-3 w-3/4 bg-muted animate-pulse rounded" />
                </div>
              ))}
            </div>

            {/* Footer skeleton */}
            <div className="flex justify-between items-center">
              <div className="h-9 w-16 bg-muted animate-pulse rounded" />
              <div className="h-10 w-36 bg-muted animate-pulse rounded" />
            </div>

            {/* Centered loading overlay */}
            <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-background/60">
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                <p className="text-sm text-muted-foreground">
                  Orchestrating agent configuration...
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted">
      <div className="flex items-center justify-center min-h-screen p-6">
        <div className="w-full max-w-3xl">
          {/* Main Card */}
          <div className="bg-background rounded-lg shadow-sm border border-border p-6">
            {/* Header */}
            <div className="flex flex-col items-center text-center mb-8">
              <div className="w-12 h-12 rounded-lg bg-primary flex items-center justify-center mb-6">
                <Users className="w-6 h-6 text-primary-foreground" />
              </div>

              <h1 className="text-2xl font-bold text-foreground tracking-tight mb-3">
                Meet your AI team
              </h1>

              <p className="text-sm text-muted-foreground max-w-md">
                Review their settings before they start working. You can adjust anytime in Settings.
              </p>
            </div>

            {/* Agent Cards - 2x2 Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
              {/* Row 1: Active Agents */}
              {/* Deal Guardian - Atlas */}
              <OnboardingAgentCard
                agent={{
                  id: 'deal-guardian',
                  name: AGENT_METADATA['deal-guardian'].name,
                  subtitle: AGENT_METADATA['deal-guardian'].subtitle,
                  icon: (
                    <img
                      src={atlasAvatar}
                      alt="Atlas"
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ),
                  description: AGENT_METADATA['deal-guardian'].mission,
                  bulletPoints: generateBulletPointsFromStructure(dealRuleStructure, 'deal'),
                  isEnabled: dealGuardianEnabled,
                }}
                hasAlert={dealGuardianNeedsSignalConfig}
                onToggle={setDealGuardianEnabled}
                onAdjust={() => setAdjustModalAgent('deal-guardian')}
              />

              {/* Lead Monitor - Iris */}
              <OnboardingAgentCard
                agent={{
                  id: 'lead-monitor',
                  name: AGENT_METADATA['lead-monitor'].name,
                  subtitle: AGENT_METADATA['lead-monitor'].subtitle,
                  icon: (
                    <img
                      src={irisAvatar}
                      alt="Iris"
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ),
                  description: AGENT_METADATA['lead-monitor'].mission,
                  bulletPoints: generateBulletPointsFromStructure(leadRuleStructure, 'lead'),
                  isEnabled: leadMonitorEnabled,
                }}
                hasAlert={leadMonitorNeedsSignalConfig}
                onToggle={setLeadMonitorEnabled}
                onAdjust={() => setAdjustModalAgent('lead-monitor')}
              />

              {/* Row 2: Resurrection Agents */}
              {/* Deal Resurrection - Phoenix */}
              <OnboardingAgentCard
                agent={{
                  id: 'deal-resurrection',
                  name: AGENT_METADATA['deal-resurrection'].name,
                  subtitle: AGENT_METADATA['deal-resurrection'].subtitle,
                  icon: (
                    <img
                      src={phoenixAvatar}
                      alt="Phoenix"
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ),
                  description: AGENT_METADATA['deal-resurrection'].mission,
                  bulletPoints: [],
                  isEnabled: false,
                  isManual: true,
                }}
                onToggle={() => {}}
                onAdjust={() => setAdjustModalAgent('deal-resurrection')}
              />

              {/* Lead Resurrection - Ember */}
              <OnboardingAgentCard
                agent={{
                  id: 'lead-resurrection',
                  name: AGENT_METADATA['lead-resurrection'].name,
                  subtitle: AGENT_METADATA['lead-resurrection'].subtitle,
                  icon: (
                    <img
                      src={emberAvatar}
                      alt="Ember"
                      className="w-10 h-10 rounded-full object-cover"
                    />
                  ),
                  description: AGENT_METADATA['lead-resurrection'].mission,
                  bulletPoints: [],
                  isEnabled: false,
                  isManual: true,
                }}
                onToggle={() => {}}
                onAdjust={() => setAdjustModalAgent('lead-resurrection')}
              />
            </div>

            {/* Footer */}
            <div className="flex justify-between items-center">
              <Button
                variant="ghost"
                onClick={() => navigate('/onboarding/import-scope')}
                className="text-muted-foreground hover:text-foreground"
              >
                Back
              </Button>

              <Button
                onClick={handleStartMonitoring}
                disabled={
                  isStarting ||
                  (!dealGuardianEnabled && !leadMonitorEnabled) ||
                  (dealGuardianEnabled && dealGuardianNeedsSignalConfig) ||
                  (leadMonitorEnabled && leadMonitorNeedsSignalConfig)
                }
              >
                {isStarting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Starting...
                  </>
                ) : (
                  'Start Monitoring'
                )}
              </Button>
            </div>
          </div>

          {/* Step indicator */}
          <div className="text-center mt-4">
            <p className="text-xs text-muted-foreground">Step 3 of 3</p>
          </div>
        </div>
      </div>

      {/* Adjust Modals */}
      <AgentAdjustModal
        open={adjustModalAgent === 'deal-guardian'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="deal-guardian"
        dealGuardianSettings={dealGuardianSettings}
        ruleStructure={dealRuleStructure}
        isCustomized={isDealCustomized}
        activityTypes={monitoredActivities}
        signalNeedsConfig={dealGuardianNeedsSignalConfig}
        onRuleStructureChange={(structure) => {
          setDealRuleStructure(structure);
          // Sync legacy settings for UI display on agent card
          const settings = extractSimpleSettings(structure);
          setDealGuardianSettings((prev) => ({
            ...prev,
            inactivityDays: settings.atRiskDays,
            stalledDays: settings.stalledDays,
            competitorMentions: settings.competitorMentions,
            otherKeywords: settings.otherKeywords,
          }));
        }}
        onResetToDefaults={() => {
          setDealRuleStructure(cloneStructure(DEFAULT_DEAL_RULE_STRUCTURE));
          setIsDealCustomized(false);
          setCustomDealRuleSets(null);
          // Reset legacy settings
          const settings = extractSimpleSettings(DEFAULT_DEAL_RULE_STRUCTURE);
          setDealGuardianSettings((prev) => ({
            ...prev,
            inactivityDays: settings.atRiskDays,
            stalledDays: settings.stalledDays,
            competitorMentions: settings.competitorMentions,
            otherKeywords: settings.otherKeywords,
          }));
        }}
        attributes={filterableAttributes}
        pipelines={pipelines}
        currentDealScope={currentDealScope}
        onSaveDealGuardian={(settings) => {
          setDealGuardianSettings(settings);
          setAdjustModalAgent(null);
        }}
        onAdvancedRules={() => {
          setAdjustModalAgent(null);
          handleAdvancedRules('deals');
        }}
        onDealScopeChange={handleDealScopeChange}
      />

      <AgentAdjustModal
        open={adjustModalAgent === 'lead-monitor'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="lead-monitor"
        leadMonitorSettings={leadMonitorSettings}
        ruleStructure={leadRuleStructure}
        isCustomized={isLeadCustomized}
        activityTypes={monitoredActivities}
        signalNeedsConfig={leadMonitorNeedsSignalConfig}
        onRuleStructureChange={(structure) => {
          setLeadRuleStructure(structure);
          // Sync legacy settings for UI display on agent card
          const settings = extractSimpleSettings(structure);
          setLeadMonitorSettings((prev) => ({
            ...prev,
            inactivityDays: settings.atRiskDays,
          }));
        }}
        onResetToDefaults={() => {
          setLeadRuleStructure(cloneStructure(DEFAULT_LEAD_RULE_STRUCTURE));
          setIsLeadCustomized(false);
          setCustomLeadRules(null);
          // Reset legacy settings
          const settings = extractSimpleSettings(DEFAULT_LEAD_RULE_STRUCTURE);
          setLeadMonitorSettings((prev) => ({
            ...prev,
            inactivityDays: settings.atRiskDays,
          }));
        }}
        attributes={filterableAttributes}
        currentLeadScope={currentLeadScope}
        onSaveLeadMonitor={(settings) => {
          setLeadMonitorSettings(settings);
          setAdjustModalAgent(null);
        }}
        onAdvancedRules={() => {
          setAdjustModalAgent(null);
          handleAdvancedRules('leads');
        }}
        onLeadScopeChange={handleLeadScopeChange}
      />

      {/* Iris (Lead Monitor) Rules Modal */}
      <IrisRulesModal
        open={irisRulesOpen}
        onOpenChange={handleIrisRulesClose}
        isOnboarding={true}
        // Use generated rules from RuleStructure (SentenceRuleData format)
        initialRules={generatedLeadRules}
        leadStatusAttribute={filterableAttributes.find(
          (attr) =>
            attr.attribute_schema_key === 'hs_lead_status' ||
            attr.attribute_schema_key === 'lead_status'
        )}
        activeLeadStatuses={activeLeadStatuses}
        savedRules={savedLeadMonitorRules}
        savedSignals={savedLeadMonitorSignals}
        signalConfig={globalSignalConfig}
        onSignalConfigChange={handleGlobalSignalConfigChange}
        onSave={(rules, signals) => {
          if (rules && rules.length > 0) {
            setCustomLeadRules(rules);
            setIsLeadCustomized(true);
            setSavedLeadMonitorRules(rules);
          }
          if (signals && signals.length > 0) setSavedLeadMonitorSignals(signals);
        }}
      />

      {/* Atlas (Deal Guardian) Rules Modal */}
      <AtlasRulesModal
        open={atlasRulesOpen}
        onOpenChange={handleAtlasRulesClose}
        isOnboarding={true}
        // Use generated rule sets from RuleStructure (PipelineRuleSet format)
        initialRuleSets={generatedDealRuleSets}
        dealStageAttribute={filterableAttributes.find(
          (attr) =>
            attr.attribute_schema_key === 'dealstage' ||
            attr.attribute_schema_key === 'hs_deal_stage'
        )}
        activeStagesByPipeline={activeStagesByPipeline}
        savedRuleSets={savedDealGuardianRuleSets}
        signalConfig={globalSignalConfig}
        onSignalConfigChange={handleGlobalSignalConfigChange}
        availablePipelines={calibrationData.pipelines.map((p) => ({ id: p.id, name: p.name }))}
        onSave={(ruleSets) => {
          if (ruleSets && ruleSets.length > 0) {
            setCustomDealRuleSets(ruleSets);
            setIsDealCustomized(true);
            setSavedDealGuardianRuleSets(ruleSets);
          }
        }}
      />

      {/* Phoenix (Deal Resurrection) Adjust Modal */}
      <ResurrectionAdjustModal
        open={adjustModalAgent === 'deal-resurrection'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="deal-resurrection"
        presetRuleSets={phoenixPresetRules}
        customRuleSets={phoenixCustomRules}
        onPresetToggle={(id, enabled) => {
          setPhoenixPresetRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
        }}
        onCustomToggle={(id, enabled) => {
          setPhoenixCustomRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
        }}
        onPresetClick={(ruleSet) => {
          // Get config: use modified if exists, otherwise default from preset
          const config = phoenixModifiedConfigs[ruleSet.id] || ruleSet.config;
          setResurrectionBuilderModal({
            open: true,
            agentType: 'phoenix',
            mode: 'edit-preset',
            presetId: ruleSet.id,
            editingConfig: config,
          });
        }}
        onAddCustomRuleGroup={() => {
          setResurrectionBuilderModal({ open: true, agentType: 'phoenix', mode: 'create' });
        }}
        onEditCustomRuleGroup={(ruleSet) => {
          setResurrectionBuilderModal({
            open: true,
            agentType: 'phoenix',
            mode: 'edit-custom',
            editingId: ruleSet.id,
          });
        }}
        onSave={async () => {
          setAdjustModalAgent(null);
          return true;
        }}
      />

      {/* Ember (Lead Resurrection) Adjust Modal */}
      <ResurrectionAdjustModal
        open={adjustModalAgent === 'lead-resurrection'}
        onOpenChange={(open) => !open && setAdjustModalAgent(null)}
        agentType="lead-resurrection"
        presetRuleSets={emberPresetRules}
        customRuleSets={emberCustomRules}
        onPresetToggle={(id, enabled) => {
          setEmberPresetRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
        }}
        onCustomToggle={(id, enabled) => {
          setEmberCustomRules((prev) => prev.map((r) => (r.id === id ? { ...r, enabled } : r)));
        }}
        onPresetClick={(ruleSet) => {
          // Get config: use modified if exists, otherwise default from preset
          const config = emberModifiedConfigs[ruleSet.id] || ruleSet.config;
          setResurrectionBuilderModal({
            open: true,
            agentType: 'ember',
            mode: 'edit-preset',
            presetId: ruleSet.id,
            editingConfig: config,
          });
        }}
        onAddCustomRuleGroup={() => {
          setResurrectionBuilderModal({ open: true, agentType: 'ember', mode: 'create' });
        }}
        onEditCustomRuleGroup={(ruleSet) => {
          setResurrectionBuilderModal({
            open: true,
            agentType: 'ember',
            mode: 'edit-custom',
            editingId: ruleSet.id,
          });
        }}
        onSave={async () => {
          setAdjustModalAgent(null);
          return true;
        }}
      />

      {/* Resurrection Rule Builder Modal (shared for Phoenix/Ember) */}
      <ResurrectionRuleBuilderModal
        open={resurrectionBuilderModal.open}
        onOpenChange={(open) => {
          if (!open) {
            setResurrectionBuilderModal({
              open: false,
              agentType: resurrectionBuilderModal.agentType,
              mode: 'create',
            });
          }
        }}
        agentType={resurrectionBuilderModal.agentType}
        mode={resurrectionBuilderModal.mode}
        presetId={resurrectionBuilderModal.presetId}
        initialConfig={resurrectionBuilderModal.editingConfig}
        attributes={filterableAttributes}
        activityTypes={monitoredActivities}
        onSave={(config) => {
          // Handle custom rule creation/editing
          const newRuleSet: CustomRuleSet = {
            id: resurrectionBuilderModal.editingId || `custom-${Date.now()}`,
            name: config.name,
            enabled: true,
            rules: [
              ...config.semanticFilters.lossReasons.map((r) => `Loss reason: ${r}`),
              ...config.semanticFilters.relationshipQuality.map((r) => `Relationship: ${r}`),
              ...(resurrectionBuilderModal.agentType === 'phoenix'
                ? config.semanticFilters.dealQuality.map((r) => `Deal quality: ${r}`)
                : config.semanticFilters.leadQuality.map((r) => `Lead quality: ${r}`)),
              ...config.attributeFilters.rules.map((r) => `${r.field} ${r.operator} ${r.value}`),
            ].slice(0, 4), // Limit to 4 rules for display
            config, // Store the full config for API submission
          };

          if (resurrectionBuilderModal.agentType === 'phoenix') {
            if (resurrectionBuilderModal.editingId) {
              setPhoenixCustomRules((prev) =>
                prev.map((r) => (r.id === resurrectionBuilderModal.editingId ? newRuleSet : r))
              );
            } else {
              setPhoenixCustomRules((prev) => [...prev, newRuleSet]);
            }
          } else {
            if (resurrectionBuilderModal.editingId) {
              setEmberCustomRules((prev) =>
                prev.map((r) => (r.id === resurrectionBuilderModal.editingId ? newRuleSet : r))
              );
            } else {
              setEmberCustomRules((prev) => [...prev, newRuleSet]);
            }
          }

          setResurrectionBuilderModal({
            open: false,
            agentType: resurrectionBuilderModal.agentType,
            mode: 'create',
          });
        }}
        onSavePreset={(presetId, config) => {
          // Handle preset modification save
          if (resurrectionBuilderModal.agentType === 'phoenix') {
            const originalConfig = phoenixOriginalConfigs[presetId];
            const isActuallyModified = !areConfigsEqual(config, originalConfig);

            if (isActuallyModified) {
              // Store modified config
              setPhoenixModifiedConfigs((prev) => ({
                ...prev,
                [presetId]: config,
              }));
            } else {
              // Config matches original, remove from modified configs
              setPhoenixModifiedConfigs((prev) => {
                const { [presetId]: _, ...rest } = prev;
                return rest;
              });
            }
            // Update preset with modified flag based on actual comparison
            setPhoenixPresetRules((prev) =>
              prev.map((p) =>
                p.id === presetId ? { ...p, name: config.name, isModified: isActuallyModified } : p
              )
            );
          } else {
            const originalConfig = emberOriginalConfigs[presetId];
            const isActuallyModified = !areConfigsEqual(config, originalConfig);

            if (isActuallyModified) {
              // Store modified config
              setEmberModifiedConfigs((prev) => ({
                ...prev,
                [presetId]: config,
              }));
            } else {
              // Config matches original, remove from modified configs
              setEmberModifiedConfigs((prev) => {
                const { [presetId]: _, ...rest } = prev;
                return rest;
              });
            }
            // Update preset with modified flag based on actual comparison
            setEmberPresetRules((prev) =>
              prev.map((p) =>
                p.id === presetId ? { ...p, name: config.name, isModified: isActuallyModified } : p
              )
            );
          }

          setResurrectionBuilderModal({
            open: false,
            agentType: resurrectionBuilderModal.agentType,
            mode: 'create',
          });
        }}
      />
    </div>
  );
};

export default OnboardingMeetAgents;
