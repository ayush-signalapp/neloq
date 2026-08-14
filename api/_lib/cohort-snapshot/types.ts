/**
 * Cohort Snapshot Types
 *
 * TypeScript interfaces for the cohort snapshot system used in
 * the Trigger Phoenix/Ember Run wizard.
 */

// =============================================================================
// CONFIGURATION TYPES
// =============================================================================

export type EntityType = 'deal' | 'lead';

export type YAxisType = 'stages' | 'values' | 'employee_count';

export type XAxisType = 'created_date' | 'last_interaction';

export type GroupByType = 'months' | 'quarters' | 'years';

export type DateRangeType = '3' | '4' | '5' | '6' | '7' | '8' | '10' | '12';

export type AgentType = 'phoenix' | 'ember';

export type GenerationStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export type JobStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled';

export type JobTrigger =
  | 'initial_sync'
  | 'weekly_refresh'
  | 'monthly_refresh'
  | 'manual'
  | 'post_run'
  | 'retry';

// =============================================================================
// SEGMENT TYPES
// =============================================================================

/**
 * Represents a segment (CRM stage/status) with display properties
 */
export interface CrmSegment {
  id: string; // CRM value (e.g., 'closedlost', 'appointmentscheduled')
  label: string; // Display label (e.g., 'Closed Lost', 'Appointment Scheduled')
  color: string; // Hex color for chart rendering
  isClosed?: boolean; // For deal stages only - indicates closed stage
}

/**
 * Metadata about segments used in a snapshot
 */
export interface SegmentMetadata {
  segments: CrmSegment[];
}

// =============================================================================
// VALUE TIER TYPES
// =============================================================================

/**
 * Percentile thresholds for ACV tier calculation
 */
export interface ValuePercentiles {
  p25: number;
  p50: number;
  p75: number;
}

/**
 * Value tier segment IDs
 */
export type ValueTierId = 'low_acv' | 'mid_acv' | 'high_acv' | 'very_high_acv' | '__other__';

// =============================================================================
// SNAPSHOT DATA TYPES
// =============================================================================

/**
 * A single count entry in the snapshot
 */
export interface CohortCount {
  period: string; // e.g., "Q2 2024", "Jan", "2023"
  segment: string; // Segment ID (CRM stage/status value)
  segmentLabel: string; // Display label
  count: number; // Number of records
  totalValue: number; // Sum of deal amounts (deals only)
}

/**
 * Preview record for display in the wizard
 */
export interface PreviewRecord {
  id: string; // Internal database ID
  name: string; // Deal/Lead name
  company?: string; // Company name (leads only)
  value?: number; // Deal amount (deals only)
  date: string; // Created date or last activity date
  crmId: string; // External CRM ID (for reference)
}

/**
 * Preview records keyed by cohort
 */
export interface PreviewRecordsMap {
  [cohortKey: string]: PreviewRecord[]; // Key format: "segment|period"
}

// =============================================================================
// PERMUTATION TYPES
// =============================================================================

/**
 * Identifies a unique snapshot permutation
 */
export interface PermutationKey {
  entityType: EntityType;
  yAxis: YAxisType;
  xAxis: XAxisType;
  groupBy: GroupByType;
  dateRange: DateRangeType;
  pipelineId: string | null; // null for leads, 'all' or specific ID for deals
}

/**
 * Convert a PermutationKey to a string for tracking
 */
export function permutationToString(p: PermutationKey): string {
  return `${p.entityType}|${p.yAxis}|${p.xAxis}|${p.groupBy}|${p.dateRange}|${p.pipelineId || 'null'}`;
}

/**
 * Parse a permutation string back to a PermutationKey
 */
export function stringToPermutation(s: string): PermutationKey {
  const [entityType, yAxis, xAxis, groupBy, dateRange, pipelineId] = s.split('|');
  return {
    entityType: entityType as EntityType,
    yAxis: yAxis as YAxisType,
    xAxis: xAxis as XAxisType,
    groupBy: groupBy as GroupByType,
    dateRange: dateRange as DateRangeType,
    pipelineId: pipelineId === 'null' ? null : pipelineId,
  };
}

