// @vitest-environment node

/**
 * Tests for activity-filter.ts
 *
 * Covers:
 * 1. countActivities — counting by type and timeframe
 * 2. evaluateActivityFilters — full rule set evaluation
 * 3. batchEvaluateActivityFilters — batch processing
 * 4. hasEnoughActivityData — minimum data thresholds for LLM
 * 5. getActivityDataSufficiencyDetails — sufficiency reporting
 * 6. getActivityStatistics — comprehensive activity stats
 */

import { describe, expect, it } from 'vitest';
import {
  countActivities,
  evaluateActivityFilters,
  batchEvaluateActivityFilters,
  hasEnoughActivityData,
  getActivityDataSufficiencyDetails,
  getActivityStatistics,
} from './activity-filter.js';
import type { ActivityFilterRule, ActivityForEvaluation } from './types.js';

// =============================================================================
// Helpers
// =============================================================================

function makeActivity(overrides: Partial<ActivityForEvaluation> = {}): ActivityForEvaluation {
  return {
    id: 'act-1',
    activity_category: 'email',
    activity_notes: 'Discussed pricing with the client in detail',
    activity_direction: 'outbound',
    activity_timestamp: new Date().toISOString(),
    ...overrides,
  };
}

/** Create an activity dated N days ago */
function activityDaysAgo(
  days: number,
  category = 'email',
  notes = 'Some note text here for testing'
): ActivityForEvaluation {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return makeActivity({
    id: `act-${days}-${category}`,
    activity_category: category,
    activity_notes: notes,
    activity_timestamp: d.toISOString(),
  });
}

// =============================================================================
// countActivities
// =============================================================================

describe('countActivities', () => {
  it('returns 0 for empty activities array', () => {
    expect(countActivities([], 'total', 'overall')).toBe(0);
  });

  it('returns 0 for null activities', () => {
    expect(countActivities(null as any, 'total', 'overall')).toBe(0);
  });

  it('counts all activities for "total" field with "overall" timeframe', () => {
    const activities = [
      activityDaysAgo(1, 'email'),
      activityDaysAgo(2, 'call'),
      activityDaysAgo(100, 'meeting'),
    ];
    expect(countActivities(activities, 'total', 'overall')).toBe(3);
  });

  it('counts only emails', () => {
    const activities = [
      activityDaysAgo(1, 'email'),
      activityDaysAgo(2, 'EMAIL'),
      activityDaysAgo(3, 'call'),
      activityDaysAgo(4, 'meeting'),
    ];
    expect(countActivities(activities, 'emails', 'overall')).toBe(2);
  });

  it('counts only calls', () => {
    const activities = [
      activityDaysAgo(1, 'call'),
      activityDaysAgo(2, 'CALL'),
      activityDaysAgo(3, 'email'),
    ];
    expect(countActivities(activities, 'calls', 'overall')).toBe(2);
  });

  it('counts only meetings', () => {
    const activities = [activityDaysAgo(1, 'Meeting'), activityDaysAgo(2, 'email')];
    expect(countActivities(activities, 'meetings', 'overall')).toBe(1);
  });

  it('counts all_human_touchpoints (email + call + meeting)', () => {
    const activities = [
      activityDaysAgo(1, 'email'),
      activityDaysAgo(2, 'call'),
      activityDaysAgo(3, 'meeting'),
      activityDaysAgo(4, 'note'),
      activityDaysAgo(5, 'task'),
    ];
    expect(countActivities(activities, 'all_human_touchpoints', 'overall')).toBe(3);
  });

  it('filters by last_30_days timeframe', () => {
    const activities = [
      activityDaysAgo(5, 'email'), // within 30 days
      activityDaysAgo(29, 'email'), // within 30 days
      activityDaysAgo(31, 'email'), // outside 30 days
      activityDaysAgo(100, 'email'), // outside 30 days
    ];
    expect(countActivities(activities, 'emails', 'last_30_days')).toBe(2);
  });

  it('filters by last_90_days timeframe', () => {
    const activities = [
      activityDaysAgo(10, 'call'),
      activityDaysAgo(80, 'call'),
      activityDaysAgo(91, 'call'),
    ];
    expect(countActivities(activities, 'calls', 'last_90_days')).toBe(2);
  });

  it('filters by last_n_days with custom timeframeDays', () => {
    const activities = [
      activityDaysAgo(3, 'email'),
      activityDaysAgo(6, 'email'),
      activityDaysAgo(10, 'email'),
    ];
    expect(countActivities(activities, 'emails', 'last_n_days', 7)).toBe(2);
  });

  it('defaults to 30 days for last_n_days when timeframeDays is not set', () => {
    const activities = [
      activityDaysAgo(5, 'email'),
      activityDaysAgo(29, 'email'),
      activityDaysAgo(35, 'email'),
    ];
    expect(countActivities(activities, 'emails', 'last_n_days')).toBe(2);
  });

  it('excludes activities with no timestamp from time-filtered counts', () => {
    const activities = [
      activityDaysAgo(5, 'email'),
      makeActivity({ activity_category: 'email', activity_timestamp: '' }),
    ];
    // 'overall' doesn't filter by time, so both count
    expect(countActivities(activities, 'emails', 'overall')).toBe(2);
    // last_30_days needs a valid timestamp — the one with empty timestamp won't pass
    expect(countActivities(activities, 'emails', 'last_30_days')).toBe(1);
  });
});

