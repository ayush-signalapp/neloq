/**
 * Cohort Snapshot - Cell Aggregation & Snapshot Materialization
 *
 * Aggregates time bucket cells fetched from HubSpot into cohort_snapshots rows.
 * All cells are held in-memory (no cell persistence table).
 *
 * Handles the "compute wider from narrower" optimization:
 * - Quarterly permutations use monthly cells where available
 * - Yearly permutations use monthly + quarterly cells where available
 * - pipeline='all' is aggregated from per-pipeline results
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../types/database.js';
import type {
  TimeBucketCell,
  CohortCount,
  PreviewRecord,
  PreviewRecordsMap,
  CrmSegment,
  ValuePercentiles,
  EntityType,
  XAxisType,
  YAxisType,
  GroupByType,
  DateRangeType,
  TotalValueMode,
  CanonicalPeriodKey,
  CellGranularity,
} from './types.js';
import {
  TIME_RANGE_CONFIG,
  toMonthKey,
  toQuarterKey,
  toYearKey,
  parseCanonicalKey,
  canonicalKeyToDisplayLabel,
} from './types.js';
import { getValueTierSegments } from './segments.js';

// =============================================================================
// AGGREGATION: MONTHLY CELLS → QUARTERLY/YEARLY COUNTS
// =============================================================================

/**
 * Aggregate cells from narrower granularity to wider.
 * - Monthly cells → quarterly counts
 * - Monthly + quarterly cells → yearly counts
 *
 * When aggregating:
 * - Counts are summed
 * - Preview records are merged (up to 10 total)
 * - totalValue is summed, mode becomes 'estimated' if any child is 'estimated'
 */

interface AggregatedCount {
  period: string; // Display label (e.g., "Q4 2025", "2024")
  segment: string; // Segment ID
  segmentLabel: string; // Display label
  count: number;
  totalValue: number;
  totalValueMode: TotalValueMode;
}

/**
 * Get the months that belong to a canonical quarter key.
 * @returns Array of canonical month keys, e.g., ['2025-10', '2025-11', '2025-12']
 */
function getMonthsForQuarter(quarterKey: CanonicalPeriodKey): CanonicalPeriodKey[] {
  const parsed = parseCanonicalKey(quarterKey);
  if (parsed.granularity !== 'quarter') throw new Error(`Not a quarter key: ${quarterKey}`);
  const startMonth = (parsed.quarter! - 1) * 3; // 0-indexed
  return [
    toMonthKey(parsed.year, startMonth),
    toMonthKey(parsed.year, startMonth + 1),
    toMonthKey(parsed.year, startMonth + 2),
  ];
}

/**
 * Get the quarters that belong to a canonical year key.
 * @returns Array of canonical quarter keys
 */
function getQuartersForYear(yearKey: CanonicalPeriodKey): CanonicalPeriodKey[] {
  const parsed = parseCanonicalKey(yearKey);
  if (parsed.granularity !== 'year') throw new Error(`Not a year key: ${yearKey}`);
  return [
    toQuarterKey(parsed.year, 1),
    toQuarterKey(parsed.year, 2),
    toQuarterKey(parsed.year, 3),
    toQuarterKey(parsed.year, 4),
  ];
}

/**
 * Get the months that belong to a canonical year key.
 * @returns Array of canonical month keys for all 12 months
 */
function getMonthsForYear(yearKey: CanonicalPeriodKey): CanonicalPeriodKey[] {
  const parsed = parseCanonicalKey(yearKey);
  if (parsed.granularity !== 'year') throw new Error(`Not a year key: ${yearKey}`);
  return Array.from({ length: 12 }, (_, i) => toMonthKey(parsed.year, i));
}

/**
 * Build an index of cells for fast lookup by (segmentId, periodKey)
 */
function indexCells(cells: TimeBucketCell[]): Map<string, TimeBucketCell> {
  const index = new Map<string, TimeBucketCell>();
  for (const cell of cells) {
    const key = `${cell.segmentId}|${cell.periodKey}`;
    index.set(key, cell);
  }
  return index;
}

/**
 * Aggregate child cells into a parent count.
 * If all children are present and have exact values, the result is exact.
 */
