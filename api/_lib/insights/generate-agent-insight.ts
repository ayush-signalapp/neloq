/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Generate Agent Insight
 *
 * Generates a contextual "top insight" for an agent based on its current findings.
 * This insight is displayed on the Inbox tab's agent summary panel.
 *
 * Two generation modes:
 *   1. LLM-powered (primary): Produces structured "Headline + Bullets" via Claude/Gemini
 *   2. Rule-based (fallback): Simple single-sentence insights for zero-finding states
 *      or when the LLM is unavailable on first-ever run
 *
 * Staleness detection via fingerprint comparison avoids redundant LLM calls.
 */

import type { SupabaseClient } from '@supabase/supabase-js';

import { fetchAllRows } from '../inngest/functions/initial-sync/utils.js';
import { formatCurrencyCompact } from '../shared/format-currency.js';
import { toCanonicalCrmOptions } from '../shared/crm-options.js';
import { getDefaultInsightLLMProvider } from './llm/index.js';
import type {
  InsightContext,
  InsightLLMResponse,
  PipelineInsightData,
  FindingDetail,
} from './llm/types.js';
import { InsightResponseSchema } from './llm/types.js';

/**
 * Fetch deal amounts in batches to avoid PostgREST URL length overflow.
 * Used for resurrection cohorts where we can't use the agent-config-scoped RPC.
 */
async function batchedDealAmountSum(
  supabase: SupabaseClient,
  dealIds: string[],
  batchSize = 300
): Promise<number> {
  let total = 0;
  for (let i = 0; i < dealIds.length; i += batchSize) {
    const batch = dealIds.slice(i, i + batchSize);
    const { data } = await supabase.from('deals').select('amount').in('id', batch);
    total += (data || []).reduce((sum: number, d: any) => sum + (d.amount || 0), 0);
  }
  return total;
}

export interface AgentInsight {
  text: string;
  priority: 'high' | 'medium' | 'low';
}

interface FindingSummary {
  totalCount: number;
  totalValue: number;
  topCategory: string | null;
  recentCount: number; // Findings in last 48 hours
  categoryCount: Record<string, number>; // Count by current_signal_category
}

/**
 * Generate insight for Atlas (Deal Guardian)
 */
function generateAtlasInsight(summary: FindingSummary): AgentInsight {
  const { categoryCount, totalCount, totalValue, recentCount, topCategory } = summary;
  const competitorCount = categoryCount['Competitor'] || 0;
  const ghostingCount = categoryCount['Ghosting'] || 0;
  const stalledCount =
    (categoryCount['Stalled Pipeline'] || 0) + (categoryCount['Decision Blocked'] || 0);

  if (competitorCount > 0) {
    const valueInLakhs = (totalValue / 100000).toFixed(1);
    return {
      text: `${competitorCount} deal${competitorCount > 1 ? 's' : ''} showing competitor interest - worth ₹${valueInLakhs}L combined`,
      priority: 'high',
    };
  }

  if (recentCount >= 3) {
    return {
      text: `${recentCount} new deal risks detected in the last 48 hours - immediate attention recommended`,
      priority: 'high',
    };
  }

  if (ghostingCount > 0) {
    const valueInLakhs = (totalValue / 100000).toFixed(1);
    return {
      text: `${ghostingCount} deal${ghostingCount > 1 ? 's' : ''} going silent with ₹${valueInLakhs}L total value - review flagged concerns`,
      priority: ghostingCount >= 5 ? 'high' : 'medium',
    };
  }

  if (stalledCount > 0) {
    return {
      text: `${stalledCount} deal${stalledCount > 1 ? 's' : ''} showing slowed velocity - consider follow-up actions`,
      priority: 'medium',
    };
  }

  if (totalCount > 0 && topCategory) {
    return {
      text: `${totalCount} active finding${totalCount > 1 ? 's' : ''} - top concern: ${topCategory}`,
      priority: 'low',
    };
  }

  if (totalCount > 0) {
    return {
      text: `${totalCount} active finding${totalCount > 1 ? 's' : ''} to review`,
      priority: 'low',
    };
  }

  return {
    text: 'No active findings - pipeline looks healthy',
    priority: 'low',
  };
}