// =============================================================================
// RECOMMENDATION TYPES
// =============================================================================

/**
 * A cohort recommendation in the priority queue
 */
export interface CohortRecommendation {
  segment: string; // Segment ID
  segmentLabel: string; // Display label
  period: string; // Time period
  pipelineId?: string; // Pipeline ID (Phoenix only)
  pipelineLabel?: string; // Pipeline display label (Phoenix only)
  count: number; // Number of records
  totalValue: number; // Total deal value (Phoenix only)
  score: number; // Recommendation score (higher = better)
  reasoningBullets: string[]; // Explanation bullets for UI
}

/**
 * A suggested rule set for the recommendation
 */
export interface RuleSetSuggestion {
  ruleSetId: string; // Preset rule set ID
  matchScore: number; // 0-100 match score
  matchReason: string; // Why this rule set matches
}

/**
 * Current recommendation state for display
 */
export interface CurrentRecommendation {
  cohort: CohortRecommendation | null;
  suggestedRuleSets: RuleSetSuggestion[];
  queuePosition: number; // 1-indexed position in queue
  queueTotal: number; // Total recommendations in queue
}

// =============================================================================
// PIPELINE TYPES
// =============================================================================

/**
 * Pipeline definition from crm_attributes
 */
export interface Pipeline {
  id: string; // Pipeline ID from CRM
  label: string; // Display label
  displayOrder: number; // Sort order
}

// =============================================================================
// SNAPSHOT CONFIGURATION
// =============================================================================

/**
 * Time range configuration for each group_by option
 */
export const TIME_RANGE_CONFIG: Record<GroupByType, DateRangeType[]> = {
  months: ['3', '6', '12'],
  quarters: ['4', '8'],
  years: ['3', '5', '7', '10'],
};

/**
 * All valid group_by and date_range combinations
 */
export function getAllTimeConfigs(): Array<{ groupBy: GroupByType; dateRange: DateRangeType }> {
  const configs: Array<{ groupBy: GroupByType; dateRange: DateRangeType }> = [];
  for (const [groupBy, dateRanges] of Object.entries(TIME_RANGE_CONFIG)) {
    for (const dateRange of dateRanges) {
      configs.push({ groupBy: groupBy as GroupByType, dateRange });
    }
  }
  return configs;
}

// =============================================================================
// SEGMENT COLORS
// =============================================================================

/**
 * Color palette for dynamic segments
 */
export const SEGMENT_COLORS = [
  '#DBEAFE', // Blue-100
  '#BFDBFE', // Blue-200
  '#93C5FD', // Blue-300
  '#60A5FA', // Blue-400
  '#3B82F6', // Blue-500
  '#2563EB', // Blue-600
  '#1D4ED8', // Blue-700
  '#1E40AF', // Blue-800
  '#FB7185', // Rose-400
  '#F43F5E', // Rose-500
  '#E11D48', // Rose-600
  '#BE123C', // Rose-700
  '#9F1239', // Rose-800
];

/**
 * Color for "Other" segment (unmapped values)
 */
export const OTHER_SEGMENT_COLOR = '#94A3B8'; // Slate-400

/**
 * Special segment ID for unmapped values
 */
export const OTHER_SEGMENT_ID = '__other__';

// =============================================================================
// CANONICAL PERIOD TYPES (for HubSpot cell pipeline)
// =============================================================================

/**
 * Granularity of a time bucket cell
 */
export type CellGranularity = 'month' | 'quarter' | 'year';

/**
 * Canonical period key format:
 * - month: 'YYYY-MM' (e.g., '2026-02')
 * - quarter: 'YYYY-QN' (e.g., '2025-Q4')
 * - year: 'YYYY' (e.g., '2024')
 */
export type CanonicalPeriodKey = string;

/**
 * Total value accuracy mode.
 * - exact: cell total ≤ 10, all records fetched, sum is exact
 * - estimated: cell total > 10, only 10 records fetched, sum is estimated
 */
