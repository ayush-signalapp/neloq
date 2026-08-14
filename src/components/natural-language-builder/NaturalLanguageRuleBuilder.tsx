import { useState, useMemo, useEffect, useRef } from 'react';
import { Plus, Trash2, ArrowUpDown, Sparkles, AlertCircle, AlertTriangle } from 'lucide-react';
import { SentenceRule } from './SentenceRule';
import {
  SentenceRuleData,
  SortOption,
  Outcome,
  CriteriaType,
  LEAD_STATUSES,
  SEMANTIC_TAGS,
  OUTCOMES,
  SIGNALS_REQUIRING_CONFIG,
} from './types';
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
import { devLog } from '@/lib/utils';
import { toCanonicalCrmOptions } from '@/lib/crm-options';

interface NaturalLanguageRuleBuilderProps {
  onChange?: (rules: SentenceRuleData[]) => void;
  onGlobalSignalsChange?: (signals: string[]) => void;
  initialRules?: any[]; // AI snapshot format
  initialSignals?: string[];
  savedRules?: SentenceRuleData[]; // For persistence
  savedSignals?: string[]; // For persistence
  onSave?: (rules: SentenceRuleData[], signals: string[]) => void;
  // Lifted signal config for cross-tab sharing
  signalConfig?: Record<string, SignalConfig>;
  onSignalConfigChange?: (signalName: string, keywords: string[], trackOther: boolean) => void;
  leadStatusAttribute?: any; // For lead status options from onboardingCache
  activeLeadStatuses?: string[]; // Filter to only show these statuses (from user's filter selections)
}

const generateId = () => Math.random().toString(36).substring(2, 9);

// STATUS_ORDER will be computed from leadStatusOptions in the component
const OUTCOME_ORDER: Outcome[] = ['at_risk', 'stalled', 'resurfaced'];

/**
 * Check if a rule is already in SentenceRuleData format (from generateUIRulesFromStructure)
 */
const isSentenceRuleData = (rule: any): rule is SentenceRuleData => {
  return rule && typeof rule.criteriaType === 'string' && Array.isArray(rule.whereStatuses);
};

/**
 * Normalize a rule to ensure it has proper SentenceRuleData format with an ID
 * Expects rules to already be in SentenceRuleData format from generateUIRulesFromStructure
 */
const normalizeRule = (rule: any): SentenceRuleData => {
  if (isSentenceRuleData(rule)) {
    return {
      ...rule,
      id: rule.id || generateId(),
    };
  }

  // Fallback for unexpected formats
  devLog.warn('[NaturalLanguageRuleBuilder] Received unexpected rule format:', rule);
  return {
    id: generateId(),
    whereStatuses: [rule.label || rule.status_id || 'New'],
    criteriaType: 'time_in_stage',
    timeValue: 14,
    timeUnit: 'days',
    outcome: 'at_risk',
  };
};

const createDefaultRule = (statuses: string[], outcome: Outcome = 'at_risk'): SentenceRuleData => {
  return {
    id: generateId(),
    whereStatuses: statuses,
    criteriaType: 'time_in_stage',
    timeValue: 14,
    timeUnit: 'days',
    outcome,
  };
};

