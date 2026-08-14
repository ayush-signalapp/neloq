/**
 * Cohort Snapshot - Single Snapshot Generator
 *
 * Generates a single snapshot for one permutation of
 * entity_type, y_axis, x_axis, group_by, date_range, and pipeline_id.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../types/database.js';
import type {
  PermutationKey,
  CohortCount,
  PreviewRecord,
  PreviewRecordsMap,
  CrmSegment,
  ValuePercentiles,
  EntityType,
  YAxisType,
  GroupByType,
  DateRangeType,
} from './types.js';
import { getSegmentsForConfig, mapValueToSegment, buildSegmentLabelMap } from './segments.js';
import { getValueTier } from './value-tiers.js';
import { OTHER_SEGMENT_ID } from './types.js';

// =============================================================================
// PERIOD GENERATION
// =============================================================================

/**
 * Generate period labels based on group_by and date_range
 * @deprecated Use canonical period utilities from types.ts for new code
 */
export function generatePeriods(groupBy: GroupByType, dateRange: DateRangeType): string[] {
  const count = parseInt(dateRange);
  const periods: string[] = [];
  const now = new Date();

  if (groupBy === 'months') {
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
    const currentMonth = now.getMonth();

    for (let i = count - 1; i >= 0; i--) {
      const monthIndex = (currentMonth - i + 12) % 12;
      periods.push(monthNames[monthIndex]);
    }
  } else if (groupBy === 'quarters') {
    const currentYear = now.getFullYear();
    const currentQuarter = Math.floor(now.getMonth() / 3) + 1;

    for (let i = count - 1; i >= 0; i--) {
      const quarterOffset = currentQuarter - i - 1;
      const yearOffset = Math.floor(quarterOffset / 4);
      const quarter = (((quarterOffset % 4) + 4) % 4) + 1;
      periods.push(`Q${quarter} ${currentYear + yearOffset}`);
    }
  } else {
    // years
    const currentYear = now.getFullYear();
    for (let i = count - 1; i >= 0; i--) {
      periods.push(`${currentYear - i}`);
    }
  }

  return periods;
}

/**
 * Get the date range for filtering based on group_by and date_range
 * @deprecated Use canonicalKeyToDateBounds from types.ts for new code
 */
export function getDateBounds(
  groupBy: GroupByType,
  dateRange: DateRangeType
): { startDate: Date; endDate: Date } {
  const count = parseInt(dateRange);
  const now = new Date();
  const endDate = new Date(now);

  let startDate: Date;

  if (groupBy === 'months') {
    startDate = new Date(now);
    startDate.setMonth(startDate.getMonth() - count);
  } else if (groupBy === 'quarters') {
    startDate = new Date(now);
    startDate.setMonth(startDate.getMonth() - count * 3);
  } else {
    // years
    startDate = new Date(now);
    startDate.setFullYear(startDate.getFullYear() - count);
  }

  return { startDate, endDate };
}

/**
 * Assign a date to a period bucket
 * @deprecated Use canonical period utilities from types.ts for new code
 */
export function dateToPeriod(date: Date, groupBy: GroupByType, periods: string[]): string {
  if (groupBy === 'months') {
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
    const monthName = monthNames[date.getMonth()];
    // Find matching period (month name)
    return periods.find((p) => p === monthName) || periods[periods.length - 1];
  } else if (groupBy === 'quarters') {
    const quarter = Math.floor(date.getMonth() / 3) + 1;
    const year = date.getFullYear();
    const periodLabel = `Q${quarter} ${year}`;
    return periods.find((p) => p === periodLabel) || periods[periods.length - 1];
  } else {
    // years
    const year = date.getFullYear().toString();
    return periods.find((p) => p === year) || periods[periods.length - 1];
  }
}

// =============================================================================
// DEAL SNAPSHOT GENERATION
// =============================================================================

/**
 * Generate snapshot for deals
 */
