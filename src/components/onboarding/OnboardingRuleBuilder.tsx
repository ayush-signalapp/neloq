import { useState, useEffect, useMemo } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { MagicSelect } from '@/components/natural-language-builder/MagicSelect';
import { MagicNumberInput } from '@/components/natural-language-builder/MagicNumberInput';
import { MagicMultiSelect } from '@/components/natural-language-builder/MagicMultiSelect';
import type {
  RuleStructure,
  RuleCondition,
  TouchpointType,
  SinceTrigger,
  TaskConditionType,
} from '@/lib/ruleGeneration';

// Default fallback activity types if none provided
const DEFAULT_ACTIVITY_TYPES = ['All human touchpoints', 'Call', 'Email', 'Meeting'];

interface OnboardingRuleBuilderProps {
  structure: RuleStructure;
  onChange: (structure: RuleStructure) => void;
  entityType: 'lead' | 'deal';
  disabled?: boolean;
  activityTypes?: Array<{ type: string; label: string; is_human: boolean }>;
}

const TIME_UNIT_OPTIONS = [
  { value: 'days', label: 'Days' },
  { value: 'hours', label: 'Hours' },
];

const TOUCHPOINT_OPERATOR_OPTIONS = [
  { value: 'is', label: 'is' },
  { value: 'gt', label: 'is >' },
  { value: 'lt', label: 'is <' },
];

const SINCE_TRIGGER_OPTIONS = [
  { value: 'last_stage_change', label: 'last stage change' },
  { value: 'n_days', label: 'n days' },
];

const TASK_CONDITION_OPTIONS = [
  { value: 'no_future_task', label: 'no future task' },
  { value: 'overdue_task', label: 'an overdue task' },
];

interface ConditionRowProps {
  condition: RuleCondition;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onConditionChange: (condition: RuleCondition) => void;
  disabled?: boolean;
  activityTypeOptions: string[];
}

