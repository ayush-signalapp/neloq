/**
 * FilterValueInput
 *
 * Type-aware value input for filter conditions. Renders the appropriate
 * control based on field type and operator:
 * - enum + array operator -> multi-select popover (checkbox style)
 * - enum + single operator -> single-select popover
 * - number -> number input
 * - date -> calendar popover (shadcn Calendar)
 * - text -> text input
 * - between -> range input (two fields with "and" label)
 * - is_empty/is_not_empty -> nothing (no value needed)
 *
 * Phase 2B changes:
 * - Calendar date picker replaces native <input type="date">
 * - Dynamic options prop for enum fields loaded from crm_attributes
 * - Sub-components accept options directly (not field.options)
 *
 * Review fix #6: Outer builder popover uses onInteractOutside to prevent
 * nested popover clicks from closing it. Inner popovers use default behavior.
 */

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Check, ChevronsUpDown, CalendarIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { format, parseISO } from 'date-fns';
import type { FilterOperator } from '../../../api/_lib/findings/filter-types';
import type { FilterFieldDefinition } from './filter-definitions';
import { operatorNeedsValue, operatorNeedsArray, operatorNeedsRange } from './filter-definitions';

// ─── Main Component ───────────────────────────────────────────────────

interface FilterValueInputProps {
  field: FilterFieldDefinition;
  operator: FilterOperator;
  value: unknown;
  onChange: (value: unknown) => void;
  /** Dynamic options override for enum fields (from crm_attributes) */
  dynamicOptions?: { label: string; value: string; group?: string }[];
}

export function FilterValueInput({
  field,
  operator,
  value,
  onChange,
  dynamicOptions,
}: FilterValueInputProps) {
  // No value needed for is_empty / is_not_empty
  if (!operatorNeedsValue(operator)) {
    return null;
  }

  // Resolve effective options: dynamic > static > null
  const effectiveOptions = dynamicOptions ?? field.options;

  // Between -> range input (two fields)
  if (operatorNeedsRange(operator)) {
    return <RangeInput field={field} value={value} onChange={onChange} />;
  }

  // Enum with options + array operator -> multi-select
  if (
    field.type === 'enum' &&
    effectiveOptions &&
    effectiveOptions.length > 0 &&
    operatorNeedsArray(operator)
  ) {
    return <EnumMultiSelect options={effectiveOptions} value={value} onChange={onChange} />;
  }

  // Enum with options + single operator -> single-select
  if (
    field.type === 'enum' &&
    effectiveOptions &&
    effectiveOptions.length > 0 &&
    !operatorNeedsArray(operator)
  ) {
    return <EnumSingleSelect options={effectiveOptions} value={value} onChange={onChange} />;
  }

  // Number -> number input
  if (field.type === 'number') {
    return (
      <Input
        type="number"
        value={value != null ? String(value) : ''}
        onChange={(e) => {
          const v = e.target.value;
          if (v === '') {
            onChange(null);
          } else {
            const num = Number(v);
            onChange(Number.isFinite(num) ? num : null);
          }
        }}
        placeholder={field.placeholder || 'Value'}
        className="h-9 w-32 text-sm"
      />
    );
  }

  // Date -> calendar popover
  if (field.type === 'date') {
    return (
      <DatePickerInput
        value={typeof value === 'string' ? value : undefined}
        onChange={(v) => onChange(v || null)}
      />
    );
  }

  // Default: text input (also used as fallback for enum fields with no options)
  return (
    <Input
      type="text"
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value || null)}
      placeholder={field.placeholder || 'Value'}
      className="h-9 w-40 text-sm"
    />
  );
}

// ─── DatePickerInput ──────────────────────────────────────────────────
//
// Replaces native <input type="date"> with a styled shadcn Calendar
// inside a Popover, matching the product's design language.