export type TotalValueMode = 'exact' | 'estimated';

// =============================================================================
// TIME BUCKET CELL TYPES (HubSpot cell pipeline)
// =============================================================================

/**
 * A single time bucket cell representing one HubSpot API query result.
 * One cell per (entityType, xAxis, yAxis, pipelineId, segmentId, granularity, periodKey).
 */
export interface TimeBucketCell {
  entityType: EntityType;
  xAxis: XAxisType;
  yAxis: YAxisType;
  pipelineId: string | null; // specific pipeline ID or null for leads
  segmentId: string;
  segmentLabel: string;
  granularity: CellGranularity;
  periodKey: CanonicalPeriodKey;
  year: number;
  month?: number; // 0-11 for month granularity
  quarter?: number; // 1-4 for quarter granularity
  total: number;
  totalValue: number;
  totalValueMode: TotalValueMode;
  previewRecords: PreviewRecord[];
  metadata?: Record<string, unknown>;
  fetchedAt: string;
}

/**
 * Result of a HubSpot cell fetch operation
 */
export interface CellFetchResult {
  cell: TimeBucketCell;
  apiCallCount: number;
}

// =============================================================================
// PERCENTILE METADATA (HubSpot-sourced)
// =============================================================================

/**
 * Extended percentile data with provenance metadata
 */
export interface PercentileMetadata extends ValuePercentiles {
  sampleSize: number;
  coverageMode: 'full' | 'sampled';
  computedAt: string;
}

// =============================================================================
// HUBSPOT RECORD TYPES (for snapshot cell previews)
// =============================================================================

/**
 * HubSpot deal record shape for snapshot generation
 */
export interface HubSpotSnapshotDealRecord {
  id: string;
  properties: {
    dealname?: string;
    amount?: string;
    pipeline?: string;
    dealstage?: string;
    createdate?: string;
    notes_last_updated?: string;
  };
}

/**
 * HubSpot contact/lead record shape for snapshot generation
 */
export interface HubSpotSnapshotLeadRecord {
  id: string;
  properties: {
    firstname?: string;
    lastname?: string;
    company?: string;
    numemployees?: string;
    hs_lead_status?: string;
    createdate?: string;
    notes_last_updated?: string;
  };
}

// =============================================================================
// HUBSPOT PROPERTY MAPPINGS
// =============================================================================

/**
 * Properties to request from HubSpot for deal snapshot cells
 */
export const SNAPSHOT_DEAL_PROPERTIES = [
  'dealname',
  'amount',
  'pipeline',
  'dealstage',
  'createdate',
  'notes_last_updated',
];

/**
 * Properties to request from HubSpot for lead snapshot cells
 */
export const SNAPSHOT_LEAD_PROPERTIES = [
  'firstname',
  'lastname',
  'company',
  'numemployees',
  'hs_lead_status',
  'createdate',
  'notes_last_updated',
];

/**
 * Map x_axis config values to HubSpot property names
 */
export const X_AXIS_TO_HUBSPOT_PROPERTY: Record<XAxisType, string> = {
  created_date: 'createdate',
  // Intentional: use notes_last_updated as our "last interaction" proxy.
  last_interaction: 'notes_last_updated',
};

/**
 * Map y_axis + entityType to HubSpot filter property names.
 * Optional overrides allow workspace-specific field mappings (e.g., custom deal value field).
 */
export function getSegmentHubSpotProperty(
  entityType: EntityType,
  yAxis: YAxisType,
  overrides?: { dealValueProperty?: string }
): string | null {
  if (entityType === 'deal') {
    if (yAxis === 'stages') return 'dealstage';
    if (yAxis === 'values') return overrides?.dealValueProperty || 'amount';
    return null;
  }
  // lead
  if (yAxis === 'stages') return 'hs_lead_status';
  if (yAxis === 'employee_count') return 'numemployees';
  return null;
}

// =============================================================================
// MIXED GRANULARITY CONFIGURATION
// =============================================================================

