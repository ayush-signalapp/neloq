/**
 * Cohort Snapshot - Dynamic Segments
 *
 * Fetches and processes CRM stages/statuses from crm_attributes table.
 * Segments are dynamically pulled from each workspace's actual CRM data.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.js';
import {
  type CrmSegment,
  type ValuePercentiles,
  type EntityType,
  type YAxisType,
  SEGMENT_COLORS,
  OTHER_SEGMENT_COLOR,
  OTHER_SEGMENT_ID,
} from './types.js';

// =============================================================================
// SEGMENT FETCHING
// =============================================================================

/**
 * Get deal stage segments from crm_attributes
 * Optionally filter by pipeline
 */
export async function getDealStageSegments(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  pipelineId?: string
): Promise<CrmSegment[]> {
  const { data, error } = await supabase
    .from('crm_attributes')
    .select('options')
    .eq('workspace_id', workspaceId)
    .eq('resource_type', 'deal')
    .eq('attribute_schema_key', 'dealstage')
    .single();

  if (error || !data?.options) {
    console.warn(`[Segments] No deal stages found for workspace ${workspaceId}:`, error?.message);
    return [createOtherSegment()];
  }

  // Parse stages from options (canonical format uses `label`, not `attribute_label`)
  let stages = data.options as Array<{
    label: string;
    value: string;
    pipeline_id: string;
    pipeline_label?: string;
    is_closed?: boolean;
  }>;

  // Filter by pipeline if specified
  if (pipelineId && pipelineId !== 'all') {
    stages = stages.filter((s) => s.pipeline_id === pipelineId);
  }

  // Remove duplicates (same stage can appear in multiple pipelines)
  const uniqueStages = new Map<string, (typeof stages)[0]>();
  for (const stage of stages) {
    if (!uniqueStages.has(stage.value)) {
      uniqueStages.set(stage.value, stage);
    }
  }

  // Map to CrmSegment with colors
  const segments: CrmSegment[] = Array.from(uniqueStages.values()).map((stage, index) => ({
    id: stage.value,
    label: stage.label,
    color: SEGMENT_COLORS[index % SEGMENT_COLORS.length],
    isClosed: stage.is_closed ?? false,
  }));

  // Add "Other" segment for unmapped data
  segments.push(createOtherSegment());

  return segments;
}

/**
 * Get lead status segments from crm_attributes
 */
export async function getLeadStatusSegments(
  supabase: SupabaseClient<Database>,
  workspaceId: string
): Promise<CrmSegment[]> {
  const { data, error } = await supabase
    .from('crm_attributes')
    .select('options')
    .eq('workspace_id', workspaceId)
    .eq('resource_type', 'contact')
    .eq('attribute_schema_key', 'hs_lead_status')
    .single();

  if (error || !data?.options) {
    console.warn(`[Segments] No lead statuses found for workspace ${workspaceId}:`, error?.message);
    return [createOtherSegment()];
  }

  const statuses = data.options as Array<{
    label: string;
    value: string;
  }>;

  const segments: CrmSegment[] = statuses.map((status, index) => ({
    id: status.value,
    label: status.label,
    color: SEGMENT_COLORS[index % SEGMENT_COLORS.length],
  }));

  // Add "Other" segment
  segments.push(createOtherSegment());

  return segments;
}

/**
 * Get employee count segments from crm_attributes
 */
export async function getEmployeeCountSegments(
  supabase: SupabaseClient<Database>,
  workspaceId: string
): Promise<CrmSegment[]> {
  const { data, error } = await supabase
    .from('crm_attributes')
    .select('options')
    .eq('workspace_id', workspaceId)
    .eq('resource_type', 'contact')
    .eq('attribute_schema_key', 'numemployees')
    .single();

  if (error || !data?.options) {
    console.warn(
      `[Segments] No employee count options found for workspace ${workspaceId}:`,
      error?.message
    );
    // Return default employee count ranges
    return getDefaultEmployeeCountSegments();
  }

  const ranges = data.options as Array<{
    label: string;
    value: string;
  }>;

  const segments: CrmSegment[] = ranges.map((range, index) => ({
    id: range.value,
    label: range.label,
    color: SEGMENT_COLORS[index % SEGMENT_COLORS.length],
  }));

  // Add "Other" segment for null/unknown values
  segments.push(createOtherSegment());

  return segments;
}

/**
 * Get value tier segments based on percentiles
 */
export function getValueTierSegments(percentiles: ValuePercentiles): CrmSegment[] {
  return [
    {
      id: 'low_acv',
      label: `Low ACV (<${formatCompactValue(percentiles.p25)})`,
      color: '#BFDBFE', // Blue-200
    },
    {
      id: 'mid_acv',
      label: `Mid ACV (${formatCompactValue(percentiles.p25)}-${formatCompactValue(percentiles.p50)})`,
      color: '#93C5FD', // Blue-300
    },
    {
      id: 'high_acv',
      label: `High ACV (${formatCompactValue(percentiles.p50)}-${formatCompactValue(percentiles.p75)})`,
      color: '#3B82F6', // Blue-500
    },
    {
      id: 'very_high_acv',
      label: `Very High ACV (>${formatCompactValue(percentiles.p75)})`,
      color: '#1E40AF', // Blue-800
    },
    createOtherSegment('Other (No Value)'),
  ];
}

