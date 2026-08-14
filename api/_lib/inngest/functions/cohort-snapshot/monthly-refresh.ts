/* eslint-disable no-console */
/**
 * Cohort Snapshot - Monthly Refresh Inngest Cron Function
 *
 * Standalone monthly cron job that updates existing snapshots in-place:
 * 1. Determines the just-closed month (and if it's a quarter/year boundary)
 * 2. Fetches new period cells from HubSpot for the closed period
 * 3. For each active (non-superseded) snapshot:
 *    - Adds new period counts/preview_records
 *    - Removes the oldest period (sliding window)
 * 4. Quarterly snapshots only update at quarter boundaries (Jan, Apr, Jul, Oct)
 * 5. Yearly snapshots only update at year boundaries (Jan)
 * 6. Refreshes recommendations
 *
 * No cell persistence table needed — cells are fetched and applied in-memory.
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import type { Database, Json } from '../../../types/database.js';
import {
  type CrmSegment,
  type ValuePercentiles,
  type TimeBucketCell,
  type CohortCount,
  type PreviewRecord,
  type PreviewRecordsMap,
  type GroupByType,
  type CellGranularity,
  type CanonicalPeriodKey,
  toMonthKey,
  toQuarterKey,
  toYearKey,
  canonicalKeyToDisplayLabel,
} from '../../../cohort-snapshot/types.js';
import {
  getPipelines,
  getSegmentsForConfig,
  getValueTierSegments,
} from '../../../cohort-snapshot/segments.js';
import { fetchCellsForDimension } from '../../../cohort-snapshot/hubspot-fetcher.js';
import {
  generateRecommendationQueue,
  storeRecommendations,
  resolvePipelineForRecommendations,
} from '../../../cohort-snapshot/recommendations.js';
import {
  getWorkspaceFieldMappings,
  resolveField,
} from '../../../shared/workspace-field-mappings.js';

type CohortSnapshotUpdatePayload = Database['public']['Tables']['cohort_snapshots']['Update'];
type SnapshotSegmentMetadata = { segments?: Array<{ id: string; label: string }> };

// =============================================================================
// TYPES
// =============================================================================

/** Info about the just-closed period and what boundaries were crossed */
interface RefreshBoundary {
  /** The just-closed month's canonical key (always set) */
  closedMonthKey: CanonicalPeriodKey;
  closedYear: number;
  closedMonth: number; // 0-indexed

  /** The just-closed quarter's canonical key (only set at quarter boundaries) */
  closedQuarterKey: CanonicalPeriodKey | null;
  closedQuarter: number | null; // 1-4

  /** The just-closed year's canonical key (only set at year boundaries) */
  closedYearKey: CanonicalPeriodKey | null;

