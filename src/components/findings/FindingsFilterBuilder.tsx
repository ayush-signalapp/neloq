/**
 * FindingsFilterBuilder
 *
 * Inline popover filter builder for the Findings page. Manages an
 * array of filter condition rows (field + operator + value) inside
 * a Popover dropdown. Emits a FilterGroup (AND conjunction) when the
 * user clicks "Apply Filters".
 *
 * Render states:
 * 1. No active filters -> "Add Filter" pill button with + icon
 * 2. Has active filters -> "Filters (N)" pill button with blue accent
 * Both states open the same popover on click.
 *
 * Phase 2B changes:
 * - Popover layout (replaces inline section)
 * - Apply button pattern (replaces debounce)
 * - Dynamic enum options from crm_attributes
 * - Pipeline -> Deal Stage cross-filter
 * - X button moved close to value input (no ml-auto)
 *
 * Review fixes:
 * - #6:  onInteractOutside on outer popover prevents nested popover closure
 * - #13: Closing popover without Apply reverts to last-applied state
 */

import { useState, useCallback, useId, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Plus, X, Filter, ChevronDown, Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { FilterOperator } from '../../../api/_lib/findings/filter-types';
import type { AdvancedFilterCondition, AdvancedFilterGroup } from '@/hooks/queries/useFindingsList';
import {
  getFieldDefinition,
  getDefaultOperator,
  OPERATORS_FOR_TYPE,
  type FilterFieldDefinition,
  getFieldsForAgentWithCustom,
  getFieldsByGroupWithCustom,
} from './filter-definitions';
import type { CustomFilterField } from '@/hooks/queries/useCustomFilterFields';
import { FilterValueInput } from './FilterValueInput';

// ─── Internal Types ───────────────────────────────────────────────────

interface FilterRowState {
  id: string;
  field: string;
  operator: FilterOperator;
  value: unknown;
}

// ─── Props ────────────────────────────────────────────────────────────

interface FindingsFilterBuilderProps {
  agentType: string;
  onChange: (group: AdvancedFilterGroup | undefined) => void;
  initialFilters?: AdvancedFilterGroup;
  /** Dynamic enum options from crm_attributes (pipeline, stages, statuses, owners, etc.) */
  dynamicOptions?: Record<
    string,
    { label: string; value: string; pipeline_id?: string; pipeline_label?: string }[]
  >;
  customFields?: CustomFilterField[];
}

// ─── Main Component ───────────────────────────────────────────────────

export function FindingsFilterBuilder({
  agentType,
  onChange,
  initialFilters,
  dynamicOptions = {},
  customFields,
}: FindingsFilterBuilderProps) {
  const idPrefix = useId();
  const counterRef = useRef(0);
  const [rows, setRows] = useState<FilterRowState[]>(() =>
    initializeRows(initialFilters, idPrefix)
  );
  const [isOpen, setIsOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  // Review fix #13: Track last-applied rows so we can revert on close-without-apply
  const appliedRowsRef = useRef<FilterRowState[]>(rows);

  // Dynamic options (pipelines, stages, statuses, owners, etc.)
  // are passed in from useCrmFilterOptions which reads from React Query cache.
  const allDynamicOptions = dynamicOptions;

  // Available fields including custom fields
  const availableFields = getFieldsForAgentWithCustom(agentType, customFields ?? []);

  // Resolve field definition: built-in fields first, then custom fields fallback
  const resolveFieldDef = (fieldKey: string) =>
    getFieldDefinition(fieldKey, agentType) ?? availableFields.find((f) => f.key === fieldKey);

  // Handle async race: when custom fields load after URL-persisted rows
  const prevCustomFieldCountRef = useRef(customFields?.length ?? 0);

  useEffect(() => {
    const newCount = customFields?.length ?? 0;
    if (newCount > 0 && prevCustomFieldCountRef.current === 0 && rows.length > 0) {
      setRows((prev) => [...prev]);
      prevCustomFieldCountRef.current = newCount;
    }
  }, [customFields, rows.length]);

  // Resolve options for a field: dynamic > static > null
  const getOptionsForField = useCallback(
    (
      fieldDef: FilterFieldDefinition,
      currentRows?: FilterRowState[]
    ): { label: string; value: string; group?: string }[] | null => {
      const opts = allDynamicOptions[fieldDef.key] ?? fieldDef.options ?? null;

      // Pipeline -> Stage cross-filter: when a pipeline filter exists with a value,
      // filter deal stage options to only show stages from that pipeline
      if (fieldDef.key === 'deal.stage' && opts && currentRows) {
        const pipelineRow = currentRows.find((r) => r.field === 'deal.pipeline' && r.value);
        if (pipelineRow) {
          // Pipeline selected → filter stages to that pipeline, no groups needed
          const selectedPipelines = Array.isArray(pipelineRow.value)
            ? (pipelineRow.value as string[])
            : [pipelineRow.value as string];
          const filtered = opts.filter((opt: Record<string, unknown>) =>
            selectedPipelines.includes(opt.pipeline_id as string)
          );
          return filtered.length > 0 ? filtered : opts;
        } else {
          // No pipeline selected → add group labels from pipeline_label
          return opts.map((opt: Record<string, unknown>) => ({
            ...opt,
            group: (opt.pipeline_label as string) || undefined,
          })) as { label: string; value: string; group?: string }[];
        }
      }

      return opts;
    },
    [allDynamicOptions]
  );

  // ── Row CRUD ────────────────────────────────────────────────────
  const addRow = useCallback(() => {
    const availableFields = getFieldsForAgentWithCustom(agentType, customFields ?? []);
    setRows((prev) => {
      const usedFields = new Set(prev.map((r) => r.field));
      const nextField = availableFields.find((f) => !usedFields.has(f.key));
      if (!nextField) return prev; // all fields already in use

      const newRow: FilterRowState = {
        id: `${idPrefix}-${counterRef.current++}`,
        field: nextField.key,
        operator: getDefaultOperator(nextField.type),
        value: null,
      };
      return [...prev, newRow];
    });
  }, [agentType, idPrefix, customFields]);

  const removeRow = (rowId: string) => {
    const nextRows = rows.filter((r) => r.id !== rowId);
    setRows(nextRows);
    setIsDirty(true);
    // If no rows left, emit undefined immediately and close
    if (nextRows.length === 0) {
      onChange(undefined);
      appliedRowsRef.current = [];
      setIsDirty(false);
      setIsOpen(false);
    }
  };

  const updateRowField = (rowId: string, fieldKey: string) => {
    const fieldDef = resolveFieldDef(fieldKey);
    if (!fieldDef) return;

    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId
          ? {
              ...r,
              field: fieldKey,
              operator: getDefaultOperator(fieldDef.type),
              value: null,
            }
          : r
      )
    );
    setIsDirty(true);
  };

  const updateRowOperator = (rowId: string, op: FilterOperator) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const needsReset = shouldResetValue(r.operator, op);
        return { ...r, operator: op, value: needsReset ? null : r.value };
      })
    );
    setIsDirty(true);
  };

  const updateRowValue = (rowId: string, value: unknown) => {
    setRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, value } : r)));
    setIsDirty(true);
  };

  const clearAll = () => {
    setRows([]);
    appliedRowsRef.current = [];
    setIsDirty(false);
    onChange(undefined);
    setIsOpen(false);
  };

  // ── Apply ──────────────────────────────────────────────────────
  const applyFilters = () => {
    const validConditions = rows
      .filter((r) => isRowComplete(r))
      .map(
        (r): AdvancedFilterCondition => ({
          field: r.field,
          operator: r.operator,
          value: r.value,
        })
      );

    if (validConditions.length === 0) {
      onChange(undefined);
    } else {
      onChange({
        conjunction: 'and',
        conditions: validConditions,
      });
    }
    // Snapshot applied state (review fix #13)
    appliedRowsRef.current = [...rows];
    setIsDirty(false);
    setIsOpen(false);
  };

  // ── Derived state ───────────────────────────────────────────────
  const activeCount = rows.filter((r) => isRowComplete(r)).length;
  const canAddMore = rows.length < availableFields.length;
  const fieldsByGroup = getFieldsByGroupWithCustom(agentType, customFields ?? []);

  // ── Popover open handler ────────────────────────────────────────
  const handleOpenChange = (open: boolean) => {
    if (open) {
      // Auto-add first row if empty
      if (rows.length === 0) {
        addRow();
        // Don't mark dirty on auto-add — isDirty stays false
      }
    } else {
      // Review fix #13: closing without Apply reverts to last-applied state
      if (isDirty) {
        setRows(appliedRowsRef.current);
        setIsDirty(false);
      }
    }
    setIsOpen(open);
  };

  // Review fix #6: prevent nested popover interactions from closing this popover
  const handleInteractOutside = useCallback((e: Event) => {
    const target = e.target as HTMLElement;
    if (target?.closest?.('[data-radix-popper-content-wrapper]')) {
      e.preventDefault();
    }
  }, []);

  // ── Render ──────────────────────────────────────────────────────
  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            'h-10 px-3 gap-1.5 font-normal',
            activeCount > 0
              ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
              : 'text-muted-foreground'
          )}
        >
          {activeCount > 0 ? (
            <>
              <Filter className="w-3.5 h-3.5" />
              Filters ({activeCount})
              <ChevronDown className="w-3 h-3 opacity-50" />
            </>
          ) : (
            <>
              <Plus className="w-3.5 h-3.5" />
              Add Filter
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[680px] p-0"
        align="start"
        side="bottom"
        sideOffset={4}
        onInteractOutside={handleInteractOutside}
      >
        <div role="group" aria-label="Advanced filter conditions" className="p-4 space-y-3">
          {/* Header */}
          <div>
            <p className="text-sm text-muted-foreground">
              Match <span className="font-medium text-foreground">all</span> of the following:
            </p>
          </div>

          {/* Filter rows */}
          {rows.map((row, index) => (
            <FilterRow
              key={row.id}
              row={row}
              index={index}
              agentType={agentType}
              fieldsByGroup={fieldsByGroup}
              availableFields={availableFields}
              usedFields={rows.map((r) => r.field).filter((f) => f !== row.field)}
              getOptionsForField={(fieldDef) => getOptionsForField(fieldDef, rows)}
              onFieldChange={(fieldKey) => updateRowField(row.id, fieldKey)}
              onOperatorChange={(op) => updateRowOperator(row.id, op)}
              onValueChange={(value) => updateRowValue(row.id, value)}
              onRemove={() => removeRow(row.id)}
            />
          ))}

          {/* Footer: Add condition + Clear all + Apply */}
          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            {canAddMore ? (
              <button
                onClick={addRow}
                className="flex items-center gap-1.5 text-sm text-blue-600 hover:text-blue-700 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add condition
              </button>
            ) : (
              <span />
            )}

            {rows.length > 0 && (
              <div className="flex items-center gap-3">
                <button
                  onClick={clearAll}
                  aria-label="Clear all filter conditions"
                  className="text-xs text-muted-foreground hover:text-red-600 transition-colors"
                >
                  Clear all
                </button>
                <Button size="sm" onClick={applyFilters} disabled={!isDirty} className="gap-1.5">
                  Apply Filters
                </Button>
              </div>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ─── FilterRow ────────────────────────────────────────────────────────

function FilterRow({
  row,
  index,
  agentType,
  fieldsByGroup,
  availableFields,
  usedFields,
  getOptionsForField,
  onFieldChange,
  onOperatorChange,
  onValueChange,
  onRemove,
}: {
  row: FilterRowState;
  index: number;
  agentType: string;
  fieldsByGroup: Record<string, FilterFieldDefinition[]>;
  availableFields: FilterFieldDefinition[];
  usedFields: string[];
  getOptionsForField: (
    fieldDef: FilterFieldDefinition
  ) => { label: string; value: string; group?: string }[] | null;
  onFieldChange: (fieldKey: string) => void;
  onOperatorChange: (op: FilterOperator) => void;
  onValueChange: (value: unknown) => void;
  onRemove: () => void;
}) {
  const fieldDef =
    getFieldDefinition(row.field, agentType) ?? availableFields.find((f) => f.key === row.field);
  const operators = fieldDef ? OPERATORS_FOR_TYPE[fieldDef.type] : [];
  const resolvedOptions = fieldDef ? getOptionsForField(fieldDef) : null;

  return (
    <div className="flex items-center gap-2 bg-slate-50/80 border border-slate-100 rounded-lg px-3 py-2">
      {/* Row label */}
      <span className="text-xs font-medium text-muted-foreground w-10 flex-shrink-0">
        {index === 0 ? 'Where' : 'And'}
      </span>

      {/* Attribute picker (entity-grouped popover) */}
      <AttributePicker
        currentField={row.field}
        agentType={agentType}
        fieldsByGroup={fieldsByGroup}
        availableFields={availableFields}
        usedFields={usedFields}
        onChange={onFieldChange}
      />

      {/* Operator picker */}
      <Select value={row.operator} onValueChange={(v) => onOperatorChange(v as FilterOperator)}>
        <SelectTrigger className="h-9 w-auto min-w-[120px] text-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {operators.map((op) => (
            <SelectItem key={op.value} value={op.value}>
              {op.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* Value input (type-aware) */}
      {fieldDef && (
        <FilterValueInput
          field={fieldDef}
          operator={row.operator}
          value={row.value}
          onChange={onValueChange}
          dynamicOptions={resolvedOptions ?? undefined}
        />
      )}

      {/* Remove button — tight to value, not ml-auto */}
      <button
        onClick={onRemove}
        className="p-1 text-muted-foreground hover:text-red-600 transition-colors rounded flex-shrink-0"
        aria-label="Remove filter condition"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

// ─── AttributePicker ──────────────────────────────────────────────────

function AttributePicker({
  currentField,
  agentType,
  fieldsByGroup,
  availableFields,
  usedFields,
  onChange,
}: {
  currentField: string;
  agentType: string;
  fieldsByGroup: Record<string, FilterFieldDefinition[]>;
  availableFields: FilterFieldDefinition[];
  usedFields: string[];
  onChange: (fieldKey: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const currentDef =
    getFieldDefinition(currentField, agentType) ??
    availableFields.find((f) => f.key === currentField);
  const groups = Object.entries(fieldsByGroup);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-9 px-3 gap-1.5 font-normal text-sm min-w-[140px] justify-between"
        >
          <span className="truncate">{currentDef?.label || currentField}</span>
          <ChevronsUpDown className="w-3.5 h-3.5 opacity-50 flex-shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[240px] p-1 max-h-[320px] overflow-auto" align="start">
        {groups.map(([groupName, fields]) => (
          <div key={groupName}>
            <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
              {groupName}
            </div>
            {fields.map((field) => {
              const isUsed = usedFields.includes(field.key);
              const isCurrent = field.key === currentField;
              return (
                <button
                  key={field.key}
                  disabled={isUsed}
                  onClick={() => {
                    onChange(field.key);
                    setOpen(false);
                  }}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-2 rounded-md transition-colors text-left',
                    isCurrent && 'bg-slate-100',
                    isUsed && !isCurrent && 'opacity-40 cursor-not-allowed',
                    !isUsed && !isCurrent && 'hover:bg-slate-100'
                  )}
                >
                  <span className="text-sm">{field.label}</span>
                  {isCurrent && <Check className="w-4 h-4 ml-auto text-primary" />}
                </button>
              );
            })}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}

// ─── Utilities ────────────────────────────────────────────────────────

function initializeRows(
  initial: AdvancedFilterGroup | undefined,
  idPrefix: string
): FilterRowState[] {
  if (!initial?.conditions?.length) return [];
  return initial.conditions
    .filter((c): c is AdvancedFilterCondition => 'field' in c && 'operator' in c)
    .map((c, i) => ({
      id: `${idPrefix}-init-${i}`,
      field: c.field,
      operator: c.operator as FilterOperator,
      value: c.value,
    }));
}

function isRowComplete(row: FilterRowState): boolean {
  if (!row.field) return false;
  if (row.operator === 'is_empty' || row.operator === 'is_not_empty') return true;
  if (row.value === null || row.value === undefined) return false;
  if (Array.isArray(row.value)) {
    if (row.value.length === 0) return false;
    if (row.operator === 'between') {
      return row.value.length === 2 && row.value[0] != null && row.value[1] != null;
    }
  }
  if (typeof row.value === 'string' && row.value.trim() === '') return false;
  return true;
}

function shouldResetValue(prevOp: FilterOperator, nextOp: FilterOperator): boolean {
  const isArray = (op: FilterOperator) => op === 'in' || op === 'not_in';
  const isRange = (op: FilterOperator) => op === 'between';
  const isNoValue = (op: FilterOperator) => op === 'is_empty' || op === 'is_not_empty';

  if (isArray(prevOp) !== isArray(nextOp)) return true;
  if (isRange(prevOp) !== isRange(nextOp)) return true;
  if (isNoValue(prevOp) !== isNoValue(nextOp)) return true;
  return false;
}