/**
 * Generate insight for Iris (Lead Monitor)
 */
function generateIrisInsight(summary: FindingSummary): AgentInsight {
  const { categoryCount, totalCount, recentCount, topCategory } = summary;
  const ghostingCount = categoryCount['Ghosting'] || 0;
  const stalledCount = (categoryCount['Stalled'] || 0) + (categoryCount['Decision Blocked'] || 0);

  if (recentCount >= 3) {
    return {
      text: `${recentCount} high-potential leads need attention in the last 48 hours - immediate outreach recommended`,
      priority: 'high',
    };
  }

  if (ghostingCount > 0 && stalledCount > 0) {
    return {
      text: `${ghostingCount} leads going cold and ${stalledCount} leads stalled - prioritize follow-up`,
      priority: 'high',
    };
  }

  if (stalledCount >= 5) {
    return {
      text: `${stalledCount} leads haven't been contacted in over a week - immediate follow-up recommended`,
      priority: 'high',
    };
  }

  if (ghostingCount > 0) {
    return {
      text: `${ghostingCount} lead${ghostingCount > 1 ? 's' : ''} going cold - consider immediate outreach`,
      priority: 'medium',
    };
  }

  if (stalledCount > 0) {
    return {
      text: `${stalledCount} lead${stalledCount > 1 ? 's' : ''} showing no recent engagement - follow-up recommended`,
      priority: 'medium',
    };
  }

  if (totalCount > 0 && topCategory) {
    return {
      text: `${totalCount} active lead finding${totalCount > 1 ? 's' : ''} - top concern: ${topCategory}`,
      priority: 'low',
    };
  }

  if (totalCount > 0) {
    return {
      text: `${totalCount} active lead finding${totalCount > 1 ? 's' : ''} to review`,
      priority: 'low',
    };
  }

  return {
    text: 'No active lead findings - engagement looks healthy',
    priority: 'low',
  };
}

/**
 * Generate insight for Phoenix (Deal Resurrection)
 */
function generatePhoenixInsight(summary: FindingSummary): AgentInsight {
  const { totalCount, totalValue } = summary;

  if (totalCount > 0) {
    const valueInLakhs = (totalValue / 100000).toFixed(1);
    if (totalValue > 0) {
      return {
        text: `Found ${totalCount} closed-lost deal${totalCount > 1 ? 's' : ''} worth ₹${valueInLakhs}L that may be worth revisiting`,
        priority: totalCount >= 3 ? 'high' : 'medium',
      };
    }
    return {
      text: `Found ${totalCount} closed-lost deal${totalCount > 1 ? 's' : ''} showing signals of renewed interest`,
      priority: totalCount >= 3 ? 'high' : 'medium',
    };
  }

  return {
    text: 'No resurrection opportunities detected yet - run analysis on closed deals',
    priority: 'low',
  };
}

/**
 * Generate insight for Ember (Lead Resurrection)
 */
function generateEmberInsight(summary: FindingSummary): AgentInsight {
  const { totalCount } = summary;

  if (totalCount > 0) {
    return {
      text: `${totalCount} cold lead${totalCount > 1 ? 's are' : ' is'} showing renewed interest based on recent activity`,
      priority: totalCount >= 3 ? 'high' : 'medium',
    };
  }

  return {
    text: 'No resurrection opportunities detected yet - run analysis on cold leads',
    priority: 'low',
  };
}

/**
 * Get finding summary for an agent
 */