// =============================================================================
// evaluateActivityFilters
// =============================================================================

describe('evaluateActivityFilters', () => {
  it('passes with no rules', () => {
    const result = evaluateActivityFilters({ activities: [] }, []);
    expect(result.passes).toBe(true);
    expect(result.explanation).toContain('No activity filters');
  });

  it('passes with null rules', () => {
    const result = evaluateActivityFilters({ activities: [] }, null as any);
    expect(result.passes).toBe(true);
  });

  it('passes when entity meets all rules', () => {
    const entity = {
      activities: [
        activityDaysAgo(1, 'email'),
        activityDaysAgo(2, 'email'),
        activityDaysAgo(3, 'call'),
      ],
    };
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'total', operator: 'greater_than', count: 2, timeframe: 'overall' },
      {
        id: '2',
        activityField: 'emails',
        operator: 'greater_than',
        count: 1,
        timeframe: 'overall',
      },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.passes).toBe(true);
    expect(result.matchedRules).toHaveLength(2);
  });

  it('fails on first non-matching rule', () => {
    const entity = {
      activities: [activityDaysAgo(1, 'email')],
    };
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'total', operator: 'greater_than', count: 5, timeframe: 'overall' },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.passes).toBe(false);
    expect(result.failedRule?.id).toBe('1');
    expect(result.explanation).toContain('Failed');
    expect(result.activityCounts).toBeDefined();
  });

  it('supports less_than operator', () => {
    const entity = {
      activities: [activityDaysAgo(1, 'call')],
    };
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'calls', operator: 'less_than', count: 5, timeframe: 'overall' },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.passes).toBe(true);
  });

  it('supports equals operator', () => {
    const entity = {
      activities: [activityDaysAgo(1, 'meeting'), activityDaysAgo(2, 'meeting')],
    };
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'meetings', operator: 'equals', count: 2, timeframe: 'overall' },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.passes).toBe(true);
  });

  it('includes activity counts in result', () => {
    const entity = {
      activities: [
        activityDaysAgo(1, 'email'),
        activityDaysAgo(2, 'email'),
        activityDaysAgo(3, 'call'),
      ],
    };
    const rules: ActivityFilterRule[] = [
      {
        id: '1',
        activityField: 'emails',
        operator: 'greater_than',
        count: 0,
        timeframe: 'overall',
      },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.activityCounts?.['emails_overall']).toBe(2);
  });

  it('handles entity with no activities property', () => {
    const entity = {} as any;
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'total', operator: 'greater_than', count: 0, timeframe: 'overall' },
    ];

    const result = evaluateActivityFilters(entity, rules);
    expect(result.passes).toBe(false);
  });
});

// =============================================================================
// batchEvaluateActivityFilters
// =============================================================================

describe('batchEvaluateActivityFilters', () => {
  it('returns only passing entity IDs', () => {
    const entities = [
      {
        id: 'e1',
        activities: [
          activityDaysAgo(1, 'email'),
          activityDaysAgo(2, 'email'),
          activityDaysAgo(3, 'email'),
        ],
      },
      { id: 'e2', activities: [activityDaysAgo(1, 'email')] },
      { id: 'e3', activities: [activityDaysAgo(1, 'email'), activityDaysAgo(2, 'call')] },
    ];
    const rules: ActivityFilterRule[] = [
      { id: '1', activityField: 'total', operator: 'greater_than', count: 1, timeframe: 'overall' },
    ];

    const { passingIds, results } = batchEvaluateActivityFilters(entities, rules);
    expect(passingIds).toEqual(['e1', 'e3']);
    expect(results.size).toBe(3);
  });

  it('handles empty entities array', () => {
    const { passingIds } = batchEvaluateActivityFilters(
      [],
      [
        {
          id: '1',
          activityField: 'total',
          operator: 'greater_than',
          count: 0,
          timeframe: 'overall',
        },
      ]
    );
    expect(passingIds).toEqual([]);
  });
});

// =============================================================================
// hasEnoughActivityData
// =============================================================================