async function generateDealSnapshot(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  permutation: PermutationKey,
  segments: CrmSegment[],
  percentiles: ValuePercentiles | null
): Promise<{ counts: CohortCount[]; previews: PreviewRecordsMap }> {
  const { yAxis, xAxis, groupBy, dateRange, pipelineId } = permutation;
  const periods = generatePeriods(groupBy, dateRange);
  const { startDate, endDate } = getDateBounds(groupBy, dateRange);
  const segmentLabelMap = buildSegmentLabelMap(segments);

  // Determine which date field to use - use correct column name from database schema
  const dateField = xAxis === 'created_date' ? 'created_at' : 'last_activity_at';

  // Build query - only fetch fields we actually use
  let query = supabase
    .from('deals')
    .select('id, deal_name, amount, stage, pipeline, created_at, last_activity_at')
    .eq('workspace_id', workspaceId)
    .gte(dateField, startDate.toISOString())
    .lte(dateField, endDate.toISOString());

  // Filter by pipeline if specified
  if (pipelineId && pipelineId !== 'all') {
    query = query.eq('pipeline', pipelineId);
  }

  const { data: deals, error } = await query;

  if (error) {
    console.error(`[GenerateSingle] Error fetching deals:`, error);
    throw error;
  }

  // Initialize counts and previews
  const countsMap = new Map<string, CohortCount>();
  const previewsMap: PreviewRecordsMap = {};

  // Process each deal
  for (const deal of deals || []) {
    // Determine segment
    let segmentId: string;
    if (yAxis === 'values') {
      segmentId = percentiles ? getValueTier(deal.amount, percentiles) : OTHER_SEGMENT_ID;
    } else {
      const segment = mapValueToSegment(deal.stage, segments, yAxis, percentiles || undefined);
      segmentId = segment.id;
    }

    // Determine period
    const dateValue = xAxis === 'created_date' ? deal.created_at : deal.last_activity_at;
    if (!dateValue) continue;

    const period = dateToPeriod(new Date(dateValue), groupBy, periods);
    const cohortKey = `${segmentId}|${period}`;

    // Update counts
    const existing = countsMap.get(cohortKey);
    if (existing) {
      existing.count += 1;
      existing.totalValue += deal.amount || 0;
    } else {
      countsMap.set(cohortKey, {
        period,
        segment: segmentId,
        segmentLabel: segmentLabelMap.get(segmentId) || segmentId,
        count: 1,
        totalValue: deal.amount || 0,
      });
    }

    // Add to preview (max 10 per cohort)
    if (!previewsMap[cohortKey]) {
      previewsMap[cohortKey] = [];
    }
    if (previewsMap[cohortKey].length < 10) {
      previewsMap[cohortKey].push({
        id: deal.id,
        name: deal.deal_name || 'Unnamed Deal',
        value: deal.amount || undefined,
        date: dateValue,
        crmId: deal.id,
      });
    }
  }

  return {
    counts: Array.from(countsMap.values()),
    previews: previewsMap,
  };
}

// =============================================================================
// LEAD SNAPSHOT GENERATION
// =============================================================================

/**
 * Generate snapshot for leads
 */