async function getAgentFindingSummary(
  supabase: SupabaseClient,
  workspaceId: string,
  agentConfigurationId: string,
  agentType: string
): Promise<FindingSummary> {
  const now = new Date();
  const last48Hours = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();

  // Get active findings for this agent
  // Uses fetchAllRows to paginate past PostgREST max_rows (1,000).
  // A single agent config can have 4,000+ active findings.
  let findings: any[];
  try {
    findings = await fetchAllRows<any>(
      (from, to) =>
        supabase
          .from('findings')
          .select('id, current_signal_category, created_at, deal_id, lead_id')
          .eq('workspace_id', workspaceId)
          .eq('agent_configuration_id', agentConfigurationId)
          .eq('status', 'active')
          .range(from, to) as any
    );
  } catch (err) {
    console.error('[Generate Insight] Failed to fetch findings:', err);
    return {
      totalCount: 0,
      totalValue: 0,
      topCategory: null,
      recentCount: 0,
      categoryCount: {},
    };
  }

  // Count by current_signal_category
  const categoryCount: Record<string, number> = {};
  findings.forEach((f) => {
    if (f.current_signal_category) {
      categoryCount[f.current_signal_category] =
        (categoryCount[f.current_signal_category] || 0) + 1;
    }
  });

  // Find top category
  const topCategory = Object.entries(categoryCount).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  // Count recent findings (last 48 hours)
  const recentCount = findings.filter((f) => f.created_at >= last48Hours).length;

  // Get total value (for deals only) via RPC to avoid .in() URL overflow
  let totalValue = 0;
  if (agentType === 'active_deal_guardian' || agentType === 'deal_resurrection') {
    const { data: sumResult } = await supabase.rpc('sum_deal_value_for_findings', {
      p_workspace_id: workspaceId,
      p_agent_configuration_id: agentConfigurationId,
    });
    totalValue = Number(sumResult) || 0;
  }

  return {
    totalCount: findings.length,
    totalValue,
    topCategory,
    recentCount,
    categoryCount,
  };
}

// =============================================================================
// LLM-POWERED INSIGHT GENERATION
// =============================================================================

/**
 * Enriched finding data for LLM prompt context.
 * Extends the basic FindingSummary with entity names for richer insights.
 */
interface EnrichedFindingSummary {
  totalFindings: number;
  totalValue: number;
  recentCount: number;
  categoryBreakdown: Record<string, number>;
  topFindings: FindingDetail[];
  pipelineName: string | null;
}

/**
 * Get enriched finding summary with entity names (deal/lead names).
 * Used by LLM insight generation to produce specific, name-referencing insights.
 */