describe('hasEnoughActivityData', () => {
  it('returns false for empty activities', () => {
    expect(hasEnoughActivityData({ activities: [] })).toBe(false);
  });

  it('returns false for entity with no activities property', () => {
    expect(hasEnoughActivityData({} as any)).toBe(false);
  });

  it('returns false when activities exist but total content is too short', () => {
    const entity = {
      activities: [makeActivity({ activity_notes: 'Hi' })],
    };
    // 'Hi' = 2 chars, below 50 char minimum
    expect(hasEnoughActivityData(entity)).toBe(false);
  });

  it('returns true when activities have enough content', () => {
    const entity = {
      activities: [
        makeActivity({
          activity_notes:
            'This is a detailed discussion about the project timeline and budget allocation for Q3.',
        }),
      ],
    };
    // 80+ chars, above threshold
    expect(hasEnoughActivityData(entity)).toBe(true);
  });

  it('aggregates content length across multiple activities', () => {
    const entity = {
      activities: [
        makeActivity({ activity_notes: 'Short note about the deal' }),
        makeActivity({ activity_notes: 'Another note discussing budget details' }),
      ],
    };
    // ~25 + ~38 = ~63 chars, above 50
    expect(hasEnoughActivityData(entity)).toBe(true);
  });

  it('treats null notes as zero length', () => {
    const entity = {
      activities: [makeActivity({ activity_notes: null })],
    };
    expect(hasEnoughActivityData(entity)).toBe(false);
  });
});

// =============================================================================
// getActivityDataSufficiencyDetails
// =============================================================================

describe('getActivityDataSufficiencyDetails', () => {
  it('returns insufficient for empty activities', () => {
    const result = getActivityDataSufficiencyDetails({ activities: [] });
    expect(result.sufficient).toBe(false);
    expect(result.activityCount).toBe(0);
    expect(result.reason).toContain('Insufficient activities');
  });

  it('returns insufficient for too little content', () => {
    const result = getActivityDataSufficiencyDetails({
      activities: [makeActivity({ activity_notes: 'Hi' })],
    });
    expect(result.sufficient).toBe(false);
    expect(result.activityCount).toBe(1);
    expect(result.totalContentLength).toBe(2);
    expect(result.reason).toContain('Insufficient content');
  });

  it('returns sufficient for adequate data', () => {
    const result = getActivityDataSufficiencyDetails({
      activities: [
        makeActivity({
          activity_notes:
            'A detailed note about the customer engagement and their evaluation process for our product.',
        }),
      ],
    });
    expect(result.sufficient).toBe(true);
    expect(result.activityCount).toBe(1);
    expect(result.reason).toBeUndefined();
  });

  it('counts activities with content correctly', () => {
    const result = getActivityDataSufficiencyDetails({
      activities: [
        makeActivity({
          activity_notes: 'Has content here, a longer note about deal progress and next steps.',
        }),
        makeActivity({ activity_notes: null }),
        makeActivity({ activity_notes: '' }),
      ],
    });
    expect(result.activitiesWithContent).toBe(1);
    expect(result.activityCount).toBe(3);
  });
});

// =============================================================================
// getActivityStatistics
// =============================================================================

describe('getActivityStatistics', () => {
  it('returns zeros for empty array', () => {
    const stats = getActivityStatistics([]);
    expect(stats.total).toBe(0);
    expect(stats.byType).toEqual({});
    expect(stats.byTimeframe.overall).toBe(0);
    expect(stats.withContent).toBe(0);
    expect(stats.oldestActivity).toBeNull();
    expect(stats.newestActivity).toBeNull();
  });

  it('returns zeros for null', () => {
    const stats = getActivityStatistics(null as any);
    expect(stats.total).toBe(0);
  });

  it('counts activities by type (lowercase)', () => {
    const activities = [
      activityDaysAgo(1, 'email'),
      activityDaysAgo(2, 'EMAIL'),
      activityDaysAgo(3, 'call'),
    ];
    const stats = getActivityStatistics(activities);
    expect(stats.total).toBe(3);
    expect(stats.byType['email']).toBe(2);
    expect(stats.byType['call']).toBe(1);
  });

  it('counts by timeframe', () => {
    const activities = [
      activityDaysAgo(5), // within 30 and 90
      activityDaysAgo(60), // within 90 only
      activityDaysAgo(120), // outside both
    ];
    const stats = getActivityStatistics(activities);
    expect(stats.byTimeframe.overall).toBe(3);
    expect(stats.byTimeframe.last_30_days).toBe(1);
    expect(stats.byTimeframe.last_90_days).toBe(2);
  });

  it('calculates content statistics', () => {
    const activities = [
      makeActivity({ activity_notes: '12345678901234567890' }), // 20 chars
      makeActivity({ activity_notes: '1234567890' }), // 10 chars
      makeActivity({ activity_notes: null }),
    ];
    const stats = getActivityStatistics(activities);
    expect(stats.withContent).toBe(2);
    expect(stats.avgContentLength).toBe(15); // (20+10)/2
  });

  it('finds oldest and newest activity', () => {
    const activities = [
      activityDaysAgo(100), // oldest
      activityDaysAgo(1), // newest
      activityDaysAgo(50), // middle
    ];
    const stats = getActivityStatistics(activities);
    expect(stats.oldestActivity).toBeDefined();
    expect(stats.newestActivity).toBeDefined();
    // oldest should be further in the past
    expect(new Date(stats.oldestActivity!).getTime()).toBeLessThan(
      new Date(stats.newestActivity!).getTime()
    );
  });
});