async function generateLeadSnapshot(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  permutation: PermutationKey,
  segments: CrmSegment[]
): Promise<{ counts: CohortCount[]; previews: PreviewRecordsMap }> {
  const { yAxis, xAxis, groupBy, dateRange } = permutation;
  const periods = generatePeriods(groupBy, dateRange);
  const { startDate, endDate } = getDateBounds(groupBy, dateRange);
  const segmentLabelMap = buildSegmentLabelMap(segments);

  // Determine which date field to use - use correct column names from database schema
  const dateField = xAxis === 'created_date' ? 'created_at' : 'last_activity_at';

  // Determine which segment field to use - use correct column names from database schema
  const segmentField = yAxis === 'employee_count' ? 'employee_count' : 'status';

  // Build query - only fetch fields we actually use
  const query = supabase
    .from('leads')
    .select(`id, full_name, ${segmentField}, created_at, last_activity_at, company_name`)
    .eq('workspace_id', workspaceId)
    .gte(dateField, startDate.toISOString())
    .lte(dateField, endDate.toISOString());

  const { data: leads, error } = await query;

  if (error) {
    console.error(`[GenerateSingle] Error fetching leads:`, error);
    throw error;
  }

  // Initialize counts and previews
  const countsMap = new Map<string, CohortCount>();
  const previewsMap: PreviewRecordsMap = {};

  // Process each lead
  for (const lead of leads || []) {
    // Determine segment
    const segmentValue = (lead as Record<string, unknown>)[segmentField] as string | null;
    const segment = mapValueToSegment(segmentValue, segments, yAxis);
    const segmentId = segment.id;

    // Determine period - use correct column name (created_at instead of createdate)
    const dateValue = xAxis === 'created_date' ? lead.created_at : lead.last_activity_at;
    if (!dateValue) continue;

    const period = dateToPeriod(new Date(dateValue), groupBy, periods);
    const cohortKey = `${segmentId}|${period}`;

    // Update counts
    const existing = countsMap.get(cohortKey);
    if (existing) {
      existing.count += 1;
    } else {
      countsMap.set(cohortKey, {
        period,
        segment: segmentId,
        segmentLabel: segmentLabelMap.get(segmentId) || segmentId,
        count: 1,
        totalValue: 0, // Leads don't have value
      });
    }

    // Add to preview (max 10 per cohort)
    if (!previewsMap[cohortKey]) {
      previewsMap[cohortKey] = [];
    }
    if (previewsMap[cohortKey].length < 10) {
      previewsMap[cohortKey].push({
        id: lead.id,
        name: lead.full_name || 'Unnamed Lead',
        company: lead.company_name || 'Unknown Company',
        date: dateValue,
        crmId: lead.id,
      });
    }
  }

  return {
    counts: Array.from(countsMap.values()),
    previews: previewsMap,
  };
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

/**
 * Generate a single cohort snapshot for the given permutation
 */
export async function generateSingleSnapshot(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  permutation: PermutationKey,
  segments: CrmSegment[],
  percentiles: ValuePercentiles | null
): Promise<void> {
  const { entityType, yAxis, xAxis, groupBy, dateRange, pipelineId } = permutation;

  console.log(
    `[GenerateSingle] Generating snapshot for ${entityType} | ${yAxis} | ${xAxis} | ${groupBy} | ${dateRange} | ${pipelineId || 'all'}`
  );

  // Generate counts and previews
  const { counts, previews } =
    entityType === 'deal'
      ? await generateDealSnapshot(supabase, workspaceId, permutation, segments, percentiles)
      : await generateLeadSnapshot(supabase, workspaceId, permutation, segments);

  // Build segment metadata
  const segmentMetadata = { segments };

  // Upsert snapshot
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
      snapshot_date: new Date().toISOString().split('T')[0],
    },
    {
      onConflict:
        'workspace_id,entity_type,y_axis,x_axis,group_by,date_range,pipeline_id,snapshot_date',
    }
  );

  if (error) {
    console.error(`[GenerateSingle] Error upserting snapshot:`, error);

    // Update snapshot with error status
    await supabase.from('cohort_snapshots').upsert(
      {
        workspace_id: workspaceId,
        entity_type: entityType,
        y_axis: yAxis,
        x_axis: xAxis,
        group_by: groupBy,
        date_range: dateRange,
        pipeline_id: pipelineId,
        counts: [] as unknown as Json,
        preview_records: {} as unknown as Json,
        segment_metadata: { segments: [] } as unknown as Json,
        value_percentiles: null,
        generation_status: 'failed',
        generation_error: error.message,
        snapshot_date: new Date().toISOString().split('T')[0],
      },
      {
        onConflict:
          'workspace_id,entity_type,y_axis,x_axis,group_by,date_range,pipeline_id,snapshot_date',
      }
    );

    throw error;
  }

  console.log(`[GenerateSingle] Snapshot generated with ${counts.length} cohorts`);
}
