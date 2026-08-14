/**
 * Activity Filter Evaluation
 *
 * Fast, code-based evaluation of activity filters.
 * Counts activities by type and timeframe, then compares against thresholds.
 *
 * This module is designed to run BEFORE any LLM calls to minimize cost.
 */

import type {
  ActivityFilterRule,
  ActivityFilterResult,
  ActivityForEvaluation,
  ActivityFieldType,
  ActivityOperator,
  ActivityTimeframe,
  EntityForEvaluation,
} from './types.js';

// Re-export types for convenient importing
export type { ActivityFilterResult } from './types.js';

// =============================================================================
// ACTIVITY CATEGORY MAPPING
// =============================================================================

/**
 * Map activity field types to database activity categories.
 */
const ACTIVITY_CATEGORY_MAP: Record<ActivityFieldType, string[]> = {
  total: [], // Special case: count all
  emails: ['email', 'EMAIL', 'Email'],
  calls: ['call', 'CALL', 'Call'],
  meetings: ['meeting', 'MEETING', 'Meeting'],
  notes: ['note', 'NOTE', 'Note'],
  tasks: ['task', 'TASK', 'Task'],
  all_human_touchpoints: [
    'email',
    'call',
    'meeting',
    'EMAIL',
    'CALL',
    'MEETING',
    'Email',
    'Call',
    'Meeting',
  ],
};

// =============================================================================
// MAIN EVALUATION FUNCTION
// =============================================================================

/**
 * Evaluate activity filters against entity's activities.
 *
 * @param entity - Entity with activities to evaluate
 * @param rules - Array of activity filter rules
 * @returns ActivityFilterResult indicating pass/fail and details
 *
 * @example
 * ```typescript
 * const result = evaluateActivityFilters(deal, [
 *   { id: '1', activityField: 'total', operator: 'greater_than', count: 5, timeframe: 'overall' },
 *   { id: '2', activityField: 'emails', operator: 'greater_than', count: 2, timeframe: 'last_30_days' },
 * ]);
 * ```
 */
export function evaluateActivityFilters(
  entity: EntityForEvaluation | { activities: ActivityForEvaluation[] },
  rules: ActivityFilterRule[]
): ActivityFilterResult {
  if (!rules || rules.length === 0) {
    return {
      passes: true,
      matchedRules: [],
      explanation: 'No activity filters to evaluate',
    };
  }

  const activities = entity.activities || [];
  const matchedRules: string[] = [];
  const activityCounts: Record<string, number> = {};

  for (const rule of rules) {
    // Count activities matching the criteria
    const count = countActivities(
      activities,
      rule.activityField,
      rule.timeframe,
      rule.timeframeDays
    );

    // Store the count for debugging/reporting
    const countKey = `${rule.activityField}_${rule.timeframe}`;
    activityCounts[countKey] = count;

    // Evaluate the rule
    const passes = evaluateActivityOperator(count, rule.operator, rule.count);

    if (!passes) {
      return {
        passes: false,
        matchedRules,
        failedRule: rule,
        activityCounts,
        explanation: `Failed: ${rule.activityField} ${rule.operator} ${rule.count} in ${rule.timeframe} (actual: ${count})`,
      };
    }

    matchedRules.push(`${rule.activityField} ${rule.operator} ${rule.count} (${rule.timeframe})`);
  }

  return {
    passes: true,
    matchedRules,
    activityCounts,
    explanation: `All ${rules.length} activity filters passed`,
  };
}

// =============================================================================
// ACTIVITY COUNTING
// =============================================================================

/**
 * Count activities matching the specified field and timeframe.
 *
 * @param activities - Array of activities to count
 * @param activityField - Type of activities to count
 * @param timeframe - Time period to consider
 * @returns Count of matching activities
 */
