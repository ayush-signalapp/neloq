import { useState, useMemo, useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { LogicFilterBuilder, FilterRule } from '@/components/LogicFilterBuilder';
import { PipelineSelector } from '@/components/PipelineSelector';
import { CrmAttribute } from '@/types/crm-attributes';
import { Plus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  isDateOperator,
  ruleToDateFilter,
  ruleToCustomFilter,
  dateFilterToRule,
  customFilterToRule,
  parseCommaSeparatedValues,
  type DateFilter,
  type CustomFilter,
  type PipelineScopeItem,
  type DealCurrentScope,
  type DealScopePayload,
} from '@/lib/operators';

interface PipelineRuleSet {
  pipelineId: string;
  pipelineName: string;
  rules: FilterRule[];
}

interface ActiveDealLogicCardProps {
  compact?: boolean;
  showSaveButton?: boolean;
  onChange?: () => void;
  attributes?: CrmAttribute[];
  pipelines?: { id: string; name: string }[];
  currentScope?: DealCurrentScope;
  onScopeChange?: (scopes: DealScopePayload[]) => void;
}

// Convert a pipeline-specific scope to FilterRule[] using shared converters
const convertPipelineScopeToRules = (pipelineScope: PipelineScopeItem): FilterRule[] => {
  const rules: FilterRule[] = [];

  // 1. Handle date_filters first using shared converter
  pipelineScope.date_filters?.forEach((df) => {
    rules.push(dateFilterToRule(df, rules.length === 0 ? 'Where' : 'And'));
  });

  // 2. Handle custom_filters using shared converter
  pipelineScope.custom_filters?.forEach((cf) => {
    rules.push(customFilterToRule(cf, rules.length === 0 ? 'Where' : 'And'));
  });

  // 3. Legacy: If active_stages exists but no dealstage custom_filter, add it as is_any_of
  // This handles old scope data that stored stages in active_stages array
  const hasDealstageFilter = pipelineScope.custom_filters?.some((cf) => cf.field === 'dealstage');
  if (!hasDealstageFilter && pipelineScope.active_stages?.length) {
    rules.push({
      conjunction: rules.length === 0 ? 'Where' : 'And',
      field: 'dealstage',
      operator: 'is_any_of',
      value: pipelineScope.active_stages.join(', '),
    });
  }

  return rules;
};

// Default rules when no currentScope is provided
const getDefaultRules = (): FilterRule[] => [
  {
    conjunction: 'Where',
    field: 'dealstage',
    operator: 'is_none_of',
    value: 'Closed Won, Closed Lost',
  },
  {
    conjunction: 'And',
    field: 'createdate',
    operator: 'last_n_days',
    value: 'last_n_days',
    customDays: 180,
  },
];

export const ActiveDealLogicCard = ({
  compact = false,
  showSaveButton = true,
  onChange,
  attributes = [],
  pipelines = [],
  currentScope,
  onScopeChange,
}: ActiveDealLogicCardProps) => {
  const [hasChanges, setHasChanges] = useState(false);
  const [selectedPipelines, setSelectedPipelines] = useState<string[]>([]);
  const [pipelineRuleSets, setPipelineRuleSets] = useState<PipelineRuleSet[]>([]);
  const [addPipelineOpen, setAddPipelineOpen] = useState(false);
  // Track the currentScope reference to detect when it changes
  const [lastCurrentScope, setLastCurrentScope] = useState<DealCurrentScope | undefined>(undefined);
  // Key to force LogicFilterBuilder re-mount when currentScope changes
  const [scopeVersion, setScopeVersion] = useState(0);
  // Track if the scope change came from internal editing (to avoid remounting on every selection)
  const isInternalChangeRef = useRef(false);

  // Filter for deal attributes only - exclude pipeline (redundant since context is per-pipeline)
  const dealAttributes = useMemo(
    () =>
      attributes.filter(
        (attr) =>
          attr.resource_type === 'deal' &&
          attr.is_filterable !== false &&
          attr.attribute_schema_key !== 'pipeline' && // Exclude pipeline
          attr.attribute_schema_key !== 'hs_pipeline' // Also exclude HubSpot variant
      ),
    [attributes]
  );

  // Convert FilterRule[] to scope payload for a pipeline using shared operators
  // Handles dealstage specially: is_any_of goes to active_stages, is_none_of goes to custom_filters
  const buildPipelineScopePayload = (
    pipelineId: string,
    rules: FilterRule[],
    isActive: boolean
  ): DealScopePayload => {
    const activeStages: string[] = [];
    const dateFilters: DateFilter[] = [];
    const customFilters: CustomFilter[] = [];

    rules.forEach((rule) => {
      // Skip rules with empty field (new rules that haven't been configured yet)
      if (!rule.field) return;

      // Stage field - check operator to handle is_none_of correctly
      if (rule.field === 'dealstage' || rule.field === 'Deal Stage') {
        const values = parseCommaSeparatedValues(rule.value);

        if (rule.operator === 'is_none_of') {
          // Send as custom_filter with is_none_of operator
          customFilters.push({
            field: 'dealstage',
            operator: 'is_none_of',
            value: values,
          });
        } else {
          // is_any_of - use active_stages array
          activeStages.push(...values);
        }
      }
      // Date operators - use shared isDateOperator check and converter
      else if (isDateOperator(rule.operator)) {
        const dateFilter = ruleToDateFilter(rule);
        if (dateFilter) {
          dateFilters.push(dateFilter);
        }
      }
      // Everything else is a custom filter - use shared converter
      else {
        customFilters.push(ruleToCustomFilter(rule));
      }
    });

    return {
      pipeline_id: pipelineId,
      is_active: isActive,
      active_stages: activeStages,
      date_filters: dateFilters,
      custom_filters: customFilters,
    };
  };

  // Report all pipeline scopes to parent - includes is_active based on selectedPipelines
  const reportScopeChanges = (ruleSets: PipelineRuleSet[], activePipelineIds: string[]) => {
    // Build scope for each pipeline, marking is_active based on selection
    const scopes = ruleSets.map((rs) => {
      const isActive = activePipelineIds.includes(rs.pipelineId);
      return buildPipelineScopePayload(rs.pipelineId, rs.rules, isActive);
    });
    onScopeChange?.(scopes);
  };

  // Initialize pipeline rule sets from props - each pipeline gets its specific scope
  // Re-initializes when currentScope changes (detected by comparing to lastCurrentScope)
  useEffect(() => {
    // Skip if no pipelines available
    if (!pipelines?.length) return;

    // Check if currentScope has actually changed (deep comparison by JSON)
    const currentScopeJson = JSON.stringify(currentScope);
    const lastScopeJson = JSON.stringify(lastCurrentScope);

    // Skip if scope hasn't actually changed
    if (currentScopeJson === lastScopeJson && pipelineRuleSets.length > 0) {
      return;
    }

    // Skip remount if this is an internal change (from handleChange)
    // But still update lastCurrentScope to stay in sync
    if (isInternalChangeRef.current) {
      isInternalChangeRef.current = false;
      setLastCurrentScope(currentScope);
      return;
    }

    // Create a rule set for each pipeline with its SPECIFIC scope from currentScope.pipelines
    const initialRuleSets = pipelines.map((pipeline) => {
      const pipelineIdStr = String(pipeline.id);
      // Look up this pipeline's specific scope from currentScope.pipelines
      const pipelineScope = currentScope?.pipelines?.find(
        (ps) => String(ps.pipeline_id) === pipelineIdStr
      );

      // Convert the pipeline-specific scope to rules, or use defaults
      const rules = pipelineScope ? convertPipelineScopeToRules(pipelineScope) : getDefaultRules();

      return {
        pipelineId: String(pipeline.id), // Explicit string conversion
        pipelineName: pipeline.name,
        rules: rules.map((rule, idx) => ({
          ...rule,
          conjunction: idx === 0 ? ('Where' as const) : rule.conjunction,
        })),
      };
    });

    // Determine which pipelines are active based on currentScope.pipelines.is_active
    // If is_active is undefined (legacy data), treat as active
    const activePipelineIds = pipelines
      .filter((p) => {
        const pipelineScope = currentScope?.pipelines?.find(
          (ps) => String(ps.pipeline_id) === String(p.id)
        );
        // Default to active if no scope exists or is_active is undefined
        return pipelineScope?.is_active !== false;
      })
      .map((p) => String(p.id));

    setPipelineRuleSets(initialRuleSets);
    setSelectedPipelines(activePipelineIds);
    setLastCurrentScope(currentScope);
    // Increment version to force LogicFilterBuilder components to re-mount
    setScopeVersion((v) => v + 1);

    // Report initial scope with active status (only on first mount, not on re-init from prop change)
    if (pipelineRuleSets.length === 0) {
      reportScopeChanges(initialRuleSets, activePipelineIds);
    }
  }, [pipelines, currentScope]);

  // Get pipelines that don't have rule sets yet
  const getAvailablePipelines = () => {
    const existingPipelineIds = pipelineRuleSets.map((rs) => rs.pipelineId);
    return pipelines.filter((p) => !existingPipelineIds.includes(p.id));
  };

  const handleChange = (
    updatedRuleSets?: PipelineRuleSet[],
    updatedSelectedPipelines?: string[]
  ) => {
    setHasChanges(true);
    onChange?.();

    // Mark this as an internal change so the useEffect doesn't remount LogicFilterBuilder
    isInternalChangeRef.current = true;

    reportScopeChanges(
      updatedRuleSets || pipelineRuleSets,
      updatedSelectedPipelines || selectedPipelines
    );
  };

  const handleSave = () => {
    setHasChanges(false);
  };

  const updatePipelineRules = (pipelineId: string, newRules: FilterRule[]) => {
    const updatedRuleSets = pipelineRuleSets.map((rs) =>
      rs.pipelineId === pipelineId ? { ...rs, rules: newRules } : rs
    );
    setPipelineRuleSets(updatedRuleSets);
    handleChange(updatedRuleSets, selectedPipelines);
  };

  // Handle pipeline selection changes from PipelineSelector
  // This now only toggles is_active, preserving rule sets for all pipelines
  const handlePipelineSelectionChange = (newSelectedIds: string[]) => {
    setSelectedPipelines(newSelectedIds);
    // Report changes with updated active status - rule sets stay the same
    handleChange(pipelineRuleSets, newSelectedIds);
  };

  const addPipelineRuleSet = (pipeline: { id: string; name: string }) => {
    const pipelineIdStr = String(pipeline.id);

    // Look up this pipeline's specific scope
    const pipelineScope = currentScope?.pipelines?.find(
      (ps) => String(ps.pipeline_id) === pipelineIdStr
    );

    const rules = pipelineScope ? convertPipelineScopeToRules(pipelineScope) : getDefaultRules();

    const newRuleSets = [
      ...pipelineRuleSets,
      {
        pipelineId: pipelineIdStr,
        pipelineName: pipeline.name,
        rules: rules.map((rule, idx) => ({
          ...rule,
          conjunction: idx === 0 ? ('Where' as const) : rule.conjunction,
        })),
      },
    ];
    const newSelectedPipelines = [...selectedPipelines, pipelineIdStr];

    setPipelineRuleSets(newRuleSets);
    setSelectedPipelines(newSelectedPipelines);
    setAddPipelineOpen(false);
    handleChange(newRuleSets, newSelectedPipelines);
  };

  const removePipelineRuleSet = (pipelineId: string) => {
    // Note: This removes the rule set entirely - used for the "Remove" button
    // For PipelineSelector deselection, we keep the rule set but mark is_active=false
    const newRuleSets = pipelineRuleSets.filter((rs) => rs.pipelineId !== pipelineId);
    const newSelectedPipelines = selectedPipelines.filter((id) => id !== pipelineId);
    setPipelineRuleSets(newRuleSets);
    setSelectedPipelines(newSelectedPipelines);
    handleChange(newRuleSets, newSelectedPipelines);
  };

  // Get only active (selected) pipeline rule sets for display
  const activePipelineRuleSets = pipelineRuleSets.filter((rs) =>
    selectedPipelines.includes(rs.pipelineId)
  );

  const content = (
    <div className="flex flex-col h-full max-h-[60vh]">
      {/* Pipeline selector - fixed at top */}
      <div className="space-y-3 pb-4 border-b border-slate-200 flex-shrink-0">
        <Label className="text-sm font-medium">Pipelines to Monitor</Label>
        <PipelineSelector
          pipelines={pipelines.map((p) => ({ value: p.id, label: p.name }))}
          selectedPipelines={selectedPipelines}
          onChange={handlePipelineSelectionChange}
        />
      </div>

      {/* Scrollable pipeline rule blocks - only show active pipelines */}
      <div className="flex-1 overflow-y-auto py-4 space-y-6 min-h-0">
        {activePipelineRuleSets.map((ruleSet) => (
          <div key={ruleSet.pipelineId} className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium text-slate-700">
                For <span className="text-indigo-600 font-semibold">{ruleSet.pipelineName}</span>{' '}
                pipeline
              </div>
              {activePipelineRuleSets.length > 1 && (
                <button
                  onClick={() => removePipelineRuleSet(ruleSet.pipelineId)}
                  className="text-xs text-slate-400 hover:text-red-500 transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
            <LogicFilterBuilder
              key={`${ruleSet.pipelineId}-${scopeVersion}`}
              availableFields={dealAttributes}
              defaultRules={ruleSet.rules}
              resourceType="deal"
              pipelineId={ruleSet.pipelineId}
              onChange={(newRules) => updatePipelineRules(ruleSet.pipelineId, newRules)}
              disableOr={true}
            />
          </div>
        ))}

        {/* Add pipeline button - only if more pipelines available */}
        {getAvailablePipelines().length > 0 && (
          <Popover open={addPipelineOpen} onOpenChange={setAddPipelineOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                className="text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50"
              >
                <Plus className="h-4 w-4 mr-1.5" />
                Add rules for another pipeline
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[250px] p-0" align="start">
              <Command>
                <CommandInput placeholder="Search pipelines..." />
                <CommandList>
                  <CommandEmpty>No pipelines available.</CommandEmpty>
                  <CommandGroup>
                    {getAvailablePipelines().map((pipeline) => (
                      <CommandItem
                        key={pipeline.id}
                        value={pipeline.name}
                        onSelect={() => addPipelineRuleSet(pipeline)}
                        className="cursor-pointer"
                      >
                        {pipeline.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        )}

        {/* Empty state when no pipelines selected */}
        {activePipelineRuleSets.length === 0 && pipelines.length > 0 && (
          <div className="text-center py-8 text-slate-500 text-sm">
            No pipelines selected. Select pipelines above to configure monitoring rules.
          </div>
        )}

        {/* Empty state when no pipelines available */}
        {pipelines.length === 0 && (
          <div className="text-center py-8 text-slate-500 text-sm">
            No pipelines available. Connect your CRM to load pipeline data.
          </div>
        )}
      </div>

      {/* Fixed footer with Done/Save button */}
      {showSaveButton && (
        <div className="pt-4 border-t border-slate-200 flex justify-end flex-shrink-0 bg-white">
          <Button onClick={handleSave} disabled={!hasChanges}>
            Done
          </Button>
        </div>
      )}
    </div>
  );

  if (compact) {
    return content;
  }

  return (
    <Card className="bg-white rounded-xl border-gray-200 shadow-sm">
      <CardHeader>
        <CardTitle className="text-lg font-semibold">Active Deal Logic</CardTitle>
        <CardDescription>Monitor deals that match these criteria.</CardDescription>
      </CardHeader>
      <CardContent>{content}</CardContent>
    </Card>
  );
};
