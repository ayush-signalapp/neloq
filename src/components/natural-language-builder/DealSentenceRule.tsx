import { X, Plus } from 'lucide-react';
import { MagicSelect } from './MagicSelect';
import { MagicMultiSelect } from './MagicMultiSelect';
import { MagicNumberInput } from './MagicNumberInput';
import { CriteriaTypeMenu } from './CriteriaTypeMenu';
import {
  SentenceRuleData,
  CriteriaType,
  Outcome,
  ActivityTimeReference,
  ACTIVITY_TYPES,
  OUTCOMES,
  CRITERIA_OPTIONS,
} from './types';
import { DEAL_STAGES, DEAL_SEMANTIC_TAGS } from './deal-types';

interface DealSentenceRuleProps {
  rule: SentenceRuleData;
  onUpdate: (rule: SentenceRuleData) => void;
  onDelete: () => void;
  disabledOutcomes?: Outcome[];
  disabledStages?: string[];
  stageOptions?: string[]; // Dynamic stage options filtered by pipeline_id
}

export const DealSentenceRule = ({
  rule,
  onUpdate,
  onDelete,
  disabledOutcomes = [],
  disabledStages = [],
  stageOptions,
}: DealSentenceRuleProps) => {
  const updateField = <K extends keyof SentenceRuleData>(field: K, value: SentenceRuleData[K]) => {
    onUpdate({ ...rule, [field]: value });
  };

  const addAndCondition = (type: CriteriaType) => {
    const newCondition = createDefaultCondition(type);
    onUpdate({
      ...rule,
      andConditions: [...(rule.andConditions || []), newCondition],
    });
  };

  const updateAndCondition = (index: number, updates: Partial<SentenceRuleData>) => {
    const conditions = [...(rule.andConditions || [])];
    conditions[index] = { ...conditions[index], ...updates };
    onUpdate({ ...rule, andConditions: conditions });
  };

  const removeAndCondition = (index: number) => {
    const conditions = [...(rule.andConditions || [])];
    conditions.splice(index, 1);
    onUpdate({ ...rule, andConditions: conditions });
  };

  // Use provided stageOptions or fallback to DEAL_STAGES
  const availableStages = stageOptions && stageOptions.length > 0 ? stageOptions : DEAL_STAGES;

  const renderCriteriaContent = (
    criteria: Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>,
    onUpdateCriteria: (updates: Partial<SentenceRuleData>) => void,
    showTypeSelector: boolean = true
  ) => {
    const criteriaLabel =
      CRITERIA_OPTIONS.find((c) => c.type === criteria.criteriaType)?.label || 'Select';

    switch (criteria.criteriaType) {
      case 'time_in_stage':
        return (
          <>
            {showTypeSelector && (
              <CriteriaTypeMenu
                trigger={
                  <span className="font-semibold text-blue-600 border-b border-dotted border-blue-200 cursor-pointer hover:bg-blue-50 px-1 rounded transition-colors">
                    {criteriaLabel}
                  </span>
                }
                onSelect={(type) =>
                  onUpdateCriteria({ criteriaType: type, ...getDefaultsForType(type) })
                }
              />
            )}
            <span className="text-slate-600"> is more than </span>
            <MagicNumberInput
              value={criteria.timeValue || 14}
              onChange={(v) => onUpdateCriteria({ timeValue: v })}
            />
            <MagicSelect
              value={criteria.timeUnit || 'days'}
              options={[
                { value: 'days', label: 'Days' },
                { value: 'hours', label: 'Hours' },
              ]}
              onChange={(v) => onUpdateCriteria({ timeUnit: v as 'days' | 'hours' })}
            />
          </>
        );

      case 'rep_activity':
        const timeRef = criteria.activityTimeRef || 'last_stage_change';
        return (
          <>
            <span className="text-slate-600">there </span>
            <MagicSelect
              value={criteria.activityOperator || 'is'}
              options={[
                { value: 'is', label: 'is' },
                { value: 'is_greater', label: 'is >' },
                { value: 'is_less', label: 'is <' },
              ]}
              onChange={(v) =>
                onUpdateCriteria({ activityOperator: v as 'is' | 'is_greater' | 'is_less' })
              }
            />
            <MagicSelect
              value={String(criteria.activityCount ?? 0)}
              options={[
                { value: '0', label: '0' },
                { value: '1', label: '1' },
                { value: '2', label: '2' },
                { value: '3', label: '3' },
                { value: '4', label: '4' },
                { value: '5', label: '5' },
              ]}
              onChange={(v) => onUpdateCriteria({ activityCount: parseInt(v, 10) })}
            />
            <span className="text-slate-600"> of </span>
            <MagicMultiSelect
              values={criteria.activityTypes || ['All human touchpoints']}
              options={ACTIVITY_TYPES}
              onChange={(v) => onUpdateCriteria({ activityTypes: v })}
              placeholder="Select activities"
            />
            <span className="text-slate-600">
              {timeRef === 'last_stage_change' ? ' since ' : ' in the last '}
            </span>
            {timeRef === 'last_stage_change' ? (
              <MagicSelect
                value="last_stage_change"
                options={[
                  { value: 'last_stage_change', label: 'last stage change' },
                  { value: 'n_days', label: 'n days' },
                ]}
                onChange={(v) =>
                  onUpdateCriteria({
                    activityTimeRef: v as ActivityTimeReference,
                    ...(v === 'n_days' ? { activityTimeValue: 14, activityTimeUnit: 'days' } : {}),
                  })
                }
              />
            ) : (
              <>
                <MagicNumberInput
                  value={criteria.activityTimeValue || 14}
                  onChange={(v) => onUpdateCriteria({ activityTimeValue: v })}
                />
                <MagicSelect
                  value={criteria.activityTimeUnit || 'days'}
                  options={[
                    { value: 'days', label: 'Days' },
                    { value: 'hours', label: 'Hours' },
                  ]}
                  onChange={(v) => onUpdateCriteria({ activityTimeUnit: v as 'days' | 'hours' })}
                />
                <span className="text-slate-400 text-xs ml-1">(</span>
                <MagicSelect
                  value="n_days"
                  options={[
                    { value: 'last_stage_change', label: 'since last stage change' },
                    { value: 'n_days', label: 'in the last n days' },
                  ]}
                  onChange={(v) =>
                    onUpdateCriteria({ activityTimeRef: v as ActivityTimeReference })
                  }
                />
                <span className="text-slate-400 text-xs">)</span>
              </>
            )}
          </>
        );

      case 'semantic_profile':
        return (
          <>
            <span className="text-slate-600">AI Sentiment </span>
            <MagicSelect
              value={criteria.semanticOperator || 'is'}
              options={[
                { value: 'is', label: 'is' },
                { value: 'is_not', label: 'is not' },
              ]}
              onChange={(v) => onUpdateCriteria({ semanticOperator: v as 'is' | 'is_not' })}
            />
            <MagicMultiSelect
              values={criteria.semanticValues || []}
              options={DEAL_SEMANTIC_TAGS}
              onChange={(v) => onUpdateCriteria({ semanticValues: v })}
              placeholder="Select tags"
            />
          </>
        );

      case 'task_hygiene':
        return (
          <>
            <span className="text-slate-600">there is </span>
            <MagicSelect
              value={criteria.taskCondition || 'no_future_task'}
              options={[
                { value: 'no_future_task', label: 'no future task' },
                { value: 'overdue_task', label: 'an overdue task' },
              ]}
              onChange={(v) =>
                onUpdateCriteria({ taskCondition: v as 'no_future_task' | 'overdue_task' })
              }
            />
            {criteria.taskCondition === 'overdue_task' && (
              <>
                <span className="text-slate-600"> by more than </span>
                <MagicNumberInput
                  value={criteria.overdueValue || 3}
                  onChange={(v) => onUpdateCriteria({ overdueValue: v })}
                />
                <MagicSelect
                  value={criteria.overdueUnit || 'days'}
                  options={[
                    { value: 'days', label: 'Days' },
                    { value: 'hours', label: 'Hours' },
                  ]}
                  onChange={(v) => onUpdateCriteria({ overdueUnit: v as 'days' | 'hours' })}
                />
              </>
            )}
          </>
        );

      default:
        return null;
    }
  };

  return (
    <div className="group border border-slate-200 rounded-lg p-4 bg-slate-50/30 hover:bg-slate-50/50 transition-colors">
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1 text-sm leading-relaxed text-slate-700 flex flex-wrap items-center gap-1">
          <span className="text-slate-600">For </span>
          <MagicMultiSelect
            values={rule.whereStatuses}
            options={availableStages}
            disabledValues={disabledStages}
            onChange={(v) => updateField('whereStatuses', v)}
            placeholder="Select stages"
          />
          <span className="text-slate-600"> stages, if </span>

          {renderCriteriaContent(rule, (updates) => onUpdate({ ...rule, ...updates }), true)}

          {/* AND conditions */}
          {rule.andConditions?.map((condition, index) => (
            <span key={index} className="inline-flex items-center gap-1">
              <span className="font-medium text-slate-500 mx-1">AND</span>
              {renderCriteriaContent(
                condition,
                (updates) => updateAndCondition(index, updates),
                false
              )}
              <button
                onClick={() => removeAndCondition(index)}
                className="text-slate-400 hover:text-red-500 ml-1"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}

          <span className="text-slate-600">, then bucket as </span>
          <MagicSelect
            value={rule.outcome}
            options={OUTCOMES}
            onChange={(v) => updateField('outcome', v as typeof rule.outcome)}
            disabledValues={disabledOutcomes}
          />
          <span className="text-slate-600">.</span>

          {/* Add AND button */}
          <CriteriaTypeMenu
            trigger={
              <button className="ml-2 text-xs text-blue-600 hover:text-blue-700 font-medium opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-0.5">
                <Plus className="h-3 w-3" />
                AND
              </button>
            }
            onSelect={addAndCondition}
          />
        </div>

        <button
          onClick={onDelete}
          className="text-slate-400 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100 p-1"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

function createDefaultCondition(
  type: CriteriaType
): Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'> {
  return {
    criteriaType: type,
    ...getDefaultsForType(type),
  };
}

function getDefaultsForType(type: CriteriaType): Partial<SentenceRuleData> {
  switch (type) {
    case 'time_in_stage':
      return { timeValue: 14, timeUnit: 'days' };
    case 'rep_activity':
      return {
        activityOperator: 'is',
        activityCount: 0,
        activityTypes: ['All human touchpoints'],
        activityTimeRef: 'last_stage_change',
      };
    case 'semantic_profile':
      return { semanticOperator: 'is', semanticValues: [] };
    case 'task_hygiene':
      return { taskCondition: 'no_future_task' };
    default:
      return {};
  }
}
