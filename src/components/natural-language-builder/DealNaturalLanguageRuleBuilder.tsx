import { useState, useMemo, useEffect, useRef } from 'react';
import { Plus, Trash2, ArrowUpDown, Sparkles, AlertCircle, AlertTriangle } from 'lucide-react';
import { DealSentenceRule } from './DealSentenceRule';
import { SentenceRuleData, SortOption, Outcome, OUTCOMES } from './types';
import { DEAL_STAGES, DEAL_SEMANTIC_TAGS } from './deal-types';
import { MagicMultiSelect } from './MagicMultiSelect';
import {
  EnhancedMagicMultiSelect,
  ConfigurableSignal,
  SignalConfig,
} from './EnhancedMagicMultiSelect';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { type PipelineRuleSet } from '@/lib/ruleGeneration';
import { toCanonicalCrmOptions, type CanonicalCrmOption } from '@/lib/crm-options';
import { type FilterableAttribute } from '@/types/settings-agents';

// Re-export for components that import from here
export type { PipelineRuleSet } from '@/lib/ruleGeneration';

interface DealNaturalLanguageRuleBuilderProps {
  onChange?: (ruleSets: PipelineRuleSet[]) => void;
  initialRuleSets?: PipelineRuleSet[];
  dealStageAttribute?: FilterableAttribute;
  savedRuleSets?: PipelineRuleSet[]; // For persistence
  onSave?: (ruleSets: PipelineRuleSet[]) => void;
  // Lifted signal config for cross-tab sharing
  signalConfig?: Record<string, SignalConfig>;
  onSignalConfigChange?: (signalName: string, keywords: string[], trackOther: boolean) => void;
  // Filter stages to only show active ones from user's filter selections
  activeStagesByPipeline?: Record<string, string[]>;
  // Dynamic pipeline list from CRM — used for dropdown options and addRuleSet
  availablePipelines?: Array<{ id: string; name: string }>;
}

const generateId = () => Math.random().toString(36).substring(2, 9);

const OUTCOME_ORDER: Outcome[] = ['at_risk', 'stalled', 'resurfaced'];

// Shared helper to get taken (status/stage, outcome) combinations
const getTakenCombinations = (
  rules: SentenceRuleData[],
  excludeRuleId?: string
): Map<string, Set<Outcome>> => {
  const taken = new Map<string, Set<Outcome>>();

  rules.forEach((rule) => {
    if (rule.id !== excludeRuleId) {
      rule.whereStatuses.forEach((status) => {
        if (!taken.has(status)) {
          taken.set(status, new Set());
        }
        taken.get(status)!.add(rule.outcome);
      });
    }
  });

  return taken;
};

/**
 * Check if a rule set is already in PipelineRuleSet format (from generateDealUIRulesFromStructure)
 */
const isPipelineRuleSet = (ruleSet: unknown): ruleSet is PipelineRuleSet => {
  if (!ruleSet || typeof ruleSet !== 'object') return false;
  const rs = ruleSet as Record<string, unknown>;
  return (
    typeof rs.pipeline === 'string' &&
    typeof rs.pipeline_id === 'string' &&
    Array.isArray(rs.rules) &&
    Array.isArray(rs.signals)
  );
};

/**
 * Ensure rule set has proper format and ID
 */
const normalizeRuleSet = (ruleSet: unknown): PipelineRuleSet => {
  if (isPipelineRuleSet(ruleSet)) {
    return {
      ...ruleSet,
      id: ruleSet.id || generateId(),
    };
  }

  // Fallback for unexpected formats
  const rs = (ruleSet || {}) as Record<string, unknown>;
  return {
    id: generateId(),
    pipeline: (rs.pipeline_label as string) || (rs.pipeline as string) || 'Sales Pipeline',
    pipeline_id: (rs.pipeline_id as string) || 'default',
    rules: Array.isArray(rs.rules) ? rs.rules : [],
    signals: Array.isArray(rs.signals)
      ? rs.signals
      : Array.isArray(rs.signals_to_watch)
        ? rs.signals_to_watch
        : [],
  };
};

const createDefaultRule = (stages: string[], outcome: Outcome = 'at_risk'): SentenceRuleData => {
  return {
    id: generateId(),
    whereStatuses: stages,
    criteriaType: 'time_in_stage',
    timeValue: 14,
    timeUnit: 'days',
    outcome,
  };
};