async function getEnrichedFindingSummary(
  supabase: SupabaseClient,
  workspaceId: string,
  agentConfigurationId: string,
  agentType: string
): Promise<EnrichedFindingSummary> {
  const now = new Date();
  const last48Hours = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
  const isDeal = agentType === 'active_deal_guardian';

  // Fetch active findings for this agent config
  // Uses fetchAllRows to paginate past PostgREST max_rows (1,000).
  let findings: any[];
  try {
    findings = await fetchAllRows<any>(
      (from, to) =>
        supabase
          .from('findings')
          .select('id, current_signal_category, created_at, deal_id, lead_id, confidence_score')
          .eq('workspace_id', workspaceId)
          .eq('agent_configuration_id', agentConfigurationId)
          .eq('status', 'active')
          .range(from, to) as any
    );
  } catch (err) {
    console.error('[Generate LLM Insight] Failed to fetch findings:', err);
    return {
      totalFindings: 0,
      totalValue: 0,
      recentCount: 0,
      categoryBreakdown: {},
      topFindings: [],
      pipelineName: null,
    };
  }

  // Category breakdown
  const categoryBreakdown: Record<string, number> = {};
  findings.forEach((f) => {
    if (f.current_signal_category) {
      categoryBreakdown[f.current_signal_category] =
        (categoryBreakdown[f.current_signal_category] || 0) + 1;
    }
  });

  // Recent count (last 48 hours)
  const recentCount = findings.filter((f) => f.created_at >= last48Hours).length;

  // Resolve entity names and values
  let totalValue = 0;
  const topFindings: FindingDetail[] = [];

  if (isDeal) {
    // totalValue via RPC (avoids .in() with thousands of IDs exceeding URL limit)
    const { data: sumResult } = await supabase.rpc('sum_deal_value_for_findings', {
      p_workspace_id: workspaceId,
      p_agent_configuration_id: agentConfigurationId,
    });
    totalValue = Number(sumResult) || 0;

    // topFindings: only fetch deal details for top candidates (avoids URL overflow)
    const topCandidates = findings
      .filter((f) => f.deal_id)
      .sort((a, b) => (b.confidence_score || 0) - (a.confidence_score || 0))
      .slice(0, 100);

    const candidateDealIds = [...new Set(topCandidates.map((f) => f.deal_id))];

    if (candidateDealIds.length > 0) {
      const { data: deals } = await supabase
        .from('deals')
        .select('id, deal_name, amount')
        .in('id', candidateDealIds);

      const dealMap = new Map((deals || []).map((d: any) => [d.id, d]));

      // Re-sort by value then confidence, take top 10
      const sortedFindings = topCandidates
        .sort((a, b) => {
          const dealA = dealMap.get(a.deal_id);
          const dealB = dealMap.get(b.deal_id);
          const valDiff = (dealB?.amount || 0) - (dealA?.amount || 0);
          if (valDiff !== 0) return valDiff;
          return (b.confidence_score || 0) - (a.confidence_score || 0);
        })
        .slice(0, 10);

      // Deduplicate by deal_id (keep first = highest value/confidence)
      const seenDealIds = new Set<string>();
      for (const f of sortedFindings) {
        if (seenDealIds.has(f.deal_id)) continue;
        seenDealIds.add(f.deal_id);
        const deal = dealMap.get(f.deal_id);
        topFindings.push({
          signalCategory: f.current_signal_category || 'Unknown',
          entityName: deal?.deal_name || null,
          valueAtStake: deal?.amount || null,
        });
      }
    }
  } else {
    // Iris: only fetch lead details for top candidates (avoids URL overflow)
    const topCandidates = findings
      .filter((f) => f.lead_id)
      .sort((a, b) => (b.confidence_score || 0) - (a.confidence_score || 0))
      .slice(0, 100);

    const candidateLeadIds = [...new Set(topCandidates.map((f) => f.lead_id))];

    if (candidateLeadIds.length > 0) {
      const { data: leads } = (await supabase
        .from('leads')
        .select('id, company_name, first_name, last_name')
        .in('id', candidateLeadIds)) as { data: any[] | null; error: any };

      const leadMap = new Map((leads || []).map((l: any) => [l.id, l]));

      const sortedFindings = topCandidates.slice(0, 10);
      const seenLeadIds = new Set<string>();
      for (const f of sortedFindings) {
        if (seenLeadIds.has(f.lead_id)) continue;
        seenLeadIds.add(f.lead_id);
        const lead = leadMap.get(f.lead_id);
        const contactName = [lead?.first_name, lead?.last_name].filter(Boolean).join(' ');
        const entityName = contactName
          ? lead?.company_name
            ? `${contactName} (${lead.company_name})`
            : contactName
          : lead?.company_name || null;
        topFindings.push({
          signalCategory: f.current_signal_category || 'Unknown',
          entityName,
          valueAtStake: null,
        });
      }
    }
  }

  // Resolve pipeline name for Atlas
  let pipelineName: string | null = null;
  if (isDeal) {
    const { data: config } = await supabase
      .from('agent_configurations')
      .select('pipeline_id')
      .eq('id', agentConfigurationId)
      .single();

    if (config?.pipeline_id) {
      const { data: pipelineAttr } = (await supabase
        .from('crm_attributes')
        .select('options')
        .eq('workspace_id', workspaceId)
        .eq('attribute_schema_key', 'pipeline')
        .eq('resource_type', 'deal')
        .single()) as { data: { options: unknown } | null; error: any };

      if (pipelineAttr?.options) {
        const options = toCanonicalCrmOptions(pipelineAttr.options);
        const match = options.find((opt) => opt.value === config.pipeline_id);
        pipelineName = match?.label || null;
      }
    }
  }

  return {
    totalFindings: findings.length,
    totalValue,
    recentCount,
    categoryBreakdown,
    topFindings,
    pipelineName,
  };
}

