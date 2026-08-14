export type CriteriaType = 'time_in_stage' | 'rep_activity' | 'semantic_profile' | 'task_hygiene';
export type TimeUnit = 'days' | 'hours';
export type TaskCondition = 'no_future_task' | 'overdue_task';
export type SemanticOperator = 'is' | 'is_not';
export type ActivityOperator = 'is' | 'is_greater' | 'is_less';
export type ActivityTimeReference = 'last_stage_change' | 'n_days';
export type Outcome = 'at_risk' | 'stalled' | 'resurfaced';
export type SortOption = 'default' | 'risk_buckets' | 'statuses';

export interface SentenceRuleData {
  id: string;
  whereStatuses: string[];
  criteriaType: CriteriaType;

  // Time in Stage params
  timeValue?: number;
  timeUnit?: TimeUnit;

  // Rep Activity params
  activityOperator?: ActivityOperator;
  activityCount?: number;
  activityTypes?: string[];
  activityTimeRef?: ActivityTimeReference;
  activityTimeValue?: number;
  activityTimeUnit?: TimeUnit;

  // Semantic Profile params
  semanticOperator?: SemanticOperator;
  semanticValues?: string[];

  // Task Hygiene params
  taskCondition?: TaskCondition;
  overdueValue?: number;
  overdueUnit?: TimeUnit;

  // AND conditions (append to same sentence)
  andConditions?: Omit<SentenceRuleData, 'id' | 'whereStatuses' | 'outcome' | 'andConditions'>[];

  outcome: Outcome;
}

export const LEAD_STATUSES = [
  'New',
  'Open',
  'In Progress',
  'Attempting',
  'Connected',
  'Qualified',
  'Unqualified',
];

export const ACTIVITY_TYPES = [
  'All human touchpoints',
  'Call',
  'Email',
  'Meeting',
  'LinkedIn Message',
  'Note',
  'Task Completed',
];

export const SEMANTIC_TAGS = [
  'Decision Maker',
  'Budget Issues',
  'Evaluating Competition',
  'Track other keywords',
];

export const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: 'at_risk', label: 'At Risk' },
  { value: 'stalled', label: 'Stalled' },
  { value: 'resurfaced', label: 'Resurfaced' },
];

export const CRITERIA_OPTIONS: { type: CriteriaType; icon: string; label: string }[] = [
  { type: 'time_in_stage', icon: '⏱️', label: 'Time in Stage' },
  { type: 'rep_activity', icon: '👤', label: 'Rep Activity' },
  { type: 'semantic_profile', icon: '🤖', label: 'AI Sentiment / Tags' },
  { type: 'task_hygiene', icon: '✅', label: 'Task Hygiene' },
];

// Signals that require additional configuration (keywords)
export const SIGNALS_REQUIRING_CONFIG = ['Track other keywords', 'Evaluating Competition'];
