/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Cohort Snapshot - Generate Snapshot Inngest Function
 *
 * Orchestrates the generation of all cohort snapshots for a workspace.
 * Uses HubSpot as the source of truth (not local deals/leads tables)
 * to ensure full CRM coverage for resurrection cohorts.
 *
 * Features:
 * - HubSpot cell-level queries for exact counts + 10 preview records
 * - Mixed-granularity fetching (monthly + quarterly + yearly)
 * - Aggregation from narrower to wider time periods
 * - pipeline='all' aggregated from per-pipeline cells (no extra API calls)
 * - Value percentiles bootstrapped from HubSpot
 * - Resumable: tracks progress in cohort_snapshot_jobs table
 * - Rate limit handling: backs off and re-queues on rate limits
 */

import { fetchAllRows } from '../initial-sync/utils.js';
import { inngest } from '../../../inngest.js';
import { createServiceRoleClient, createWorkspaceScopedClient } from '../../../supabase/client.js';
import { getHubSpotCompatClient } from '../../../crm/hubspot/compat-client.js';
import type { Database } from '../../../types/database.js';
import {
  type JobTrigger,
  type CrmSegment,
  type ValuePercentiles,
  type CohortCount,
  type TimeBucketCell,
  type PercentileMetadata,
  type CanonicalPeriodKey,
  type CellGranularity,
  TIME_RANGE_CONFIG,
} from '../../../cohort-snapshot/types.js';
import {
  getPipelines,
  getSegmentsForConfig,
  getValueTierSegments,
} from '../../../cohort-snapshot/segments.js';
import {
  bootstrapPercentilesFromHubSpot,
  preScanActiveYears,
  fetchCellsForDimension,
  buildMixedGranularityPeriodKeys,
  extractYearsFromPeriodKeys,
} from '../../../cohort-snapshot/hubspot-fetcher.js';
import { materializeSnapshots } from '../../../cohort-snapshot/aggregate-from-cells.js';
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

// =============================================================================
// TYPES
// =============================================================================

interface _GenerateSnapshotEvent {
  name: 'hubspot/cohort-generate-snapshot';
  data: {
    workspaceId: string;
    trigger: JobTrigger;
    jobId?: string; // For resuming existing job
  };
}

interface WorkspaceConfig {
  pipelines: Array<{ id: string; label: string; displayOrder: number }>;
  dealStageSegments: Record<string, CrmSegment[]>; // Keyed by pipelineId (using Record for JSON serialization)
  leadStatusSegments: CrmSegment[];
  employeeCountSegments: CrmSegment[];
  valuePercentiles: ValuePercentiles;
  percentileMetadata: PercentileMetadata;
}

type TempCellInsertRow = {
  workspace_id: string;
  job_id: string;
  entity_type: string;
  x_axis: string;
  y_axis: string;
  pipeline_id: string | null;
  segment_id: string;
  segment_label: string;
  granularity: string;
  period_key: string;
  year: number;
  month: number | null;
  quarter: number | null;
  total: number;
  total_value: number;
  total_value_mode: string;
  preview_records: unknown;
  metadata: unknown;
  fetched_at: string;
};

type TempCellRow = Omit<TempCellInsertRow, 'total_value'> & {
  total_value: number | string;
};

const CELL_INSERT_CHUNK_SIZE = 500;

/**
 * Target HubSpot API calls per Inngest step.
 * 200 calls × ~350ms avg = ~70s wall time — safely under Vercel 300s limit.
 */
const TARGET_CALLS_PER_STEP = 200;

/**
 * Split period keys into chunks so each chunk stays under TARGET_CALLS_PER_STEP.
 * Each period key generates (segmentCount) API calls (one per segment).
 */
function chunkPeriodKeys<T>(periodKeys: T[], segmentCount: number): T[][] {
  const totalCalls = segmentCount * periodKeys.length;
  if (totalCalls <= TARGET_CALLS_PER_STEP) {
    return [periodKeys];
  }
  const periodsPerChunk = Math.max(1, Math.floor(TARGET_CALLS_PER_STEP / segmentCount));
  const chunks: T[][] = [];
  for (let i = 0; i < periodKeys.length; i += periodsPerChunk) {
    chunks.push(periodKeys.slice(i, i + periodsPerChunk));
  }
  return chunks;
}