export const NaturalLanguageRuleBuilder = ({
  onChange,
  onGlobalSignalsChange,
  initialRules,
  initialSignals,
  savedRules,
  savedSignals,
  onSave,
  signalConfig: externalSignalConfig,
  onSignalConfigChange,
  leadStatusAttribute,
  activeLeadStatuses,
}: NaturalLanguageRuleBuilderProps) => {
  const [globalSignals, setGlobalSignals] = useState<string[]>([]);
  const [rules, setRules] = useState<SentenceRuleData[]>([]);
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [pendingStatuses, setPendingStatuses] = useState<string[]>([]);
  const [initialized, setInitialized] = useState(false);

  // Use external signal config if provided, otherwise use local state
  const [localSignalConfig, setLocalSignalConfig] = useState<Record<string, SignalConfig>>({
    'Track other keywords': { keywords: [], trackOther: false },
    'Evaluating Competition': { keywords: [], trackOther: false },
  });

  const signalConfig = externalSignalConfig ?? localSignalConfig;

  // Extract lead status options from attribute, filtered by activeLeadStatuses if provided
  const leadStatusOptions = useMemo(() => {
    devLog.log('[NaturalLanguageRuleBuilder] leadStatusAttribute:', leadStatusAttribute);
    devLog.log('[NaturalLanguageRuleBuilder] activeLeadStatuses:', activeLeadStatuses);

    if (leadStatusAttribute?.options && Array.isArray(leadStatusAttribute.options)) {
      let options = toCanonicalCrmOptions(leadStatusAttribute.options);

      // Filter to active statuses if provided
      if (activeLeadStatuses && activeLeadStatuses.length > 0) {
        options = options.filter((opt) => {
          const optValue = String(opt.value || '');
          const optLabel = opt.label || '';
          return activeLeadStatuses.includes(optValue) || activeLeadStatuses.includes(optLabel);
        });
        devLog.log(
          '[NaturalLanguageRuleBuilder] Filtered to active statuses:',
          options.length,
          'options'
        );
      }

      const labels = options.map((opt) => opt.label || opt.value).filter(Boolean);
      devLog.log('[NaturalLanguageRuleBuilder] Extracted lead status options:', labels);
      return labels;
    }

    // Fallback to LEAD_STATUSES constant if no attribute provided
    devLog.log('[NaturalLanguageRuleBuilder] Using fallback LEAD_STATUSES');
    return LEAD_STATUSES;
  }, [leadStatusAttribute, activeLeadStatuses]);

  // Track previous saved rules to detect external changes
  const prevSavedRulesRef = useRef<string>('');
  const prevInitialRulesRef = useRef<string>('');
  const prevActiveLeadStatusesRef = useRef<string>('');

  // Initialize from initial rules (from RuleStructure), saved rules, or defaults
  useEffect(() => {
    const currentSavedRulesStr = JSON.stringify(savedRules || []);
    const currentInitialRulesStr = JSON.stringify(initialRules || []);
    const currentActiveStatusesStr = JSON.stringify(activeLeadStatuses || []);

    // PRIORITY 1: If initialRules changed (from RuleStructure via OnboardingRuleBuilder), reinitialize
    // This ensures all changes in OnboardingRuleBuilder propagate to this modal
    if (initialRules && initialRules.length > 0) {
      if (currentInitialRulesStr !== prevInitialRulesRef.current || !initialized) {
        devLog.log('[NaturalLanguageRuleBuilder] Initializing from initialRules:', initialRules);
        const normalizedRules = initialRules.map(normalizeRule);
        setRules(normalizedRules);
        prevInitialRulesRef.current = currentInitialRulesStr;
        prevSavedRulesRef.current = ''; // Clear saved rules ref to allow re-sync
        prevActiveLeadStatusesRef.current = currentActiveStatusesStr;
        setInitialized(true);
        return;
      }
    }

    // PRIORITY 2: If saved rules changed (user made changes in this modal)
    if (savedRules && savedRules.length > 0) {
      if (currentSavedRulesStr !== prevSavedRulesRef.current) {
        devLog.log('[NaturalLanguageRuleBuilder] Using saved rules');
        setRules(savedRules);
        prevSavedRulesRef.current = currentSavedRulesStr;
        prevActiveLeadStatusesRef.current = currentActiveStatusesStr;
        setInitialized(true);
        return;
      }
    }

    // PRIORITY 3: Use defaults only on first mount with no data
    if (!initialRules && !savedRules && !initialized) {
      setRules([
        createDefaultRule(['New', 'Open']),
        {
          id: generateId(),
          whereStatuses: ['Qualified'],
          criteriaType: 'rep_activity',
          activityOperator: 'is',
          activityCount: 0,
          activityTypes: ['All human touchpoints'],
          outcome: 'stalled',
        },
      ]);
      setGlobalSignals(SEMANTIC_TAGS); // Default to all selected
      setInitialized(true);
    }
  }, [initialRules, savedRules, initialized, activeLeadStatuses, leadStatusOptions]);

  // Initialize signals from saved signals or snapshot
  useEffect(() => {
    if (savedSignals && savedSignals.length > 0) {
      setGlobalSignals(savedSignals);
    } else if (initialSignals && initialSignals.length > 0) {
      setGlobalSignals(initialSignals);
    } else if (
      initialized &&
      (!savedSignals || savedSignals.length === 0) &&
      (!initialSignals || initialSignals.length === 0)
    ) {
      setGlobalSignals(SEMANTIC_TAGS);
    }
  }, [initialSignals, savedSignals, initialized]);

  // Get all taken (status, outcome) combinations
  const getTakenCombinations = (excludeRuleId?: string): Map<string, Set<Outcome>> => {
    const takenByStatus = new Map<string, Set<Outcome>>();

    rules.forEach((rule) => {
      if (rule.id !== excludeRuleId) {
        rule.whereStatuses.forEach((status) => {
          if (!takenByStatus.has(status)) {
            takenByStatus.set(status, new Set());
          }
          takenByStatus.get(status)!.add(rule.outcome);
        });
      }
    });

    return takenByStatus;
  };

  // Calculate disabled outcomes for a specific rule based on its statuses
  const getDisabledOutcomesForRule = (rule: SentenceRuleData): Outcome[] => {
    const takenByStatus = getTakenCombinations(rule.id);
    const disabled: Set<Outcome> = new Set();

    // For each outcome, check if ANY of the rule's statuses already has it taken
    OUTCOME_ORDER.forEach((outcome) => {
      if (outcome === rule.outcome) return; // Current selection is never disabled

      const hasConflict = rule.whereStatuses.some((status) =>
        takenByStatus.get(status)?.has(outcome)
      );

      if (hasConflict) {
        disabled.add(outcome);
      }
    });

    return Array.from(disabled);
  };

  // Calculate which statuses would cause conflict for a given outcome
  const getDisabledStatusesForRule = (rule: SentenceRuleData): string[] => {
    const takenByStatus = getTakenCombinations(rule.id);
    const disabled: string[] = [];

    leadStatusOptions.forEach((status) => {
      if (rule.whereStatuses.includes(status)) return; // Already selected statuses are not disabled

      // Check if this status already has the current outcome
      if (takenByStatus.get(status)?.has(rule.outcome)) {
        disabled.push(status);
      }
    });

    return disabled;
  };

  // Check available outcomes for pending statuses (for add flow)
  const getAvailableOutcomesForStatuses = (statuses: string[]): Outcome[] => {
    const takenByStatus = getTakenCombinations();

    return OUTCOME_ORDER.filter((outcome) => {
      // Outcome is available if NOT ALL selected statuses have it taken
      return !statuses.every((status) => takenByStatus.get(status)?.has(outcome));
    });
  };

  const availableOutcomesForPending = useMemo(() => {
    if (pendingStatuses.length === 0) return OUTCOME_ORDER;
    return getAvailableOutcomesForStatuses(pendingStatuses);
  }, [pendingStatuses, rules]);

  const updateGlobalSignals = (signals: string[]) => {
    setGlobalSignals(signals);
    onGlobalSignalsChange?.(signals);
    // Auto-save when signals change
    if (onSave) {
      onSave(rules, signals);
    }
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

  // Check if any signal needs configuration
  const isTrackOtherKeywordsSelected = globalSignals.includes('Track other keywords');
  const isTrackOtherKeywordsConfigured = signalConfig['Track other keywords']?.keywords.length > 0;

  const isEvaluatingCompetitionSelected = globalSignals.includes('Evaluating Competition');
  const isEvaluatingCompetitionConfigured =
    signalConfig['Evaluating Competition']?.keywords.length > 0;

  const showActionRequired =
    (isTrackOtherKeywordsSelected && !isTrackOtherKeywordsConfigured) ||
    (isEvaluatingCompetitionSelected && !isEvaluatingCompetitionConfigured);

  const updateRules = (newRules: SentenceRuleData[]) => {
    setRules(newRules);
    onChange?.(newRules);
    // Auto-save when rules change
    if (onSave) {
      onSave(newRules, globalSignals);
    }
  };

  const addRule = (statuses: string[]) => {
    if (statuses.length > 0 && availableOutcomesForPending.length > 0) {
      // Use first available outcome
      const outcome = availableOutcomesForPending[0];
      updateRules([...rules, createDefaultRule(statuses, outcome)]);
    }
    setPendingStatuses([]);
    setAddMenuOpen(false);
  };

  const updateRule = (index: number, rule: SentenceRuleData) => {
    // Find the actual rule by id since we might be viewing sorted rules
    const actualIndex = rules.findIndex((r) => r.id === rule.id);
    if (actualIndex !== -1) {
      const newRules = [...rules];
      newRules[actualIndex] = rule;
      updateRules(newRules);
    }
  };

  const deleteRule = (ruleId: string) => {
    updateRules(rules.filter((r) => r.id !== ruleId));
  };

  const clearAll = () => {
    updateRules([]);
  };

  const getSortedRules = (): SentenceRuleData[] => {
    if (sortBy === 'default') return rules;

    return [...rules].sort((a, b) => {
      if (sortBy === 'risk_buckets') {
        // Primary: Outcome order (At Risk -> Stalled -> Resurfaced)
        const outcomeCompare = OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome);
        if (outcomeCompare !== 0) return outcomeCompare;

        // Secondary: First status in whereStatuses (by leadStatusOptions)
        // Multi-select statuses come after single statuses
        if (a.whereStatuses.length !== b.whereStatuses.length) {
          return a.whereStatuses.length - b.whereStatuses.length;
        }
        const aFirstStatus = Math.min(...a.whereStatuses.map((s) => leadStatusOptions.indexOf(s)));
        const bFirstStatus = Math.min(...b.whereStatuses.map((s) => leadStatusOptions.indexOf(s)));
        return aFirstStatus - bFirstStatus;
      }

      if (sortBy === 'statuses') {
        // Primary: First status in whereStatuses
        const aFirstStatus = Math.min(...a.whereStatuses.map((s) => leadStatusOptions.indexOf(s)));
        const bFirstStatus = Math.min(...b.whereStatuses.map((s) => leadStatusOptions.indexOf(s)));
        if (aFirstStatus !== bFirstStatus) return aFirstStatus - bFirstStatus;

        // Secondary: Outcome order
        return OUTCOME_ORDER.indexOf(a.outcome) - OUTCOME_ORDER.indexOf(b.outcome);
      }

      return 0;
    });
  };

  const sortedRules = getSortedRules();

  const renderAddRulePopoverContent = () => {
    // Calculate disabled statuses for the pending outcome (defaults to first available)
    const outcome = availableOutcomesForPending[0];
    const takenByStatus = getTakenCombinations();
    const disabledStatusesForAdd = leadStatusOptions.filter(
      (status) => outcome && takenByStatus.get(status)?.has(outcome)
    );

    return (
      <div className="space-y-3">
        <div className="text-sm text-slate-700 font-medium">Select statuses for the rule:</div>
        <MagicMultiSelect
          values={pendingStatuses}
          options={leadStatusOptions}
          disabledValues={disabledStatusesForAdd}
          onChange={setPendingStatuses}
          placeholder="Select statuses"
        />

        {pendingStatuses.length > 0 && availableOutcomesForPending.length === 0 && (
          <div className="flex items-start gap-2 text-xs text-amber-600 bg-amber-50 p-2 rounded-md">
            <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
            <span>All risk buckets are already configured for these statuses.</span>
          </div>
        )}

        {pendingStatuses.length > 0 &&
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
          onClick={() => addRule(pendingStatuses)}
          disabled={pendingStatuses.length === 0 || availableOutcomesForPending.length === 0}
          className="w-full text-sm bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-medium py-2 px-3 rounded-md transition-colors"
        >
          Create Rule
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Global Signals to Watch */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
        <div className="flex items-center justify-between mb-1">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold text-slate-900">Global Signals to Watch</h3>
          </div>
          {showActionRequired && (
            <div className="flex items-center gap-1.5 px-2 py-1 bg-amber-50 border border-amber-200 rounded-md">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              <span className="text-xs font-medium text-amber-700">Action Required</span>
            </div>
          )}
        </div>
        <p className="text-xs text-slate-500 mb-3">
          These AI tags will be monitored across all leads, regardless of rules defined below.
        </p>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-slate-600">Look for:</span>
          <EnhancedMagicMultiSelect
            values={globalSignals}
            options={SEMANTIC_TAGS}
            onChange={updateGlobalSignals}
            placeholder="+ Add tag"
            configurableSignals={configurableSignals}
            signalConfig={signalConfig}
            onConfigChange={handleSignalConfigChange}
          />
        </div>
      </div>

      {/* Sorting dropdown */}
      {rules.length > 0 && (
        <div className="flex items-center justify-end gap-2">
          <span className="text-xs text-slate-500 flex items-center gap-1">
            <ArrowUpDown className="h-3 w-3" />
            Sort by:
          </span>
          <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortOption)}>
            <SelectTrigger className="w-36 h-8 text-xs bg-white border-slate-200">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Default</SelectItem>
              <SelectItem value="risk_buckets">Risk Buckets</SelectItem>
              <SelectItem value="statuses">Statuses</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {/* Rules list */}
      {rules.length === 0 ? (
        <div className="text-center py-8 text-slate-500">
          <p className="mb-4">No rules defined yet.</p>
          <Popover
            open={addMenuOpen}
            onOpenChange={(open) => {
              setAddMenuOpen(open);
              if (!open) setPendingStatuses([]);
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
            {sortedRules.map((rule, index) => (
              <SentenceRule
                key={rule.id}
                rule={rule}
                onUpdate={(updatedRule) => updateRule(index, updatedRule)}
                onDelete={() => deleteRule(rule.id)}
                disabledOutcomes={getDisabledOutcomesForRule(rule)}
                disabledStatuses={getDisabledStatusesForRule(rule)}
                statusOptions={leadStatusOptions}
              />
            ))}
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-between pt-2">
            <Popover
              open={addMenuOpen}
              onOpenChange={(open) => {
                setAddMenuOpen(open);
                if (!open) setPendingStatuses([]);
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
  );
};