function aggregateChildCells(
  childKeys: CanonicalPeriodKey[],
  segmentId: string,
  cellIndex: Map<string, TimeBucketCell>
): {
  count: number;
  totalValue: number;
  totalValueMode: TotalValueMode;
  previews: PreviewRecord[];
  expectedChildren: number;
  presentChildren: number;
  isComplete: boolean;
} {
  let count = 0;
  let totalValue = 0;
  let allExact = true;
  let presentChildren = 0;
  const previews: PreviewRecord[] = [];

  for (const childKey of childKeys) {
    const cell = cellIndex.get(`${segmentId}|${childKey}`);
    if (!cell) continue; // Missing child — this period may not have been fetched
    presentChildren++;

    count += cell.total;
    totalValue += cell.totalValue;
    if (cell.totalValueMode === 'estimated') allExact = false;

    // Merge previews up to 10
    for (const preview of cell.previewRecords) {
      if (previews.length < 10) {
        previews.push(preview);
      }
    }
  }

  return {
    count,
    totalValue,
    totalValueMode: allExact ? 'exact' : 'estimated',
    previews,
    expectedChildren: childKeys.length,
    presentChildren,
    isComplete: presentChildren === childKeys.length,
  };
}

// =============================================================================
// SNAPSHOT MATERIALIZATION
// =============================================================================

/**
 * Materialize all cohort_snapshots from the fetched cells.
 *
 * For each permutation (entityType × yAxis × xAxis × groupBy × dateRange × pipelineId):
 * 1. Determine which time periods are needed
 * 2. Aggregate from narrower cells where possible
 * 3. Use native-granularity cells for older periods
 * 4. Build counts + preview_records arrays
 * 5. INSERT new snapshot rows
 *
 * @param supabase - Supabase client
 * @param workspaceId - Workspace ID
 * @param allCells - All fetched cells (across all pipelines, segments, etc.)
 * @param pipelineIds - Array of specific pipeline IDs (NOT including 'all')
 * @param segments - Map of (entityType, yAxis, pipelineId) → CrmSegment[]
 * @param percentiles - Value percentiles
 * @param snapshotDate - Snapshot date string (YYYY-MM-DD)
 */
export async function materializeSnapshots(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  allCells: TimeBucketCell[],
  pipelineIds: string[],
  segments: {
    dealStageSegments: Record<string, CrmSegment[]>;
    leadStatusSegments: CrmSegment[];
    employeeCountSegments: CrmSegment[];
  },
  percentiles: ValuePercentiles | null,
  snapshotDate: string
): Promise<{ snapshotsCreated: number; errors: number }> {
  const log = (msg: string) => console.log(`[AggregateCells:materialize] ${msg}`);
  let snapshotsCreated = 0;
  let errors = 0;

  // Group cells by (entityType, xAxis, yAxis, pipelineId)
  const cellsByDimension = new Map<string, TimeBucketCell[]>();
  for (const cell of allCells) {
    const dimKey = `${cell.entityType}|${cell.xAxis}|${cell.yAxis}|${cell.pipelineId || 'null'}`;
    if (!cellsByDimension.has(dimKey)) {
      cellsByDimension.set(dimKey, []);
    }
    cellsByDimension.get(dimKey)!.push(cell);
  }

  // Build all permutations
  const allPipelineIds = ['all', ...pipelineIds];
  const now = new Date();

  for (const [groupBy, dateRanges] of Object.entries(TIME_RANGE_CONFIG) as Array<
    [GroupByType, DateRangeType[]]
  >) {
    for (const dateRange of dateRanges) {
      // DEAL permutations
      for (const pipelineId of allPipelineIds) {
        for (const yAxis of ['stages', 'values'] as YAxisType[]) {
          for (const xAxis of ['created_date', 'last_interaction'] as XAxisType[]) {
            try {
              // Resolve the correct segment list (with colors) for this permutation
              const dealSegments =
                yAxis === 'stages'
                  ? segments.dealStageSegments[pipelineId] ||
                    segments.dealStageSegments['all'] ||
                    []
                  : percentiles
                    ? getValueTierSegments(percentiles)
                    : [];

              const result = buildSnapshotFromCells(
                allCells,
                cellsByDimension,
                'deal',
                xAxis,
                yAxis,
                groupBy,
                dateRange,
                pipelineId,
                pipelineIds,
                now,
                dealSegments
              );

              await insertSnapshot(
                supabase,
                workspaceId,
                'deal',
                yAxis,
                xAxis,
                groupBy,
                dateRange,
                pipelineId,
                result.counts,
                result.previews,
                result.segmentMetadata,
                percentiles,
                snapshotDate
              );

              snapshotsCreated++;
            } catch (error) {
              log(
                `Error materializing deal/${yAxis}/${xAxis}/${groupBy}/${dateRange}/${pipelineId}: ${error}`
              );
              errors++;
            }
          }
        }
      }

      // LEAD permutations
      for (const yAxis of ['stages', 'employee_count'] as YAxisType[]) {
        for (const xAxis of ['created_date', 'last_interaction'] as XAxisType[]) {
          try {
            const leadSegments =
              yAxis === 'stages' ? segments.leadStatusSegments : segments.employeeCountSegments;

            const result = buildSnapshotFromCells(
              allCells,
              cellsByDimension,
              'lead',
              xAxis,
              yAxis,
              groupBy,
              dateRange,
              null,
              pipelineIds,
              now,
              leadSegments
            );

            await insertSnapshot(
              supabase,
              workspaceId,
              'lead',
              yAxis,
              xAxis,
              groupBy,
              dateRange,
              null,
              result.counts,
              result.previews,
              result.segmentMetadata,
              null,
              snapshotDate
            );

            snapshotsCreated++;
          } catch (error) {
            log(`Error materializing lead/${yAxis}/${xAxis}/${groupBy}/${dateRange}: ${error}`);
            errors++;
          }
        }
      }
    }
  }

  log(`Materialized ${snapshotsCreated} snapshots (${errors} errors)`);
  return { snapshotsCreated, errors };
}