  /** Whether we crossed a quarter boundary */
  isQuarterBoundary: boolean;
  /** Whether we crossed a year boundary */
  isYearBoundary: boolean;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export const monthlyCohortRefresh = inngest.createFunction(
  {
    id: 'cohort-monthly-refresh',
    retries: 3,
    concurrency: { limit: 1, key: 'event.data.workspaceId' },
  },
  { event: 'hubspot/cohort-monthly-refresh' },
  async ({ event, step }) => {
    const { workspaceId } = event.data;
    const log = (msg: string) => console.log(`[MonthlyRefresh:${workspaceId}] ${msg}`);

    log('Starting monthly cohort refresh');

    // =========================================================================
    // Step 1: Determine boundaries
    // =========================================================================
    const boundary = (await step.run('determine-boundaries', async () => {
      const now = new Date();
      // The just-closed month is the previous month (use UTC for consistency)
      const closedMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const closedYear = closedMonthDate.getUTCFullYear();
      const closedMonth = closedMonthDate.getUTCMonth(); // 0-indexed
      const closedMonthKey = toMonthKey(closedYear, closedMonth);

      // Quarter boundary: closed month is Mar(2), Jun(5), Sep(8), Dec(11)
      const isQuarterBoundary = [2, 5, 8, 11].includes(closedMonth);
      const closedQuarter = Math.floor(closedMonth / 3) + 1;
      const closedQuarterKey = isQuarterBoundary ? toQuarterKey(closedYear, closedQuarter) : null;

      // Year boundary: closed month is December (month 11)
      const isYearBoundary = closedMonth === 11;
      const closedYearKey = isYearBoundary ? toYearKey(closedYear) : null;

      log(
        `Closed month: ${closedMonthKey}, quarter boundary: ${isQuarterBoundary}${closedQuarterKey ? ` (${closedQuarterKey})` : ''}, year boundary: ${isYearBoundary}${closedYearKey ? ` (${closedYearKey})` : ''}`
      );

      return {
        closedMonthKey,
        closedYear,
        closedMonth,
        closedQuarterKey,
        closedQuarter: isQuarterBoundary ? closedQuarter : null,
        closedYearKey,
        isQuarterBoundary,
        isYearBoundary,
      };
    })) as RefreshBoundary;

    // =========================================================================
    // Step 2: Get workspace config
    // =========================================================================
    const configRaw = await step.run('get-config', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      const pipelines = await getPipelines(supabase, workspaceId);
      const dealStageSegments: Record<string, CrmSegment[]> = {};
      dealStageSegments['all'] = await getSegmentsForConfig(
        supabase,
        workspaceId,
        'deal',
        'stages',
        'all'
      );
      for (const pipeline of pipelines) {
        dealStageSegments[pipeline.id] = await getSegmentsForConfig(
          supabase,
          workspaceId,
          'deal',
          'stages',
          pipeline.id
        );
      }

      const leadStatusSegments = await getSegmentsForConfig(
        supabase,
        workspaceId,
        'lead',
        'stages'
      );
      const employeeCountSegments = await getSegmentsForConfig(
        supabase,
        workspaceId,
        'lead',
        'employee_count'
      );

      // Reuse percentiles from most recent snapshot
      const { data: recentSnapshot } = await supabase
        .from('cohort_snapshots')
        .select('value_percentiles')
        .eq('workspace_id', workspaceId)
        .eq('entity_type', 'deal')
        .eq('y_axis', 'values')
        .not('value_percentiles', 'is', null)
        .eq('is_superseded', false)
        .order('snapshot_date', { ascending: false })
        .limit(1)
        .single();

      const valuePercentiles: ValuePercentiles = recentSnapshot?.value_percentiles
        ? (recentSnapshot.value_percentiles as unknown as ValuePercentiles)
        : { p25: 500000, p50: 2000000, p75: 5000000 };

      return {
        pipelines,
        dealStageSegments,
        leadStatusSegments,
        employeeCountSegments,
        valuePercentiles,
      };
    });

    const config = configRaw as {
      pipelines: Array<{ id: string; label: string; displayOrder: number }>;
      dealStageSegments: Record<string, CrmSegment[]>;
      leadStatusSegments: CrmSegment[];
      employeeCountSegments: CrmSegment[];
      valuePercentiles: ValuePercentiles;
    };

    // =========================================================================
    // Step 2b: Load deal field mappings for dynamic value property
    // =========================================================================
    const dealValueProperty = await step.run('load-deal-field-mappings', async () => {
      const mappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
      return resolveField(mappings, 'deal_value') || 'amount';
    });
    const snapshotOverrides = { dealValueProperty: dealValueProperty as string };

    // =========================================================================
    // Step 3: Fetch new period cells from HubSpot
    // =========================================================================
    const fetchedCells = await step.run('fetch-new-period-cells', async () => {
      const hubspot = await getHubSpotCompatClient(workspaceId);
      const allCells: TimeBucketCell[] = [];

      // Build the list of period keys to fetch
      const periodKeys: Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }> = [
        { key: boundary.closedMonthKey, granularity: 'month' },
      ];

      // At quarter boundary, also fetch the full quarter cell
      if (boundary.isQuarterBoundary && boundary.closedQuarterKey) {
        periodKeys.push({ key: boundary.closedQuarterKey, granularity: 'quarter' });
      }

      // At year boundary, also fetch the full year cell
      if (boundary.isYearBoundary && boundary.closedYearKey) {
        periodKeys.push({ key: boundary.closedYearKey, granularity: 'year' });
      }

      const activeYears = new Set([boundary.closedYear]);

      // Fetch deal cells for all pipelines and both xAxes
      for (const pipeline of config.pipelines) {
        for (const xAxis of ['created_date', 'last_interaction'] as const) {
          const stageCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            xAxis,
            'stages',
            config.dealStageSegments[pipeline.id] || [],
            pipeline.id,
            periodKeys,
            activeYears,
            null
          );
          allCells.push(...stageCells);

          const valueTierSegments = getValueTierSegments(config.valuePercentiles);
          const valueCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            xAxis,
            'values',
            valueTierSegments,
            pipeline.id,
            periodKeys,
            activeYears,
            config.valuePercentiles,
            undefined,
            snapshotOverrides
          );
          allCells.push(...valueCells);
        }
      }