/**
 * Pre-filter period keys by active years at the orchestrator level.
 * This matches the filtering that fetchCellsForDimension does internally,
 * but is needed here so chunk sizing is based on actual API call count.
 */
function filterActivePeriodKeys(
  periodKeys: Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }>,
  activeYears: Set<number>
): Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }> {
  return periodKeys.filter((pk) => {
    const yearMatch = pk.key.match(/^(\d{4})/);
    return yearMatch ? activeYears.has(parseInt(yearMatch[1], 10)) : true;
  });
}

function getTempCellStoreClient() {
  return createServiceRoleClient();
}

function cellsToRows(
  workspaceId: string,
  jobId: string,
  cells: TimeBucketCell[]
): TempCellInsertRow[] {
  return cells.map((cell) => ({
    workspace_id: workspaceId,
    job_id: jobId,
    entity_type: cell.entityType,
    x_axis: cell.xAxis,
    y_axis: cell.yAxis,
    pipeline_id: cell.pipelineId,
    segment_id: cell.segmentId,
    segment_label: cell.segmentLabel,
    granularity: cell.granularity,
    period_key: cell.periodKey,
    year: cell.year,
    month: cell.month ?? null,
    quarter: cell.quarter ?? null,
    total: cell.total,
    total_value: cell.totalValue,
    total_value_mode: cell.totalValueMode,
    preview_records: cell.previewRecords,
    metadata: cell.metadata ?? null,
    fetched_at: cell.fetchedAt,
  }));
}

async function insertCellRows(
  supabase: ReturnType<typeof getTempCellStoreClient>,
  rows: TempCellInsertRow[]
): Promise<void> {
  for (let i = 0; i < rows.length; i += CELL_INSERT_CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CELL_INSERT_CHUNK_SIZE);
    const { error: insertError } = await supabase
      .from('cohort_snapshot_cells_temp')
      .insert(chunk as any);
    if (insertError) throw insertError;
  }
}

/**
 * Append cells without a preceding delete.
 * Used by chunked fetch steps where a scope-level clear step runs first.
 * Duplicate inserts (from step retries) are harmless — indexCells() in
 * materialization deduplicates by segmentId|periodKey (last write wins).
 */
async function appendCells(
  workspaceId: string,
  jobId: string,
  cells: TimeBucketCell[]
): Promise<void> {
  if (cells.length === 0) return;
  const supabase = getTempCellStoreClient();
  await insertCellRows(supabase, cellsToRows(workspaceId, jobId, cells));
}

async function loadPersistedCellsForJob(
  workspaceId: string,
  jobId: string
): Promise<TimeBucketCell[]> {
  const supabase = getTempCellStoreClient();

  // Use fetchAllRows to paginate past PostgREST max_rows (1,000).
  // A 2-pipeline workspace generates ~1,500+ cells; without pagination,
  // PostgREST silently truncates the result set.
  const rows = await fetchAllRows<TempCellRow>(
    (from, to) =>
      supabase
        .from('cohort_snapshot_cells_temp')
        .select(
          'entity_type, x_axis, y_axis, pipeline_id, segment_id, segment_label, granularity, period_key, year, month, quarter, total, total_value, total_value_mode, preview_records, metadata, fetched_at'
        )
        .eq('workspace_id', workspaceId)
        .eq('job_id', jobId)
        .order('created_at', { ascending: true })
        .range(from, to) as any
  );

  return rows.map((row) => ({
    entityType: row.entity_type as TimeBucketCell['entityType'],
    xAxis: row.x_axis as TimeBucketCell['xAxis'],
    yAxis: row.y_axis as TimeBucketCell['yAxis'],
    pipelineId: row.pipeline_id,
    segmentId: row.segment_id,
    segmentLabel: row.segment_label,
    granularity: row.granularity as TimeBucketCell['granularity'],
    periodKey: row.period_key,
    year: row.year,
    month: row.month ?? undefined,
    quarter: row.quarter ?? undefined,
    total: row.total,
    totalValue:
      typeof row.total_value === 'number' ? row.total_value : parseFloat(row.total_value || '0'),
    totalValueMode: row.total_value_mode as TimeBucketCell['totalValueMode'],
    previewRecords: (Array.isArray(row.preview_records)
      ? row.preview_records
      : []) as TimeBucketCell['previewRecords'],
    metadata:
      row.metadata && typeof row.metadata === 'object'
        ? (row.metadata as Record<string, unknown>)
        : undefined,
    fetchedAt: row.fetched_at,
  }));
}