/**
 * Build counts and previews for a single snapshot permutation from cells.
 *
 * Strategy:
 * - For pipeline='all': aggregate from per-pipeline cells
 * - For monthly groupBy: use monthly cells directly
 * - For quarterly groupBy: aggregate from monthly cells (or use quarterly cells for Q5-Q8)
 * - For yearly groupBy: aggregate from monthly+quarterly cells (or use yearly cells for Y3-Y10)
 */
function buildSnapshotFromCells(
  allCells: TimeBucketCell[],
  cellsByDimension: Map<string, TimeBucketCell[]>,
  entityType: EntityType,
  xAxis: XAxisType,
  yAxis: YAxisType,
  groupBy: GroupByType,
  dateRange: DateRangeType,
  pipelineId: string | null,
  specificPipelineIds: string[],
  now: Date,
  knownSegments: CrmSegment[]
): {
  counts: CohortCount[];
  previews: PreviewRecordsMap;
  segmentMetadata: { segments: CrmSegment[] };
} {
  const dateRangeNum = parseInt(dateRange);

  // Determine the periods we need for this permutation
  const periods = generatePeriodsCanonical(groupBy, dateRangeNum, now);

  // Get cells for this dimension
  let dimensionCells: TimeBucketCell[];

  if (pipelineId === 'all' && entityType === 'deal') {
    // Aggregate from all per-pipeline cells
    dimensionCells = aggregatePipelineCells(
      allCells,
      entityType,
      xAxis,
      yAxis,
      specificPipelineIds
    );
  } else {
    const dimKey = `${entityType}|${xAxis}|${yAxis}|${pipelineId || 'null'}`;
    dimensionCells = cellsByDimension.get(dimKey) || [];
  }

  const cellIndex = indexCells(dimensionCells);

  // Build unique segments in knownSegments order (CRM display order),
  // filtered to only those present in the cells data
  const cellSegmentIds = new Set(dimensionCells.map((c) => c.segmentId));
  const uniqueSegments: CrmSegment[] = knownSegments.filter((seg) => cellSegmentIds.has(seg.id));
  // Append any unexpected segments from cells not in knownSegments (graceful fallback)
  const knownIds = new Set(knownSegments.map((s) => s.id));
  for (const cell of dimensionCells) {
    if (!knownIds.has(cell.segmentId) && !uniqueSegments.find((s) => s.id === cell.segmentId)) {
      uniqueSegments.push({ id: cell.segmentId, label: cell.segmentLabel, color: '#94A3B8' });
    }
  }

  // Build counts and previews
  const counts: CohortCount[] = [];
  const previews: PreviewRecordsMap = {};

  for (const period of periods) {
    for (const segment of uniqueSegments) {
      const aggregated = resolveCountForPeriod(
        segment.id,
        period.key,
        period.granularity,
        groupBy,
        cellIndex
      );

      if (aggregated && aggregated.count > 0) {
        const displayLabel = period.displayLabel;
        const cohortKey = `${segment.id}|${displayLabel}`;

        counts.push({
          period: displayLabel,
          segment: segment.id,
          segmentLabel: segment.label,
          count: aggregated.count,
          totalValue: aggregated.totalValue,
        });

        if (aggregated.previews.length > 0) {
          previews[cohortKey] = aggregated.previews.slice(0, 10);
        }
      }
    }
  }

  return {
    counts,
    previews,
    segmentMetadata: { segments: uniqueSegments },
  };
}

