import { describe, expect, it } from 'vitest';
import type { CellGranularity, TimeBucketCell } from './types';
import { resolveCountForPeriod } from './aggregate-from-cells';

function buildCell(
  periodKey: string,
  total: number,
  granularity: CellGranularity,
  segmentId: string = 'stage_a'
): TimeBucketCell {
  return {
    entityType: 'deal',
    xAxis: 'created_date',
    yAxis: 'stages',
    pipelineId: 'pipe_1',
    segmentId,
    segmentLabel: 'Stage A',
    granularity,
    periodKey,
    year: parseInt(periodKey.slice(0, 4), 10),
    total,
    totalValue: total * 100,
    totalValueMode: 'exact',
    previewRecords: [],
    fetchedAt: new Date().toISOString(),
  };
}

function indexBySegmentAndPeriod(cells: TimeBucketCell[]): Map<string, TimeBucketCell> {
  return new Map(cells.map((cell) => [`${cell.segmentId}|${cell.periodKey}`, cell]));
}

describe('resolveCountForPeriod', () => {
  it('falls back to direct quarter cell when monthly children are incomplete', () => {
    const cells = [
      buildCell('2025-02', 7, 'month'),
      buildCell('2025-03', 8, 'month'),
      buildCell('2025-Q1', 40, 'quarter'),
    ];
    const result = resolveCountForPeriod(
      'stage_a',
      '2025-Q1',
      'quarter',
      'quarters',
      indexBySegmentAndPeriod(cells)
    );

    expect(result).not.toBeNull();
    expect(result?.count).toBe(40);
  });

  it('uses monthly aggregation for quarter when all children are present', () => {
    const cells = [
      buildCell('2025-01', 10, 'month'),
      buildCell('2025-02', 11, 'month'),
      buildCell('2025-03', 12, 'month'),
      buildCell('2025-Q1', 999, 'quarter'),
    ];
    const result = resolveCountForPeriod(
      'stage_a',
      '2025-Q1',
      'quarter',
      'quarters',
      indexBySegmentAndPeriod(cells)
    );

    expect(result).not.toBeNull();
    expect(result?.count).toBe(33);
  });

  it('falls back to direct year cell when monthly and quarterly children are incomplete', () => {
    const cells = [
      buildCell('2025-01', 10, 'month'),
      buildCell('2025-02', 10, 'month'),
      buildCell('2025-Q1', 30, 'quarter'),
      buildCell('2025-Q2', 30, 'quarter'),
      buildCell('2025', 120, 'year'),
    ];
    const result = resolveCountForPeriod(
      'stage_a',
      '2025',
      'year',
      'years',
      indexBySegmentAndPeriod(cells)
    );

    expect(result).not.toBeNull();
    expect(result?.count).toBe(120);
  });
});