      // Fetch lead cells
      for (const xAxis of ['created_date', 'last_interaction'] as const) {
        const stageCells = await fetchCellsForDimension(
          hubspot,
          'lead',
          xAxis,
          'stages',
          config.leadStatusSegments,
          null,
          periodKeys,
          activeYears,
          null
        );
        allCells.push(...stageCells);

        const empCells = await fetchCellsForDimension(
          hubspot,
          'lead',
          xAxis,
          'employee_count',
          config.employeeCountSegments,
          null,
          periodKeys,
          activeYears,
          null
        );
        allCells.push(...empCells);
      }

      log(`Fetched ${allCells.length} new period cells`);
      return allCells;
    });

    // =========================================================================
    // Step 4: Update existing snapshots in-place
    // =========================================================================
    const updateResult = await step.run('update-snapshots', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);
      const cells = fetchedCells as TimeBucketCell[];
      const pipelineIds = config.pipelines.map((p) => p.id);

      // Fetch all active (non-superseded) snapshots for this workspace
      const { data: snapshots, error } = await supabase
        .from('cohort_snapshots')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('is_superseded', false)
        .eq('generation_status', 'completed');

      if (error) throw error;
      if (!snapshots || snapshots.length === 0) {
        log('No active snapshots to update');
        return { updated: 0, skipped: 0, errors: 0 };
      }

      log(`Found ${snapshots.length} active snapshots to update`);

      // Build cell index: entityType|xAxis|yAxis|pipelineId|segmentId|periodKey
      const cellIndex = new Map<string, TimeBucketCell>();
      for (const cell of cells) {
        const key = `${cell.entityType}|${cell.xAxis}|${cell.yAxis}|${cell.pipelineId || 'null'}|${cell.segmentId}|${cell.periodKey}`;
        cellIndex.set(key, cell);
      }

      // Build aggregated pipeline='all' cells
      const allPipelineCells = aggregatePipelineAllCells(cells, pipelineIds);
      for (const cell of allPipelineCells) {
        const key = `${cell.entityType}|${cell.xAxis}|${cell.yAxis}|all|${cell.segmentId}|${cell.periodKey}`;
        cellIndex.set(key, cell);
      }

      let updated = 0;
      let skipped = 0;
      let errors = 0;

      for (const snapshot of snapshots) {
        try {
          const groupBy = snapshot.group_by as GroupByType;
          const dateRange = parseInt(snapshot.date_range);

          // Only update if the boundary matches the snapshot's groupBy
          if (groupBy === 'quarters' && !boundary.isQuarterBoundary) {
            skipped++;
            continue;
          }
          if (groupBy === 'years' && !boundary.isYearBoundary) {
            skipped++;
            continue;
          }

          // Determine the new period key and display label
          let newPeriodKey: CanonicalPeriodKey;
          if (groupBy === 'months') {
            newPeriodKey = boundary.closedMonthKey;
          } else if (groupBy === 'quarters') {
            newPeriodKey = boundary.closedQuarterKey!;
          } else {
            newPeriodKey = boundary.closedYearKey!;
          }
          const newDisplayLabel = canonicalKeyToDisplayLabel(newPeriodKey);

          // Get existing counts and previews
          const existingCounts = (snapshot.counts || []) as unknown as CohortCount[];
          const existingPreviews = (snapshot.preview_records || {}) as unknown as PreviewRecordsMap;

          // Find ordered unique periods (oldest first)
          const existingPeriods: string[] = [];
          const seenPeriods = new Set<string>();
          for (const c of existingCounts) {
            if (!seenPeriods.has(c.period)) {
              existingPeriods.push(c.period);
              seenPeriods.add(c.period);
            }
          }

          // Find unique segments from existing counts AND segment_metadata
          // (segment_metadata ensures we can populate newly-active segments
          // even if no existing counts reference them yet)
          const segmentMap = new Map<string, string>();
          const segMeta = (snapshot.segment_metadata || {}) as unknown as SnapshotSegmentMetadata;
          if (segMeta?.segments) {
            for (const seg of segMeta.segments) {
              segmentMap.set(seg.id, seg.label);
            }
          }
          for (const c of existingCounts) {
            if (!segmentMap.has(c.segment)) {
              segmentMap.set(c.segment, c.segmentLabel);
            }
          }

          // Also discover newly-active segments from freshly-fetched cells
          // (fixes: empty snapshots that had zero data initially can now recover
          //  when HubSpot returns non-zero data for a segment in a later month)
          const snapshotPipelineId = snapshot.pipeline_id || 'null';
          for (const [cellKey, cell] of cellIndex) {
            const parts = cellKey.split('|');
            // cellKey format: entityType|xAxis|yAxis|pipelineId|segmentId|periodKey
            if (
              parts[0] === snapshot.entity_type &&
              parts[1] === snapshot.x_axis &&
              parts[2] === snapshot.y_axis &&
              parts[3] === snapshotPipelineId &&
              !segmentMap.has(parts[4])
            ) {
              segmentMap.set(parts[4], cell.segmentLabel);
            }
          }

          // Build new counts for the new period from fetched cells
          const newPeriodCounts: CohortCount[] = [];
          const newPeriodPreviews: PreviewRecordsMap = {};

          for (const [segmentId, segmentLabel] of segmentMap) {
            const pipelineId = snapshot.pipeline_id || 'null';
            const cellKey = `${snapshot.entity_type}|${snapshot.x_axis}|${snapshot.y_axis}|${pipelineId}|${segmentId}|${newPeriodKey}`;
            const cell = cellIndex.get(cellKey);

            if (cell && cell.total > 0) {
              newPeriodCounts.push({
                period: newDisplayLabel,
                segment: segmentId,
                segmentLabel,
                count: cell.total,
                totalValue: cell.totalValue,
              });

              const previewKey = `${segmentId}|${newDisplayLabel}`;
              if (cell.previewRecords.length > 0) {
                newPeriodPreviews[previewKey] = cell.previewRecords.slice(0, 10);
              }
            }
          }

          // Avoid shrinking snapshots when HubSpot returns no data for the new period.
          if (newPeriodCounts.length === 0 && existingPeriods.length >= dateRange) {
            log(`No data for ${newPeriodKey}; skipping window shift for snapshot ${snapshot.id}`);
            skipped++;
            continue;
          }

          // Sliding window: remove oldest period if at capacity
          let updatedCounts = [...existingCounts];
          const updatedPreviews = { ...existingPreviews };

          if (existingPeriods.length >= dateRange) {
            const oldestPeriod = existingPeriods[0];
            updatedCounts = updatedCounts.filter((c) => c.period !== oldestPeriod);
            for (const key of Object.keys(updatedPreviews)) {
              if (key.endsWith(`|${oldestPeriod}`)) {
                delete updatedPreviews[key];
              }
            }
          }

          // Idempotency: only replace segments present in fresh fetch for the new period.
          // This preserves untouched segment data if HubSpot returns a partial segment set.
          const freshSegmentIds = new Set(newPeriodCounts.map((c) => c.segment));
          if (freshSegmentIds.size > 0) {
            updatedCounts = updatedCounts.filter(
              (c) => c.period !== newDisplayLabel || !freshSegmentIds.has(c.segment)
            );
            for (const key of Object.keys(updatedPreviews)) {
              const delimiter = key.lastIndexOf('|');
              if (delimiter === -1) continue;
              const previewSegment = key.slice(0, delimiter);
              const previewPeriod = key.slice(delimiter + 1);
              if (previewPeriod === newDisplayLabel && freshSegmentIds.has(previewSegment)) {
                delete updatedPreviews[key];
              }
            }
          }

          // Append new period
          updatedCounts.push(...newPeriodCounts);
          Object.assign(updatedPreviews, newPeriodPreviews);

          const updatePayload: CohortSnapshotUpdatePayload = {
            counts: updatedCounts as unknown as Json,
            preview_records: updatedPreviews as unknown as Json,
            snapshot_date: new Date().toISOString().split('T')[0],
          };

          // Update in-place
          const { error: updateError } = await supabase
            .from('cohort_snapshots')
            .update(updatePayload)
            .eq('id', snapshot.id);

          if (updateError) {
            log(`Error updating snapshot ${snapshot.id}: ${updateError.message}`);
            errors++;
          } else {
            updated++;
          }
        } catch (err) {
          log(`Error processing snapshot ${snapshot.id}: ${err}`);
          errors++;
        }
      }

      log(`Updated ${updated} snapshots, skipped ${skipped}, errors ${errors}`);
      return { updated, skipped, errors };
    });

    // =========================================================================
    // Step 5: Refresh recommendations
    // =========================================================================
    await step.run('refresh-recommendations', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);
      const { data: workspace } = await supabase
        .from('workspaces')
        .select('currency')
        .eq('id', workspaceId)
        .single();
      const workspaceCurrency = workspace?.currency || 'INR';

      const { data: dealSnapshots } = await supabase
        .from('cohort_snapshots')
        .select('counts')
        .eq('workspace_id', workspaceId)
        .eq('entity_type', 'deal')
        .eq('y_axis', 'stages')
        .eq('x_axis', 'last_interaction')
        .eq('group_by', 'months')
        .eq('date_range', '12')
        .eq('pipeline_id', 'all')
        .eq('generation_status', 'completed')
        .eq('is_superseded', false);

      const { data: leadSnapshots } = await supabase
        .from('cohort_snapshots')
        .select('counts')
        .eq('workspace_id', workspaceId)
        .eq('entity_type', 'lead')
        .eq('y_axis', 'stages')
        .eq('x_axis', 'last_interaction')
        .eq('group_by', 'months')
        .eq('date_range', '12')
        .eq('generation_status', 'completed')
        .eq('is_superseded', false);

      if (dealSnapshots && dealSnapshots.length > 0) {
        const dealCounts = dealSnapshots.flatMap((snapshot) =>
          Array.isArray(snapshot.counts) ? snapshot.counts : []
        ) as unknown as CohortCount[];
        let phoenixQueue = await generateRecommendationQueue(
          workspaceId,
          'phoenix',
          dealCounts,
          workspaceCurrency
        );
        phoenixQueue = await resolvePipelineForRecommendations(supabase, workspaceId, phoenixQueue);
        await storeRecommendations(supabase, workspaceId, 'phoenix', phoenixQueue);
        log(`Refreshed ${phoenixQueue.length} Phoenix recommendations`);
      }

      if (leadSnapshots && leadSnapshots.length > 0) {
        const leadCounts = leadSnapshots.flatMap((snapshot) =>
          Array.isArray(snapshot.counts) ? snapshot.counts : []
        ) as unknown as CohortCount[];
        const emberQueue = await generateRecommendationQueue(
          workspaceId,
          'ember',
          leadCounts,
          workspaceCurrency
        );
        await storeRecommendations(supabase, workspaceId, 'ember', emberQueue);
        log(`Refreshed ${emberQueue.length} Ember recommendations`);
      }
    });

    const result = updateResult as { updated: number; skipped: number; errors: number };
    log(`Monthly refresh complete: ${result.updated} snapshots updated, ${result.skipped} skipped`);

    return {
      status: 'completed',
      workspaceId,
      closedMonth: boundary.closedMonthKey,
      isQuarterBoundary: boundary.isQuarterBoundary,
      isYearBoundary: boundary.isYearBoundary,
      snapshotsUpdated: result.updated,
      snapshotsSkipped: result.skipped,
      errors: result.errors,
    };
  }
);

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Aggregate per-pipeline cells into pipeline='all' cells.
 * Sums counts and merges previews for matching (segmentId, periodKey) across pipelines.
 */