export function countActivities(
  activities: ActivityForEvaluation[],
  activityField: ActivityFieldType,
  timeframe: ActivityTimeframe,
  timeframeDays?: number
): number {
  if (!activities || activities.length === 0) {
    return 0;
  }

  // First, filter by timeframe
  const timeFilteredActivities = filterByTimeframe(activities, timeframe, timeframeDays);

  // Then, filter by activity type
  return countByActivityType(timeFilteredActivities, activityField);
}

/**
 * Filter activities by timeframe.
 */
function filterByTimeframe(
  activities: ActivityForEvaluation[],
  timeframe: ActivityTimeframe,
  timeframeDays?: number
): ActivityForEvaluation[] {
  if (timeframe === 'overall') {
    return activities;
  }

  const now = new Date();
  let cutoffDate: Date;

  switch (timeframe) {
    case 'last_30_days':
      cutoffDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
      break;
    case 'last_90_days':
      cutoffDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
      break;
    case 'last_n_days': {
      const days = typeof timeframeDays === 'number' && timeframeDays > 0 ? timeframeDays : 30;
      cutoffDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      break;
    }
    default:
      return activities;
  }

  return activities.filter((activity) => {
    if (!activity.activity_timestamp) return false;
    const activityDate = new Date(activity.activity_timestamp);
    return activityDate.getTime() >= cutoffDate.getTime();
  });
}

/**
 * Count activities by type.
 */
function countByActivityType(
  activities: ActivityForEvaluation[],
  activityField: ActivityFieldType
): number {
  if (activityField === 'total') {
    return activities.length;
  }

  const categories = ACTIVITY_CATEGORY_MAP[activityField];

  if (!categories || categories.length === 0) {
    // Unknown activity type - count all
    return activities.length;
  }

  return activities.filter((activity) => {
    const category = activity.activity_category?.toLowerCase();
    return categories.some((c) => c.toLowerCase() === category);
  }).length;
}

// =============================================================================
// OPERATOR EVALUATION
// =============================================================================

/**
 * Evaluate activity count against threshold.
 */
function evaluateActivityOperator(
  count: number,
  operator: ActivityOperator,
  threshold: number
): boolean {
  switch (operator) {
    case 'greater_than':
      return count > threshold;
    case 'less_than':
      return count < threshold;
    case 'equals':
      return count === threshold;
    default:
      console.warn(`Unknown activity operator: ${operator}`);
      return false;
  }
}

// =============================================================================
// BATCH EVALUATION
// =============================================================================

/**
 * Evaluate activity filters for multiple entities.
 * Returns entities that pass all filters.
 *
 * @param entities - Array of entities with activities
 * @param rules - Activity filter rules
 * @returns Object with passing entity IDs and detailed results
 */
export function batchEvaluateActivityFilters(
  entities: (EntityForEvaluation | { id: string; activities: ActivityForEvaluation[] })[],
  rules: ActivityFilterRule[]
): {
  passingIds: string[];
  results: Map<string, ActivityFilterResult>;
} {
  const results = new Map<string, ActivityFilterResult>();
  const passingIds: string[] = [];

  for (const entity of entities) {
    const entityId = (entity as any).id;
    const result = evaluateActivityFilters(entity, rules);
    results.set(entityId, result);

    if (result.passes) {
      passingIds.push(entityId);
    }
  }

  return { passingIds, results };
}

// =============================================================================
// ACTIVITY DATA SUFFICIENCY CHECK
// =============================================================================

/**
 * Minimum thresholds for activity data to be considered sufficient for LLM analysis.
 */
const MIN_ACTIVITIES_FOR_ANALYSIS = 1;
const MIN_TOTAL_CONTENT_LENGTH = 50;

/**
 * Check if entity has enough activity data for meaningful LLM analysis.
 * Entities without sufficient data should be skipped to avoid wasting LLM calls.
 *
 * @param entity - Entity with activities
 * @returns boolean indicating if there's enough data for analysis
 */
