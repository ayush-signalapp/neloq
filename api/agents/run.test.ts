// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildPeriodBuckets, getFullRangeBounds, buildCohortSelection } from './run.js';

describe('buildPeriodBuckets', () => {
  // Anchor: September 15, 2025
  const anchor = new Date(2025, 8, 15);

  it('produces correct monthly buckets with range=3', () => {
    const buckets = buildPeriodBuckets('months', '3', anchor);

    expect(buckets).toHaveLength(3);
    expect(buckets.map((b) => b.label)).toEqual(['Jul', 'Aug', 'Sep']);
  });

  it('produces a single monthly bucket with range=1', () => {
    const buckets = buildPeriodBuckets('months', '1', anchor);

    expect(buckets).toHaveLength(1);
    expect(buckets[0].label).toBe('Sep');
    expect(buckets[0].start.getDate()).toBe(1);
    expect(buckets[0].start.getMonth()).toBe(8); // September
    // End should be last day of September (30th)
    expect(buckets[0].end.getDate()).toBe(30);
  });

  it('produces correct quarterly buckets with range=2', () => {
    // September is Q3 2025
    const buckets = buildPeriodBuckets('quarters', '2', anchor);

    expect(buckets).toHaveLength(2);
    expect(buckets.map((b) => b.label)).toEqual(['Q2 2025', 'Q3 2025']);
  });

  it('wraps quarterly buckets across year boundary with range=4', () => {
    // Anchor: February 2025 (Q1)
    const q1Anchor = new Date(2025, 1, 15);
    const buckets = buildPeriodBuckets('quarters', '4', q1Anchor);

    expect(buckets).toHaveLength(4);
    expect(buckets.map((b) => b.label)).toEqual(['Q2 2024', 'Q3 2024', 'Q4 2024', 'Q1 2025']);
  });

  it('produces correct yearly buckets with range=3', () => {
    const buckets = buildPeriodBuckets('years', '3', anchor);

    expect(buckets).toHaveLength(3);
    expect(buckets.map((b) => b.label)).toEqual(['2023', '2024', '2025']);
  });

  it('sets correct boundary times on each bucket', () => {
    const buckets = buildPeriodBuckets('months', '2', anchor);

    for (const bucket of buckets) {
      // Start: midnight
      expect(bucket.start.getHours()).toBe(0);
      expect(bucket.start.getMinutes()).toBe(0);
      expect(bucket.start.getSeconds()).toBe(0);
      // End: 23:59:59
      expect(bucket.end.getHours()).toBe(23);
      expect(bucket.end.getMinutes()).toBe(59);
      expect(bucket.end.getSeconds()).toBe(59);
    }
  });

  it('returns buckets in chronological order (oldest first)', () => {
    const buckets = buildPeriodBuckets('months', '6', anchor);

    for (let i = 1; i < buckets.length; i++) {
      expect(buckets[i].start.getTime()).toBeGreaterThan(buckets[i - 1].start.getTime());
    }
  });
});

describe('getFullRangeBounds', () => {
  const anchor = new Date(2025, 8, 15); // Sep 15, 2025

  it('subtracts correct number of months', () => {
    const { start, end } = getFullRangeBounds('months', '3', anchor);

    expect(start.getMonth()).toBe(5); // June (9 - 3 = 6, but 0-indexed = 5)
    expect(start.getFullYear()).toBe(2025);
    expect(end.getMonth()).toBe(8); // September
  });

  it('subtracts months*3 for quarters', () => {
    const { start } = getFullRangeBounds('quarters', '2', anchor);

    // 2 quarters = 6 months back from September = March
    expect(start.getMonth()).toBe(2); // March (0-indexed)
    expect(start.getFullYear()).toBe(2025);
  });

  it('subtracts years correctly', () => {
    const { start } = getFullRangeBounds('years', '2', anchor);

    expect(start.getFullYear()).toBe(2023);
    expect(start.getMonth()).toBe(8); // Same month (September)
  });

  it('sets start to midnight and end to 23:59:59', () => {
    const { start, end } = getFullRangeBounds('months', '3', anchor);

    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
    expect(start.getSeconds()).toBe(0);

    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
    expect(end.getSeconds()).toBe(59);
  });
});