function aggregatePipelineAllCells(
  cells: TimeBucketCell[],
  pipelineIds: string[]
): TimeBucketCell[] {
  const grouped = new Map<string, TimeBucketCell[]>();

  for (const cell of cells) {
    if (cell.entityType !== 'deal') continue;
    if (!cell.pipelineId || cell.pipelineId === 'all') continue;
    if (!pipelineIds.includes(cell.pipelineId)) continue;

    const key = `${cell.xAxis}|${cell.yAxis}|${cell.segmentId}|${cell.periodKey}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(cell);
  }

  const result: TimeBucketCell[] = [];
  for (const [, pipelineCells] of grouped) {
    if (pipelineCells.length === 0) continue;

    const first = pipelineCells[0];
    let totalCount = 0;
    let totalValue = 0;
    const mergedPreviews: PreviewRecord[] = [];

    for (const cell of pipelineCells) {
      totalCount += cell.total;
      totalValue += cell.totalValue;
      for (const p of cell.previewRecords) {
        if (mergedPreviews.length < 10) mergedPreviews.push(p);
      }
    }

    result.push({
      ...first,
      pipelineId: 'all',
      total: totalCount,
      totalValue,
      totalValueMode: totalCount <= 10 ? 'exact' : 'estimated',
      previewRecords: mergedPreviews,
    });
  }

  return result;
}
