/* eslint-disable no-console */
/**
 * Cohort Snapshot - AI Recommendations
 *
 * Generates and manages the priority queue of recommended cohorts
 * for the Trigger Phoenix/Ember Run wizard.
 *
 * Key features:
 * - Priority queue based on count × recency scoring
 * - Advances to next recommendation when a run starts
 * - Suggests matching rule sets for each cohort
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database, Json } from '../types/database.js';
import { formatCurrencyCompact } from '../shared/format-currency.js';
import {
  OTHER_SEGMENT_ID,
  type AgentType,
  type CohortCount,
  type CohortRecommendation,
  type RuleSetSuggestion,
  type CurrentRecommendation,
} from './types.js';
import { getPipelines } from './segments.js';

// =============================================================================
// PRESET RULE SETS (matching StepRuleSelection.tsx)
// =============================================================================

interface PresetRuleSet {
  id: string;
  name: string;
  agentType: AgentType;
  keywords: string[]; // Keywords to match against segment labels
}

const PHOENIX_PRESET_RULES: PresetRuleSet[] = [
  {
    id: 'budget-timing-recovery',
    name: 'Budget/Timing Recovery',
    agentType: 'phoenix',
    keywords: ['budget', 'timing', 'postponed', 'delayed', 'freeze'],
  },
  {
    id: 'ghost-activity-alert',
    name: 'Ghost Activity Alert',
    agentType: 'phoenix',
    keywords: ['ghost', 'no response', 'silent', 'dark', 'unresponsive'],
  },
  {
    id: 'competitor-win-back',
    name: 'Competitor Win-Back',
    agentType: 'phoenix',
    keywords: ['competitor', 'lost to', 'alternative', 'switched'],
  },
  {
    id: 'high-intent-recoverable',
    name: 'High Intent Recoverable',
    agentType: 'phoenix',
    keywords: ['high intent', 'almost', 'close', 'near', 'qualified'],
  },
  {
    id: 'stalled-deal-revival',
    name: 'Stalled Deal Revival',
    agentType: 'phoenix',
    keywords: ['stalled', 'stuck', 'inactive', 'dormant'],
  },
  {
    id: 'feature-gap-closure',
    name: 'Feature Gap Closure',
    agentType: 'phoenix',
    keywords: ['feature', 'missing', 'gap', 'functionality', 'roadmap'],
  },
];

const EMBER_PRESET_RULES: PresetRuleSet[] = [
  {
    id: 'cold-lead-revival',
    name: 'Cold Lead Revival',
    agentType: 'ember',
    keywords: ['cold', 'inactive', 'dormant', 'stale'],
  },
  {
    id: 'no-response-reengagement',
    name: 'No Response Re-engagement',
    agentType: 'ember',
    keywords: ['no response', 'unresponsive', 'silent', 'not connected'],
  },
  {
    id: 'competitor-interest-refresh',
    name: 'Competitor Interest Refresh',
    agentType: 'ember',
    keywords: ['competitor', 'evaluating', 'alternative'],
  },
  {
    id: 'high-engagement-recapture',
    name: 'High Engagement Recapture',
    agentType: 'ember',
    keywords: ['engaged', 'interested', 'active', 'warm'],
  },
  {
    id: 'wrong-timing-recovery',
    name: 'Wrong Timing Recovery',
    agentType: 'ember',
    keywords: ['timing', 'not now', 'later', 'next quarter', 'next year'],
  },
];

// =============================================================================
// RECOMMENDATION QUEUE GENERATION
// =============================================================================

const MIN_AGE_DAYS = 30;
const MAX_RECOMMENDATIONS = 10;

/**
 * Generate a priority queue of recommended cohorts
 * Ordered by: count × recency_weight (highest first)
 */