/**
 * Resolve the count for a specific period, using aggregation from narrower cells when needed.
 *
 * For 'months' groupBy → use monthly cell directly
 * For 'quarters' groupBy → try aggregating from 3 monthly cells, fallback to quarterly cell
 * For 'years' groupBy → try aggregating from monthly/quarterly cells, fallback to yearly cell
 */
export function resolveCountForPeriod(
  segmentId: string,
  periodKey: CanonicalPeriodKey,
  periodGranularity: CellGranularity,
  _groupBy: GroupByType,
  cellIndex: Map<string, TimeBucketCell>
): {
  count: number;
  totalValue: number;
  totalValueMode: TotalValueMode;
  previews: PreviewRecord[];
} | null {
  // Direct lookup: if we have a cell at this exact granularity
  const directCell = cellIndex.get(`${segmentId}|${periodKey}`);

  if (periodGranularity === 'month') {
    // Monthly: direct lookup only
    if (!directCell) return null;
    return {
      count: directCell.total,
      totalValue: directCell.totalValue,
      totalValueMode: directCell.totalValueMode,
      previews: directCell.previewRecords,
    };
  }

  if (periodGranularity === 'quarter') {
    // Try aggregating from monthly cells
    const monthKeys = getMonthsForQuarter(periodKey);
    const aggregated = aggregateChildCells(monthKeys, segmentId, cellIndex);
    if (aggregated.isComplete) {
      return {
        count: aggregated.count,
        totalValue: aggregated.totalValue,
        totalValueMode: aggregated.totalValueMode,
        previews: aggregated.previews,
      };
    }
    // Fallback to quarterly cell
    if (directCell) {
      return {
        count: directCell.total,
        totalValue: directCell.totalValue,
        totalValueMode: directCell.totalValueMode,
        previews: directCell.previewRecords,
      };
    }
    return null;
  }

  if (periodGranularity === 'year') {
    // Try aggregating from monthly cells (best granularity)
    const monthKeys = getMonthsForYear(periodKey);
    const fromMonths = aggregateChildCells(monthKeys, segmentId, cellIndex);
    if (fromMonths.isComplete) {
      return {
        count: fromMonths.count,
        totalValue: fromMonths.totalValue,
        totalValueMode: fromMonths.totalValueMode,
        previews: fromMonths.previews,
      };
    }

    // Try aggregating from quarterly cells
    const quarterKeys = getQuartersForYear(periodKey);
    const fromQuarters = aggregateChildCells(quarterKeys, segmentId, cellIndex);
    if (fromQuarters.isComplete) {
      return {
        count: fromQuarters.count,
        totalValue: fromQuarters.totalValue,
        totalValueMode: fromQuarters.totalValueMode,
        previews: fromQuarters.previews,
      };
    }

    // Fallback to yearly cell
    if (directCell) {
      return {
        count: directCell.total,
        totalValue: directCell.totalValue,
        totalValueMode: directCell.totalValueMode,
        previews: directCell.previewRecords,
      };
    }
    return null;
  }

  return null;
}

/**
 * Aggregate pipeline='all' by summing per-pipeline cells.
 * For each (segmentId, periodKey), sum across all specific pipelines.
 */