function DatePickerInput({
  value,
  onChange,
}: {
  value?: string;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);

  // Parse YYYY-MM-DD string to Date for the Calendar
  let date: Date | undefined;
  if (value) {
    try {
      date = parseISO(value);
      // Guard against invalid dates
      if (isNaN(date.getTime())) date = undefined;
    } catch {
      date = undefined;
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn(
            'h-9 px-3 gap-1.5 font-normal text-sm min-w-[140px] justify-start',
            !value && 'text-muted-foreground'
          )}
        >
          <CalendarIcon className="w-3.5 h-3.5 opacity-50" />
          <span>{date ? format(date, 'MMM d, yyyy') : 'Select date...'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={date}
          onSelect={(day) => {
            if (day) {
              onChange(format(day, 'yyyy-MM-dd'));
            } else {
              onChange(null);
            }
            setOpen(false);
          }}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}

// ─── OptionCheckbox ───────────────────────────────────────────────────
//
// Reusable checkbox option button for multi-select popovers.

function OptionCheckbox({
  option,
  isSelected,
  onToggle,
}: {
  option: { label: string; value: string };
  isSelected: boolean;
  onToggle: (value: string) => void;
}) {
  return (
    <button
      role="checkbox"
      aria-checked={isSelected}
      onClick={() => onToggle(option.value)}
      className="w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors text-left"
    >
      <div
        className={cn(
          'h-4 w-4 border rounded flex items-center justify-center flex-shrink-0',
          isSelected ? 'bg-primary border-primary' : 'border-border bg-background'
        )}
      >
        {isSelected && <Check className="h-3 w-3 text-primary-foreground" />}
      </div>
      <span className="text-sm">{option.label}</span>
    </button>
  );
}

// ─── EnumMultiSelect ──────────────────────────────────────────────────
//
// Checkbox-style popover matching the quick filter pattern in Findings.tsx.
// Supports optional group headers when options have a `group` field
// (used for deal stages grouped by pipeline).

function EnumMultiSelect({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: string; group?: string }[];
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = Array.isArray(value) ? (value as string[]) : [];

  const toggle = (optionValue: string) => {
    const next = selected.includes(optionValue)
      ? selected.filter((v) => v !== optionValue)
      : [...selected, optionValue];
    onChange(next.length > 0 ? next : []);
  };

  const buttonLabel =
    selected.length === 0
      ? 'Select...'
      : selected.length === 1
        ? options.find((o) => o.value === selected[0])?.label || selected[0]
        : `${selected.length} selected`;

  // Render options, optionally grouped by the `group` field
  const hasGroups = options.some((o) => o.group);

  const renderOptions = () => {
    if (!hasGroups) {
      return options.map((option) => (
        <OptionCheckbox
          key={option.value}
          option={option}
          isSelected={selected.includes(option.value)}
          onToggle={toggle}
        />
      ));
    }

    // Group options, preserving order of first appearance
    const groups: { name: string; items: typeof options }[] = [];
    const groupMap = new Map<string, typeof options>();
    for (const opt of options) {
      const groupName = opt.group || 'Other';
      if (!groupMap.has(groupName)) {
        const items: typeof options = [];
        groupMap.set(groupName, items);
        groups.push({ name: groupName, items });
      }
      groupMap.get(groupName)!.push(opt);
    }

    return groups.map((group) => (
      <div key={group.name}>
        <div className="px-3 py-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
          {group.name}
        </div>
        {group.items.map((option) => (
          <OptionCheckbox
            key={option.value}
            option={option}
            isSelected={selected.includes(option.value)}
            onToggle={toggle}
          />
        ))}
      </div>
    ));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-9 px-3 gap-1.5 font-normal text-sm min-w-[120px] justify-between"
        >
          <span className="truncate">{buttonLabel}</span>
          <ChevronsUpDown className="w-3.5 h-3.5 opacity-50 flex-shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-1 max-h-[320px] overflow-auto" align="start">
        {renderOptions()}
        {options.length === 0 && (
          <div className="px-3 py-2 text-sm text-slate-400">No options available</div>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── EnumSingleSelect ─────────────────────────────────────────────────

function EnumSingleSelect({
  options,
  value,
  onChange,
}: {
  options: { label: string; value: string }[];
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = typeof value === 'string' ? value : '';

  const buttonLabel = !selected
    ? 'Select...'
    : options.find((o) => o.value === selected)?.label || selected;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="h-9 px-3 gap-1.5 font-normal text-sm min-w-[120px] justify-between"
        >
          <span className="truncate">{buttonLabel}</span>
          <ChevronsUpDown className="w-3.5 h-3.5 opacity-50 flex-shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[220px] p-1 max-h-[240px] overflow-auto" align="start">
        {options.map((option) => (
          <button
            key={option.value}
            onClick={() => {
              onChange(option.value);
              setOpen(false);
            }}
            className={cn(
              'w-full flex items-center gap-2 px-3 py-2 rounded-md hover:bg-slate-100 transition-colors text-left',
              selected === option.value && 'bg-slate-100'
            )}
          >
            <span className="text-sm">{option.label}</span>
            {selected === option.value && <Check className="w-4 h-4 ml-auto text-primary" />}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

// ─── RangeInput ───────────────────────────────────────────────────────

function RangeInput({
  field,
  value,
  onChange,
}: {
  field: FilterFieldDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const range = Array.isArray(value) && value.length === 2 ? value : [null, null];

  // Date range: two calendar pickers
  if (field.type === 'date') {
    return (
      <div className="flex items-center gap-1.5">
        <DatePickerInput
          value={range[0] != null ? String(range[0]) : undefined}
          onChange={(v) => {
            const next = [...range];
            next[0] = v;
            onChange(next);
          }}
        />
        <span className="text-xs text-muted-foreground">and</span>
        <DatePickerInput
          value={range[1] != null ? String(range[1]) : undefined}
          onChange={(v) => {
            const next = [...range];
            next[1] = v;
            onChange(next);
          }}
        />
      </div>
    );
  }

  // Number range: two number inputs
  return (
    <div className="flex items-center gap-1.5">
      <Input
        type="number"
        value={range[0] != null ? String(range[0]) : ''}
        onChange={(e) => {
          const next = [...range];
          const v = e.target.value;
          if (v === '') {
            next[0] = null;
          } else {
            const num = Number(v);
            next[0] = Number.isFinite(num) ? num : null;
          }
          onChange(next);
        }}
        placeholder="Min"
        className="h-9 w-28 text-sm"
      />
      <span className="text-xs text-muted-foreground">and</span>
      <Input
        type="number"
        value={range[1] != null ? String(range[1]) : ''}
        onChange={(e) => {
          const next = [...range];
          const v = e.target.value;
          if (v === '') {
            next[1] = null;
          } else {
            const num = Number(v);
            next[1] = Number.isFinite(num) ? num : null;
          }
          onChange(next);
        }}
        placeholder="Max"
        className="h-9 w-28 text-sm"
      />
    </div>
  );
}