const ConditionRow = ({
  condition,
  enabled,
  onEnabledChange,
  onConditionChange,
  disabled,
  activityTypeOptions,
}: ConditionRowProps) => {
  // Helper to get selected touchpoint types - map from stored format to display format
  const getTouchpointValues = (): string[] => {
    if (condition.touchpointTypes && condition.touchpointTypes.length > 0) {
      return condition.touchpointTypes;
    }
    // Fallback to single touchpointType for backward compatibility
    if (condition.touchpointType === 'all_human') {
      return ['All human touchpoints'];
    }
    if (condition.touchpointType === 'calls') return ['Call'];
    if (condition.touchpointType === 'emails') return ['Email'];
    if (condition.touchpointType === 'meetings') return ['Meeting'];
    return ['All human touchpoints'];
  };

  const handleTouchpointTypesChange = (values: string[]) => {
    // If "All human touchpoints" is selected, it means all are selected
    if (values.includes('All human touchpoints')) {
      onConditionChange({
        ...condition,
        touchpointTypes: ['All human touchpoints'],
        touchpointType: 'all_human',
      });
    } else {
      onConditionChange({
        ...condition,
        touchpointTypes: values,
        touchpointType:
          values.length === 1
            ? (values[0].toLowerCase().replace(' ', '_') as TouchpointType)
            : 'all_human',
      });
    }
  };

  const renderConditionContent = () => {
    switch (condition.type) {
      case 'time_in_stage':
        return (
          <span className="text-sm text-muted-foreground">
            if Time in Stage is more than{' '}
            <MagicNumberInput
              value={condition.value || 7}
              onChange={(val) => onConditionChange({ ...condition, value: val })}
              min={1}
              max={365}
            />{' '}
            <MagicSelect
              value={condition.unit || 'days'}
              onChange={(val) => onConditionChange({ ...condition, unit: val as 'days' | 'hours' })}
              options={TIME_UNIT_OPTIONS}
            />
          </span>
        );

      case 'human_touchpoints':
        const sinceTrigger = condition.sinceTrigger || 'last_stage_change';
        return (
          <span className="text-sm text-muted-foreground inline-flex flex-wrap items-center gap-1">
            <span>there</span>{' '}
            <MagicSelect
              value={condition.touchpointOperator || 'is'}
              onChange={(val) =>
                onConditionChange({ ...condition, touchpointOperator: val as 'is' | 'gt' | 'lt' })
              }
              options={TOUCHPOINT_OPERATOR_OPTIONS}
            />{' '}
            <MagicNumberInput
              value={condition.touchpointCount ?? 0}
              onChange={(val) => onConditionChange({ ...condition, touchpointCount: val })}
              min={0}
              max={99}
            />{' '}
            <span>of</span>{' '}
            <MagicMultiSelect
              values={getTouchpointValues()}
              options={activityTypeOptions}
              onChange={handleTouchpointTypesChange}
              placeholder="Select activities"
              showSearch={false}
            />{' '}
            <span>{sinceTrigger === 'last_stage_change' ? 'since' : 'in the last'}</span>{' '}
            {sinceTrigger === 'last_stage_change' ? (
              <MagicSelect
                value="last_stage_change"
                options={SINCE_TRIGGER_OPTIONS}
                onChange={(val) =>
                  onConditionChange({
                    ...condition,
                    sinceTrigger: val as SinceTrigger,
                    ...(val === 'n_days' ? { sinceNDaysValue: 14, sinceNDaysUnit: 'days' } : {}),
                  })
                }
              />
            ) : (
              <>
                <MagicNumberInput
                  value={condition.sinceNDaysValue || 14}
                  onChange={(val) => onConditionChange({ ...condition, sinceNDaysValue: val })}
                  min={1}
                  max={365}
                />
                <MagicSelect
                  value={condition.sinceNDaysUnit || 'days'}
                  options={TIME_UNIT_OPTIONS}
                  onChange={(val) =>
                    onConditionChange({ ...condition, sinceNDaysUnit: val as 'days' | 'hours' })
                  }
                />
                <span className="text-muted-foreground text-xs ml-1">(</span>
                <MagicSelect
                  value="n_days"
                  options={[
                    { value: 'last_stage_change', label: 'since stage change' },
                    { value: 'n_days', label: 'in the last n days' },
                  ]}
                  onChange={(val) =>
                    onConditionChange({ ...condition, sinceTrigger: val as SinceTrigger })
                  }
                />
                <span className="text-muted-foreground text-xs">)</span>
              </>
            )}
          </span>
        );

      case 'no_future_task':
        const taskCondition = condition.taskCondition || 'no_future_task';
        return (
          <span className="text-sm text-muted-foreground inline-flex flex-wrap items-center gap-1">
            <span>there is</span>{' '}
            <MagicSelect
              value={taskCondition}
              options={TASK_CONDITION_OPTIONS}
              onChange={(val) =>
                onConditionChange({
                  ...condition,
                  taskCondition: val as TaskConditionType,
                  ...(val === 'overdue_task' ? { overdueValue: 3, overdueUnit: 'days' } : {}),
                })
              }
            />
            {taskCondition === 'overdue_task' && (
              <>
                <span>by more than</span>{' '}
                <MagicNumberInput
                  value={condition.overdueValue || 3}
                  onChange={(val) => onConditionChange({ ...condition, overdueValue: val })}
                  min={1}
                  max={365}
                />
                <MagicSelect
                  value={condition.overdueUnit || 'days'}
                  options={TIME_UNIT_OPTIONS}
                  onChange={(val) =>
                    onConditionChange({ ...condition, overdueUnit: val as 'days' | 'hours' })
                  }
                />
              </>
            )}
          </span>
        );

      default:
        return null;
    }
  };

  return (
    <div className="flex items-start gap-3 py-1.5">
      <Checkbox
        checked={enabled}
        onCheckedChange={(checked) => onEnabledChange(checked === true)}
        disabled={disabled}
        className="mt-0.5"
      />
      <div className={!enabled ? 'opacity-50' : ''}>{renderConditionContent()}</div>
    </div>
  );
};

// Extended RuleCondition with enabled state for local tracking
interface ConditionWithEnabled extends RuleCondition {
  enabled?: boolean;
}

