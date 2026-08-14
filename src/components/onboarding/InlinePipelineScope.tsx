import { useState } from 'react';
import { ChevronDown, ChevronUp, UserX } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LogicFilterBuilder, FilterRule } from '@/components/LogicFilterBuilder';
import { CrmAttribute } from '@/types/crm-attributes';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import {
  EXCLUDE_UNASSIGNED_FILTER,
  hasExcludeUnassignedFilter,
  withoutExcludeUnassignedFilter,
} from '@/lib/operators/exclusion-filters';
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
} from '@/lib/operators';

interface InlinePipelineScopeProps {
  pipelines: Array<{ id: string; name: string }>;
  pipelineScopes: PipelineScopeItem[];
  attributes: CrmAttribute[];
  onScopeChange: (scopes: PipelineScopeItem[]) => void;
  agentName?: string;
}

export const InlinePipelineScope = ({
  pipelines,
  pipelineScopes,
  attributes,
  onScopeChange,
  agentName = 'Atlas',
}: InlinePipelineScopeProps) => {
  const [expandedPipelineId, setExpandedPipelineId] = useState<string | null>(null);
  const [pipelineSelectOpen, setPipelineSelectOpen] = useState(false);

  // Get selected pipeline IDs from scopes
  const selectedPipelineIds = pipelineScopes
    .filter((s) => s.is_active !== false)
    .map((s) => s.pipeline_id);

  // Get pipeline names for display
  const getSelectedPipelineNames = () => {
    return pipelines.filter((p) => selectedPipelineIds.includes(p.id)).map((p) => p.name);
  };

  const selectedPipelineNames = getSelectedPipelineNames();
  const selectedCount = selectedPipelineNames.length;

  // Toggle a pipeline's selection
  const togglePipelineSelection = (pipelineId: string) => {
    const existingScope = pipelineScopes.find((s) => s.pipeline_id === pipelineId);

    if (existingScope) {
      // Toggle is_active
      const newScopes = pipelineScopes.map((s) =>
        s.pipeline_id === pipelineId ? { ...s, is_active: s.is_active === false ? true : false } : s
      );
      onScopeChange(newScopes);
    } else {
      // Add new scope
      const newScope: PipelineScopeItem = {
        pipeline_id: pipelineId,
        is_active: true,
        active_stages: [],
        date_filters: [
          { property: 'hs_lastmodifieddate', duration_days: 30, operator: 'last_n_days' },
        ],
        custom_filters: [],
      };
      onScopeChange([...pipelineScopes, newScope]);
    }
  };

  // Toggle expanded state for a pipeline
  const _toggleExpanded = (pipelineId: string) => {
    setExpandedPipelineId((prev) => (prev === pipelineId ? null : pipelineId));
  };

  // Toggle "exclude unassigned deals" for a specific pipeline
  const toggleExcludeUnassigned = (pipelineId: string, enabled: boolean) => {
    const updatedScopes = pipelineScopes.map((scope) => {
      if (scope.pipeline_id !== pipelineId) return scope;

      const filtersWithout = withoutExcludeUnassignedFilter(scope.custom_filters);

      return {
        ...scope,
        custom_filters: enabled
          ? [...filtersWithout, EXCLUDE_UNASSIGNED_FILTER as CustomFilter]
          : filtersWithout,
      };
    });

    onScopeChange(updatedScopes);
  };

  // Update a specific pipeline's filters
  const updatePipelineFilters = (pipelineId: string, rules: FilterRule[]) => {
    const newScopes = pipelineScopes.map((scope) => {
      if (scope.pipeline_id !== pipelineId) return scope;

      // Convert rules back to scope format using shared converters
      const active_stages: string[] = [];
      const date_filters: DateFilter[] = [];
      const custom_filters: CustomFilter[] = [];

      rules.forEach((rule) => {
        if (!rule.field) return;

        // Handle deal stage - store in custom_filters to preserve operator
        if (rule.field === 'dealstage') {
          const stages = parseCommaSeparatedValues(rule.value);
          // If is_any_of, also store in active_stages for convenience
          if (rule.operator === 'is_any_of') {
            active_stages.push(...stages);
          }
          // Always store in custom_filters to preserve the operator
          custom_filters.push({
            field: rule.field,
            operator: rule.operator,
            value: stages,
          });
        }
        // Handle date operators using shared isDateOperator check
        else if (isDateOperator(rule.operator)) {
          const dateFilter = ruleToDateFilter(rule);
          if (dateFilter) {
            date_filters.push(dateFilter);
          }
        }
        // Handle other filters using shared converter
        else {
          custom_filters.push(ruleToCustomFilter(rule));
        }
      });

      // Preserve the exclude-unassigned system filter if it existed before
      const hadExcludeUnassigned = hasExcludeUnassignedFilter(scope.custom_filters);

      return {
        ...scope,
        active_stages,
        date_filters,
        custom_filters: hadExcludeUnassigned
          ? [...custom_filters, EXCLUDE_UNASSIGNED_FILTER as CustomFilter]
          : custom_filters,
      };
    });

    onScopeChange(newScopes);
  };

  // Convert scope to rules for LogicFilterBuilder using shared converters
  const getScopeRules = (scope: PipelineScopeItem): FilterRule[] => {
    const rules: FilterRule[] = [];

    // Add date filters first using shared converter
    scope.date_filters?.forEach((df) => {
      rules.push(dateFilterToRule(df, rules.length === 0 ? 'Where' : 'And'));
    });

    // Add custom filters using shared converter (exclude system-managed filters)
    withoutExcludeUnassignedFilter(scope.custom_filters).forEach((cf) => {
      rules.push(customFilterToRule(cf, rules.length === 0 ? 'Where' : 'And'));
    });

    // Legacy: If active_stages exists but no dealstage custom_filter, add it as is_any_of
    // This handles old scope data that stored stages in active_stages array
    const hasDealstageFilter = scope.custom_filters?.some((cf) => cf.field === 'dealstage');
    if (!hasDealstageFilter && scope.active_stages?.length) {
      rules.push({
        conjunction: rules.length === 0 ? 'Where' : 'And',
        field: 'dealstage',
        operator: 'is_any_of',
        value: scope.active_stages.join(', '),
      });
    }

    return rules;
  };

  // Filter attributes for deals only
  const dealAttributes = attributes.filter(
    (a) =>
      a.resource_type === 'deal' && (a.is_filterable !== false || a.is_scope_filterable === true)
  );

  return (
    <div className="space-y-3">
      {/* Natural language header */}
      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-sm text-foreground">{agentName} will monitor</span>
        <Popover open={pipelineSelectOpen} onOpenChange={setPipelineSelectOpen}>
          <PopoverTrigger asChild>
            <button className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 border-b border-dotted border-blue-200 hover:bg-blue-50 px-1 py-0.5 rounded transition-colors">
              {selectedCount}
              <ChevronDown className="h-3 w-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-56 p-2" align="start">
            <div className="space-y-1">
              <p className="text-xs font-medium text-muted-foreground px-2 py-1">
                Select pipelines to monitor
              </p>
              {pipelines.map((pipeline) => {
                const isSelected = selectedPipelineIds.includes(pipeline.id);
                return (
                  <div
                    key={pipeline.id}
                    className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted cursor-pointer"
                    onClick={() => togglePipelineSelection(pipeline.id)}
                  >
                    <Checkbox checked={isSelected} />
                    <span className="text-sm">{pipeline.name}</span>
                  </div>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
        <span className="text-sm text-foreground">
          {selectedCount === 1 ? 'Pipeline' : 'Pipelines'}.
        </span>
      </div>

      {/* Selected pipelines as popover-enabled pills */}
      {selectedCount > 0 && (
        <div className="flex flex-wrap gap-2">
          {pipelines
            .filter((p) => selectedPipelineIds.includes(p.id))
            .map((pipeline) => {
              const scope = pipelineScopes.find((s) => s.pipeline_id === pipeline.id);
              const isExpanded = expandedPipelineId === pipeline.id;

              return (
                <Popover
                  key={pipeline.id}
                  open={isExpanded}
                  onOpenChange={(open) => {
                    setExpandedPipelineId(open ? pipeline.id : null);
                  }}
                >
                  <PopoverTrigger asChild>
                    <button
                      className={cn(
                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium transition-all',
                        isExpanded
                          ? 'bg-blue-100 text-blue-600 ring-2 ring-blue-200'
                          : 'bg-blue-50 text-blue-600 hover:bg-blue-100'
                      )}
                    >
                      {pipeline.name}
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    className="w-[720px] max-w-[95vw] p-4"
                    align="start"
                    side="bottom"
                    sideOffset={4}
                  >
                    <p className="text-sm font-medium text-muted-foreground mb-3">
                      Filter criteria for {pipeline.name}
                    </p>
                    {scope && (
                      <>
                        <LogicFilterBuilder
                          defaultRules={getScopeRules(scope)}
                          availableFields={dealAttributes}
                          resourceType="deal"
                          pipelineId={pipeline.id}
                          onChange={(rules) => updatePipelineFilters(pipeline.id, rules)}
                        />
                        <div className="flex items-center gap-2 mt-4 pt-3 border-t border-border">
                          <Switch
                            checked={hasExcludeUnassignedFilter(scope.custom_filters)}
                            onCheckedChange={(checked) =>
                              toggleExcludeUnassigned(pipeline.id, checked)
                            }
                          />
                          <UserX className="h-4 w-4 text-muted-foreground" />
                          <span className="text-sm text-foreground">Skip unassigned deals</span>
                        </div>
                      </>
                    )}
                  </PopoverContent>
                </Popover>
              );
            })}
        </div>
      )}

      {/* Empty state */}
      {selectedCount === 0 && (
        <div className="text-sm text-muted-foreground py-2">
          No pipelines selected. Click the number above to select pipelines.
        </div>
      )}
    </div>
  );
};

export default InlinePipelineScope;