const createDefaultRuleSet = (pipeline: string, pipelineId: string = ''): PipelineRuleSet => ({
  id: generateId(),
  pipeline,
  pipeline_id: pipelineId,
  signals: [],
  rules: [
    createDefaultRule(['Negotiation', 'Closing']),
    {
      id: generateId(),
      whereStatuses: ['Proposal'],
      criteriaType: 'rep_activity',
      activityOperator: 'is',
      activityCount: 0,
      activityTypes: ['All human touchpoints'],
      outcome: 'stalled',
    },
  ],
});

export const DealNaturalLanguageRuleBuilder = ({
  onChange,
  initialRuleSets,
  dealStageAttribute,
  savedRuleSets,
  onSave,
  signalConfig: externalSignalConfig,
  onSignalConfigChange,
  activeStagesByPipeline,
  availablePipelines,
}: DealNaturalLanguageRuleBuilderProps) => {
  const [ruleSets, setRuleSets] = useState<PipelineRuleSet[]>([]);
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [initialized, setInitialized] = useState(false);

  // Use external signal config if provided, otherwise use local state
  const [localSignalConfig, setLocalSignalConfig] = useState<Record<string, SignalConfig>>({
    'Track other keywords': { keywords: [], trackOther: false },
    'Evaluating Competition': { keywords: [], trackOther: false },
  });

  const signalConfig = externalSignalConfig ?? localSignalConfig;

  // Derive pipeline options from availablePipelines prop, or fallback to names in current ruleSets
  const pipelineOptions = useMemo(() => {
    if (availablePipelines?.length) {
      return availablePipelines.map((p) => p.name);
    }
    return [...new Set(ruleSets.map((rs) => rs.pipeline))];
  }, [availablePipelines, ruleSets]);

  // Helper function to get filtered deal stages for a pipeline_id
  // If activeStagesByPipeline is provided, only show those stages (from user's filter selections)
  const getStagesForPipeline = useMemo(() => {
    return (pipelineId: string): string[] => {
      const pipelineIdStr = String(pipelineId).trim();

      // If activeStagesByPipeline is provided, filter to only active stages
      if (activeStagesByPipeline && activeStagesByPipeline[pipelineIdStr]) {
        const activeStageIds = activeStagesByPipeline[pipelineIdStr];

        // Map stage IDs to labels using dealStageAttribute
        if (dealStageAttribute?.options && Array.isArray(dealStageAttribute.options)) {
          const canonicalOptions = toCanonicalCrmOptions(dealStageAttribute.options);
          const stageLabels = activeStageIds
            .map((stageId) => {
              const opt = canonicalOptions.find(
                (o: CanonicalCrmOption) =>
                  String(o.value) === String(stageId) &&
                  String(o.pipeline_id || o.pipelineId || '').trim() === pipelineIdStr
              );
              return opt?.label || stageId;
            })
            .filter(Boolean);

          if (stageLabels.length > 0) {
            return stageLabels;
          }
        }

        // Fallback: return stage IDs as labels if we couldn't map them
        if (activeStageIds.length > 0) {
          return activeStageIds;
        }
      }

      // No filtering - return all stages for this pipeline from dealStageAttribute
      if (!dealStageAttribute?.options || !Array.isArray(dealStageAttribute.options)) {
        return DEAL_STAGES;
      }

      const filteredOptions = toCanonicalCrmOptions(dealStageAttribute.options).filter(
        (opt: CanonicalCrmOption) => {
          const optPipelineId = String(opt.pipeline_id || opt.pipelineId || '').trim();
          return optPipelineId === pipelineIdStr;
        }
      );

      const stageLabels = filteredOptions.map((opt) => opt.label || opt.value).filter(Boolean);

      return stageLabels.length > 0 ? stageLabels : DEAL_STAGES;
    };
  }, [dealStageAttribute, activeStagesByPipeline]);

  // Track previous saved rule sets to detect external changes
  const prevSavedRuleSetsRef = useRef<string>('');
  const prevInitialRuleSetsRef = useRef<string>('');
  const prevActiveStagesByPipelineRef = useRef<string>('');

  // Initialize from saved rule sets, initial data, or defaults
  useEffect(() => {
    const currentSavedRuleSetsStr = JSON.stringify(savedRuleSets || []);
    const currentInitialRuleSetsStr = JSON.stringify(initialRuleSets || []);
    const currentActiveStagesStr = JSON.stringify(activeStagesByPipeline || {});

    // PRIORITY 1: If initial rule sets changed (from RuleStructure changes), reinitialize
    // This ensures OnboardingRuleBuilder changes propagate to this modal
    if (initialRuleSets && initialRuleSets.length > 0) {
      if (currentInitialRuleSetsStr !== prevInitialRuleSetsRef.current || !initialized) {
        const normalizedRuleSets = initialRuleSets.map(normalizeRuleSet);
        setRuleSets(normalizedRuleSets);
        prevInitialRuleSetsRef.current = currentInitialRuleSetsStr;
        prevSavedRuleSetsRef.current = ''; // Clear saved ref to allow re-sync
        prevActiveStagesByPipelineRef.current = currentActiveStagesStr;
        setInitialized(true);
        return;
      }
    }

    // PRIORITY 2: If saved rule sets changed (user made changes in this modal)
    if (savedRuleSets && savedRuleSets.length > 0) {
      if (currentSavedRuleSetsStr !== prevSavedRuleSetsRef.current) {
        setRuleSets(savedRuleSets);
        prevSavedRuleSetsRef.current = currentSavedRuleSetsStr;
        setInitialized(true);
        return;
      }
    }

    // PRIORITY 3: Use defaults only on first mount with no data
    if (!initialRuleSets && !savedRuleSets && !initialized) {
      setRuleSets([createDefaultRuleSet('Sales Pipeline')]);
      setInitialized(true);
    }
  }, [initialRuleSets, savedRuleSets, initialized, activeStagesByPipeline]);

  const updateRuleSets = (newRuleSets: PipelineRuleSet[]) => {
    setRuleSets(newRuleSets);
    onChange?.(newRuleSets);
    // Auto-save when rule sets change
    if (onSave) {
      onSave(newRuleSets);
    }
  };

  const updateRuleSetPipeline = (setId: string, pipelineName: string) => {
    const match = availablePipelines?.find((p) => p.name === pipelineName);
    updateRuleSets(
      ruleSets.map((rs) =>
        rs.id === setId
          ? { ...rs, pipeline: pipelineName, pipeline_id: match?.id || rs.pipeline_id }
          : rs
      )
    );
  };

  const deleteRuleSet = (setId: string) => {
    if (ruleSets.length > 1) {
      updateRuleSets(ruleSets.filter((rs) => rs.id !== setId));
    }
  };

  const addRuleSet = () => {
    const usedPipelineNames = ruleSets.map((rs) => rs.pipeline);
    const nextPipeline = (availablePipelines || []).find(
      (p) => !usedPipelineNames.includes(p.name)
    );
    const fallback = availablePipelines?.[0];
    const selected = nextPipeline || fallback;
    updateRuleSets([
      ...ruleSets,
      createDefaultRuleSet(selected?.name || 'Pipeline', selected?.id || ''),
    ]);
  };

  const handleSignalConfigChange = (
    signalName: string,
    keywords: string[],
    trackOther: boolean
  ) => {
    if (onSignalConfigChange) {
      onSignalConfigChange(signalName, keywords, trackOther);
    } else {
      setLocalSignalConfig((prev) => ({
        ...prev,
        [signalName]: { keywords, trackOther },
      }));
    }
  };

  // Configurable signals for Track other keywords and Evaluating Competition
  const configurableSignals: ConfigurableSignal[] = [
    {
      name: 'Track other keywords',
      extensionLabel: 'Add keywords to track:',
      checkboxLabel: '', // No checkbox for this signal
    },
    {
      name: 'Evaluating Competition',
      extensionLabel: 'Track mentions for these competitors:',
      checkboxLabel: 'Track any other possible competitors mentioned outside of this list',
    },
  ];

  // Check if any signal needs configuration for a given set of signals
  const getActionRequiredForSignals = (signals: string[]): boolean => {
    const needsKeywordsConfig =
      signals.includes('Track other keywords') &&
      signalConfig['Track other keywords']?.keywords.length === 0;
    const needsCompetitorConfig =
      signals.includes('Evaluating Competition') &&
      signalConfig['Evaluating Competition']?.keywords.length === 0;
    return needsKeywordsConfig || needsCompetitorConfig;
  };

  // Calculate disabled outcomes for a specific rule based on its stages
  const getDisabledOutcomesForRule = (ruleSetId: string, rule: SentenceRuleData): Outcome[] => {
    const ruleSet = ruleSets.find((rs) => rs.id === ruleSetId);
    if (!ruleSet) return [];

    const takenByStage = getTakenCombinations(ruleSet.rules, rule.id);
    const disabled: Set<Outcome> = new Set();

    OUTCOME_ORDER.forEach((outcome) => {
      if (outcome === rule.outcome) return;

      const hasConflict = rule.whereStatuses.some((stage) => takenByStage.get(stage)?.has(outcome));

      if (hasConflict) {
        disabled.add(outcome);
      }
    });

    return Array.from(disabled);
  };

  // Calculate which stages would cause conflict for a given outcome
  const getDisabledStagesForRule = (
    ruleSetId: string,
    rule: SentenceRuleData,
    availableStages: string[] = DEAL_STAGES
  ): string[] => {
    const ruleSet = ruleSets.find((rs) => rs.id === ruleSetId);
    if (!ruleSet) return [];

    const takenByStage = getTakenCombinations(ruleSet.rules, rule.id);
    const disabled: string[] = [];

    availableStages.forEach((stage) => {
      if (rule.whereStatuses.includes(stage)) return;

      if (takenByStage.get(stage)?.has(rule.outcome)) {
        disabled.push(stage);
      }
    });

    return disabled;
  };

  // Check available outcomes for pending stages (for add flow)
  const getAvailableOutcomesForStages = (ruleSetId: string, stages: string[]): Outcome[] => {
    const ruleSet = ruleSets.find((rs) => rs.id === ruleSetId);
    if (!ruleSet) return OUTCOME_ORDER;

    const takenByStage = getTakenCombinations(ruleSet.rules);

    return OUTCOME_ORDER.filter((outcome) => {
      return !stages.every((stage) => takenByStage.get(stage)?.has(outcome));
    });
  };

  const getSortedRules = (
    rules: SentenceRuleData[],
    stageOrder: string[] = DEAL_STAGES
  ): SentenceRuleData[] => {
    if (sortBy === 'default') return rules;

    return [...rules].sort((a, b) => {
      if (sortBy === 'risk_buckets') {
        const outcomeCompare = OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome);
        if (outcomeCompare !== 0) return outcomeCompare;

        if (a.whereStatuses.length !== b.whereStatuses.length) {
          return a.whereStatuses.length - b.whereStatuses.length;
        }
        const aFirstStage = Math.min(...a.whereStatuses.map((s) => stageOrder.indexOf(s)));
        const bFirstStage = Math.min(...b.whereStatuses.map((s) => stageOrder.indexOf(s)));
        return aFirstStage - bFirstStage;
      }

      if (sortBy === 'statuses') {
        const aFirstStage = Math.min(...a.whereStatuses.map((s) => stageOrder.indexOf(s)));
        const bFirstStage = Math.min(...b.whereStatuses.map((s) => stageOrder.indexOf(s)));
        if (aFirstStage !== bFirstStage) return aFirstStage - bFirstStage;

        return OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome);
      }

      return 0;
    });
  };

  return (
    <div className="space-y-3">
      {/* Pipeline Rule Sets */}
      {ruleSets.map((ruleSet) => {
        const stagesForPipeline = ruleSet.pipeline_id
          ? getStagesForPipeline(ruleSet.pipeline_id)
          : DEAL_STAGES;
        return (
          <PipelineRuleSetCard
            key={ruleSet.id}
            ruleSet={ruleSet}
            ruleSets={ruleSets}
            sortBy={sortBy}
            onSortChange={setSortBy}
            onPipelineChange={(pipeline) => updateRuleSetPipeline(ruleSet.id, pipeline)}
            onDelete={() => deleteRuleSet(ruleSet.id)}
            onUpdateRules={(rules) => {
              updateRuleSets(ruleSets.map((rs) => (rs.id === ruleSet.id ? { ...rs, rules } : rs)));
            }}
            onUpdateSignals={(signals) => {
              updateRuleSets(
                ruleSets.map((rs) => (rs.id === ruleSet.id ? { ...rs, signals } : rs))
              );
            }}
            getDisabledOutcomesForRule={(rule) => getDisabledOutcomesForRule(ruleSet.id, rule)}
            getDisabledStagesForRule={(rule) =>
              getDisabledStagesForRule(ruleSet.id, rule, stagesForPipeline)
            }
            getAvailableOutcomesForStages={(stages) =>
              getAvailableOutcomesForStages(ruleSet.id, stages)
            }
            getSortedRules={(rules) => getSortedRules(rules, stagesForPipeline)}
            canDelete={ruleSets.length > 1}
            showActionRequired={getActionRequiredForSignals(ruleSet.signals)}
            configurableSignals={configurableSignals}
            signalConfig={signalConfig}
            onConfigChange={handleSignalConfigChange}
            availableStages={stagesForPipeline}
            pipelineOptions={pipelineOptions}
          />
        );
      })}

      {/* Add New Pipeline Rule Set */}
      <button
        onClick={addRuleSet}
        className="w-full py-3 px-4 border-2 border-dashed border-slate-200 rounded-xl text-sm font-medium text-slate-500 hover:text-indigo-600 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all flex items-center justify-center gap-2"
      >
        <Plus className="h-4 w-4" />
        Add New Pipeline Rule Set
      </button>
    </div>
  );
};