async function cleanupPersistedCellsForJob(workspaceId: string, jobId: string): Promise<number> {
  const supabase = getTempCellStoreClient();
  const { data, error } = await supabase
    .from('cohort_snapshot_cells_temp')
    .delete()
    .eq('workspace_id', workspaceId)
    .eq('job_id', jobId)
    .select('id');

  if (error) throw error;
  return data?.length || 0;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export const generateCohortSnapshot = inngest.createFunction(
  {
    id: 'cohort-generate-snapshot',
    retries: 5,
    concurrency: { limit: 1, key: 'event.data.workspaceId' }, // Limit to 1 — shared HubSpot rate limit
    idempotency: 'event.data.workspaceId + "-" + event.data.trigger', // Dedup multi-pipeline Atlas post-process triggers (24h window per trigger type)
  },
  { event: 'hubspot/cohort-generate-snapshot' },
  async ({ event, step }) => {
    const { workspaceId, trigger, jobId: existingJobId } = event.data;
    const log = (msg: string) => console.log(`[CohortSnapshot:${workspaceId}] ${msg}`);

    log(`Starting snapshot generation (trigger: ${trigger})`);

    // =========================================================================
    // Step 1: Get or create job record for tracking
    // =========================================================================
    const job = await step.run('init-job', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Check for existing in-progress job to resume
      if (existingJobId) {
        const { data: existing } = await supabase
          .from('cohort_snapshot_jobs')
          .select('*')
          .eq('id', existingJobId)
          .eq('status', 'in_progress')
          .single();

        if (existing) {
          log(
            `Resuming existing job ${existingJobId} (${existing.completed_permutations}/${existing.total_permutations})`
          );
          return existing;
        }
      }

      // Calculate total permutations (for progress tracking)
      const pipelines = await getPipelines(supabase, workspaceId);
      const pipelineCount = pipelines.length + 1; // +1 for "all"
      const timeConfigCount = Object.values(TIME_RANGE_CONFIG).flat().length; // 9
      const dealPermutations = 2 * 2 * timeConfigCount * pipelineCount;
      const leadPermutations = 2 * 2 * timeConfigCount;
      const totalPermutations = dealPermutations + leadPermutations;

      // Create new job
      const { data: newJob, error } = await supabase
        .from('cohort_snapshot_jobs')
        .insert({
          workspace_id: workspaceId,
          status: 'in_progress',
          total_permutations: totalPermutations,
          completed_permutations: 0,
          completed_keys: [],
          trigger,
          started_at: new Date().toISOString(),
        })
        .select()
        .single();

      if (error) throw error;

      log(`Created new job ${newJob.id} with ${totalPermutations} permutations`);
      return newJob;
    });

    // =========================================================================
    // Step 1b: Pin timestamp for deterministic period key generation
    // =========================================================================
    // buildMixedGranularityPeriodKeys() uses new Date() by default.
    // Since chunking logic runs outside step.run() (re-executes on retry),
    // a month-boundary crossing would change chunk count and break step memoization.
    // Pinning in a memoized step guarantees identical period keys across retries.
    const pinnedTimestamp = await step.run('pin-timestamp', async () => {
      return new Date().toISOString();
    });
    const pinnedNow = new Date(pinnedTimestamp as string);

    // =========================================================================
    // Step 1c: Load deal field mappings for dynamic value property
    // =========================================================================
    const dealValueProperty = await step.run('load-deal-field-mappings', async () => {
      const mappings = await getWorkspaceFieldMappings(workspaceId, 'deal');
      return resolveField(mappings, 'deal_value') || 'amount';
    });
    const snapshotOverrides = { dealValueProperty: dealValueProperty as string };

    // =========================================================================
    // Step 2: Get workspace config (pipelines, segments)
    // =========================================================================
    const configRaw = await step.run('get-config', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Fetch pipelines
      const pipelines = await getPipelines(supabase, workspaceId);
      log(`Found ${pipelines.length} pipelines`);

      // Fetch deal stage segments for each pipeline (NOT "all" — we aggregate from per-pipeline)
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

      // Fetch lead segments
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

      return {
        pipelines,
        dealStageSegments,
        leadStatusSegments,
        employeeCountSegments,
      };
    });

    // Cast config after JSON serialization
    const config = configRaw as Omit<WorkspaceConfig, 'valuePercentiles' | 'percentileMetadata'>;

    // =========================================================================
    // Step 3: Bootstrap value percentiles from HubSpot
    // =========================================================================
    const percentileData = (await step.run('bootstrap-percentiles', async () => {
      const hubspot = await getHubSpotCompatClient(workspaceId);
      const metadata = await bootstrapPercentilesFromHubSpot(hubspot, dealValueProperty as string);
      log(
        `Percentiles from HubSpot: p25=${metadata.p25}, p50=${metadata.p50}, p75=${metadata.p75} (${metadata.coverageMode}, n=${metadata.sampleSize})`
      );
      return metadata;
    })) as PercentileMetadata;

    const valuePercentiles: ValuePercentiles = {
      p25: percentileData.p25,
      p50: percentileData.p50,
      p75: percentileData.p75,
    };

    // =========================================================================
    // Step 4: Pre-scan for active years
    // =========================================================================
    const preScanResult = await step.run('pre-scan', async () => {
      const hubspot = await getHubSpotCompatClient(workspaceId);
      const periodKeys = buildMixedGranularityPeriodKeys();
      const allYears = extractYearsFromPeriodKeys(periodKeys);

      // Pre-scan each (entityType, xAxis) combination
      const dealCreatedYears = await preScanActiveYears(hubspot, 'deal', 'created_date', allYears);
      const dealInteractionYears = await preScanActiveYears(
        hubspot,
        'deal',
        'last_interaction',
        allYears
      );
      const leadCreatedYears = await preScanActiveYears(hubspot, 'lead', 'created_date', allYears);
      const leadInteractionYears = await preScanActiveYears(
        hubspot,
        'lead',
        'last_interaction',
        allYears
      );

      // Convert Sets to arrays for JSON serialization
      return {
        dealCreatedYears: Array.from(dealCreatedYears),
        dealInteractionYears: Array.from(dealInteractionYears),
        leadCreatedYears: Array.from(leadCreatedYears),
        leadInteractionYears: Array.from(leadInteractionYears),
      };
    });

    // Convert arrays back to Sets
    const activeYearsMap: Record<string, Set<number>> = {
      'deal|created_date': new Set(preScanResult.dealCreatedYears as number[]),
      'deal|last_interaction': new Set(preScanResult.dealInteractionYears as number[]),
      'lead|created_date': new Set(preScanResult.leadCreatedYears as number[]),
      'lead|last_interaction': new Set(preScanResult.leadInteractionYears as number[]),
    };

    // =========================================================================
    // Step 5: Fetch deal cells (created_date) — per pipeline, chunked
    // =========================================================================
    for (const pipeline of config.pipelines) {
      // Clear stale cells for this pipeline+scope before chunked inserts
      await step.run(`clear-deal-created-date-${pipeline.id}`, async () => {
        const supabase = getTempCellStoreClient();
        const { error: deleteError } = await supabase
          .from('cohort_snapshot_cells_temp')
          .delete()
          .eq('workspace_id', workspaceId)
          .eq('job_id', job.id)
          .eq('entity_type', 'deal')
          .eq('x_axis', 'created_date')
          .eq('pipeline_id', pipeline.id);
        if (deleteError) throw deleteError;
        return { cleared: true };
      });

      // Compute chunks based on segment count and active period keys
      // Uses pinnedNow for deterministic period keys across retries
      const stageSegments = (config.dealStageSegments[pipeline.id] || []) as CrmSegment[];
      const valueTierSegments = getValueTierSegments(valuePercentiles);
      const totalSegments = stageSegments.length + valueTierSegments.length;
      const allPeriodKeys = buildMixedGranularityPeriodKeys(pinnedNow);
      const activePeriodKeys = filterActivePeriodKeys(
        allPeriodKeys,
        activeYearsMap['deal|created_date']
      );
      const chunks = chunkPeriodKeys(activePeriodKeys, totalSegments);
      log(
        `Deal created_date pipeline=${pipeline.id}: ${totalSegments} segments × ${activePeriodKeys.length} periods → ${chunks.length} chunks`
      );

      for (let ci = 0; ci < chunks.length; ci++) {
        await step.run(`fetch-deal-created-date-${pipeline.id}-chunk-${ci}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const chunkPeriods = chunks[ci];
          const cells: TimeBucketCell[] = [];

          const stageCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            'created_date',
            'stages',
            stageSegments,
            pipeline.id,
            chunkPeriods,
            activeYearsMap['deal|created_date'],
            null
          );
          cells.push(...stageCells);

          const valueCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            'created_date',
            'values',
            valueTierSegments,
            pipeline.id,
            chunkPeriods,
            activeYearsMap['deal|created_date'],
            valuePercentiles,
            undefined,
            snapshotOverrides
          );
          cells.push(...valueCells);

          await appendCells(workspaceId, job.id, cells);
          log(
            `Deal created_date pipeline=${pipeline.id} chunk ${ci + 1}/${chunks.length}: ${cells.length} cells`
          );
          return { persistedCells: cells.length };
        });
      }
    }

    // =========================================================================
    // Step 6: Fetch deal cells (last_interaction) — per pipeline, chunked
    // =========================================================================
    for (const pipeline of config.pipelines) {
      await step.run(`clear-deal-last-interaction-${pipeline.id}`, async () => {
        const supabase = getTempCellStoreClient();
        const { error: deleteError } = await supabase
          .from('cohort_snapshot_cells_temp')
          .delete()
          .eq('workspace_id', workspaceId)
          .eq('job_id', job.id)
          .eq('entity_type', 'deal')
          .eq('x_axis', 'last_interaction')
          .eq('pipeline_id', pipeline.id);
        if (deleteError) throw deleteError;
        return { cleared: true };
      });

      const stageSegments = (config.dealStageSegments[pipeline.id] || []) as CrmSegment[];
      const valueTierSegments = getValueTierSegments(valuePercentiles);
      const totalSegments = stageSegments.length + valueTierSegments.length;
      const allPeriodKeys = buildMixedGranularityPeriodKeys(pinnedNow);
      const activePeriodKeys = filterActivePeriodKeys(
        allPeriodKeys,
        activeYearsMap['deal|last_interaction']
      );
      const chunks = chunkPeriodKeys(activePeriodKeys, totalSegments);
      log(
        `Deal last_interaction pipeline=${pipeline.id}: ${totalSegments} segments × ${activePeriodKeys.length} periods → ${chunks.length} chunks`
      );

      for (let ci = 0; ci < chunks.length; ci++) {
        await step.run(`fetch-deal-last-interaction-${pipeline.id}-chunk-${ci}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const chunkPeriods = chunks[ci];
          const cells: TimeBucketCell[] = [];

          const stageCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            'last_interaction',
            'stages',
            stageSegments,
            pipeline.id,
            chunkPeriods,
            activeYearsMap['deal|last_interaction'],
            null
          );
          cells.push(...stageCells);

          const valueCells = await fetchCellsForDimension(
            hubspot,
            'deal',
            'last_interaction',
            'values',
            valueTierSegments,
            pipeline.id,
            chunkPeriods,
            activeYearsMap['deal|last_interaction'],
            valuePercentiles,
            undefined,
            snapshotOverrides
          );
          cells.push(...valueCells);

          await appendCells(workspaceId, job.id, cells);
          log(
            `Deal last_interaction pipeline=${pipeline.id} chunk ${ci + 1}/${chunks.length}: ${cells.length} cells`
          );
          return { persistedCells: cells.length };
        });
      }
    }

    // =========================================================================
    // Step 7: Fetch lead cells (created_date) — chunked
    // =========================================================================
    {
      await step.run('clear-lead-created-date', async () => {
        const supabase = getTempCellStoreClient();
        const { error: deleteError } = await supabase
          .from('cohort_snapshot_cells_temp')
          .delete()
          .eq('workspace_id', workspaceId)
          .eq('job_id', job.id)
          .eq('entity_type', 'lead')
          .eq('x_axis', 'created_date');
        if (deleteError) throw deleteError;
        return { cleared: true };
      });

      const leadStages = config.leadStatusSegments as CrmSegment[];
      const empSegments = config.employeeCountSegments as CrmSegment[];
      const totalSegments = leadStages.length + empSegments.length;
      const allPeriodKeys = buildMixedGranularityPeriodKeys(pinnedNow);
      const activePeriodKeys = filterActivePeriodKeys(
        allPeriodKeys,
        activeYearsMap['lead|created_date']
      );
      const chunks = chunkPeriodKeys(activePeriodKeys, totalSegments);
      log(
        `Lead created_date: ${totalSegments} segments × ${activePeriodKeys.length} periods → ${chunks.length} chunks`
      );

      for (let ci = 0; ci < chunks.length; ci++) {
        await step.run(`fetch-lead-created-date-chunk-${ci}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const chunkPeriods = chunks[ci];
          const allCells: TimeBucketCell[] = [];

          const stageCells = await fetchCellsForDimension(
            hubspot,
            'lead',
            'created_date',
            'stages',
            leadStages,
            null,
            chunkPeriods,
            activeYearsMap['lead|created_date'],
            null
          );
          allCells.push(...stageCells);

          const empCells = await fetchCellsForDimension(
            hubspot,
            'lead',
            'created_date',
            'employee_count',
            empSegments,
            null,
            chunkPeriods,
            activeYearsMap['lead|created_date'],
            null
          );
          allCells.push(...empCells);

          await appendCells(workspaceId, job.id, allCells);
          log(`Lead created_date chunk ${ci + 1}/${chunks.length}: ${allCells.length} cells`);
          return { persistedCells: allCells.length };
        });
      }
    }

    // =========================================================================
    // Step 8: Fetch lead cells (last_interaction) — chunked
    // =========================================================================
    {
      await step.run('clear-lead-last-interaction', async () => {
        const supabase = getTempCellStoreClient();
        const { error: deleteError } = await supabase
          .from('cohort_snapshot_cells_temp')
          .delete()
          .eq('workspace_id', workspaceId)
          .eq('job_id', job.id)
          .eq('entity_type', 'lead')
          .eq('x_axis', 'last_interaction');
        if (deleteError) throw deleteError;
        return { cleared: true };
      });

      const leadStages = config.leadStatusSegments as CrmSegment[];
      const empSegments = config.employeeCountSegments as CrmSegment[];
      const totalSegments = leadStages.length + empSegments.length;
      const allPeriodKeys = buildMixedGranularityPeriodKeys(pinnedNow);
      const activePeriodKeys = filterActivePeriodKeys(
        allPeriodKeys,
        activeYearsMap['lead|last_interaction']
      );
      const chunks = chunkPeriodKeys(activePeriodKeys, totalSegments);
      log(
        `Lead last_interaction: ${totalSegments} segments × ${activePeriodKeys.length} periods → ${chunks.length} chunks`
      );

      for (let ci = 0; ci < chunks.length; ci++) {
        await step.run(`fetch-lead-last-interaction-chunk-${ci}`, async () => {
          const hubspot = await getHubSpotCompatClient(workspaceId);
          const chunkPeriods = chunks[ci];
          const allCells: TimeBucketCell[] = [];

          const stageCells = await fetchCellsForDimension(
            hubspot,
            'lead',
            'last_interaction',
            'stages',
            leadStages,
            null,
            chunkPeriods,
            activeYearsMap['lead|last_interaction'],
            null
          );
          allCells.push(...stageCells);

          const empCells = await fetchCellsForDimension(
            hubspot,
            'lead',
            'last_interaction',
            'employee_count',
            empSegments,
            null,
            chunkPeriods,
            activeYearsMap['lead|last_interaction'],
            null
          );
          allCells.push(...empCells);

          await appendCells(workspaceId, job.id, allCells);
          log(`Lead last_interaction chunk ${ci + 1}/${chunks.length}: ${allCells.length} cells`);
          return { persistedCells: allCells.length };
        });
      }
    }

    // =========================================================================
    // Step 9: Aggregate cells into snapshots from persisted temp cells
    // =========================================================================
    const materializeResult = await step.run('materialize-snapshots', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);
      const allCells = await loadPersistedCellsForJob(workspaceId, job.id);
      log(`Loaded ${allCells.length} persisted cells for materialization`);

      const snapshotDate = new Date().toISOString().split('T')[0];
      const pipelineIds = config.pipelines.map((p) => p.id);

      // 1. Materialize new snapshots FIRST (with new snapshot_date).
      //    The unique index includes snapshot_date, so new rows won't conflict with old ones.
      //    If this fails, old snapshots remain visible — no data loss.
      const result = await materializeSnapshots(
        supabase,
        workspaceId,
        allCells,
        pipelineIds,
        {
          dealStageSegments: config.dealStageSegments as Record<string, CrmSegment[]>,
          leadStatusSegments: config.leadStatusSegments as CrmSegment[],
          employeeCountSegments: config.employeeCountSegments as CrmSegment[],
        },
        valuePercentiles,
        snapshotDate
      );

      log(`Materialized ${result.snapshotsCreated} snapshots (${result.errors} errors)`);

      const supersedePayload = { is_superseded: true } as unknown as CohortSnapshotUpdatePayload;

      // 2. Only supersede old snapshots when materialization is fully successful.
      //    If any materialization error occurred, keep old active snapshots and supersede
      //    the newly inserted partial set for this snapshot_date.
      if (result.errors > 0) {
        const { data: partialRowsSuperseded, error: partialSupersedeError } = await supabase
          .from('cohort_snapshots')
          .update(supersedePayload)
          .eq('workspace_id', workspaceId)
          .eq('snapshot_date', snapshotDate)
          .filter('is_superseded', 'eq', 'false')
          .select('id');
        if (partialSupersedeError) {
          throw partialSupersedeError;
        }
        log(
          `Materialization partial failure; kept old active snapshots and superseded ` +
            `${partialRowsSuperseded?.length || 0} partial new snapshots`
        );
      } else {
        const { data: superseded, error: supersedeError } = await supabase
          .from('cohort_snapshots')
          .update(supersedePayload)
          .eq('workspace_id', workspaceId)
          .filter('is_superseded', 'eq', 'false')
          .neq('snapshot_date', snapshotDate)
          .select('id');
        if (supersedeError) {
          throw supersedeError;
        }
        log(`Superseded ${superseded?.length || 0} old snapshots`);
      }

      // Update job progress
      await supabase
        .from('cohort_snapshot_jobs')
        .update({
          completed_permutations: Math.floor(job.total_permutations * 0.9),
        })
        .eq('id', job.id);

      return {
        ...result,
        partialFailure: result.errors > 0,
      };
    });

    const matResult = materializeResult as {
      snapshotsCreated: number;
      errors: number;
      partialFailure: boolean;
    };

    // =========================================================================
    // Step 10: Cleanup temp cells
    // =========================================================================
    await step.run('cleanup-temp-cells', async () => {
      const deleted = await cleanupPersistedCellsForJob(workspaceId, job.id);
      log(`Cleaned up ${deleted} persisted temp cells`);
      return { deleted };
    });

    // =========================================================================
    // Step 11: Generate AI recommendations
    // =========================================================================
    await step.run('generate-recommendations', async () => {
      if (matResult.partialFailure) {
        log('Skipping recommendation refresh because snapshot materialization was partial');
        return;
      }

      const supabase = await createWorkspaceScopedClient(workspaceId);
      const { data: workspace } = await supabase
        .from('workspaces')
        .select('currency')
        .eq('id', workspaceId)
        .single();
      const workspaceCurrency = workspace?.currency || 'INR';

      // Get snapshot counts for recommendation calculation
      // Use last-interaction monthly stages view as the base for recommendations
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
        .filter('is_superseded', 'eq', 'false');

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
        .filter('is_superseded', 'eq', 'false');

      // Generate Phoenix recommendations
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
        log(`Generated ${phoenixQueue.length} Phoenix recommendations`);
      }

      // Generate Ember recommendations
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
        log(`Generated ${emberQueue.length} Ember recommendations`);
      }
    });

    // =========================================================================
    // Step 12: Mark job complete
    // =========================================================================
    await step.run('complete-job', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      await supabase
        .from('cohort_snapshot_jobs')
        .update({
          status: matResult.partialFailure ? 'failed' : 'completed',
          completed_permutations: job.total_permutations,
          completed_at: new Date().toISOString(),
          last_error: matResult.partialFailure
            ? `Partial snapshot generation failed: ${matResult.errors} materialization errors`
            : null,
        })
        .eq('id', job.id);

      log(
        `Snapshot generation ${matResult.partialFailure ? 'partially failed' : 'completed'}: ` +
          `${matResult.snapshotsCreated} snapshots (${matResult.errors} errors)`
      );
    });

    return {
      status: matResult.partialFailure ? 'partial_failure' : 'completed',
      workspaceId,
      jobId: job.id,
      snapshotsCreated: matResult.snapshotsCreated,
      snapshotErrors: matResult.errors,
      totalPermutations: job.total_permutations,
    };
  }
);