/**
 * Mixed-granularity fetch configuration.
 * Fetch only the minimum time buckets needed, then aggregate for wider views.
 *
 * - 12 closed monthly buckets (always fetched)
 * - 8 closed quarterly buckets (candidate window, fetched adaptively)
 * - 10 closed yearly buckets (candidate window, fetched adaptively)
 */
export const MIXED_GRANULARITY_CONFIG = {
  months: 12, // Last 12 closed months
  quarters: 8, // Last 8 closed quarters (candidate window)
  years: 10, // Last 10 closed years (candidate window)
} as const;

// =============================================================================
// CANONICAL PERIOD UTILITIES
// =============================================================================

/**
 * Generate canonical period key for a month
 * @param year Full year (e.g. 2026)
 * @param month 0-indexed month (0=Jan, 11=Dec)
 * @returns Canonical key like '2026-02'
 */
export function toMonthKey(year: number, month: number): CanonicalPeriodKey {
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * Generate canonical period key for a quarter
 * @param year Full year (e.g. 2025)
 * @param quarter 1-indexed quarter (1-4)
 * @returns Canonical key like '2025-Q4'
 */
export function toQuarterKey(year: number, quarter: number): CanonicalPeriodKey {
  return `${year}-Q${quarter}`;
}

/**
 * Generate canonical period key for a year
 * @param year Full year (e.g. 2024)
 * @returns Canonical key like '2024'
 */
export function toYearKey(year: number): CanonicalPeriodKey {
  return `${year}`;
}

/**
 * Parse a canonical period key into its components
 */
export function parseCanonicalKey(key: CanonicalPeriodKey): {
  granularity: CellGranularity;
  year: number;
  month?: number; // 0-indexed
  quarter?: number; // 1-indexed
} {
  // Year: '2024'
  if (/^\d{4}$/.test(key)) {
    return { granularity: 'year', year: parseInt(key, 10) };
  }
  // Quarter: '2025-Q4'
  const qMatch = key.match(/^(\d{4})-Q([1-4])$/);
  if (qMatch) {
    return {
      granularity: 'quarter',
      year: parseInt(qMatch[1], 10),
      quarter: parseInt(qMatch[2], 10),
    };
  }
  // Month: '2026-02'
  const mMatch = key.match(/^(\d{4})-(\d{2})$/);
  if (mMatch) {
    return {
      granularity: 'month',
      year: parseInt(mMatch[1], 10),
      month: parseInt(mMatch[2], 10) - 1,
    };
  }
  throw new Error(`Invalid canonical period key: ${key}`);
}

/**
 * Convert a canonical period key to a display label for the UI.
 * - month: 'Feb' (or "Feb '26" if includeYear=true)
 * - quarter: 'Q4 2025'
 * - year: '2024'
 */
export function canonicalKeyToDisplayLabel(key: CanonicalPeriodKey, includeYear = false): string {
  const parsed = parseCanonicalKey(key);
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

  switch (parsed.granularity) {
    case 'month':
      if (includeYear) {
        return `${monthNames[parsed.month!]} '${String(parsed.year).slice(2)}`;
      }
      return monthNames[parsed.month!];
    case 'quarter':
      return `Q${parsed.quarter} ${parsed.year}`;
    case 'year':
      return `${parsed.year}`;
  }
}

/**
 * Get the date bounds (start inclusive, end exclusive) for a canonical period key.
 * Returns ISO date strings suitable for HubSpot timestamp filters (milliseconds since epoch).
 */
export function canonicalKeyToDateBounds(key: CanonicalPeriodKey): {
  startMs: number;
  endMs: number;
} {
  const parsed = parseCanonicalKey(key);

  switch (parsed.granularity) {
    case 'month': {
      const start = new Date(Date.UTC(parsed.year, parsed.month!, 1));
      const end = new Date(Date.UTC(parsed.year, parsed.month! + 1, 1));
      return { startMs: start.getTime(), endMs: end.getTime() - 1 };
    }
    case 'quarter': {
      const startMonth = (parsed.quarter! - 1) * 3;
      const start = new Date(Date.UTC(parsed.year, startMonth, 1));
      const end = new Date(Date.UTC(parsed.year, startMonth + 3, 1));
      return { startMs: start.getTime(), endMs: end.getTime() - 1 };
    }
    case 'year': {
      const start = new Date(Date.UTC(parsed.year, 0, 1));
      const end = new Date(Date.UTC(parsed.year + 1, 0, 1));
      return { startMs: start.getTime(), endMs: end.getTime() - 1 };
    }
  }
}

/**
 * Generate canonical period keys for closed-period mixed-granularity fetching.
 *
 * Strategy:
 * - Always fetch the last 12 closed months.
 * - For the last 8 closed quarters, fetch quarter cells only when month cells do not fully cover the quarter.
 * - For the last 10 closed years, fetch year cells only when month + quarter cells do not fully cover the year.
 */
export function generateMixedGranularityKeys(now: Date = new Date()): {
  monthKeys: CanonicalPeriodKey[];
  quarterKeys: CanonicalPeriodKey[];
  yearKeys: CanonicalPeriodKey[];
} {
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth(); // 0-indexed, UTC
  const closedMonthDate = new Date(Date.UTC(currentYear, currentMonth - 1, 1));
  const closedMonthYear = closedMonthDate.getUTCFullYear();
  const closedMonth = closedMonthDate.getUTCMonth();
  const latestClosedYear = currentYear - 1;

  // Last 12 closed months
  const monthKeys: CanonicalPeriodKey[] = [];
  for (let i = MIXED_GRANULARITY_CONFIG.months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(closedMonthYear, closedMonth - i, 1));
    monthKeys.push(toMonthKey(d.getUTCFullYear(), d.getUTCMonth()));
  }
  const monthKeySet = new Set(monthKeys);

  // Last 8 closed quarters; only keep quarters not fully covered by month keys.
  // "Latest closed quarter" is always the quarter before the current quarter.
  const currentQuarter = Math.floor(currentMonth / 3) + 1;
  const absCurrentQuarter = currentYear * 4 + (currentQuarter - 1); // 0-based absolute quarter
  const absLatestClosedQuarter = absCurrentQuarter - 1;
  const quarterKeys: CanonicalPeriodKey[] = [];
  const quarterKeySet = new Set<CanonicalPeriodKey>();
  for (let i = MIXED_GRANULARITY_CONFIG.quarters - 1; i >= 0; i--) {
    const absTargetQ = absLatestClosedQuarter - i;
    const targetYear = Math.floor(absTargetQ / 4);
    const targetQ = (absTargetQ % 4) + 1; // back to 1-indexed
    const quarterKey = toQuarterKey(targetYear, targetQ);
    const startMonth = (targetQ - 1) * 3;
    const quarterMonthKeys = [
      toMonthKey(targetYear, startMonth),
      toMonthKey(targetYear, startMonth + 1),
      toMonthKey(targetYear, startMonth + 2),
    ];
    const isCoveredByMonths = quarterMonthKeys.every((k) => monthKeySet.has(k));
    if (!isCoveredByMonths) {
      quarterKeys.push(quarterKey);
      quarterKeySet.add(quarterKey);
    }
  }

  // Last 10 closed years; only keep years not fully covered by months/quarters
  const yearKeys: CanonicalPeriodKey[] = [];
  for (let i = MIXED_GRANULARITY_CONFIG.years - 1; i >= 0; i--) {
    const targetYear = latestClosedYear - i;
    const yearKey = toYearKey(targetYear);
    const isCoveredByMonths = Array.from({ length: 12 }, (_, monthIndex) =>
      toMonthKey(targetYear, monthIndex)
    ).every((monthKey) => monthKeySet.has(monthKey));
    if (isCoveredByMonths) continue;

    const isCoveredByQuarters = [1, 2, 3, 4]
      .map((q) => toQuarterKey(targetYear, q))
      .every((quarterKey) => quarterKeySet.has(quarterKey));
    if (isCoveredByQuarters) continue;

    yearKeys.push(yearKey);
  }

  return { monthKeys, quarterKeys, yearKeys };
}
