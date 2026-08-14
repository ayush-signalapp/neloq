/**
 * Insight LLM Prompts
 *
 * System and user prompts for generating structured agent insights.
 * Output: JSON with headline + bullets, no em dashes.
 */

import type { InsightContext, PipelineInsightData } from './types.js';

// =============================================================================
// SYSTEM PROMPT
// =============================================================================

export function buildInsightSystemPrompt(): string {
  return `You are a sales intelligence analyst generating a concise summary for a sales manager.

Your task: Analyze the findings data provided and produce a structured JSON insight.

OUTPUT FORMAT (strict JSON only, no markdown):
{
  "headline": "One short sentence capturing the most important pattern or risk",
  "bullets": [
    "Bullet 1: a nuanced insight, 1-2 sentences",
    "Bullet 2: another insight, referencing specific deal/lead names where relevant",
    "Bullet 3: optional, only if there is a distinct third pattern"
  ]
}

RULES:
- Headline: 1 short sentence (under 120 characters), direct and actionable
- Bullets: 2-4 items, each 1-2 sentences, specific and nuanced
- Reference specific deal/lead names when provided — managers want to know which deals need attention
- Tone: direct, professional, actionable. No jargon, no filler
- NEVER use em dashes (— or –). Use commas, periods, or hyphens (-) instead
- NEVER use emojis
- If there are competitor signals, highlight them prominently
- If deals/leads are going silent (ghosting), frame it as urgency
- Prioritize recent patterns (last 48 hours) over older ones
- Output ONLY the JSON object, no explanation or commentary`;
}

// =============================================================================
// ATLAS (DEAL GUARDIAN) PROMPT
// =============================================================================

export function buildAtlasInsightPrompt(data: PipelineInsightData): string {
  const lines: string[] = [];

  lines.push('## Deal Guardian Findings Summary');
  lines.push('');

  if (data.pipelineName) {
    lines.push(`Pipeline: ${data.pipelineName}`);
  }

  lines.push(`Total active findings: ${data.totalFindings}`);

  if (data.totalValueAtStake) {
    lines.push(`Total value at stake: ${data.totalValueAtStake}`);
  }

  if (data.recentCount > 0) {
    lines.push(`New findings in last 48 hours: ${data.recentCount}`);
  }

  // Category breakdown
  const categories = Object.entries(data.categoryBreakdown);
  if (categories.length > 0) {
    lines.push('');
    lines.push('### Breakdown by signal category:');
    for (const [category, count] of categories.sort((a, b) => b[1] - a[1])) {
      lines.push(`- ${category}: ${count}`);
    }
  }

  // Top findings with entity names
  if (data.topFindings.length > 0) {
    lines.push('');
    lines.push('### Top deals requiring attention:');
    for (const finding of data.topFindings) {
      const name = finding.entityName || 'Unknown deal';
      const value = finding.valueAtStake ? ` (value: ${finding.valueAtStake})` : '';
      lines.push(`- ${name}: ${finding.signalCategory}${value}`);
    }
  }

  return lines.join('\n');
}

// =============================================================================
// IRIS (LEAD MONITOR) PROMPT
// =============================================================================

export function buildIrisInsightPrompt(data: PipelineInsightData): string {
  const lines: string[] = [];

  lines.push('## Lead Monitor Findings Summary');
  lines.push('');
  lines.push(`Total active findings: ${data.totalFindings}`);

  if (data.recentCount > 0) {
    lines.push(`New findings in last 48 hours: ${data.recentCount}`);
  }

  // Category breakdown
  const categories = Object.entries(data.categoryBreakdown);
  if (categories.length > 0) {
    lines.push('');
    lines.push('### Breakdown by signal category:');
    for (const [category, count] of categories.sort((a, b) => b[1] - a[1])) {
      lines.push(`- ${category}: ${count}`);
    }
  }

  // Top findings with entity names
  if (data.topFindings.length > 0) {
    lines.push('');
    lines.push('### Top leads requiring attention:');
    for (const finding of data.topFindings) {
      const name = finding.entityName || 'Unknown lead';
      lines.push(`- ${name}: ${finding.signalCategory}`);
    }
  }

  return lines.join('\n');
}

// =============================================================================
// AGGREGATED PROMPT — for initial sync with high finding counts (>50)
// =============================================================================

export function buildAggregatedInsightPrompt(
  data: PipelineInsightData,
  agentType: 'active_deal_guardian' | 'active_lead_monitor'
): string {
  const lines: string[] = [];
  const entityLabel = agentType === 'active_deal_guardian' ? 'Deal' : 'Lead';

  lines.push(`## ${entityLabel} Agent Findings Summary (Aggregated)`);
  lines.push('');
  lines.push(`Total active findings: ${data.totalFindings}`);

  if (data.pipelineName) {
    lines.push(`Pipeline: ${data.pipelineName}`);
  }

  if (data.totalValueAtStake) {
    lines.push(`Total value at stake: ${data.totalValueAtStake}`);
  }

  if (data.recentCount > 0) {
    lines.push(`New findings in last 48 hours: ${data.recentCount}`);
  }

  // Category breakdown only — no individual names for large sets
  const categories = Object.entries(data.categoryBreakdown);
  if (categories.length > 0) {
    lines.push('');
    lines.push('### Breakdown by signal category:');
    for (const [category, count] of categories.sort((a, b) => b[1] - a[1])) {
      const pct = ((count / data.totalFindings) * 100).toFixed(0);
      lines.push(`- ${category}: ${count} (${pct}%)`);
    }
  }

  lines.push('');
  lines.push(
    'Note: This is an aggregated summary. Focus on pattern-level insights rather than individual items.'
  );

  return lines.join('\n');
}

// =============================================================================
// FULL PROMPT BUILDER — assembles system + user prompt
// =============================================================================

export function buildInsightUserPrompt(context: InsightContext): string {
  const pipeline = context.pipelines[0]; // Each call is per-pipeline for Atlas
  if (!pipeline) {
    return 'No findings data available.';
  }

  const isAggregated = pipeline.totalFindings > 50;

  if (isAggregated) {
    return buildAggregatedInsightPrompt(pipeline, context.agentType);
  }

  if (context.agentType === 'active_deal_guardian') {
    return buildAtlasInsightPrompt(pipeline);
  }

  return buildIrisInsightPrompt(pipeline);
}