// Pipeline Rule Set Card Component
interface PipelineRuleSetCardProps {
  ruleSet: PipelineRuleSet;
  ruleSets: PipelineRuleSet[];
  sortBy: SortOption;
  onSortChange: (sort: SortOption) => void;
  onPipelineChange: (pipeline: string) => void;
  onDelete: () => void;
  onUpdateRules: (rules: SentenceRuleData[]) => void;
  onUpdateSignals: (signals: string[]) => void;
  getDisabledOutcomesForRule: (rule: SentenceRuleData) => Outcome[];
  getDisabledStagesForRule: (rule: SentenceRuleData) => string[];
  getAvailableOutcomesForStages: (stages: string[]) => Outcome[];
  getSortedRules: (rules: SentenceRuleData[]) => SentenceRuleData[];
  canDelete: boolean;
  showActionRequired: boolean;
  configurableSignals: ConfigurableSignal[];
  signalConfig: Record<string, SignalConfig>;
  onConfigChange: (signalName: string, keywords: string[], trackOther: boolean) => void;
  availableStages: string[]; // Filtered stages for this pipeline
  pipelineOptions: string[]; // Dynamic pipeline names for dropdown
}

const PipelineRuleSetCard = ({
  ruleSet,
  ruleSets: _ruleSets,
  sortBy,
  onSortChange,
  onPipelineChange,
  onDelete,
  onUpdateRules,
  onUpdateSignals,
  getDisabledOutcomesForRule,
  getDisabledStagesForRule,
  getAvailableOutcomesForStages,
  getSortedRules,
  canDelete,
  showActionRequired,
  configurableSignals,
  signalConfig,
  onConfigChange,
  availableStages,
  pipelineOptions,
}: PipelineRuleSetCardProps) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [pendingStages, setPendingStages] = useState<string[]>([]);

  const availableOutcomesForPending = useMemo(() => {
    if (pendingStages.length === 0) return OUTCOME_ORDER;
    return getAvailableOutcomesForStages(pendingStages);
  }, [pendingStages, getAvailableOutcomesForStages]);

  const addRule = (stages: string[]) => {
    if (stages.length > 0 && availableOutcomesForPending.length > 0) {
      const outcome = availableOutcomesForPending[0];
      onUpdateRules([...ruleSet.rules, createDefaultRule(stages, outcome)]);
    }
    setPendingStages([]);
    setAddMenuOpen(false);
  };

  const updateRule = (ruleId: string, updatedRule: SentenceRuleData) => {
    onUpdateRules(ruleSet.rules.map((r) => (r.id === ruleId ? updatedRule : r)));
  };

  const deleteRule = (ruleId: string) => {
    onUpdateRules(ruleSet.rules.filter((r) => r.id !== ruleId));
  };

  const clearAll = () => {
    onUpdateRules([]);
  };

  const sortedRules = getSortedRules(ruleSet.rules);

  const renderAddRulePopoverContent = () => {
    // Calculate disabled stages for the pending outcome
    const outcome = availableOutcomesForPending[0];
    const takenByStage = getTakenCombinations(ruleSet.rules);
    const disabledStagesForAdd = availableStages.filter(
      (stage) => outcome && takenByStage.get(stage)?.has(outcome)
    );

    return (
      <div className="space-y-3">
        <div className="text-sm text-slate-700 font-medium">Select stages for the rule:</div>
        <MagicMultiSelect
          values={pendingStages}
          options={availableStages}
          disabledValues={disabledStagesForAdd}
          onChange={setPendingStages}
          placeholder="Select stages"
        />

        {pendingStages.length > 0 && availableOutcomesForPending.length === 0 && (
          <div className="flex items-start gap-2 text-xs text-amber-600 bg-amber-50 p-2 rounded-md">
            <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <span>All risk buckets are already configured for these stages.</span>
          </div>
        )}

        {pendingStages.length > 0 &&
          availableOutcomesForPending.length > 0 &&
          availableOutcomesForPending.length < 3 && (
            <div className="text-xs text-slate-500">
              Available buckets:{' '}
              {availableOutcomesForPending
                .map((o) => OUTCOMES.find((opt) => opt.value === o)?.label)
                .join(', ')}
            </div>
          )}

        <button
          onClick={() => addRule(pendingStages)}
          disabled={pendingStages.length === 0 || availableOutcomesForPending.length === 0}
          className="w-full text-sm bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-medium py-2 px-3 rounded-md transition-colors"
        >
          Create Rule
        </button>
      </div>
    );
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden animate-fade-in-slide">
      {/* Rule Set Header */}
      <div className="px-6 py-3 border-b border-slate-100 bg-slate-50/50">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-600">Applying rules to:</span>
            <Select value={ruleSet.pipeline} onValueChange={onPipelineChange}>
              <SelectTrigger className="w-[180px] h-8 text-sm bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pipelineOptions.map((p) => (
                  <SelectItem key={p} value={p}>
                    {p}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            {/* Sorting dropdown */}
            {ruleSet.rules.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 flex items-center gap-1">
                  <ArrowUpDown className="h-3 w-3" />
                  Sort:
                </span>
                <Select value={sortBy} onValueChange={(v) => onSortChange(v as SortOption)}>
                  <SelectTrigger className="w-32 h-7 text-xs bg-white border-slate-200">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    <SelectItem value="risk_buckets">Risk Buckets</SelectItem>
                    <SelectItem value="statuses">Stages</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {canDelete && (
              <button
                onClick={onDelete}
                className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Signals to Watch */}
      <div className="px-5 pt-4">
        <div className="bg-slate-50 rounded-lg border border-slate-100 p-3">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <h3 className="text-sm font-semibold text-slate-900">Signals to Watch</h3>
            </div>
            {showActionRequired && (
              <div className="flex items-center gap-1.5 px-2 py-1 bg-amber-50 border border-amber-200 rounded-md">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-xs font-medium text-amber-700">Action Required</span>
              </div>
            )}
          </div>
          <p className="text-xs text-slate-500 mb-3">
            These AI tags will be monitored across all deals in this pipeline, regardless of rules
            defined below.
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-slate-600">Look for:</span>
            <EnhancedMagicMultiSelect
              values={ruleSet.signals}
              options={DEAL_SEMANTIC_TAGS}
              onChange={onUpdateSignals}
              placeholder="+ Add tag"
              configurableSignals={configurableSignals}
              signalConfig={signalConfig}
              onConfigChange={onConfigChange}
            />
          </div>
        </div>
      </div>

      {/* Rules Content */}
      <div className="p-5">
        {ruleSet.rules.length === 0 ? (
          <div className="text-center py-8 text-slate-500">
            <p className="mb-4">No rules defined yet.</p>
            <Popover
              open={addMenuOpen}
              onOpenChange={(open) => {
                setAddMenuOpen(open);
                if (!open) setPendingStages([]);
              }}
            >
              <PopoverTrigger asChild>
                <button className="text-sm text-blue-600 hover:text-blue-700 font-medium flex items-center gap-1.5 mx-auto">
                  <Plus className="h-4 w-4" />
                  Add your first rule
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-3" align="center">
                {renderAddRulePopoverContent()}
              </PopoverContent>
            </Popover>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              {sortedRules.map((rule) => (
                <DealSentenceRule
                  key={rule.id}
                  rule={rule}
                  onUpdate={(updatedRule) => updateRule(rule.id, updatedRule)}
                  onDelete={() => deleteRule(rule.id)}
                  disabledOutcomes={getDisabledOutcomesForRule(rule)}
                  disabledStages={getDisabledStagesForRule(rule)}
                  stageOptions={availableStages}
                />
              ))}
            </div>

            {/* Action buttons */}
            <div className="flex items-center justify-between pt-4">
              <Popover
                open={addMenuOpen}
                onOpenChange={(open) => {
                  setAddMenuOpen(open);
                  if (!open) setPendingStages([]);
                }}
              >
                <PopoverTrigger asChild>
                  <button className="text-sm text-blue-600 hover:text-blue-700 font-medium flex items-center gap-1.5">
                    <Plus className="h-4 w-4" />
                    Add rule
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-3" align="start">
                  {renderAddRulePopoverContent()}
                </PopoverContent>
              </Popover>

              <button
                onClick={clearAll}
                className="text-sm text-slate-500 hover:text-red-500 font-medium flex items-center gap-1.5 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                Clear all rules
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