function aggregatePipelineCells(
  allCells: TimeBucketCell[],
  entityType: EntityType,
  xAxis: XAxisType,
  yAxis: YAxisType,
  pipelineIds: string[]
): TimeBucketCell[] {
  // Group per-pipeline cells by (segmentId, periodKey)
  const grouped = new Map<string, TimeBucketCell[]>();
  for (const cell of allCells) {
    if (cell.entityType !== entityType || cell.xAxis !== xAxis || cell.yAxis !== yAxis) continue;
    if (!cell.pipelineId || cell.pipelineId === 'all') continue;
    if (!pipelineIds.includes(cell.pipelineId)) continue;

    const key = `${cell.segmentId}|${cell.periodKey}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(cell);
  }

  // Aggregate
  const result: TimeBucketCell[] = [];
  for (const [_key, cells] of grouped) {
    if (cells.length === 0) continue;

    const first = cells[0];
    let totalCount = 0;
    let totalValue = 0;
    let allExact = true;
    const mergedPreviews: PreviewRecord[] = [];

    for (const cell of cells) {
      totalCount += cell.total;
      totalValue += cell.totalValue;
      if (cell.totalValueMode === 'estimated') allExact = false;
      for (const p of cell.previewRecords) {
        if (mergedPreviews.length < 10) mergedPreviews.push(p);
      }
    }

    result.push({
      ...first,
      pipelineId: 'all',
      total: totalCount,
      totalValue,
      totalValueMode: allExact ? 'exact' : 'estimated',
      previewRecords: mergedPreviews,
    });
  }

  return result;
}

// =============================================================================
// PERIOD GENERATION (CANONICAL)
// =============================================================================

/**
 * Generate the canonical period keys needed for a (groupBy, dateRange) combination.
 * Returns periods with their canonical keys, granularity, and display labels.
 */
function generatePeriodsCanonical(
  groupBy: GroupByType,
  dateRangeNum: number,
  now: Date
): Array<{ key: CanonicalPeriodKey; granularity: CellGranularity; displayLabel: string }> {
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth(); // 0-indexed, UTC
  const currentQuarter = Math.floor(currentMonth / 3) + 1;

  const periods: Array<{
    key: CanonicalPeriodKey;
    granularity: CellGranularity;
    displayLabel: string;
  }> = [];

  if (groupBy === 'months') {
    for (let i = dateRangeNum - 1; i >= 0; i--) {
      // Use currentMonth - 1 to exclude the current incomplete month
      // (e.g. run on Feb 5 → last period is Jan, not Feb)
      const d = new Date(Date.UTC(currentYear, currentMonth - 1 - i, 1));
      const key = toMonthKey(d.getUTCFullYear(), d.getUTCMonth());
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      periods.push({
        key,
        granularity: 'month',
        displayLabel: monthNames[d.getUTCMonth()],
      });
    }
  } else if (groupBy === 'quarters') {
    const absCurrentQ = currentYear * 4 + (currentQuarter - 1);
    for (let i = dateRangeNum - 1; i >= 0; i--) {
      // Use absCurrentQ - 1 to exclude the current incomplete quarter
      const absQ = absCurrentQ - 1 - i;
      const y = Math.floor(absQ / 4);
      const q = (absQ % 4) + 1;
      const key = toQuarterKey(y, q);
      periods.push({
        key,
        granularity: 'quarter',
        displayLabel: `Q${q} ${y}`,
      });
    }
  } else {
    // years
    for (let i = dateRangeNum - 1; i >= 0; i--) {
      // Use currentYear - 1 to exclude the current incomplete year
      const y = currentYear - 1 - i;
      const key = toYearKey(y);
      periods.push({
        key,
        granularity: 'year',
        displayLabel: `${y}`,
      });
    }
  }

  return periods;
}

// =============================================================================
// SNAPSHOT INSERT
// =============================================================================

/**
 * Insert a single snapshot row into cohort_snapshots.
 * Uses INSERT (not upsert) for monthly refresh versioning with is_superseded.
 * For initial generation, we upsert on the existing unique constraint + snapshot_date.
 */
async function insertSnapshot(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  entityType: EntityType,
  yAxis: YAxisType,
  xAxis: XAxisType,
  groupBy: GroupByType,
  dateRange: DateRangeType,
  pipelineId: string | null,
  counts: CohortCount[],
  previews: PreviewRecordsMap,
  segmentMetadata: { segments: CrmSegment[] },
  percentiles: ValuePercentiles | null,
  snapshotDate: string
): Promise<void> {
  const { error } = await supabase.from('cohort_snapshots').upsert(
    {
      workspace_id: workspaceId,
      entity_type: entityType,
      y_axis: yAxis,
      x_axis: xAxis,
      group_by: groupBy,
      date_range: dateRange,
      pipeline_id: pipelineId,
      counts: counts as unknown as Json,
      preview_records: previews as unknown as Json,
      segment_metadata: segmentMetadata as unknown as Json,
      value_percentiles: percentiles as unknown as Json,
      generation_status: 'completed',
      generation_error: null,
      snapshot_date: snapshotDate,
      is_superseded: false,
    },
    {
      onConflict:
        'workspace_id,entity_type,y_axis,x_axis,group_by,date_range,pipeline_id,snapshot_date',
    }
  );

  if (error) {
    console.error(`[AggregateCells] Error inserting snapshot: ${error.message}`);
    throw error;
  }
}
