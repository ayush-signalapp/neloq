/* eslint-disable no-console */
/**
 * Cohort Snapshot - HubSpot Cell Fetcher
 *
 * Fetches time bucket cells from HubSpot API for snapshot generation.
 * Each cell query returns an exact `total` count + up to 10 preview records.
 *
 * Features:
 * - Closed-period adaptive mixed-granularity fetching (monthly + selective quarter/year)
 * - Pre-scan pruning to skip empty segments/years
 * - Percentile bootstrap from HubSpot for value-tier segmentation
 * - Per-pipeline fetching (pipeline='all' is aggregated, not fetched)
 */

import { HubSpotRateLimitError } from '../hubspot/api.js';
import type { HubSpotCompatClient } from '../crm/hubspot/compat-client.js';
import type {
  EntityType,
  XAxisType,
  YAxisType,
  CrmSegment,
  ValuePercentiles,
  TimeBucketCell,
  CellGranularity,
  CanonicalPeriodKey,
  TotalValueMode,
  PercentileMetadata,
  PreviewRecord,
  HubSpotSnapshotDealRecord,
  HubSpotSnapshotLeadRecord,
} from './types.js';
import {
  X_AXIS_TO_HUBSPOT_PROPERTY,
  SNAPSHOT_DEAL_PROPERTIES,
  SNAPSHOT_LEAD_PROPERTIES,
  getSegmentHubSpotProperty,
  canonicalKeyToDateBounds,
  generateMixedGranularityKeys,
  OTHER_SEGMENT_ID,
} from './types.js';
import { sleep } from './rate-limiter.js';

// =============================================================================
// CONSTANTS
// =============================================================================

/** Max records per HubSpot cell query — we only need previews */
const CELL_QUERY_LIMIT = 10;

/** Max pages for percentile bootstrap */
const PERCENTILE_MAX_PAGES = 200;

/** Soft rate limit: pause briefly every N calls to stay under HubSpot limit.
 *  Conservative to leave headroom for concurrent serverless processes. */
const PACING_INTERVAL = 40;
const PACING_DELAY_MS = 2000;

type HubSpotFilterOperator = 'EQ' | 'NOT_HAS_PROPERTY' | 'GTE' | 'LTE' | 'LT' | 'GT';

interface HubSpotFilter {
  propertyName: string;
  operator: HubSpotFilterOperator;
  value: string;
}

interface HubSpotFilterGroup {
  filters: HubSpotFilter[];
}

// =============================================================================
// PERCENTILE BOOTSTRAP FROM HUBSPOT
// =============================================================================

/**
 * Bootstrap value percentiles from HubSpot by fetching deal amounts.
 * Uses bounded pagination (max 200 pages = 20k deals) and computes p25/p50/p75.
 *
 * @param hubspot - HubSpot API client
 * @returns PercentileMetadata with percentiles and provenance info
 */
export async function bootstrapPercentilesFromHubSpot(
  hubspot: HubSpotCompatClient,
  dealValueProperty?: string
): Promise<PercentileMetadata> {
  const log = (msg: string) => console.log(`[HubSpotFetcher:percentiles] ${msg}`);
  const valueProp = dealValueProperty || 'amount';

  const amounts: number[] = [];
  let cursor: string | undefined;
  let pageCount = 0;

  log(`Starting percentile bootstrap from HubSpot (valueProp=${valueProp})...`);

  // Fetch value-only pages with a simple filter: value > 0
  const filters = [
    {
      filters: [
        {
          propertyName: valueProp,
          operator: 'GT',
          value: '0',
        },
      ],
    },
  ];

  while (pageCount < PERCENTILE_MAX_PAGES) {
    const response = await hubspot.searchDealsWithProperties(filters, [valueProp], 100, cursor);

    if (!response.results || response.results.length === 0) break;

    for (const deal of response.results) {
      const amount = parseFloat(deal.properties?.[valueProp] || '0');
      if (amount > 0) amounts.push(amount);
    }

    cursor = response.paging?.next?.after;
    if (!cursor) break;
    pageCount++;

    // Pacing
    if (pageCount % PACING_INTERVAL === 0) {
      await sleep(PACING_DELAY_MS);
    }
  }

  log(`Fetched ${amounts.length} deal amounts across ${pageCount + 1} pages`);

  if (amounts.length === 0) {
    log('No deals with amounts found, using defaults');
    return {
      p25: 500000,
      p50: 2000000,
      p75: 5000000,
      sampleSize: 0,
      coverageMode: 'full',
      computedAt: new Date().toISOString(),
    };
  }

  // Sort and calculate percentiles
  amounts.sort((a, b) => a - b);
  const p25 = getPercentileValue(amounts, 0.25);
  const p50 = getPercentileValue(amounts, 0.5);
  const p75 = getPercentileValue(amounts, 0.75);

  const isFull = !cursor; // No more pages means we got all deals

  log(
    `Percentiles: p25=${p25}, p50=${p50}, p75=${p75} (${isFull ? 'full' : 'sampled'}, n=${amounts.length})`
  );

  return {
    p25,
    p50,
    p75,
    sampleSize: amounts.length,
    coverageMode: isFull ? 'full' : 'sampled',
    computedAt: new Date().toISOString(),
  };
}

