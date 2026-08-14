import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { LogicFilterBuilder, FilterRule } from '@/components/LogicFilterBuilder';
import { CrmAttribute } from '@/types/crm-attributes';
import { cn } from '@/lib/utils';
import {
  rulesToScopeFilters,
  scopeFiltersToRules,
  parseCommaSeparatedValues,
  type CustomFilter,
  type LeadCurrentScope,
  type LeadScopePayload,
} from '@/lib/operators';

interface ActiveLeadLogicCardProps {
  compact?: boolean;
  showSaveButton?: boolean;
  onChange?: () => void;
  attributes?: CrmAttribute[];
  currentScope?: LeadCurrentScope;
  onScopeChange?: (scope: LeadScopePayload) => void;
}

// Convert FilterRule[] to scope payload format using shared operators module
// Special handling for hs_lead_status: is_any_of goes to active_statuses, is_none_of goes to custom_filters
// All other rules are delegated to the shared rulesToScopeFilters converter
const buildScopePayload = (rules: FilterRule[]): LeadScopePayload => {
  const activeStatuses: string[] = [];
  const specialCaseCustomFilters: CustomFilter[] = [];

  // 1. Extract hs_lead_status rules for active_statuses (special case)
  rules.forEach((rule) => {
    if (!rule.field) return;
    if (rule.field === 'hs_lead_status' || rule.field === 'Status') {
      const values = parseCommaSeparatedValues(rule.value);
      if (rule.operator === 'is_none_of') {
        specialCaseCustomFilters.push({
          field: 'hs_lead_status',
          operator: 'is_none_of',
          value: values,
        });
      } else {
        activeStatuses.push(...values);
      }
    }
  });

  // 2. Process remaining rules through the shared converter
  const { date_filters, custom_filters } = rulesToScopeFilters(rules, {
    excludeFields: ['hs_lead_status', 'Status'],
  });

  return {
    active_statuses: activeStatuses,
    date_filters,
    custom_filters: [...specialCaseCustomFilters, ...custom_filters],
  };
};

// Convert a LeadCurrentScope into FilterRule[] for LogicFilterBuilder.
// Mirrors convertPipelineScopeToRules in ActiveDealLogicCard.
const convertLeadScopeToRules = (scope: LeadCurrentScope): FilterRule[] => {
  const rules: FilterRule[] = [];

  // 1. Handle active_statuses -> hs_lead_status is_any_of rule
  if (scope.active_statuses?.length) {
    rules.push({
      conjunction: 'Where',
      field: 'hs_lead_status',
      operator: 'is_any_of',
      value: scope.active_statuses.join(', '),
    });
  }

  // 2. Use shared converter for date_filters and custom_filters
  const converted = scopeFiltersToRules(scope.date_filters || [], scope.custom_filters || []);
  converted.forEach((rule) => {
    rules.push({
      ...rule,
      conjunction: rules.length === 0 ? 'Where' : 'And',
    });
  });

  return rules;
};

export const ActiveLeadLogicCard = ({
  compact = false,
  showSaveButton = true,
  onChange,
  attributes = [],
  currentScope,
  onScopeChange,
}: ActiveLeadLogicCardProps) => {
  const [hasChanges, setHasChanges] = useState(false);
  const [currentRules, setCurrentRules] = useState<FilterRule[]>([]);
  // Track currentScope changes to force LogicFilterBuilder re-mount
  const [lastCurrentScope, setLastCurrentScope] = useState<LeadCurrentScope | undefined>(undefined);
  const [scopeVersion, setScopeVersion] = useState(0);
  // Track if the scope change came from internal editing (to avoid remounting on every selection)
  const isInternalChangeRef = useRef(false);

  // Detect currentScope changes, convert to rules, and increment version to force re-mount
  // BUT only if the change didn't come from internal editing
  useEffect(() => {
    const currentScopeJson = JSON.stringify(currentScope);
    const lastScopeJson = JSON.stringify(lastCurrentScope);

    // Skip if scope hasn't actually changed
    if (currentScopeJson === lastScopeJson) {
      return;
    }

    // Skip remount if this is an internal change (from handleRulesChange)
    // But still update lastCurrentScope to stay in sync
    if (isInternalChangeRef.current) {
      isInternalChangeRef.current = false;
      setLastCurrentScope(currentScope);
      return;
    }

    // Convert scope to rules and store for passing as defaultRules
    if (currentScope) {
      const rules = convertLeadScopeToRules(currentScope);
      setCurrentRules(rules);
    } else {
      setCurrentRules([]);
    }

    setLastCurrentScope(currentScope);
    setScopeVersion((v) => v + 1);
  }, [currentScope, lastCurrentScope]);

  // Filter for contact/lead attributes only
  const leadAttributes = useMemo(
    () =>
      attributes.filter(
        (attr) =>
          attr.resource_type === 'contact' &&
          (attr.is_filterable !== false || attr.is_scope_filterable === true)
      ),
    [attributes]
  );

  const handleRulesChange = useCallback(
    (rules: FilterRule[]) => {
      setCurrentRules(rules);
      setHasChanges(true);
      onChange?.();

      // Mark this as an internal change so the useEffect doesn't remount LogicFilterBuilder
      isInternalChangeRef.current = true;

      // Report scope to parent
      const scopePayload = buildScopePayload(rules);
      onScopeChange?.(scopePayload);
    },
    [onChange, onScopeChange]
  );

  const handleSave = () => {
    setHasChanges(false);
  };

  const content = (
    <div className="space-y-6">
      <LogicFilterBuilder
        key={`lead-filter-${scopeVersion}`}
        availableFields={leadAttributes}
        resourceType="lead"
        defaultRules={currentRules}
        onChange={handleRulesChange}
        disableOr={true}
        disableNestedFields={true}
      />

      {showSaveButton && (
        <div className="flex justify-end pt-4">
          <Button
            onClick={handleSave}
            disabled={!hasChanges}
            className={cn(
              'h-9 px-4 text-sm font-medium shadow-sm transition-all duration-200',
              hasChanges ? 'opacity-100' : 'opacity-0 pointer-events-none'
            )}
          >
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
    <Card className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
      <CardHeader className="p-0 pb-4">
        <CardTitle className="text-base font-semibold text-slate-900">Active Lead Logic</CardTitle>
        <CardDescription className="text-sm text-slate-500 mt-1">
          Only import and monitor leads that match these criteria:
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">{content}</CardContent>
    </Card>
  );
};
