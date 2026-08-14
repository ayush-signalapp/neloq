/**
 * RuleStructureBuilder Component
 *
 * This component provides a UI for configuring the rule structure template
 * that will be applied to all active statuses/stages. It replaces the previous
 * inline settings (inactivityDays, stalledDays, etc.) with a more flexible
 * condition-based builder.
 *
 * Key features:
 * - Configurable conditions for "At Risk" and "Stalled" buckets
 * - Each bucket can have multiple AND conditions
 * - Conditions can be added/removed
 * - Can be disabled when user has customized rules in Advanced Rules modal
 */

import { useState } from 'react';
import { Plus, X, AlertTriangle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import type {
  RuleStructure,
  RuleCondition,
  RuleConditionType,
  ComparisonOperator,
  TouchpointType,
  SinceTrigger,
} from '@/lib/ruleGeneration';
import {
  addConditionToStructure,
  removeConditionFromStructure,
  updateConditionInStructure,
} from '@/lib/ruleGeneration';

// =============================================================================
// TYPES
// =============================================================================

interface RuleStructureBuilderProps {
  structure: RuleStructure;
  onChange: (structure: RuleStructure) => void;
  disabled?: boolean;
  entityType: 'lead' | 'deal';
  isCustomized?: boolean;
  onResetToDefaults?: () => void;
}

type BucketType = 'atRisk' | 'stalled';

// =============================================================================
// CONSTANTS
// =============================================================================

const DAYS_OPTIONS = [3, 5, 7, 10, 14, 21, 30, 45, 60];

const CONDITION_TYPE_OPTIONS: { value: RuleConditionType; label: string }[] = [
  { value: 'time_in_stage', label: 'Time in Stage' },
  { value: 'human_touchpoints', label: 'Human Touchpoints' },
  { value: 'no_future_task', label: 'No Future Task' },
];

const COMPARISON_OPERATORS: { value: ComparisonOperator; label: string }[] = [
  { value: 'gte', label: 'is more than' },
  { value: 'gt', label: 'is greater than' },
  { value: 'eq', label: 'is exactly' },
  { value: 'lt', label: 'is less than' },
  { value: 'lte', label: 'is at most' },
];

const TOUCHPOINT_OPERATORS: { value: 'is' | 'gt' | 'lt'; label: string }[] = [
  { value: 'is', label: 'is' },
  { value: 'gt', label: 'is more than' },
  { value: 'lt', label: 'is less than' },
];

const TOUCHPOINT_TYPES: { value: TouchpointType; label: string }[] = [
  { value: 'all_human', label: 'All human touchpoints' },
  { value: 'calls', label: 'Calls' },
  { value: 'emails', label: 'Emails' },
  { value: 'meetings', label: 'Meetings' },
];

const SINCE_TRIGGERS: { value: SinceTrigger; label: string }[] = [
  { value: 'last_stage_change', label: 'last stage change' },
  { value: 'n_days', label: 'n days' },
];

const TOUCHPOINT_COUNT_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

// =============================================================================
// SUB-COMPONENTS
// =============================================================================

interface ConditionRowProps {
  condition: RuleCondition;
  index: number;
  isFirst: boolean;
  canRemove: boolean;
  disabled: boolean;
  entityType: 'lead' | 'deal';
  onChange: (updates: Partial<RuleCondition>) => void;
  onRemove: () => void;
}

const ConditionRow = ({
  condition,
  index,
  isFirst,
  canRemove,
  disabled,
  entityType,
  onChange,
  onRemove,
}: ConditionRowProps) => {
  const renderConditionInputs = () => {
    switch (condition.type) {
      case 'time_in_stage':
        return (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-foreground">
              {entityType === 'lead' ? 'Time in status' : 'Time in stage'}
            </span>
            <Select
              value={condition.operator || 'gte'}
              onValueChange={(val) => onChange({ operator: val as ComparisonOperator })}
              disabled={disabled}
            >
              <SelectTrigger className="w-32 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COMPARISON_OPERATORS.map((op) => (
                  <SelectItem key={op.value} value={op.value}>
                    {op.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(condition.value || 7)}
              onValueChange={(val) => onChange({ value: parseInt(val) })}
              disabled={disabled}
            >
              <SelectTrigger className="w-20 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {DAYS_OPTIONS.map((days) => (
                  <SelectItem key={days} value={String(days)}>
                    {days}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-foreground">days</span>
          </div>
        );

      case 'human_touchpoints':
        return (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm text-foreground">there</span>
            <Select
              value={condition.touchpointOperator || 'is'}
              onValueChange={(val) => onChange({ touchpointOperator: val as 'is' | 'gt' | 'lt' })}
              disabled={disabled}
            >
              <SelectTrigger className="w-28 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOUCHPOINT_OPERATORS.map((op) => (
                  <SelectItem key={op.value} value={op.value}>
                    {op.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(condition.touchpointCount ?? 0)}
              onValueChange={(val) => onChange({ touchpointCount: parseInt(val) })}
              disabled={disabled}
            >
              <SelectTrigger className="w-16 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOUCHPOINT_COUNT_OPTIONS.map((count) => (
                  <SelectItem key={count} value={String(count)}>
                    {count}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-foreground">of</span>
            <Select
              value={condition.touchpointType || 'all_human'}
              onValueChange={(val) => onChange({ touchpointType: val as TouchpointType })}
              disabled={disabled}
            >
              <SelectTrigger className="w-44 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TOUCHPOINT_TYPES.map((type) => (
                  <SelectItem key={type.value} value={type.value}>
                    {type.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-foreground">since</span>
            <Select
              value={condition.sinceTrigger || 'last_stage_change'}
              onValueChange={(val) => onChange({ sinceTrigger: val as SinceTrigger })}
              disabled={disabled}
            >
              <SelectTrigger className="w-36 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SINCE_TRIGGERS.map((trigger) => (
                  <SelectItem key={trigger.value} value={trigger.value}>
                    {trigger.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        );

      case 'no_future_task':
        return (
          <div className="flex items-center gap-2">
            <span className="text-sm text-foreground">there is no future task scheduled</span>
          </div>
        );

      default:
        return null;
    }
  };

  return (
    <div className="flex items-start gap-2 group">
      <div className="flex-1">
        <div className="flex items-center gap-2 mb-2">
          {!isFirst && <span className="text-sm text-muted-foreground font-medium">AND</span>}
        </div>
        <div className="ml-4">{renderConditionInputs()}</div>
      </div>
      {canRemove && !disabled && (
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 opacity-0 group-hover:opacity-100 transition-opacity"
          onClick={onRemove}
        >
          <X className="h-4 w-4 text-muted-foreground hover:text-destructive" />
        </Button>
      )}
    </div>
  );
};

interface AddConditionButtonProps {
  bucket: BucketType;
  existingTypes: RuleConditionType[];
  disabled: boolean;
  onAdd: (condition: RuleCondition) => void;
}

const AddConditionButton = ({
  bucket,
  existingTypes,
  disabled,
  onAdd,
}: AddConditionButtonProps) => {
  const [open, setOpen] = useState(false);

  // Filter out condition types that already exist (except time_in_stage which can appear multiple times)
  const availableTypes = CONDITION_TYPE_OPTIONS.filter(
    (opt) => opt.value === 'time_in_stage' || !existingTypes.includes(opt.value)
  );

  if (availableTypes.length === 0 || disabled) {
    return null;
  }

  const handleAdd = (type: RuleConditionType) => {
    const newCondition: RuleCondition = { type };

    // Set default values based on type
    switch (type) {
      case 'time_in_stage':
        newCondition.operator = 'gte';
        newCondition.value = bucket === 'atRisk' ? 7 : 21;
        newCondition.unit = 'days';
        break;
      case 'human_touchpoints':
        newCondition.touchpointOperator = 'is';
        newCondition.touchpointCount = 0;
        newCondition.touchpointType = 'all_human';
        newCondition.sinceTrigger = 'last_stage_change';
        break;
      case 'no_future_task':
        // No additional config needed
        break;
    }

    onAdd(newCondition);
    setOpen(false);
  };

  return (
    <div className="ml-4 mt-2">
      <Select
        open={open}
        onOpenChange={setOpen}
        value=""
        onValueChange={(val) => handleAdd(val as RuleConditionType)}
      >
        <SelectTrigger className="w-auto h-8 border-dashed text-muted-foreground">
          <Plus className="h-4 w-4 mr-1" />
          <span>Add condition</span>
        </SelectTrigger>
        <SelectContent>
          {availableTypes.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

// =============================================================================
// MAIN COMPONENT
// =============================================================================

export const RuleStructureBuilder = ({
  structure,
  onChange,
  disabled = false,
  entityType,
  isCustomized = false,
  onResetToDefaults,
}: RuleStructureBuilderProps) => {
  const handleConditionChange = (
    bucket: BucketType,
    index: number,
    updates: Partial<RuleCondition>
  ) => {
    onChange(updateConditionInStructure(structure, bucket, index, updates));
  };

  const handleAddCondition = (bucket: BucketType, condition: RuleCondition) => {
    onChange(addConditionToStructure(structure, bucket, condition));
  };

  const handleRemoveCondition = (bucket: BucketType, index: number) => {
    onChange(removeConditionFromStructure(structure, bucket, index));
  };

  const handleSignalToggle = (
    signal: 'trackCompetitorMentions' | 'trackOtherKeywords',
    checked: boolean
  ) => {
    onChange({
      ...structure,
      [signal]: checked,
    });
  };

  const renderBucket = (bucket: BucketType, label: string) => {
    const conditions = structure[bucket];
    const existingTypes = conditions.map((c) => c.type);

    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Flag as "{label}" if:</p>
        <div className="space-y-3">
          {conditions.map((condition, index) => (
            <ConditionRow
              key={`${bucket}-${index}`}
              condition={condition}
              index={index}
              isFirst={index === 0}
              canRemove={conditions.length > 1}
              disabled={disabled}
              entityType={entityType}
              onChange={(updates) => handleConditionChange(bucket, index, updates)}
              onRemove={() => handleRemoveCondition(bucket, index)}
            />
          ))}
          <AddConditionButton
            bucket={bucket}
            existingTypes={existingTypes}
            disabled={disabled}
            onAdd={(condition) => handleAddCondition(bucket, condition)}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Customization Warning Banner */}
      {isCustomized && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-500 flex-shrink-0" />
              <span className="text-sm text-amber-700">
                You've customized rules in Advanced mode
              </span>
            </div>
            {onResetToDefaults && (
              <Button
                variant="outline"
                size="sm"
                onClick={onResetToDefaults}
                className="text-amber-700 border-amber-300 hover:bg-amber-100 flex-shrink-0"
              >
                <RotateCcw className="h-3 w-3 mr-1" />
                Reset to Defaults
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Rules Section Header */}
      <Label className="text-sm font-semibold text-foreground">When should I alert you?</Label>

      {/* At Risk Bucket */}
      <div className={cn(disabled && 'opacity-50 pointer-events-none')}>
        {renderBucket('atRisk', 'At Risk')}
      </div>

      {/* Stalled Bucket */}
      <div className={cn(disabled && 'opacity-50 pointer-events-none')}>
        {renderBucket('stalled', 'Stalled')}
      </div>

      {/* Signal Toggles (only for deals) */}
      {entityType === 'deal' && (
        <div className={cn('space-y-3 pt-2', disabled && 'opacity-50 pointer-events-none')}>
          <div className="flex items-center gap-3">
            <Checkbox
              id="competitor-mentions"
              checked={structure.trackCompetitorMentions}
              onCheckedChange={(checked) =>
                handleSignalToggle('trackCompetitorMentions', checked === true)
              }
              disabled={disabled}
            />
            <Label htmlFor="competitor-mentions" className="text-sm font-normal cursor-pointer">
              Track competitor mentions in communications
            </Label>
          </div>

          <div className="flex items-center gap-3">
            <Checkbox
              id="other-keywords"
              checked={structure.trackOtherKeywords}
              onCheckedChange={(checked) =>
                handleSignalToggle('trackOtherKeywords', checked === true)
              }
              disabled={disabled}
            />
            <Label htmlFor="other-keywords" className="text-sm font-normal cursor-pointer">
              Track other keywords
            </Label>
          </div>
        </div>
      )}
    </div>
  );
};

export default RuleStructureBuilder;