/**
 * Calculate a specific percentile from a sorted array using linear interpolation
 */
function getPercentileValue(sortedArray: number[], percentile: number): number {
  if (sortedArray.length === 0) return 0;
  if (sortedArray.length === 1) return sortedArray[0];

  const index = percentile * (sortedArray.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  if (lower === upper) return sortedArray[lower];
  return sortedArray[lower] * (1 - weight) + sortedArray[upper] * weight;
}

// =============================================================================
// PRE-SCAN (EMPTY SEGMENT/YEAR PRUNING)
// =============================================================================

/**
 * Pre-scan to determine which years have data for an entity type + x_axis.
 * Returns a set of years that have at least one record.
 * This lets us skip all cells for empty years (potentially 50%+ reduction).
 *
 * @param hubspot - HubSpot API client
 * @param entityType - 'deal' or 'lead'
 * @param xAxis - 'created_date' or 'last_interaction'
 * @param yearRange - Array of years to check [oldest, ..., newest]
 * @returns Set of years with data
 */
export async function preScanActiveYears(
  hubspot: HubSpotCompatClient,
  entityType: EntityType,
  xAxis: XAxisType,
  yearRange: number[]
): Promise<Set<number>> {
  const log = (msg: string) => console.log(`[HubSpotFetcher:prescan] ${msg}`);
  const dateProperty = X_AXIS_TO_HUBSPOT_PROPERTY[xAxis];
  const activeYears = new Set<number>();

  for (const year of yearRange) {
    const startMs = new Date(Date.UTC(year, 0, 1)).getTime();
    const endMs = new Date(Date.UTC(year + 1, 0, 1)).getTime() - 1;

    const filters = [
      {
        filters: [
          { propertyName: dateProperty, operator: 'GTE', value: startMs.toString() },
          { propertyName: dateProperty, operator: 'LTE', value: endMs.toString() },
        ],
      },
    ];

    try {
      const response =
        entityType === 'deal'
          ? await hubspot.searchDealsWithProperties(filters, [], 0)
          : await hubspot.searchContactsWithProperties(filters, [], 0);

      if (response.total > 0) {
        activeYears.add(year);
      }
    } catch (error) {
      // On error, assume the year has data (don't skip)
      log(`Pre-scan error for ${entityType}/${xAxis}/${year}, assuming active: ${error}`);
      activeYears.add(year);
    }
  }

  log(`Active years for ${entityType}/${xAxis}: [${Array.from(activeYears).sort().join(', ')}]`);
  return activeYears;
}

/**
 * Pre-scan to check which segments have data for an entity type.
 * Returns the segment IDs that actually have records.
 *
 * @param hubspot - HubSpot API client
 * @param entityType - 'deal' or 'lead'
 * @param yAxis - 'stages', 'values', or 'employee_count'
 * @param segments - Segments to check
 * @param pipelineId - Pipeline filter (deals only)
 * @returns Set of segment IDs with data
 */
export async function preScanActiveSegments(
  hubspot: HubSpotCompatClient,
  entityType: EntityType,
  yAxis: YAxisType,
  segments: CrmSegment[],
  pipelineId?: string | null
): Promise<Set<string>> {
  const log = (msg: string) => console.log(`[HubSpotFetcher:prescan] ${msg}`);
  const activeSegments = new Set<string>();
  const segmentProperty = getSegmentHubSpotProperty(entityType, yAxis);

  // For value tiers, all segments are always active (we partition by amount)
  if (yAxis === 'values') {
    segments.forEach((s) => activeSegments.add(s.id));
    return activeSegments;
  }

  // For __other__ segment, always consider active
  for (const segment of segments) {
    if (segment.id === OTHER_SEGMENT_ID) {
      activeSegments.add(segment.id);
      continue;
    }

    if (!segmentProperty) {
      activeSegments.add(segment.id);
      continue;
    }

    const filters: HubSpotFilter[] = [
      { propertyName: segmentProperty, operator: 'EQ', value: segment.id },
    ];

    // Add pipeline filter for deals
    if (entityType === 'deal' && pipelineId && pipelineId !== 'all') {
      filters.push({ propertyName: 'pipeline', operator: 'EQ', value: pipelineId });
    }

    try {
      const response =
        entityType === 'deal'
          ? await hubspot.searchDealsWithProperties([{ filters }], [], 0)
          : await hubspot.searchContactsWithProperties([{ filters }], [], 0);

      if (response.total > 0) {
        activeSegments.add(segment.id);
      }
    } catch (error) {
      // On error, assume the segment has data (don't skip)
      log(`Pre-scan error for segment ${segment.id}, assuming active: ${error}`);
      activeSegments.add(segment.id);
    }
  }

  log(
    `Active segments for ${entityType}/${yAxis}/${pipelineId || 'all'}: [${Array.from(activeSegments).join(', ')}]`
  );
  return activeSegments;
}

// =============================================================================
// CELL FETCHING
// =============================================================================

/**
 * Fetch a single time bucket cell from HubSpot.
 * Returns exact `total` count + up to 10 preview records.
 *
 * @param hubspot - HubSpot API client
 * @param entityType - 'deal' or 'lead'
 * @param xAxis - 'created_date' or 'last_interaction'
 * @param yAxis - 'stages', 'values', or 'employee_count'
 * @param segment - Segment to filter by
 * @param periodKey - Canonical period key (e.g., '2026-02', '2025-Q4', '2024')
 * @param granularity - 'month', 'quarter', or 'year'
 * @param pipelineId - Pipeline ID (deals only, null for leads)
 * @param percentiles - Value percentiles (for value-tier segmentation)
 * @returns TimeBucketCell with count and preview data
 */
export async function fetchSingleCell(
  hubspot: HubSpotCompatClient,
  entityType: EntityType,
  xAxis: XAxisType,
  yAxis: YAxisType,
  segment: CrmSegment,
  periodKey: CanonicalPeriodKey,
  granularity: CellGranularity,
  pipelineId: string | null,
  percentiles: ValuePercentiles | null,
  overrides?: { dealValueProperty?: string }
): Promise<TimeBucketCell> {
  const dateProperty = X_AXIS_TO_HUBSPOT_PROPERTY[xAxis];
  const { startMs, endMs } = canonicalKeyToDateBounds(periodKey);
  const dealValueProp = overrides?.dealValueProperty || 'amount';

  // Build filters
  const dateFilters: HubSpotFilter[] = [
    { propertyName: dateProperty, operator: 'GTE', value: startMs.toString() },
    { propertyName: dateProperty, operator: 'LTE', value: endMs.toString() },
  ];

  // Pipeline filter (deals only)
  const pipelineFilter: HubSpotFilter[] =
    entityType === 'deal' && pipelineId && pipelineId !== 'all'
      ? [{ propertyName: 'pipeline', operator: 'EQ', value: pipelineId }]
      : [];

  // Build filterGroups — usually a single group, but __other__ value-tier needs OR logic
  let filterGroups: HubSpotFilterGroup[];

  if (yAxis === 'values' && percentiles && segment.id === OTHER_SEGMENT_ID) {
    // __other__ for values: value is NULL OR value <= 0
    // Requires two filterGroups (OR logic) to match getValueTierId() semantics
    filterGroups = [
      {
        filters: [
          ...dateFilters,
          ...pipelineFilter,
          { propertyName: dealValueProp, operator: 'NOT_HAS_PROPERTY', value: '' },
        ],
      },
      {
        filters: [
          ...dateFilters,
          ...pipelineFilter,
          { propertyName: dealValueProp, operator: 'LTE', value: '0' },
        ],
      },
    ];
  } else {
    const segmentFilters: HubSpotFilter[] = [];

    if (yAxis === 'values' && percentiles) {
      // For value tiers, filter by value range
      const amountRange = getAmountRangeForTier(segment.id, percentiles);
      if (amountRange) {
        if (amountRange.min !== undefined) {
          segmentFilters.push({
            propertyName: dealValueProp,
            operator: 'GTE',
            value: amountRange.min.toString(),
          });
        }
        if (amountRange.max !== undefined) {
          segmentFilters.push({
            propertyName: dealValueProp,
            operator: 'LT',
            value: amountRange.max.toString(),
          });
        }
      }
    } else if (segment.id === OTHER_SEGMENT_ID) {
      // __other__ segment: property has no value
      const segmentProperty = getSegmentHubSpotProperty(entityType, yAxis, overrides);
      if (segmentProperty) {
        segmentFilters.push({
          propertyName: segmentProperty,
          operator: 'NOT_HAS_PROPERTY',
          value: '',
        });
      }
    } else {
      const segmentProperty = getSegmentHubSpotProperty(entityType, yAxis, overrides);
      if (segmentProperty) {
        segmentFilters.push({ propertyName: segmentProperty, operator: 'EQ', value: segment.id });
      }
    }

    filterGroups = [{ filters: [...dateFilters, ...pipelineFilter, ...segmentFilters] }];
  }

  // Choose properties to request — include custom deal value property if not in base list
  const baseProperties =
    entityType === 'deal' ? SNAPSHOT_DEAL_PROPERTIES : SNAPSHOT_LEAD_PROPERTIES;
  const properties =
    overrides?.dealValueProperty && !baseProperties.includes(overrides.dealValueProperty)
      ? [...baseProperties, overrides.dealValueProperty]
      : baseProperties;

  // Execute query
  const response =
    entityType === 'deal'
      ? await hubspot.searchDealsWithProperties(filterGroups, properties, CELL_QUERY_LIMIT)
      : await hubspot.searchContactsWithProperties(filterGroups, properties, CELL_QUERY_LIMIT);

  // Transform results to preview records (use xAxis-appropriate date)
  const previewRecords: PreviewRecord[] =
    entityType === 'deal'
      ? transformDealPreviews((response.results || []) as HubSpotSnapshotDealRecord[], xAxis)
      : transformLeadPreviews((response.results || []) as HubSpotSnapshotLeadRecord[], xAxis);

  // Calculate total value from preview records
  const totalValue = previewRecords.reduce((sum, r) => sum + (r.value || 0), 0);
  const totalValueMode: TotalValueMode = response.total <= CELL_QUERY_LIMIT ? 'exact' : 'estimated';

  // Parse period key for structured fields
  const parsed = parsePeriodKeyForCell(periodKey, granularity);

  return {
    entityType,
    xAxis,
    yAxis,
    pipelineId,
    segmentId: segment.id,
    segmentLabel: segment.label,
    granularity,
    periodKey,
    year: parsed.year,
    month: parsed.month,
    quarter: parsed.quarter,
    total: response.total,
    totalValue,
    totalValueMode,
    previewRecords,
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Fetch all cells for a given entity type, x_axis, y_axis, and pipeline combination
 * across all mixed-granularity time buckets.
 *
 * @param hubspot - HubSpot API client
 * @param entityType - 'deal' or 'lead'
 * @param xAxis - 'created_date' or 'last_interaction'
 * @param yAxis - 'stages', 'values', or 'employee_count'
 * @param segments - Active segments to fetch
 * @param pipelineId - Pipeline ID (deals only)
 * @param periodKeys - All period keys to fetch (from mixed granularity config)
 * @param activeYears - Set of years with data (from pre-scan)
 * @param percentiles - Value percentiles (for value-tier segmentation)
 * @param onProgress - Optional progress callback
 * @returns Array of TimeBucketCells
 */
export async function fetchCellsForDimension(
  hubspot: HubSpotCompatClient,
  entityType: EntityType,
  xAxis: XAxisType,
  yAxis: YAxisType,
  segments: CrmSegment[],
  pipelineId: string | null,
  periodKeys: Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }>,
  activeYears: Set<number>,
  percentiles: ValuePercentiles | null,
  onProgress?: (completed: number, total: number) => void,
  overrides?: { dealValueProperty?: string }
): Promise<TimeBucketCell[]> {
  const log = (msg: string) => console.log(`[HubSpotFetcher] ${msg}`);
  const cells: TimeBucketCell[] = [];
  let apiCallCount = 0;
  let errorCount = 0;

  // Filter period keys by active years
  const activePeriodKeys = periodKeys.filter((pk) => {
    const parsed = parsePeriodKeyForCell(pk.key, pk.granularity);
    return activeYears.has(parsed.year);
  });

  const totalCells = activePeriodKeys.length * segments.length;
  log(
    `Fetching ${totalCells} cells for ${entityType}/${xAxis}/${yAxis}/${pipelineId || 'all'} (${activePeriodKeys.length} periods × ${segments.length} segments)`
  );

  for (const periodEntry of activePeriodKeys) {
    for (const segment of segments) {
      try {
        const cell = await fetchSingleCell(
          hubspot,
          entityType,
          xAxis,
          yAxis,
          segment,
          periodEntry.key,
          periodEntry.granularity,
          pipelineId,
          percentiles,
          overrides
        );

        cells.push(cell);
        apiCallCount++;

        // Pacing: pause briefly every N calls
        if (apiCallCount % PACING_INTERVAL === 0) {
          log(`Pacing: ${apiCallCount} API calls made, pausing ${PACING_DELAY_MS}ms...`);
          await sleep(PACING_DELAY_MS);
        }

        if (onProgress) {
          onProgress(apiCallCount, totalCells);
        }
      } catch (error) {
        // Re-throw rate limit errors so Inngest can retry the entire step
        if (error instanceof HubSpotRateLimitError) {
          throw error;
        }
        // For other errors, log and push an empty cell so aggregation can still work
        errorCount++;
        log(
          `Error fetching cell ${entityType}/${xAxis}/${yAxis}/${segment.id}/${periodEntry.key}: ${error}`
        );
        const parsed = parsePeriodKeyForCell(periodEntry.key, periodEntry.granularity);
        cells.push({
          entityType,
          xAxis,
          yAxis,
          pipelineId,
          segmentId: segment.id,
          segmentLabel: segment.label,
          granularity: periodEntry.granularity,
          periodKey: periodEntry.key,
          year: parsed.year,
          month: parsed.month,
          quarter: parsed.quarter,
          total: 0,
          totalValue: 0,
          totalValueMode: 'exact',
          previewRecords: [],
          metadata: { error: String(error), isFetchError: true },
          fetchedAt: new Date().toISOString(),
        });
      }
    }
  }

  // Fail fast if too many cells errored — triggers Inngest retry rather than
  // silently producing a snapshot full of zeros during HubSpot outages
  const errorRate = totalCells > 0 ? errorCount / totalCells : 0;
  if (errorRate > 0.2) {
    throw new Error(
      `Too many fetch errors for ${entityType}/${xAxis}/${yAxis}/${pipelineId || 'all'}: ` +
        `${errorCount}/${totalCells} cells failed (${Math.round(errorRate * 100)}%). ` +
        `Failing step to trigger Inngest retry.`
    );
  }

  log(
    `Completed: ${cells.length} cells fetched with ${apiCallCount} API calls (${errorCount} errors)`
  );
  return cells;
}

// =============================================================================
// PREVIEW RECORD TRANSFORMERS
// =============================================================================

/**
 * Transform HubSpot deal results into preview records.
 * Uses the xAxis-appropriate date property for the preview date.
 */
function transformDealPreviews(
  results: HubSpotSnapshotDealRecord[],
  xAxis: XAxisType
): PreviewRecord[] {
  const dateProp = X_AXIS_TO_HUBSPOT_PROPERTY[xAxis];
  return results.map((deal: HubSpotSnapshotDealRecord) => ({
    id: deal.id,
    name: deal.properties?.dealname || 'Unnamed Deal',
    value: deal.properties?.amount ? parseFloat(deal.properties.amount) : undefined,
    date: deal.properties?.[dateProp] || deal.properties?.createdate || '',
    crmId: deal.id,
  }));
}

/**
 * Transform HubSpot contact results into preview records.
 * Uses the xAxis-appropriate date property for the preview date.
 */
function transformLeadPreviews(
  results: HubSpotSnapshotLeadRecord[],
  xAxis: XAxisType
): PreviewRecord[] {
  const dateProp = X_AXIS_TO_HUBSPOT_PROPERTY[xAxis];
  return results.map((contact: HubSpotSnapshotLeadRecord) => {
    const firstName = contact.properties?.firstname || '';
    const lastName = contact.properties?.lastname || '';
    const name = [firstName, lastName].filter(Boolean).join(' ') || 'Unnamed Lead';

    return {
      id: contact.id,
      name,
      company: contact.properties?.company || 'Unknown Company',
      date: contact.properties?.[dateProp] || contact.properties?.createdate || '',
      crmId: contact.id,
    };
  });
}

// =============================================================================
// HELPERS
// =============================================================================

/**
 * Get amount range for a value tier segment
 */
function getAmountRangeForTier(
  tierId: string,
  percentiles: ValuePercentiles
): { min?: number; max?: number } | null {
  switch (tierId) {
    case 'low_acv':
      // Use 0.01 to exclude amount=0 (aligns with getValueTierId which routes amount<=0 to __other__)
      return { min: 0.01, max: percentiles.p25 };
    case 'mid_acv':
      return { min: percentiles.p25, max: percentiles.p50 };
    case 'high_acv':
      return { min: percentiles.p50, max: percentiles.p75 };
    case 'very_high_acv':
      return { min: percentiles.p75 };
    case OTHER_SEGMENT_ID:
      return null; // Handled separately (NOT_HAS_PROPERTY)
    default:
      return null;
  }
}

/**
 * Parse period key + granularity into structured year/month/quarter
 */
function parsePeriodKeyForCell(
  key: CanonicalPeriodKey,
  granularity: CellGranularity
): { year: number; month?: number; quarter?: number } {
  switch (granularity) {
    case 'month': {
      const match = key.match(/^(\d{4})-(\d{2})$/);
      if (!match) throw new Error(`Invalid month key: ${key}`);
      return { year: parseInt(match[1], 10), month: parseInt(match[2], 10) - 1 }; // 0-indexed month
    }
    case 'quarter': {
      const match = key.match(/^(\d{4})-Q([1-4])$/);
      if (!match) throw new Error(`Invalid quarter key: ${key}`);
      return { year: parseInt(match[1], 10), quarter: parseInt(match[2], 10) };
    }
    case 'year': {
      const match = key.match(/^(\d{4})$/);
      if (!match) throw new Error(`Invalid year key: ${key}`);
      return { year: parseInt(match[1], 10) };
    }
  }
}

/**
 * Build the list of all period keys + granularities for mixed-granularity fetching
 */
export function buildMixedGranularityPeriodKeys(
  now: Date = new Date()
): Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }> {
  const { monthKeys, quarterKeys, yearKeys } = generateMixedGranularityKeys(now);

  return [
    ...monthKeys.map((key) => ({ key, granularity: 'month' as CellGranularity })),
    ...quarterKeys.map((key) => ({ key, granularity: 'quarter' as CellGranularity })),
    ...yearKeys.map((key) => ({ key, granularity: 'year' as CellGranularity })),
  ];
}

/**
 * Extract all unique years from a set of period keys
 */
export function extractYearsFromPeriodKeys(
  periodKeys: Array<{ key: CanonicalPeriodKey; granularity: CellGranularity }>
): number[] {
  const years = new Set<number>();
  for (const pk of periodKeys) {
    const parsed = parsePeriodKeyForCell(pk.key, pk.granularity);
    years.add(parsed.year);
  }
  return Array.from(years).sort();
}
