/**
 * Cohort Snapshot - Value Tiers
 *
 * Calculates dynamic ACV (Annual Contract Value) percentiles
 * for segmenting deals by value ranges.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.js';
import type { ValuePercentiles } from './types.js';

// =============================================================================
// PERCENTILE CALCULATION
// =============================================================================

/**
 * Calculate value percentiles (25th, 50th, 75th) for deals in a workspace
 *
 * @param supabase - Supabase client
 * @param workspaceId - Workspace ID
 * @returns ValuePercentiles object with p25, p50, p75 thresholds
 */
export async function calculateValuePercentiles(
  supabase: SupabaseClient<Database>,
  workspaceId: string
): Promise<ValuePercentiles> {
  // Fetch all non-null deal amounts
  // Note: Supabase doesn't support percentile_cont directly, so we query all and calculate
  const { data, error } = await supabase
    .from('deals')
    .select('amount')
    .eq('workspace_id', workspaceId)
    .eq('is_active_sync', true)
    .not('amount', 'is', null)
    .gt('amount', 0)
    .order('amount', { ascending: true });

  if (error) {
    console.error(`[ValueTiers] Error fetching deal amounts for workspace ${workspaceId}:`, error);
    return getDefaultPercentiles();
  }

  if (!data || data.length === 0) {
    console.warn(`[ValueTiers] No deal amounts found for workspace ${workspaceId}, using defaults`);
    return getDefaultPercentiles();
  }

  // Extract and sort amounts
  const amounts = data
    .map((d) => d.amount as number)
    .filter((a) => a > 0)
    .sort((a, b) => a - b);

  if (amounts.length === 0) {
    return getDefaultPercentiles();
  }

  // Calculate percentiles
  const p25 = getPercentile(amounts, 0.25);
  const p50 = getPercentile(amounts, 0.5);
  const p75 = getPercentile(amounts, 0.75);

  console.log(`[ValueTiers] Calculated percentiles for workspace ${workspaceId}:`, {
    p25: formatValue(p25),
    p50: formatValue(p50),
    p75: formatValue(p75),
    sampleSize: amounts.length,
  });

  return { p25, p50, p75 };
}

/**
 * Calculate a specific percentile from a sorted array
 *
 * Uses linear interpolation between data points for smooth percentiles.
 */
function getPercentile(sortedArray: number[], percentile: number): number {
  if (sortedArray.length === 0) return 0;
  if (sortedArray.length === 1) return sortedArray[0];

  const index = percentile * (sortedArray.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  if (lower === upper) {
    return sortedArray[lower];
  }

  // Linear interpolation
  return sortedArray[lower] * (1 - weight) + sortedArray[upper] * weight;
}

/**
 * Get default percentiles when no data is available
 * Based on typical B2B SaaS deal values in INR
 */
function getDefaultPercentiles(): ValuePercentiles {
  return {
    p25: 500000, // 5 Lakhs
    p50: 2000000, // 20 Lakhs
    p75: 5000000, // 50 Lakhs
  };
}

// =============================================================================
// VALUE TIER ASSIGNMENT
// =============================================================================

/**
 * Get the value tier for a given deal amount
 */
export function getValueTier(
  amount: number | null | undefined,
  percentiles: ValuePercentiles
): 'low_acv' | 'mid_acv' | 'high_acv' | 'very_high_acv' | '__other__' {
  if (amount === null || amount === undefined || amount <= 0) {
    return '__other__';
  }

  if (amount < percentiles.p25) return 'low_acv';
  if (amount < percentiles.p50) return 'mid_acv';
  if (amount < percentiles.p75) return 'high_acv';
  return 'very_high_acv';
}

/**
 * Get human-readable label for a value tier
 */
export function getValueTierLabel(tierId: string, percentiles: ValuePercentiles): string {
  switch (tierId) {
    case 'low_acv':
      return `Low ACV (<${formatValue(percentiles.p25)})`;
    case 'mid_acv':
      return `Mid ACV (${formatValue(percentiles.p25)}-${formatValue(percentiles.p50)})`;
    case 'high_acv':
      return `High ACV (${formatValue(percentiles.p50)}-${formatValue(percentiles.p75)})`;
    case 'very_high_acv':
      return `Very High ACV (>${formatValue(percentiles.p75)})`;
    case '__other__':
      return 'Other (No Value)';
    default:
      return 'Unknown';
  }
}

// =============================================================================
// FORMATTING UTILITIES
// =============================================================================

/**
 * Format a value in Indian currency format
 * e.g., 500000 -> "₹5L", 10000000 -> "₹1Cr"
 */
function formatValue(value: number): string {
  if (value >= 10000000) {
    const cr = value / 10000000;
    return `₹${cr % 1 === 0 ? cr.toFixed(0) : cr.toFixed(1)}Cr`;
  }
  if (value >= 100000) {
    const lakhs = value / 100000;
    return `₹${lakhs % 1 === 0 ? lakhs.toFixed(0) : lakhs.toFixed(1)}L`;
  }
  if (value >= 1000) {
    const thousands = value / 1000;
    return `₹${thousands % 1 === 0 ? thousands.toFixed(0) : thousands.toFixed(1)}K`;
  }
  return `₹${value}`;
}

/**
 * Format value for display in tables/previews
 */
export function formatValueForDisplay(value: number | null | undefined): string {
  if (value === null || value === undefined) return '-';
  return formatValue(value);
}

// =============================================================================
// STATISTICS
// =============================================================================

/**
 * Calculate statistics for a set of deal values
 */
export function calculateValueStats(amounts: number[]): {
  min: number;
  max: number;
  mean: number;
  median: number;
  count: number;
  sum: number;
} {
  if (amounts.length === 0) {
    return { min: 0, max: 0, mean: 0, median: 0, count: 0, sum: 0 };
  }

  const sorted = [...amounts].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);

  return {
    min: sorted[0],
    max: sorted[sorted.length - 1],
    mean: sum / sorted.length,
    median: getPercentile(sorted, 0.5),
    count: sorted.length,
    sum,
  };
}