// =============================================================================
// SEGMENT HELPERS
// =============================================================================

/**
 * Get segments based on entity type and y-axis configuration
 */
export async function getSegmentsForConfig(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  entityType: EntityType,
  yAxis: YAxisType,
  pipelineId?: string,
  percentiles?: ValuePercentiles
): Promise<CrmSegment[]> {
  if (entityType === 'deal') {
    if (yAxis === 'values') {
      if (!percentiles) {
        throw new Error('Percentiles required for value-based segments');
      }
      return getValueTierSegments(percentiles);
    }
    return getDealStageSegments(supabase, workspaceId, pipelineId);
  }

  // Lead
  if (yAxis === 'employee_count') {
    return getEmployeeCountSegments(supabase, workspaceId);
  }
  return getLeadStatusSegments(supabase, workspaceId);
}

/**
 * Map a CRM value to its segment
 */
export function mapValueToSegment(
  value: string | number | null | undefined,
  segments: CrmSegment[],
  yAxis: YAxisType,
  percentiles?: ValuePercentiles
): CrmSegment {
  // Handle null/undefined
  if (value === null || value === undefined || value === '') {
    return segments.find((s) => s.id === OTHER_SEGMENT_ID) || createOtherSegment();
  }

  // Value-based mapping (ACV tiers)
  if (yAxis === 'values' && percentiles && typeof value === 'number') {
    const tierId = getValueTierId(value, percentiles);
    return segments.find((s) => s.id === tierId) || createOtherSegment();
  }

  // Stage/status mapping - find exact match
  const stringValue = String(value);
  const segment = segments.find(
    (s) => s.id === stringValue || s.id.toLowerCase() === stringValue.toLowerCase()
  );

  return segment || segments.find((s) => s.id === OTHER_SEGMENT_ID) || createOtherSegment();
}

/**
 * Get value tier ID based on amount and percentiles
 */
export function getValueTierId(amount: number, percentiles: ValuePercentiles): string {
  if (amount <= 0) return OTHER_SEGMENT_ID;
  if (amount < percentiles.p25) return 'low_acv';
  if (amount < percentiles.p50) return 'mid_acv';
  if (amount < percentiles.p75) return 'high_acv';
  return 'very_high_acv';
}

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

/**
 * Create the "Other" segment
 */
function createOtherSegment(label: string = 'Other'): CrmSegment {
  return {
    id: OTHER_SEGMENT_ID,
    label,
    color: OTHER_SEGMENT_COLOR,
  };
}

/**
 * Default employee count segments when CRM doesn't provide them
 */
function getDefaultEmployeeCountSegments(): CrmSegment[] {
  return [
    { id: '1-10', label: '1-10', color: SEGMENT_COLORS[0] },
    { id: '11-50', label: '11-50', color: SEGMENT_COLORS[1] },
    { id: '51-200', label: '51-200', color: SEGMENT_COLORS[2] },
    { id: '201-500', label: '201-500', color: SEGMENT_COLORS[3] },
    { id: '501-1000', label: '501-1000', color: SEGMENT_COLORS[4] },
    { id: '1001+', label: '1001+', color: SEGMENT_COLORS[5] },
    createOtherSegment(),
  ];
}

/**
 * Format a value in compact form (e.g., 500000 -> "5L", 10000000 -> "1Cr")
 */
function formatCompactValue(value: number): string {
  if (value >= 10000000) {
    return `₹${(value / 10000000).toFixed(1)}Cr`;
  }
  if (value >= 100000) {
    return `₹${(value / 100000).toFixed(1)}L`;
  }
  if (value >= 1000) {
    return `₹${(value / 1000).toFixed(1)}K`;
  }
  return `₹${value}`;
}

// =============================================================================
// PIPELINE FETCHING
// =============================================================================

/**
 * Get all pipelines for a workspace
 */
export async function getPipelines(
  supabase: SupabaseClient<Database>,
  workspaceId: string
): Promise<Array<{ id: string; label: string; displayOrder: number }>> {
  const { data, error } = await supabase
    .from('crm_attributes')
    .select('options')
    .eq('workspace_id', workspaceId)
    .eq('resource_type', 'deal')
    .eq('attribute_schema_key', 'pipeline')
    .single();

  if (error || !data?.options) {
    console.warn(`[Segments] No pipelines found for workspace ${workspaceId}:`, error?.message);
    return [];
  }

  const pipelines = data.options as Array<{
    label: string;
    value: string;
    displayOrder?: number;
  }>;

  return pipelines
    .map((p) => ({
      id: p.value,
      label: p.label,
      displayOrder: p.displayOrder ?? 0,
    }))
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Build a map of segment ID to label for quick lookups
 */
export function buildSegmentLabelMap(segments: CrmSegment[]): Map<string, string> {
  return new Map(segments.map((s) => [s.id, s.label]));
}