export async function generateRecommendationQueue(
  workspaceId: string,
  agentType: AgentType,
  snapshotCounts: CohortCount[],
  workspaceCurrency: string = 'INR'
): Promise<CohortRecommendation[]> {
  const now = new Date();
  const relevantCohorts = snapshotCounts.filter((c) => isEligibleCohort(c, now));

  if (relevantCohorts.length === 0) {
    console.warn(
      `[Recommendations] No cohorts older than ${MIN_AGE_DAYS} days found for ${agentType} in workspace ${workspaceId}`
    );
    return [];
  }

  // Aggregate counts by segment + period (in case of duplicates from different pipelines)
  const aggregated = aggregateCohorts(relevantCohorts);

  // Score each cohort: count × recency_weight
  const scored = aggregated.map((cohort) => {
    const recencyWeight = getRecencyWeight(cohort.period, now);
    return {
      ...cohort,
      score: cohort.count * recencyWeight,
    };
  });

  // Sort by score descending
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.totalValue - a.totalValue;
  });

  // Generate reasoning bullets for each (top N to limit processing)
  const topCohorts = scored.slice(0, MAX_RECOMMENDATIONS);
  const withReasoning: CohortRecommendation[] = topCohorts.map((cohort) => ({
    segment: cohort.segment,
    segmentLabel: cohort.segmentLabel,
    period: cohort.period,
    pipelineId: cohort.pipelineId,
    pipelineLabel: cohort.pipelineLabel,
    count: cohort.count,
    totalValue: cohort.totalValue,
    score: cohort.score,
    reasoningBullets: generateReasoningBullets(cohort, agentType, workspaceCurrency),
  }));

  console.log(
    `[Recommendations] Generated ${withReasoning.length} recommendations for ${agentType} in workspace ${workspaceId}`
  );

  return withReasoning;
}

// =============================================================================
// PIPELINE RESOLUTION
// =============================================================================

/**
 * Resolve the best pipeline for each Phoenix recommendation.
 *
 * After recommendations are scored from the pipeline_id='all' snapshot,
 * this function queries per-pipeline snapshots to find which specific
 * pipeline contributes the most records for each segment|period.
 *
 * Sets both pipelineId and pipelineLabel on each recommendation.
 * Returns the queue unchanged if no per-pipeline data is available.
 */
export async function resolvePipelineForRecommendations(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  queue: CohortRecommendation[]
): Promise<CohortRecommendation[]> {
  if (queue.length === 0) return queue;

  // Fetch pipeline labels
  const pipelines = await getPipelines(supabase, workspaceId);
  if (pipelines.length === 0) {
    console.warn('[Recommendations] No pipelines found, skipping pipeline resolution');
    return queue;
  }

  const pipelineLabelMap = new Map(pipelines.map((p) => [p.id, p.label]));

  // Fetch per-pipeline snapshot counts (same base filters as recommendation generation)
  const { data: perPipelineSnapshots, error } = await supabase
    .from('cohort_snapshots')
    .select('counts, pipeline_id')
    .eq('workspace_id', workspaceId)
    .eq('entity_type', 'deal')
    .eq('y_axis', 'stages')
    .eq('x_axis', 'last_interaction')
    .eq('group_by', 'months')
    .eq('date_range', '12')
    .neq('pipeline_id', 'all')
    .eq('generation_status', 'completed')
    .filter('is_superseded', 'eq', 'false');

  if (error || !perPipelineSnapshots || perPipelineSnapshots.length === 0) {
    console.warn('[Recommendations] No per-pipeline snapshots found, skipping pipeline resolution');
    return queue;
  }

  // Build lookup: segment|period → [{ pipelineId, count }]
  const pipelineCountMap = new Map<string, Array<{ pipelineId: string; count: number }>>();

  for (const snapshot of perPipelineSnapshots) {
    const pipelineId = snapshot.pipeline_id as string;
    const counts = (Array.isArray(snapshot.counts)
      ? snapshot.counts
      : []) as unknown as CohortCount[];

    for (const c of counts) {
      const key = `${c.segment}|${c.period}`;
      let entries = pipelineCountMap.get(key);
      if (!entries) {
        entries = [];
        pipelineCountMap.set(key, entries);
      }
      entries.push({ pipelineId, count: c.count });
    }
  }

  // Resolve best pipeline for each recommendation
  return queue.map((rec) => {
    const key = `${rec.segment}|${rec.period}`;
    const entries = pipelineCountMap.get(key);

    if (!entries || entries.length === 0) {
      return rec;
    }

    // Pick pipeline with highest count
    const best = entries.reduce((a, b) => (b.count > a.count ? b : a));

    return {
      ...rec,
      pipelineId: best.pipelineId,
      pipelineLabel: pipelineLabelMap.get(best.pipelineId) || best.pipelineId,
    };
  });
}

/**
 * Filter cohorts to those old enough for resurrection
 */
function isEligibleCohort(cohort: CohortCount, now: Date): boolean {
  if (cohort.count <= 0) return false;
  if (cohort.segment === OTHER_SEGMENT_ID) return false;

  const ageDays = getAgeDaysFromPeriod(cohort.period, now);
  if (ageDays === null) return false;

  return ageDays >= MIN_AGE_DAYS;
}

/**
 * Aggregate cohorts by segment + period, summing counts and values
 */