/**
 * Get workspace currency code from workspace settings.
 * Falls back to 'INR' if not configured.
 */
async function getWorkspaceCurrency(
  supabase: SupabaseClient,
  workspaceId: string
): Promise<string> {
  const { data } = (await supabase
    .from('workspaces')
    .select('currency')
    .eq('id', workspaceId)
    .single()) as { data: { currency: string | null } | null; error: any };

  return data?.currency || 'INR';
}

/**
 * Compute a fingerprint of the current findings state for staleness detection.
 *
 * Format: "count|cat1:n1,cat2:n2|id1,id2,id3"
 *   - count: total active findings
 *   - categories: sorted category:count pairs
 *   - top entity IDs: sorted top 10 finding IDs (stable identifier)
 */
function computeInsightFingerprint(
  findings: Array<{ id: string; current_signal_category: string | null }>
): string {
  const count = findings.length;

  // Category breakdown (sorted for stability)
  const categories: Record<string, number> = {};
  findings.forEach((f) => {
    if (f.current_signal_category) {
      categories[f.current_signal_category] = (categories[f.current_signal_category] || 0) + 1;
    }
  });
  const categoryStr = Object.entries(categories)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}:${v}`)
    .join(',');

  // Top IDs (sorted, capped at 20 for reasonable fingerprint size)
  const topIds = findings
    .map((f) => f.id)
    .sort()
    .slice(0, 20)
    .join(',');

  return `${count}|${categoryStr}|${topIds}`;
}

/**
 * Check if the insight needs regeneration by comparing the current findings
 * fingerprint against the stored one.
 *
 * Returns true if findings have changed (staleness detected), false if identical.
 */
export async function hasInsightChanged(
  supabase: SupabaseClient,
  workspaceId: string,
  agentConfigurationId: string
): Promise<boolean> {
  // Get current fingerprint from stored value
  const { data: config } = (await supabase
    .from('agent_configurations')
    .select('insight_fingerprint')
    .eq('id', agentConfigurationId)
    .single()) as { data: { insight_fingerprint: string | null } | null; error: any };

  const storedFingerprint = config?.insight_fingerprint || null;

  // Get current active findings (lightweight query — only id + current_signal_category)
  let findings: any[];
  try {
    findings = await fetchAllRows<any>(
      (from, to) =>
        supabase
          .from('findings')
          .select('id, current_signal_category')
          .eq('workspace_id', workspaceId)
          .eq('agent_configuration_id', agentConfigurationId)
          .eq('status', 'active')
          .range(from, to) as any
    );
  } catch (err) {
    console.error('[Insight Staleness] Failed to fetch findings:', err);
    // On error, assume changed to be safe (will trigger regeneration)
    return true;
  }

  const currentFingerprint = computeInsightFingerprint(findings);

  if (storedFingerprint === currentFingerprint) {
    console.log(
      `[Insight Staleness] Fingerprint unchanged for config ${agentConfigurationId} — skipping regeneration`
    );
    return false;
  }

  console.log(
    `[Insight Staleness] Fingerprint changed for config ${agentConfigurationId} — regeneration needed`
  );
  return true;
}

/**
 * Convert LLM structured response into stored text format.
 *
 * Atlas (with pipeline): "Pipeline Name\nHeadline text\n• Bullet 1\n• Bullet 2"
 * Iris (no pipeline):    "Headline text\n• Bullet 1\n• Bullet 2"
 *
 * Also strips em dashes from LLM output and determines priority from findings data.
 */
export function formatInsightForStorage(
  response: InsightLLMResponse,
  pipelineName: string | null,
  categoryBreakdown: Record<string, number>,
  totalFindings: number,
  recentCount: number
): AgentInsight {
  // Strip em dashes from all text
  const cleanText = (s: string): string =>
    s
      .replace(/\u2014/g, ',') // em dash → comma
      .replace(/\u2013/g, '-') // en dash → hyphen
      .trim();

  // Cap lengths
  const headline = cleanText(response.headline).slice(0, 200);
  const bullets = response.bullets
    .map((b) => cleanText(b).slice(0, 500))
    .filter((b) => b.length > 0);

  // Build formatted text
  const parts: string[] = [];
  if (pipelineName) {
    parts.push(pipelineName);
  }
  parts.push(headline);
  for (const bullet of bullets) {
    parts.push(`• ${bullet}`);
  }

  const text = parts.join('\n');

  // Determine priority from findings data
  const competitorCount = categoryBreakdown['Competitor'] || 0;
  const ghostingCount = categoryBreakdown['Ghosting'] || 0;
  let priority: 'high' | 'medium' | 'low' = 'low';

  if (competitorCount > 0 || recentCount >= 3 || ghostingCount >= 5) {
    priority = 'high';
  } else if (ghostingCount > 0 || totalFindings >= 5) {
    priority = 'medium';
  } else if (totalFindings > 0) {
    priority = 'low';
  }

  return { text, priority };
}

/**
 * Generate LLM-powered insight and store it.
 *
 * This is the primary insight generation path. It:
 * 1. Gathers enriched finding data (with entity names)
 * 2. Calls the LLM provider (provider handles timeout + retry internally)
 * 3. Validates and normalizes the response
 * 4. Stores the insight + fingerprint in agent_configurations
 *
 * On LLM failure:
 * - If a previous insight exists: keeps it (does NOT overwrite)
 * - If no previous insight: falls back to rule-based generateAndStoreAgentInsight()
 */
export async function generateAndStoreLLMInsight(
  supabase: SupabaseClient,
  workspaceId: string,
  agentConfigurationId: string,
  agentType: string
): Promise<AgentInsight> {
  // Only Atlas and Iris get LLM insights
  if (agentType !== 'active_deal_guardian' && agentType !== 'active_lead_monitor') {
    return generateAndStoreAgentInsight(supabase, workspaceId, agentConfigurationId, agentType);
  }

  // Get enriched data
  const enriched = await getEnrichedFindingSummary(
    supabase,
    workspaceId,
    agentConfigurationId,
    agentType
  );

  // If zero findings, use rule-based (no point calling LLM for "pipeline looks healthy")
  if (enriched.totalFindings === 0) {
    return generateAndStoreAgentInsight(supabase, workspaceId, agentConfigurationId, agentType);
  }

  // Get workspace currency for value formatting
  const currencyCode = await getWorkspaceCurrency(supabase, workspaceId);

  // Build LLM context
  const pipelineData: PipelineInsightData = {
    pipelineName: enriched.pipelineName,
    totalFindings: enriched.totalFindings,
    categoryBreakdown: enriched.categoryBreakdown,
    totalValueAtStake: formatCurrencyCompact(enriched.totalValue, currencyCode),
    recentCount: enriched.recentCount,
    topFindings: enriched.topFindings,
  };

  const context: InsightContext = {
    agentType: agentType as 'active_deal_guardian' | 'active_lead_monitor',
    workspaceCurrency: currencyCode,
    pipelines: [pipelineData],
  };

  // Check if previous insight exists (for failure fallback decision)
  const { data: existingConfig } = (await supabase
    .from('agent_configurations')
    .select('top_insight_text')
    .eq('id', agentConfigurationId)
    .single()) as { data: { top_insight_text: string | null } | null; error: any };

  const hasPreviousInsight = Boolean(existingConfig?.top_insight_text);

  // Call LLM provider
  let llmResponse: InsightLLMResponse;
  try {
    const provider = getDefaultInsightLLMProvider();
    llmResponse = await provider.generateInsight(context);
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Unknown LLM error';
    console.error(`[Generate LLM Insight] LLM call failed: ${errorMsg}`);

    if (hasPreviousInsight) {
      // Keep existing insight — do NOT call .update()
      console.warn(
        `[Generate LLM Insight] Retaining previous insight for config ${agentConfigurationId}`
      );
      return { text: existingConfig!.top_insight_text!, priority: 'low' };
    }

    // No previous insight (first-ever run) — fall back to rule-based
    console.warn(`[Generate LLM Insight] Falling back to rule-based for first-ever insight`);
    return generateAndStoreAgentInsight(supabase, workspaceId, agentConfigurationId, agentType);
  }

  // Validate LLM response schema
  const validation = InsightResponseSchema.safeParse(llmResponse);
  if (!validation.success) {
    console.error(`[Generate LLM Insight] Schema validation failed: ${validation.error.message}`);

    if (hasPreviousInsight) {
      console.warn(`[Generate LLM Insight] Retaining previous insight after validation failure`);
      return { text: existingConfig!.top_insight_text!, priority: 'low' };
    }

    return generateAndStoreAgentInsight(supabase, workspaceId, agentConfigurationId, agentType);
  }

  // Format for storage — cast validated data to our interface type
  const validatedResponse: InsightLLMResponse = {
    headline: validation.data.headline,
    bullets: validation.data.bullets,
  };
  const insight = formatInsightForStorage(
    validatedResponse,
    enriched.pipelineName,
    enriched.categoryBreakdown,
    enriched.totalFindings,
    enriched.recentCount
  );

  // Compute new fingerprint
  let currentFindings: any[];
  try {
    currentFindings = await fetchAllRows<any>(
      (from, to) =>
        supabase
          .from('findings')
          .select('id, current_signal_category')
          .eq('workspace_id', workspaceId)
          .eq('agent_configuration_id', agentConfigurationId)
          .eq('status', 'active')
          .range(from, to) as any
    );
  } catch (err) {
    console.error('[Generate Insight] Failed to fetch findings for fingerprint:', err);
    currentFindings = [];
  }

  const newFingerprint = computeInsightFingerprint(currentFindings);

  // Store insight + fingerprint (targeted .update() — only insight columns)
  const { error: updateError } = await supabase
    .from('agent_configurations')
    .update({
      top_insight_text: insight.text,
      top_insight_priority: insight.priority,
      last_insight_computed_at: new Date().toISOString(),
      insight_fingerprint: newFingerprint,
    })
    .eq('id', agentConfigurationId);

  if (updateError) {
    console.error('[Generate LLM Insight] Failed to store insight:', updateError);
  } else {
    console.log(
      `[Generate LLM Insight] Stored LLM insight for ${agentType}: "${insight.text.slice(0, 80)}..." (${insight.priority})`
    );
  }

  return insight;
}

// =============================================================================
// RULE-BASED INSIGHT GENERATION (FALLBACK)
// =============================================================================

/**
 * Generate and store insight for an agent (rule-based fallback)
 *
 * Used for:
 * - Zero-finding states ("pipeline looks healthy")
 * - Phoenix/Ember resurrection agents (no LLM needed)
 * - First-ever run when LLM fails
 */
export async function generateAndStoreAgentInsight(
  supabase: SupabaseClient,
  workspaceId: string,
  agentConfigurationId: string,
  agentType: string
): Promise<AgentInsight> {
  // Get finding summary
  const summary = await getAgentFindingSummary(
    supabase,
    workspaceId,
    agentConfigurationId,
    agentType
  );

  // Generate insight based on agent type
  let insight: AgentInsight;
  switch (agentType) {
    case 'active_deal_guardian':
      insight = generateAtlasInsight(summary);
      break;
    case 'active_lead_monitor':
      insight = generateIrisInsight(summary);
      break;
    case 'deal_resurrection':
      insight = generatePhoenixInsight(summary);
      break;
    case 'lead_resurrection':
      insight = generateEmberInsight(summary);
      break;
    default:
      insight = { text: 'No insights available', priority: 'low' };
  }

  // Store insight in agent_configurations
  const { error } = await supabase
    .from('agent_configurations')
    .update({
      top_insight_text: insight.text,
      top_insight_priority: insight.priority,
      last_insight_computed_at: new Date().toISOString(),
    })
    .eq('id', agentConfigurationId);

  if (error) {
    console.error('[Generate Insight] Failed to store insight:', error);
  } else {
    console.log(
      `[Generate Insight] Stored insight for ${agentType}: "${insight.text}" (${insight.priority})`
    );
  }

  return insight;
}

/**
 * Generate AI summary bullets for a resurrection run
 * Called after resurrection analysis completes
 */
export async function generateResurrectionSummaryBullets(
  supabase: SupabaseClient,
  workspaceId: string,
  cohortId: string,
  agentType: string
): Promise<string[]> {
  // Get findings for this cohort
  let findings: any[];
  try {
    findings = await fetchAllRows<any>(
      (from, to) =>
        supabase
          .from('findings')
          .select('id, current_signal_category, deal_id, lead_id')
          .eq('workspace_id', workspaceId)
          .eq('resurrection_cohort_id', cohortId)
          .eq('status', 'active')
          .range(from, to) as any
    );
  } catch (err) {
    console.error('[Resurrection Summary] Failed to fetch findings:', err);
    return ['No opportunities found in this cohort'];
  }

  if (findings.length === 0) {
    return ['No opportunities found in this cohort'];
  }

  const bullets: string[] = [];
  const isDeal = agentType === 'deal_resurrection';

  // Get entity details
  if (isDeal) {
    const dealIds = findings.filter((f) => f.deal_id).map((f) => f.deal_id);
    if (dealIds.length > 0) {
      const totalValue = await batchedDealAmountSum(supabase, dealIds);
      const valueInLakhs = (totalValue / 100000).toFixed(1);

      if (totalValue > 0) {
        bullets.push(
          `${findings.length} deals worth ₹${valueInLakhs}L identified for re-engagement`
        );
      } else {
        bullets.push(`${findings.length} deals identified for re-engagement`);
      }
    }
  } else {
    bullets.push(`${findings.length} leads showing renewed interest`);
  }

  // Group by signal category
  const categoryCount: Record<string, number> = {};
  findings.forEach((f) => {
    if (f.current_signal_category) {
      categoryCount[f.current_signal_category] =
        (categoryCount[f.current_signal_category] || 0) + 1;
    }
  });

  // Add top categories as bullets
  const topCategories = Object.entries(categoryCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);

  for (const [category, count] of topCategories) {
    if (isDeal) {
      bullets.push(
        `${count} ${isDeal ? 'deal' : 'lead'}${count > 1 ? 's' : ''} flagged for ${category.toLowerCase()}`
      );
    } else {
      bullets.push(
        `${count} lead${count > 1 ? 's' : ''} showing ${category.toLowerCase()} signals`
      );
    }
  }

  // Store bullets in resurrection_outcome_snapshots
  const { error: updateError } = await supabase
    .from('resurrection_outcome_snapshots')
    .update({
      ai_summary_bullets: bullets,
    })
    .eq('resurrection_cohort_id', cohortId);

  if (updateError) {
    console.error('[Generate Summary Bullets] Failed to store bullets:', updateError);
  } else {
    console.log(
      `[Generate Summary Bullets] Stored ${bullets.length} bullets for cohort ${cohortId}`
    );
  }

  return bullets;
}
