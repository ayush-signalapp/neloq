import { useState, useMemo, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Plus, Trash2, ChevronDown, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { CrmAttribute, CrmAttributeOption } from '@/types/crm-attributes';
import {
  getOperatorLabel,
  getOperatorsForDataType,
  isMultiValueOperator,
  operatorRequiresValue,
  parseCommaSeparatedValues,
  type LeadCurrentScope,
} from '@/lib/operators';
import { toCanonicalCrmOptions } from '@/lib/crm-options';

export interface FilterRule {
  conjunction: 'Where' | 'And' | 'Or';
  field: string;
  operator: string;
  value: string;
  customDays?: number;
  valueEnd?: string; // for is_between (end date)
}

interface LogicFilterBuilderProps {
  defaultRules?: FilterRule[];
  availableFields?: CrmAttribute[];
  onChange?: (rules: FilterRule[]) => void;
  resourceType?: 'lead' | 'deal';
  currentScope?: LeadCurrentScope;
  pipelineId?: string; // For filtering deal stage options by pipeline
  compact?: boolean; // Compact mode for modal contexts - smaller text and inputs
  excludePipeline?: boolean; // Whether to exclude pipeline field from available fields (default: true)
  disableOr?: boolean; // When true, hide conjunction toggle (always AND)
  disableNestedFields?: boolean; // When true, filter out nested data_type fields
}

// Fallback field-specific value options (used when no CRM attributes provided) - Lead fields only
const FALLBACK_FIELD_VALUE_OPTIONS: Record<string, string[]> = {
  'Last Activity Date': [
    'Last 7 Days',
    'Last 30 Days',
    'Last 60 Days',
    'Last 90 Days',
    'Last 180 Days',
    'Last n Days',
  ],
  'Lifecycle Stage': ['Lead', 'MQL', 'SQL', 'Opportunity', 'Customer'],
  Status: ['New', 'Open', 'In Progress', 'Unqualified', 'Bad Data', 'Attempted to Contact'],
  'Number of Employees': ['1-10', '11-50', '51-200', '201-500', '501-1000', '1000+'],
  'Create Date': [
    'Last 7 Days',
    'Last 30 Days',
    'Last 90 Days',
    'Last 180 Days',
    'Last Year',
    'Last n Days',
  ],
};

// Lead fields only - removed Deal Stage, Amount, Annual Revenue
const FALLBACK_FIELDS = [
  'Lifecycle Stage',
  'Status',
  'Last Activity Date',
  'Number of Employees',
  'Create Date',
];

const DEFAULT_OPERATORS = ['is_known', 'is_unknown'];
const LOGIC_BUILDER_DATE_OPERATORS = ['last_n_days', 'current_month', 'current_quarter'];
const LOGIC_BUILDER_NUMBER_OPERATORS = ['gte', 'lte'];

// Fields that should only have is/is_not operators (multi-select)
const _STAGE_STATUS_FIELDS = ['hs_lead_status', 'lifecyclestage', 'Status', 'Lifecycle Stage'];

// Preset day options for date matching
const _PRESET_DAY_OPTIONS = [7, 30, 60, 90, 180];

export const LogicFilterBuilder = ({
  defaultRules = [],
  availableFields = [],
  onChange,
  resourceType: _resourceType,
  currentScope,
  pipelineId,
  compact = false,
  excludePipeline = true,
  disableOr = false,
  disableNestedFields = false,
}: LogicFilterBuilderProps) => {
  // Initialize with defaultRules on first render - component is uncontrolled after mount
  // To reset, change the `key` prop on this component
  const [rules, setRules] = useState<FilterRule[]>(() => defaultRules);
  // Track last currentScope to detect changes
  const [lastCurrentScope, setLastCurrentScope] = useState<LeadCurrentScope | undefined>(undefined);
  // Track if user has made local edits (to skip external scope pre-fill)
  const hasLocalEditsRef = useRef(false);

  // Ensure availableFields is always an array
  const safeAvailableFields = useMemo(
    () => (Array.isArray(availableFields) ? availableFields : []),
    [availableFields]
  );

  // Determine if we're using dynamic fields or fallback
  const useDynamicFields = safeAvailableFields.length > 0;

  // Build a lookup map for quick access to field configs (including nested fields)
  const fieldConfigMap = useMemo(() => {
    const map = new Map<string, CrmAttribute>();
    safeAvailableFields.forEach((field) => {
      map.set(field.attribute_schema_key, field);
      // Also add nested attributes with composite keys (e.g., "associated_contacts.hs_lead_status")
      if (field.nested_attributes) {
        field.nested_attributes.forEach((nested) => {
          const compositeKey = `${field.attribute_schema_key}.${nested.attribute_schema_key}`;
          map.set(compositeKey, nested as CrmAttribute);
        });
      }
    });
    return map;
  }, [safeAvailableFields]);

  // Check if any fields have nested attributes (for determining which field selector to use)
  const hasNestedFields = useMemo(() => {
    if (disableNestedFields) return false;
    return safeAvailableFields.some(
      (f) => f.data_type === 'nested' && f.nested_attributes && f.nested_attributes.length > 0
    );
  }, [safeAvailableFields, disableNestedFields]);

  // Pre-fill from currentScope on mount or when currentScope changes (only if no defaultRules)
  useEffect(() => {
    // Skip if using defaultRules
    if (defaultRules.length > 0) return;

    // Skip if currentScope hasn't actually changed
    const currentScopeJson = JSON.stringify(currentScope);
    const lastScopeJson = JSON.stringify(lastCurrentScope);
    if (currentScopeJson === lastScopeJson) return;

    // Skip if user has made local edits (scope change is from their own edits echoing back)
    // But still update lastCurrentScope to stay in sync
    if (hasLocalEditsRef.current) {
      hasLocalEditsRef.current = false;
      setLastCurrentScope(currentScope);
      return;
    }

    // Skip if no currentScope
    if (!currentScope) {
      setLastCurrentScope(undefined);
      return;
    }

    const initialRules: FilterRule[] = [];

    // Pre-fill status filters
    if (currentScope.active_statuses?.length) {
      initialRules.push({
        conjunction: 'Where',
        field: 'hs_lead_status',
        operator: 'is_any_of',
        value: currentScope.active_statuses.join(', '),
      });
    }

    // Pre-fill date filters with simplified format (uses 'property' not 'field')
    currentScope.date_filters?.forEach((df) => {
      initialRules.push({
        conjunction: initialRules.length === 0 ? 'Where' : 'And',
        field: df.property,
        operator:
          df.operator?.toLowerCase() === 'gte' ? 'last_n_days' : df.operator || 'last_n_days',
        value: 'last_n_days',
        customDays: df.duration_days,
      });
    });

    // Pre-fill custom filters (like lifecyclestage, etc.)
    currentScope.custom_filters?.forEach((cf) => {
      initialRules.push({
        conjunction: initialRules.length === 0 ? 'Where' : 'And',
        field: cf.field,
        operator: cf.operator,
        value: Array.isArray(cf.value) ? cf.value.join(', ') : cf.value,
      });
    });

    if (initialRules.length > 0) {
      setRules(initialRules);
      onChange?.(initialRules);
    }

    setLastCurrentScope(currentScope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentScope, defaultRules.length]);

  const addRule = () => {
    const newRule: FilterRule = {
      conjunction: rules.length === 0 ? 'Where' : 'And',
      field: '',
      operator: 'is',
      value: '',
    };
    const newRules = [...rules, newRule];
    setRules(newRules);
    hasLocalEditsRef.current = true;
    onChange?.(newRules);
  };

  const removeRule = (index: number) => {
    const newRules = rules.filter((_, i) => i !== index);
    setRules(newRules);
    hasLocalEditsRef.current = true;
    onChange?.(newRules);
  };

  const updateRule = (index: number, updates: Partial<FilterRule>) => {
    const newRules = rules.map((rule, i) => (i === index ? { ...rule, ...updates } : rule));
    setRules(newRules);
    hasLocalEditsRef.current = true;
    onChange?.(newRules);
  };

  const toggleConjunction = (index: number) => {
    if (index === 0 || disableOr) return;
    const currentConj = rules[index].conjunction;
    const newConj = currentConj === 'And' ? 'Or' : 'And';
    updateRule(index, { conjunction: newConj });
  };

  // Derive selected pipeline IDs from sibling rules (for filtering deal stage options)
  const selectedPipelineIds = useMemo(() => {
    const pipelineRule = rules.find((r) => r.field === 'pipeline' && r.value);
    if (!pipelineRule) return [];
    return parseCommaSeparatedValues(pipelineRule.value);
  }, [rules]);

  // Check if a pipeline filter exists among sibling rules
  const hasPipelineFilter = selectedPipelineIds.length > 0;

  // Track previous pipeline IDs to detect changes and clear stale deal stage values
  const prevPipelineIdsRef = useRef<string[]>(selectedPipelineIds);
  useEffect(() => {
    const prev = prevPipelineIdsRef.current;
    const changed =
      prev.length !== selectedPipelineIds.length ||
      prev.some((id, i) => id !== selectedPipelineIds[i]);
    prevPipelineIdsRef.current = selectedPipelineIds;

    if (!changed || !useDynamicFields) return;

    // Find deal stage rules that may have stale values
    const dealStageIndices = rules
      .map((r, i) => ((r.field === 'dealstage' || r.field === 'Deal Stage') && r.value ? i : -1))
      .filter((i) => i !== -1);

    if (dealStageIndices.length === 0) return;

    // If pipeline was removed entirely, clear all deal stage values
    if (selectedPipelineIds.length === 0) {
      const newRules = [...rules];
      dealStageIndices.forEach((idx) => {
        newRules[idx] = { ...newRules[idx], value: '' };
      });
      setRules(newRules);
      hasLocalEditsRef.current = true;
      onChange?.(newRules);
      return;
    }

    // Pipeline changed — filter out deal stage values that don't belong to the new pipeline(s)
    const dealStageField = fieldConfigMap.get('dealstage') || fieldConfigMap.get('Deal Stage');
    if (!dealStageField?.options) return;

    const validStageValues = new Set(
      dealStageField.options
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .filter((opt: any) => {
          const optPipelineId = String(opt.pipeline_id ?? opt.pipelineId ?? '').trim();
          return selectedPipelineIds.includes(optPipelineId);
        })
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((opt: any) => opt.value)
    );

    const newRules = [...rules];
    let changed2 = false;
    dealStageIndices.forEach((idx) => {
      const currentValues = parseCommaSeparatedValues(newRules[idx].value);
      const filteredValues = currentValues.filter((v) => validStageValues.has(v));
      if (filteredValues.length !== currentValues.length) {
        newRules[idx] = { ...newRules[idx], value: filteredValues.join(', ') };
        changed2 = true;
      }
    });

    if (changed2) {
      setRules(newRules);
      hasLocalEditsRef.current = true;
      onChange?.(newRules);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPipelineIds]);

  const getOptionsForField = (fieldKey: string): CrmAttributeOption[] => {
    if (useDynamicFields) {
      const field = fieldConfigMap.get(fieldKey);
      let rawOptions = field?.options || [];

      // Filter deal stage options by pipeline - use explicit pipelineId prop or sibling pipeline rules
      if (fieldKey === 'dealstage' || fieldKey === 'Deal Stage') {
        const pipelineIds = pipelineId ? [String(pipelineId).trim()] : selectedPipelineIds;

        if (pipelineIds.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const filteredOptions = rawOptions.filter((opt: any) => {
            const optPipelineId = String(opt.pipeline_id ?? opt.pipelineId ?? '').trim();
            return pipelineIds.includes(optPipelineId);
          });

          if (filteredOptions.length > 0) {
            rawOptions = filteredOptions;
          }
        }
      }

      return toCanonicalCrmOptions(rawOptions) as CrmAttributeOption[];
    }
    // Convert fallback string arrays to CrmAttributeOption format
    const fallbackValues = FALLBACK_FIELD_VALUE_OPTIONS[fieldKey] || [];
    return fallbackValues.map((v) => ({ label: v, value: v }));
  };

  const getFieldDataType = (fieldKey: string): string => {
    if (useDynamicFields) {
      const field = fieldConfigMap.get(fieldKey);

      // PRIORITY 1: If field has options array, it's an enumeration (regardless of name)
      if (field?.options && field.options.length > 0) {
        return 'enumeration';
      }

      // PRIORITY 2: Check explicit data_type from CRM schema
      return field?.data_type || 'string';
    }

    // Fallback: Check if it has options first
    if (FALLBACK_FIELD_VALUE_OPTIONS[fieldKey]?.length > 0 && !fieldKey.includes('Date')) {
      return 'enumeration';
    }
    if (fieldKey.includes('Date')) return 'datetime';
    return 'string';
  };

  const getOperatorsForField = (fieldKey: string): string[] => {
    const dataType = getFieldDataType(fieldKey);
    const typeDefaultOperators = getOperatorsForDataType(dataType).map((op) => op.value);

    if (useDynamicFields) {
      const field = fieldConfigMap.get(fieldKey);
      const operators = field?.onboarding_operators as string[] | undefined;
      if (operators && operators.length > 0) {
        return operators;
      }
    }

    if (dataType === 'datetime') {
      return typeDefaultOperators.filter((op) => LOGIC_BUILDER_DATE_OPERATORS.includes(op));
    }

    if (dataType === 'number' || fieldKey === 'amount' || fieldKey === 'hs_deal_amount') {
      return typeDefaultOperators.filter((op) => LOGIC_BUILDER_NUMBER_OPERATORS.includes(op));
    }

    if (useDynamicFields) {
      return typeDefaultOperators.length > 0 ? typeDefaultOperators : DEFAULT_OPERATORS;
    }

    return typeDefaultOperators;
  };

  const getDefaultOperatorForField = (fieldKey: string): string => {
    return getOperatorsForField(fieldKey)[0] || 'is_known';
  };

  const _getFieldLabel = (fieldKey: string): string => {
    if (useDynamicFields) {
      // Handle nested field keys (e.g., "associated_contacts.hs_lead_status")
      if (fieldKey.includes('.')) {
        const [parentKey, _nestedKey] = fieldKey.split('.');
        const parentField = fieldConfigMap.get(parentKey);
        const nestedField = fieldConfigMap.get(fieldKey);
        if (parentField && nestedField) {
          return `${parentField.attribute_label} > ${nestedField.attribute_label}`;
        }
      }
      const field = fieldConfigMap.get(fieldKey);
      return field?.attribute_label || fieldKey;
    }
    return fieldKey;
  };

  // Use shared parseCommaSeparatedValues from @/lib/operators

  const renderValueInput = (rule: FilterRule, index: number) => {
    if (!rule.field || !operatorRequiresValue(rule.operator)) return null;

    // Deal Stage requires a Pipeline filter to be set first (when no explicit pipelineId prop)
    if (
      (rule.field === 'dealstage' || rule.field === 'Deal Stage') &&
      !pipelineId &&
      !hasPipelineFilter
    ) {
      return (
        <div
          className={cn(
            'inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 text-blue-600 rounded-md border border-blue-200',
            compact ? 'text-[11px]' : 'text-xs'
          )}
        >
          <Info className={cn('flex-shrink-0', compact ? 'h-3 w-3' : 'h-3.5 w-3.5')} />
          <span>Add a Pipeline filter first</span>
        </div>
      );
    }

    const dataType = getFieldDataType(rule.field);
    const options = getOptionsForField(rule.field);

    // PRIORITY 1: Datetime handling
    if (dataType === 'datetime') {
      // For "current_month" and "current_quarter", no input needed
      if (rule.operator === 'current_month' || rule.operator === 'current_quarter') {
        return null;
      }

      // For "last_n_days", show the number input
      return (
        <div className="flex items-center gap-1.5">
          <span className={cn('font-medium text-indigo-600', compact ? 'text-xs' : 'text-sm')}>
            Last
          </span>
          <Input
            type="number"
            min={1}
            max={365}
            value={rule.customDays || 30}
            onChange={(e) =>
              updateRule(index, {
                value: 'last_n_days',
                customDays: parseInt(e.target.value) || 30,
              })
            }
            className={cn(
              'bg-white border-slate-200 text-center font-semibold text-indigo-600',
              compact ? 'w-16 h-7 text-xs' : 'w-20 h-9'
            )}
          />
          <span className={cn('font-medium text-indigo-600', compact ? 'text-xs' : 'text-sm')}>
            days
          </span>
        </div>
      );
    }

    // PRIORITY 2: Enumeration (with options) - ALWAYS MultiSelect
    // This catches "Number of Employees" correctly because options take precedence
    if (options.length > 0 || dataType === 'enumeration') {
      return (
        <MultiValueSelector
          options={options}
          values={parseCommaSeparatedValues(rule.value)}
          onChange={(values) => updateRule(index, { value: values.join(', ') })}
          compact={compact}
        />
      );
    }

    // PRIORITY 3: Number fields (only if no options exist)
    if (dataType === 'number') {
      return (
        <Input
          type="number"
          value={rule.value}
          onChange={(e) => updateRule(index, { value: e.target.value })}
          placeholder="Enter value..."
          className={cn(
            'w-auto bg-white border-slate-200',
            compact ? 'min-w-[70px] h-7 text-xs' : 'min-w-[100px] h-9'
          )}
        />
      );
    }

    // PRIORITY 4: Default text input
    return (
      <Input
        type="text"
        value={rule.value}
        onChange={(e) => updateRule(index, { value: e.target.value })}
        placeholder="Enter value..."
        className={cn(
          'w-auto bg-white border-slate-200',
          compact ? 'min-w-[70px] h-7 text-xs' : 'min-w-[100px] h-9'
        )}
      />
    );
  };

  // Get available fields for the dropdown (with type that includes nested_attributes)
  // Optionally exclude 'pipeline' field (default: true) since pipeline-specific contexts already filter by pipeline
  const availableFieldList = useDynamicFields
    ? safeAvailableFields.filter(
        (f) =>
          f.is_filterable !== false &&
          (!excludePipeline || f.attribute_schema_key !== 'pipeline') &&
          (!disableNestedFields || f.data_type !== 'nested')
      )
    : FALLBACK_FIELDS.map((f) => ({
        attribute_schema_key: f,
        attribute_label: f,
        data_type: undefined as string | undefined,
        nested_attributes: undefined as CrmAttribute[] | undefined,
      }));

  return (
    <div>
      {rules.map((rule, index) => (
        <div key={index}>
          {/* Conjunction separator - shown between rules (not before first rule) */}
          {index > 0 && (
            <div className={cn('flex justify-center', compact ? 'py-1' : 'py-2')}>
              <button
                onClick={() => toggleConjunction(index)}
                className={cn(
                  'rounded-md font-semibold text-center transition-all',
                  compact ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs',
                  disableOr
                    ? 'bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-default opacity-75'
                    : rule.conjunction === 'And'
                      ? 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200 cursor-pointer border border-indigo-200'
                      : 'bg-amber-100 text-amber-700 hover:bg-amber-200 cursor-pointer border border-amber-200'
                )}
              >
                {disableOr ? 'AND' : rule.conjunction === 'And' ? 'AND' : 'OR'}
              </button>
            </div>
          )}

          {/* Rule row */}
          <div
            className={cn(
              'flex flex-wrap items-center gap-1.5 bg-slate-50/80 border border-slate-100 rounded-lg hover:bg-slate-50 transition-colors',
              compact ? 'p-2' : 'p-3'
            )}
          >
            {/* Field selector - use NestedFieldSelect if there are nested fields */}
            {hasNestedFields ? (
              <NestedFieldSelect
                fields={availableFieldList}
                value={rule.field}
                onValueChange={(value) => {
                  const dataType = getFieldDataType(value);
                  const defaultOperator = getDefaultOperatorForField(value);
                  const defaultCustomDays = dataType === 'datetime' ? 30 : undefined;
                  updateRule(index, {
                    field: value,
                    value: '',
                    operator: defaultOperator,
                    customDays: defaultCustomDays,
                  });
                }}
                compact={compact}
              />
            ) : (
              <Select
                value={rule.field}
                onValueChange={(value) => {
                  const dataType = getFieldDataType(value);
                  const defaultOperator = getDefaultOperatorForField(value);
                  const defaultCustomDays = dataType === 'datetime' ? 30 : undefined;
                  updateRule(index, {
                    field: value,
                    value: '',
                    operator: defaultOperator,
                    customDays: defaultCustomDays,
                  });
                }}
              >
                <SelectTrigger
                  className={cn(
                    'w-fit bg-white border-slate-200 whitespace-nowrap',
                    compact ? 'h-7 text-xs' : 'h-9'
                  )}
                >
                  <SelectValue placeholder="Select field..." />
                </SelectTrigger>
                <SelectContent className={compact ? 'text-xs' : ''} align="start">
                  {availableFieldList.map((field) => (
                    <SelectItem
                      key={field.attribute_schema_key}
                      value={field.attribute_schema_key}
                      className={compact ? 'text-xs' : ''}
                    >
                      {field.attribute_label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {/* Operator selector */}
            <Select
              value={rule.operator}
              onValueChange={(newOperator) => {
                // Preserve value when switching between multi-select operators (is_any_of <-> is_none_of)
                const bothMultiSelect =
                  isMultiValueOperator(rule.operator) && isMultiValueOperator(newOperator);
                updateRule(index, {
                  operator: newOperator,
                  value: bothMultiSelect ? rule.value : '',
                });
              }}
            >
              <SelectTrigger
                className={cn(
                  'w-fit bg-white border-slate-200 whitespace-nowrap',
                  compact ? 'h-7 text-xs' : 'h-9'
                )}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent className={compact ? 'text-xs' : ''} align="start">
                {getOperatorsForField(rule.field).map((op) => (
                  <SelectItem key={op} value={op} className={compact ? 'text-xs' : ''}>
                    {getOperatorLabel(op)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Value input - dynamically rendered based on field type */}
            {renderValueInput(rule, index)}

            {/* Delete button */}
            <button
              onClick={() => removeRule(index)}
              className={cn(
                'ml-auto text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-md transition-colors flex-shrink-0',
                compact ? 'p-1' : 'p-1.5'
              )}
            >
              <Trash2 className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
            </button>
          </div>
        </div>
      ))}

      <button
        onClick={addRule}
        className={cn(
          'mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-600 font-medium text-sm rounded-md border border-blue-200 transition-colors',
          compact && 'h-7 text-xs px-2'
        )}
      >
        <Plus className={cn(compact ? 'h-3 w-3' : 'h-4 w-4')} />
        Add Filter Rule
      </button>
    </div>
  );
};

// Multi-value selector component
interface MultiValueSelectorProps {
  options: CrmAttributeOption[];
  values: string[];
  onChange: (values: string[]) => void;
  compact?: boolean;
}

const MultiValueSelector = ({ options, values, onChange, compact }: MultiValueSelectorProps) => {
  const [open, setOpen] = useState(false);

  // Helper to check if a value is selected - handle both value and label matching
  const isSelected = (optionValue: string, optionLabel: string): boolean => {
    return values.includes(optionValue) || values.includes(optionLabel);
  };

  const toggleValue = (optionValue: string, optionLabel: string, event?: React.MouseEvent) => {
    // Prevent the popover from closing
    event?.preventDefault();
    event?.stopPropagation();

    // Check both value and label for matching
    const matchedValue = values.find((v) => v === optionValue || v === optionLabel);

    if (matchedValue) {
      onChange(values.filter((v) => v !== matchedValue));
    } else {
      onChange([...values, optionValue]);
    }
  };

  // Prevent popover from closing when clicking inside content
  const handlePointerDownOutside = (e: Event) => {
    // Only close if clicking outside the popover content
    const target = e.target as HTMLElement;
    if (target.closest('[data-radix-popper-content-wrapper]')) {
      e.preventDefault();
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          className={cn(
            'w-auto justify-between bg-white border-slate-200 font-normal whitespace-nowrap',
            compact ? 'min-w-[80px] h-7 text-xs' : 'min-w-[100px] h-9 text-sm'
          )}
        >
          {values.length > 0 ? `${values.length} selected` : 'Select...'}
          <ChevronDown
            className={cn('ml-1 shrink-0 opacity-50', compact ? 'h-3 w-3' : 'ml-2 h-4 w-4')}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[200px] p-0"
        align="start"
        onPointerDownOutside={handlePointerDownOutside}
      >
        <div
          className="max-h-[200px] overflow-y-auto overscroll-contain p-1"
          onWheel={(e) => {
            // Ensure scroll works by stopping the event from being swallowed by Radix layers
            const el = e.currentTarget;
            const { scrollTop, scrollHeight, clientHeight } = el;
            const atTop = scrollTop === 0 && e.deltaY < 0;
            const atBottom = scrollTop + clientHeight >= scrollHeight && e.deltaY > 0;
            if (!atTop && !atBottom) {
              e.stopPropagation();
            }
          }}
        >
          {options.map((option) => (
            <div
              key={option.value}
              onClick={(e) => {
                e.stopPropagation();
                toggleValue(option.value, option.label, e);
              }}
              className={cn(
                'relative flex cursor-pointer items-center rounded-sm px-2 hover:bg-accent hover:text-accent-foreground',
                compact ? 'py-1' : 'py-1.5'
              )}
            >
              <div className="flex items-center gap-2">
                <div
                  className={cn(
                    'border rounded flex items-center justify-center transition-colors',
                    compact ? 'h-3.5 w-3.5' : 'h-4 w-4',
                    isSelected(option.value, option.label)
                      ? 'bg-primary border-primary'
                      : 'border-slate-300 bg-white'
                  )}
                >
                  {isSelected(option.value, option.label) && (
                    <svg
                      className={cn('text-white', compact ? 'h-2.5 w-2.5' : 'h-3 w-3')}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3}
                        d="M5 13l4 4L19 7"
                      />
                    </svg>
                  )}
                </div>
                <span
                  className={cn(
                    compact ? 'text-xs' : 'text-sm',
                    isSelected(option.value, option.label) && 'font-medium'
                  )}
                >
                  {option.label}
                </span>
              </div>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
};

// Nested field selector component - for fields with nested_attributes (e.g., Associated Contacts)
interface NestedFieldSelectProps {
  fields: Array<{
    attribute_schema_key: string;
    attribute_label: string;
    data_type?: string;
    nested_attributes?: Array<{
      attribute_schema_key: string;
      attribute_label: string;
      data_type?: string;
      options?: CrmAttributeOption[] | null;
      onboarding_operators?: string[] | null;
    }>;
  }>;
  value: string;
  onValueChange: (value: string, parentLabel?: string, nestedLabel?: string) => void;
  compact?: boolean;
  placeholder?: string;
}

const NestedFieldSelect = ({
  fields,
  value,
  onValueChange,
  compact = false,
  placeholder = 'Select field...',
}: NestedFieldSelectProps) => {
  const [open, setOpen] = useState(false);
  const [nestedView, setNestedView] = useState<{
    parentKey: string;
    parentLabel: string;
    attributes: Array<{
      attribute_schema_key: string;
      attribute_label: string;
    }>;
  } | null>(null);

  // Check if a field has nested attributes
  const hasNestedAttributes = (field: (typeof fields)[0]) => {
    return (
      field.data_type === 'nested' && field.nested_attributes && field.nested_attributes.length > 0
    );
  };

  // Get the parent field info if the current value is a nested field
  const getParentFieldFromValue = () => {
    if (!value || !value.includes('.')) return null;
    const [parentKey] = value.split('.');
    const parentField = fields.find((f) => f.attribute_schema_key === parentKey);
    if (parentField && hasNestedAttributes(parentField)) {
      return {
        parentKey: parentField.attribute_schema_key,
        parentLabel: parentField.attribute_label,
        attributes: parentField.nested_attributes || [],
      };
    }
    return null;
  };

  // Get display label for selected value
  const getDisplayLabel = () => {
    if (!value) return placeholder;

    // Check if it's a nested field (contains a dot)
    if (value.includes('.')) {
      const [parentKey, nestedKey] = value.split('.');
      const parentField = fields.find((f) => f.attribute_schema_key === parentKey);
      const nestedField = parentField?.nested_attributes?.find(
        (n) => n.attribute_schema_key === nestedKey
      );
      if (parentField && nestedField) {
        return `${parentField.attribute_label} > ${nestedField.attribute_label}`;
      }
    }

    // Regular field
    const field = fields.find((f) => f.attribute_schema_key === value);
    return field?.attribute_label || value;
  };

  // Handle selecting a regular field
  const handleSelectField = (field: (typeof fields)[0]) => {
    if (hasNestedAttributes(field)) {
      // Navigate to nested view
      setNestedView({
        parentKey: field.attribute_schema_key,
        parentLabel: field.attribute_label,
        attributes: field.nested_attributes || [],
      });
    } else {
      // Select the field directly
      onValueChange(field.attribute_schema_key);
      setOpen(false);
      setNestedView(null);
    }
  };

  // Handle selecting a nested field
  const handleSelectNestedField = (nestedField: {
    attribute_schema_key: string;
    attribute_label: string;
  }) => {
    if (!nestedView) return;
    const fieldKey = `${nestedView.parentKey}.${nestedField.attribute_schema_key}`;
    onValueChange(fieldKey, nestedView.parentLabel, nestedField.attribute_label);
    setOpen(false);
    setNestedView(null);
  };

  // Handle back button click
  const handleBack = () => {
    setNestedView(null);
  };

  // Handle popover open/close
  const handleOpenChange = (isOpen: boolean) => {
    setOpen(isOpen);
    if (isOpen) {
      // If opening and current value is a nested field, show the nested view
      const parentInfo = getParentFieldFromValue();
      if (parentInfo) {
        setNestedView(parentInfo);
      } else {
        setNestedView(null);
      }
    } else {
      setNestedView(null);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          className={cn(
            'w-fit justify-between bg-white border-slate-200 font-normal whitespace-nowrap',
            compact ? 'h-7 text-xs' : 'h-9 text-sm'
          )}
        >
          <span className="truncate">{getDisplayLabel()}</span>
          <ChevronDown
            className={cn('ml-1 shrink-0 opacity-50', compact ? 'h-3 w-3' : 'ml-2 h-4 w-4')}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[200px] p-1" align="start">
        {nestedView ? (
          // Nested attributes view
          <div>
            {/* Back button */}
            <button
              onClick={handleBack}
              className={cn(
                'w-full flex items-center gap-1.5 px-2 py-1.5 text-sm font-normal text-foreground hover:bg-muted rounded-sm border-b border-border mb-1',
                compact && 'text-xs py-1'
              )}
            >
              <ChevronLeft
                className={cn('text-muted-foreground', compact ? 'h-3.5 w-3.5' : 'h-4 w-4')}
              />
              {nestedView.parentLabel}
            </button>
            {/* Nested attributes list */}
            <div className="max-h-60 overflow-y-auto">
              {nestedView.attributes.map((attr) => (
                <button
                  key={attr.attribute_schema_key}
                  onClick={() => handleSelectNestedField(attr)}
                  className={cn(
                    'w-full text-left px-2 py-1.5 text-sm font-normal text-foreground hover:bg-accent hover:text-accent-foreground rounded-sm',
                    compact && 'text-xs py-1'
                  )}
                >
                  {attr.attribute_label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          // Main fields view
          <div className="max-h-60 overflow-y-auto">
            {fields.map((field) => (
              <button
                key={field.attribute_schema_key}
                onClick={() => handleSelectField(field)}
                className={cn(
                  'w-full flex items-center justify-between px-2 py-1.5 text-sm font-normal text-foreground hover:bg-accent hover:text-accent-foreground rounded-sm',
                  compact && 'text-xs py-1'
                )}
              >
                <span>{field.attribute_label}</span>
                {hasNestedAttributes(field) && (
                  <ChevronRight
                    className={cn('text-muted-foreground', compact ? 'h-3.5 w-3.5' : 'h-4 w-4')}
                  />
                )}
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
};