function aggregateCohorts(
  cohorts: CohortCount[]
): Array<CohortCount & { pipelineId?: string; pipelineLabel?: string }> {
  const map = new Map<string, CohortCount & { pipelineId?: string; pipelineLabel?: string }>();

  for (const c of cohorts) {
    const key = `${c.segment}|${c.period}`;
    const existing = map.get(key);

    if (existing) {
      existing.count += c.count;
      existing.totalValue += c.totalValue;
    } else {
      map.set(key, { ...c });
    }
  }

  return Array.from(map.values());
}

/**
 * Calculate recency weight for a period string
 * More recent periods get higher weights
 */
function getRecencyWeight(period: string, now: Date = new Date()): number {
  const ageDays = getAgeDaysFromPeriod(period, now);
  if (ageDays === null) return 0.5;

  if (ageDays <= 60) return 1.0;
  if (ageDays <= 120) return 0.85;
  if (ageDays <= 240) return 0.7;
  if (ageDays <= 365) return 0.5;
  return 0.35;
}

/**
 * Compute age in days for a period label
 */
function getAgeDaysFromPeriod(period: string, now: Date): number | null {
  const endDate = getPeriodEndDate(period, now);
  if (!endDate) return null;

  const diffMs = now.getTime() - endDate.getTime();
  if (diffMs < 0) return 0;

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.floor(diffMs / MS_PER_DAY);
}

/**
 * Convert a period label into the end date of that period
 */
function getPeriodEndDate(period: string, now: Date): Date | null {
  // Quarters: "Q2 2024"
  if (period.startsWith('Q')) {
    const match = period.match(/Q(\d)\s+(\d{4})/);
    if (!match) return null;

    const quarter = parseInt(match[1], 10);
    const year = parseInt(match[2], 10);
    const endMonth = quarter * 3 - 1; // 0-based month index
    return new Date(year, endMonth + 1, 0, 23, 59, 59, 999);
  }

  // Years: "2024"
  if (/^\d{4}$/.test(period)) {
    const year = parseInt(period, 10);
    return new Date(year, 11, 31, 23, 59, 59, 999);
  }

  // Months: "Jan", "Feb", etc.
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
  const monthIndex = monthNames.indexOf(period);
  if (monthIndex !== -1) {
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    const year = monthIndex <= currentMonth ? currentYear : currentYear - 1;
    return new Date(year, monthIndex + 1, 0, 23, 59, 59, 999);
  }

  return null;
}

/**
 * Generate reasoning bullets for a cohort recommendation
 */
function generateReasoningBullets(
  cohort: CohortCount & { score: number },
  agentType: AgentType,
  workspaceCurrency: string
): string[] {
  const bullets: string[] = [];

  if (agentType === 'phoenix') {
    // Deal-specific reasoning
    const valueText =
      formatCurrencyCompact(cohort.totalValue, workspaceCurrency) ||
      `${workspaceCurrency.toUpperCase()} 0`;
    bullets.push(`${cohort.count} deals worth ${valueText} from ${cohort.period}`);

    if (cohort.score > 50) {
      bullets.push('High win-back potential based on recency and volume');
    } else if (cohort.score > 25) {
      bullets.push('Moderate win-back potential');
    }

    // Add timing-based insight
    const recencyWeight = getRecencyWeight(cohort.period);
    if (recencyWeight >= 0.9) {
      bullets.push('Recent cohort - relationships still warm');
    } else if (recencyWeight >= 0.7) {
      bullets.push('Good timing window for re-engagement');
    }
  } else {
    // Lead-specific reasoning
    bullets.push(`${cohort.count} leads from ${cohort.period}`);

    if (cohort.score > 30) {
      bullets.push('Strong re-engagement potential based on volume');
    }

    const recencyWeight = getRecencyWeight(cohort.period);
    if (recencyWeight >= 0.8) {
      bullets.push('Recent leads - higher response likelihood');
    }
  }

  return bullets;
}

// =============================================================================
// RULE SET SUGGESTIONS
// =============================================================================

/**
 * Calculate suggested rule sets for a cohort recommendation
 */