describe('buildCohortSelection', () => {
  const baseConfig = {
    groupBy: 'months',
    dateRange: '3',
    yAxis: 'count',
    xAxis: 'time',
    pipelineId: 'pipe-1',
  };

  it('returns null when snapshotConfig is missing', () => {
    const result = buildCohortSelection({ segment: 'Test' }, 'deal_resurrection');
    expect(result).toBeNull();
  });

  it('returns null for completely empty cohort', () => {
    const result = buildCohortSelection({}, 'deal_resurrection');
    expect(result).toBeNull();
  });

  it('uses full range bounds for "All Periods" label', () => {
    const anchor = new Date(2025, 8, 15);
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: anchor.toISOString(),
      period: 'All Periods',
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result).not.toBeNull();
    expect(result!.period_label).toBe('All Periods');

    // Full range: 3 months back from September = June
    const startDate = new Date(result!.period_start);
    expect(startDate.getMonth()).toBe(5); // June
  });

  it('uses specific bucket bounds when period label matches', () => {
    const anchor = new Date(2025, 8, 15); // September
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: anchor.toISOString(),
      period: 'Aug',
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result).not.toBeNull();

    const startDate = new Date(result!.period_start);
    const endDate = new Date(result!.period_end);
    expect(startDate.getMonth()).toBe(7); // August start
    expect(endDate.getMonth()).toBe(7); // August end
  });

  it('falls back to full range when period label does not match any bucket', () => {
    const anchor = new Date(2025, 8, 15);
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: anchor.toISOString(),
      period: 'Dec', // Not in last 3 months from Sep
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result).not.toBeNull();
    // Should use full range (same as All Periods)
    const startDate = new Date(result!.period_start);
    expect(startDate.getMonth()).toBe(5); // June (full range)
  });

  it('sets entity_type to "deal" for deal_resurrection', () => {
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: new Date(2025, 8, 15).toISOString(),
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result!.entity_type).toBe('deal');
  });

  it('sets entity_type to "lead" for lead_resurrection', () => {
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: new Date(2025, 8, 15).toISOString(),
    };

    const result = buildCohortSelection(cohort, 'lead_resurrection');
    expect(result!.entity_type).toBe('lead');
  });

  it('sets pipeline_id from cohort for deal agents', () => {
    const cohort = {
      snapshotConfig: { ...baseConfig, pipelineId: 'config-pipe' },
      snapshotDate: new Date(2025, 8, 15).toISOString(),
      pipelineId: 'cohort-pipe',
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    // cohort.pipelineId takes precedence over snapshotConfig.pipelineId
    expect(result!.pipeline_id).toBe('cohort-pipe');
  });

  it('sets pipeline_id to null for lead agents', () => {
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: new Date(2025, 8, 15).toISOString(),
      pipelineId: 'some-pipe',
    };

    const result = buildCohortSelection(cohort, 'lead_resurrection');
    expect(result!.pipeline_id).toBeNull();
  });

  it('passes through snapshot_id and config fields', () => {
    const cohort = {
      snapshotId: 'snap-123',
      snapshotConfig: baseConfig,
      snapshotDate: new Date(2025, 8, 15).toISOString(),
      segmentId: 'seg-1',
      segmentLabel: 'Enterprise',
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result!.snapshot_id).toBe('snap-123');
    expect(result!.y_axis).toBe('count');
    expect(result!.x_axis).toBe('time');
    expect(result!.group_by).toBe('months');
    expect(result!.date_range).toBe('3');
    expect(result!.segment_id).toBe('seg-1');
    expect(result!.segment_label).toBe('Enterprise');
  });

  it('defaults to "All Periods" when cohort.period is missing', () => {
    const cohort = {
      snapshotConfig: baseConfig,
      snapshotDate: new Date(2025, 8, 15).toISOString(),
      // no period field
    };

    const result = buildCohortSelection(cohort, 'deal_resurrection');
    expect(result!.period_label).toBe('All Periods');
  });
});