export const OnboardingRuleBuilder = ({
  structure,
  onChange,
  entityType,
  disabled,
  activityTypes = [],
}: OnboardingRuleBuilderProps) => {
  // Convert activityTypes from API format to display labels for the dropdown
  // Add "All human touchpoints" as the first option
  const activityTypeOptions = useMemo(() => {
    if (activityTypes.length === 0) {
      return DEFAULT_ACTIVITY_TYPES;
    }
    // Filter to only human activities and map to labels
    const humanActivities = activityTypes.filter((at) => at.is_human).map((at) => at.label);
    return ['All human touchpoints', ...humanActivities];
  }, [activityTypes]);

  // Track enabled state for each condition
  const [enabledConditions, setEnabledConditions] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    structure.atRisk?.forEach((c, i) => {
      initial[`atRisk-${i}`] = (c as ConditionWithEnabled).enabled !== false;
    });
    structure.stalled?.forEach((c, i) => {
      initial[`stalled-${i}`] = (c as ConditionWithEnabled).enabled !== false;
    });
    return initial;
  });

  // Sync enabled conditions when structure changes
  useEffect(() => {
    const newEnabled: Record<string, boolean> = {};
    structure.atRisk?.forEach((c, i) => {
      newEnabled[`atRisk-${i}`] = (c as ConditionWithEnabled).enabled !== false;
    });
    structure.stalled?.forEach((c, i) => {
      newEnabled[`stalled-${i}`] = (c as ConditionWithEnabled).enabled !== false;
    });
    setEnabledConditions(newEnabled);
  }, [structure]);

  const handleEnabledChange = (key: string, enabled: boolean) => {
    setEnabledConditions((prev) => ({ ...prev, [key]: enabled }));

    // Update the structure with enabled state (store it in condition)
    const [type, indexStr] = key.split('-');
    const index = parseInt(indexStr);

    if (type === 'atRisk' && structure.atRisk) {
      const updated = [...structure.atRisk];
      (updated[index] as ConditionWithEnabled).enabled = enabled;
      onChange({ ...structure, atRisk: updated });
    } else if (type === 'stalled' && structure.stalled) {
      const updated = [...structure.stalled];
      (updated[index] as ConditionWithEnabled).enabled = enabled;
      onChange({ ...structure, stalled: updated });
    }
  };

  const handleConditionChange = (
    type: 'atRisk' | 'stalled',
    index: number,
    condition: RuleCondition
  ) => {
    if (type === 'atRisk' && structure.atRisk) {
      const updated = [...structure.atRisk];
      updated[index] = condition;
      onChange({ ...structure, atRisk: updated });
    } else if (type === 'stalled' && structure.stalled) {
      const updated = [...structure.stalled];
      updated[index] = condition;
      onChange({ ...structure, stalled: updated });
    }
  };

  const agentName = entityType === 'deal' ? 'Atlas' : 'Iris';
  const entityLabel = entityType === 'deal' ? 'deal' : 'lead';

  return (
    <div className="space-y-5">
      <Label className="text-sm font-semibold text-foreground">
        When should {agentName} alert you?
      </Label>

      {/* At Risk Conditions */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">Flag a {entityLabel} as 'At Risk' if:</p>
        <div className="pl-1 space-y-1">
          {structure.atRisk?.map((condition, index) => (
            <ConditionRow
              key={`atRisk-${index}`}
              condition={condition}
              enabled={enabledConditions[`atRisk-${index}`] ?? true}
              onEnabledChange={(enabled) => handleEnabledChange(`atRisk-${index}`, enabled)}
              onConditionChange={(c) => handleConditionChange('atRisk', index, c)}
              disabled={disabled}
              activityTypeOptions={activityTypeOptions}
            />
          ))}
        </div>
      </div>

      {/* Stalled Conditions */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-foreground">Flag a {entityLabel} as 'Stalled' if:</p>
        <div className="pl-1 space-y-1">
          {structure.stalled?.map((condition, index) => (
            <ConditionRow
              key={`stalled-${index}`}
              condition={condition}
              enabled={enabledConditions[`stalled-${index}`] ?? true}
              onEnabledChange={(enabled) => handleEnabledChange(`stalled-${index}`, enabled)}
              onConditionChange={(c) => handleConditionChange('stalled', index, c)}
              disabled={disabled}
              activityTypeOptions={activityTypeOptions}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

export default OnboardingRuleBuilder;