export function calculateRuleSuggestions(
  cohort: CohortRecommendation | null,
  agentType: AgentType
): RuleSetSuggestion[] {
  if (!cohort) return [];

  const presets = agentType === 'phoenix' ? PHOENIX_PRESET_RULES : EMBER_PRESET_RULES;
  const segmentLower = cohort.segmentLabel.toLowerCase();

  const suggestions: RuleSetSuggestion[] = presets.map((preset) => {
    // Calculate match score based on keyword overlap
    const matchingKeywords = preset.keywords.filter((kw) =>
      segmentLower.includes(kw.toLowerCase())
    );

    const baseScore =
      matchingKeywords.length > 0
        ? Math.min(95, 50 + matchingKeywords.length * 15)
        : 30 + Math.floor(Math.random() * 20); // Random base for non-matching

    return {
      ruleSetId: preset.id,
      matchScore: baseScore,
      matchReason:
        matchingKeywords.length > 0
          ? `Matches "${matchingKeywords[0]}" in segment`
          : 'General resurrection strategy',
    };
  });

  // Sort by match score descending
  suggestions.sort((a, b) => b.matchScore - a.matchScore);

  return suggestions.slice(0, 3); // Return top 3
}

// =============================================================================
// RECOMMENDATION ADVANCEMENT
// =============================================================================

/**
 * Advance to next recommendation after a run starts or completes
 */
export async function advanceRecommendation(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  agentType: AgentType
): Promise<void> {
  const { data: rec, error } = await supabase
    .from('cohort_recommendations')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType)
    .single();

  if (error || !rec) {
    console.warn(
      `[Recommendations] No recommendation found for ${agentType} in workspace ${workspaceId}`
    );
    return;
  }

  const queue = rec.recommendation_queue as unknown as CohortRecommendation[];
  const nextIndex = Math.min(rec.current_index + 1, queue.length - 1);

  // Update suggested rule sets for the new recommendation
  const newSuggestions = calculateRuleSuggestions(queue[nextIndex] || null, agentType);

  const { error: updateError } = await supabase
    .from('cohort_recommendations')
    .update({
      current_index: nextIndex,
      suggested_rule_sets: newSuggestions as unknown as Json,
    })
    .eq('id', rec.id)
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType);

  if (updateError) {
    console.error(`[Recommendations] Failed to advance recommendation:`, updateError);
    throw updateError;
  }

  console.log(
    `[Recommendations] Advanced ${agentType} recommendation to index ${nextIndex} for workspace ${workspaceId}`
  );
}

/**
 * Reset recommendation queue to the beginning
 */
export async function resetRecommendationQueue(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  agentType: AgentType
): Promise<void> {
  const { data: rec, error } = await supabase
    .from('cohort_recommendations')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType)
    .single();

  if (error || !rec) {
    console.warn(
      `[Recommendations] No recommendation found to reset for ${agentType} in workspace ${workspaceId}`
    );
    return;
  }

  const queue = rec.recommendation_queue as unknown as CohortRecommendation[];
  const newSuggestions = calculateRuleSuggestions(queue[0] || null, agentType);

  await supabase
    .from('cohort_recommendations')
    .update({
      current_index: 0,
      suggested_rule_sets: newSuggestions as unknown as Json,
    })
    .eq('id', rec.id)
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType);

  console.log(
    `[Recommendations] Reset ${agentType} recommendation queue for workspace ${workspaceId}`
  );
}

// =============================================================================
// RECOMMENDATION RETRIEVAL
// =============================================================================

/**
 * Get current recommendation for display
 */
export async function getCurrentRecommendation(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  agentType: AgentType
): Promise<CurrentRecommendation | null> {
  const { data: rec, error } = await supabase
    .from('cohort_recommendations')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', agentType)
    .single();

  if (error || !rec) {
    return null;
  }

  const queue = rec.recommendation_queue as unknown as CohortRecommendation[];

  return {
    cohort: queue[rec.current_index] || null,
    suggestedRuleSets: rec.suggested_rule_sets as unknown as RuleSetSuggestion[],
    queuePosition: rec.current_index + 1,
    queueTotal: queue.length,
  };
}

/**
 * Store recommendation queue in database
 */
export async function storeRecommendations(
  supabase: SupabaseClient<Database>,
  workspaceId: string,
  agentType: AgentType,
  queue: CohortRecommendation[]
): Promise<void> {
  const suggestions = calculateRuleSuggestions(queue[0] || null, agentType);

  const { error } = await supabase.from('cohort_recommendations').upsert(
    {
      workspace_id: workspaceId,
      agent_type: agentType,
      recommendation_queue: queue as unknown as Json,
      current_index: 0,
      suggested_rule_sets: suggestions as unknown as Json,
      snapshot_date: new Date().toISOString().split('T')[0],
    },
    { onConflict: 'workspace_id,agent_type' }
  );

  if (error) {
    console.error(`[Recommendations] Failed to store recommendations:`, error);
    throw error;
  }

  console.log(
    `[Recommendations] Stored ${queue.length} recommendations for ${agentType} in workspace ${workspaceId}`
  );
}