export function hasEnoughActivityData(
  entity: EntityForEvaluation | { activities: ActivityForEvaluation[] }
): boolean {
  const activities = entity.activities || [];

  // Check minimum activity count
  if (activities.length < MIN_ACTIVITIES_FOR_ANALYSIS) {
    return false;
  }

  // Check if there's actual content to analyze
  const totalContentLength = activities.reduce((sum, activity) => {
    const notes = activity.activity_notes || '';
    return sum + notes.length;
  }, 0);

  return totalContentLength >= MIN_TOTAL_CONTENT_LENGTH;
}

/**
 * Get activity data sufficiency details.
 * Useful for debugging why an entity was skipped.
 */
export function getActivityDataSufficiencyDetails(
  entity: EntityForEvaluation | { activities: ActivityForEvaluation[] }
): {
  sufficient: boolean;
  activityCount: number;
  totalContentLength: number;
  activitiesWithContent: number;
  reason?: string;
} {
  const activities = entity.activities || [];

  const activityCount = activities.length;
  const activitiesWithContent = activities.filter(
    (a) => (a.activity_notes?.length || 0) > 0
  ).length;
  const totalContentLength = activities.reduce(
    (sum, a) => sum + (a.activity_notes?.length || 0),
    0
  );

  let reason: string | undefined;
  let sufficient = true;

  if (activityCount < MIN_ACTIVITIES_FOR_ANALYSIS) {
    sufficient = false;
    reason = `Insufficient activities: ${activityCount} < ${MIN_ACTIVITIES_FOR_ANALYSIS}`;
  } else if (totalContentLength < MIN_TOTAL_CONTENT_LENGTH) {
    sufficient = false;
    reason = `Insufficient content: ${totalContentLength} chars < ${MIN_TOTAL_CONTENT_LENGTH}`;
  }

  return {
    sufficient,
    activityCount,
    totalContentLength,
    activitiesWithContent,
    reason,
  };
}

// =============================================================================
// ACTIVITY STATISTICS
// =============================================================================

/**
 * Get comprehensive activity statistics for an entity.
 * Useful for reporting and debugging.
 */
export function getActivityStatistics(activities: ActivityForEvaluation[]): {
  total: number;
  byType: Record<string, number>;
  byTimeframe: Record<string, number>;
  withContent: number;
  avgContentLength: number;
  oldestActivity: string | null;
  newestActivity: string | null;
} {
  if (!activities || activities.length === 0) {
    return {
      total: 0,
      byType: {},
      byTimeframe: { overall: 0, last_30_days: 0, last_90_days: 0 },
      withContent: 0,
      avgContentLength: 0,
      oldestActivity: null,
      newestActivity: null,
    };
  }

  // Count by type
  const byType: Record<string, number> = {};
  for (const activity of activities) {
    const category = activity.activity_category?.toLowerCase() || 'unknown';
    byType[category] = (byType[category] || 0) + 1;
  }

  // Count by timeframe
  const byTimeframe = {
    overall: activities.length,
    last_30_days: filterByTimeframe(activities, 'last_30_days').length,
    last_90_days: filterByTimeframe(activities, 'last_90_days').length,
  };

  // Content stats
  const activitiesWithContent = activities.filter((a) => (a.activity_notes?.length || 0) > 0);
  const totalContentLength = activitiesWithContent.reduce(
    (sum, a) => sum + (a.activity_notes?.length || 0),
    0
  );

  // Date range
  const sortedByDate = [...activities]
    .filter((a) => a.activity_timestamp)
    .sort(
      (a, b) => new Date(a.activity_timestamp).getTime() - new Date(b.activity_timestamp).getTime()
    );

  return {
    total: activities.length,
    byType,
    byTimeframe,
    withContent: activitiesWithContent.length,
    avgContentLength:
      activitiesWithContent.length > 0 ? totalContentLength / activitiesWithContent.length : 0,
    oldestActivity: sortedByDate[0]?.activity_timestamp || null,
    newestActivity: sortedByDate[sortedByDate.length - 1]?.activity_timestamp || null,
  };
}
