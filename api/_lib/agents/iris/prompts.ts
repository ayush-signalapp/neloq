/**
 * Iris Agent LLM Prompts
 *
 * Prompts for lead activity analysis:
 * - System prompt (shared for both flows)
 * - Initial sync prompt (all activities, first-time analysis)
 * - Daily sync prompt (new activities only, with previous context)
 */

import type {
  ActivityForAnalysis,
  LLMAnalysisOptions,
  LeadWithEnhancedSignals,
  AnalyzedActivity,
} from './types.js';

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Format date for display in prompts
 */
function formatDate(dateString: string): string {
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      month: '2-digit',
      day: '2-digit',
      year: '2-digit',
    });
  } catch {
    return dateString;
  }
}

// =============================================================================
// SYSTEM PROMPT
// =============================================================================

/**
 * Build system prompt for lead activity analysis
 *
 * This is shared for both Initial Sync and Daily Sync flows.
 * Contains tag definitions, assignment rules, and output format.
 */
export function buildSystemPrompt(options?: LLMAnalysisOptions): string {
  const competitorSection = options?.competitors?.length
    ? `
## Competitor Names to Watch
The following competitor company names are configured for tracking. If ANY of these are mentioned (case-insensitive), tag as "competitor_active":
${options.competitors.map((c) => `- ${c}`).join('\n')}
`
    : '';

  const customKeywordsSection = options?.customKeywords?.length
    ? `
## Custom Keywords to Track
The following keywords are configured for tracking. If ANY are mentioned (case-insensitive), tag as "custom_keyword_detected":
${options.customKeywords.map((k) => `- ${k}`).join('\n')}
`
    : '';

  return `You are an expert sales intelligence analyst. Analyze sales activity notes to detect semantic signals indicating risk, opportunity, or important context.

## Semantic Tags (ONLY use these - apply conservatively)

### Risk Tags
- ghosting_risk: No response to MULTIPLE outreach attempts (requires evidence of unanswered contact)
- budget_concern: EXPLICIT pricing/budget pushback or mention of budget freeze
- competitor_active: Competitor company explicitly mentioned by name

### Opportunity Tags
- decision_maker_engaged: Direct communication with decision maker, VP, C-level, or budget holder
- positive_momentum: Clear enthusiasm, praise, or explicit forward movement
- urgency_detected: EXPLICIT time-sensitive language ("need this by", "deadline is", "urgent")
- next_step_clear: Specific action items or meeting scheduled with date/time
- buying_signal: EXPLICIT interest in purchasing, requesting pricing/proposal, or commitment to move forward (NOT just scheduling a meeting)

### Informational Tags
- meeting_scheduled: Future meeting/call explicitly scheduled with date/time
- technical_discussion: Technical requirements, integrations, or specifications discussed
- custom_keyword_detected: Configured keyword found (see section below if configured)
${competitorSection}${customKeywordsSection}

## Tag Assignment Rules
- Only assign tags when CLEAR evidence exists in the text
- Do NOT infer tags from vague or ambiguous language
- Quality over quantity: fewer accurate tags > many uncertain tags

## Output Constraints
- All reasoning fields: max 150 characters
- narrative_summary: max 300 characters
- finding_explanation: max 300 characters

## Response Format
Respond with valid JSON only. No markdown, no explanation outside JSON.`;
}

// =============================================================================
// INITIAL SYNC PROMPT
// =============================================================================

/**
 * Build prompt for initial sync (first-time analysis of all activities)
 *
 * Used when:
 * - Agent is first enabled for a workspace
 * - Lead has never been analyzed before
 * - Re-analysis is requested
 */
export function buildInitialSyncPrompt(
  lead: LeadWithEnhancedSignals,
  activities: ActivityForAnalysis[],
  taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
  options?: LLMAnalysisOptions,
  customFieldBlock?: string | null
): string {
  const activitiesList = activities
    .map(
      (a, i) => `
### ${i + 1}. ${formatDate(a.activity_timestamp)} [${a.activity_category}] ${a.activity_direction ? `(${a.activity_direction})` : ''}
ID: ${a.id}
${a.activity_notes}
`
    )
    .join('\n');

  return `## Lead Information
- Name: ${lead.full_name || 'Unknown'}
- Company: ${lead.company_name || 'Unknown'}
- Status: ${lead.status || 'Unknown'}
- Days in Status: ${lead.signals.days_in_status ?? 'Unknown'}
${customFieldBlock ? '\n' + customFieldBlock : ''}
## Engagement Metrics
- Total Activities: ${activities.length}
- Response Ratio: ${lead.signals.response_ratio.toFixed(2)} (inbound/outbound)
- Last Activity: ${lead.signals.last_activity_at ? formatDate(lead.signals.last_activity_at) : 'None'}
- Days Since Last Activity: ${lead.signals.activity_gap_days ?? 'N/A'}

## Task Status
- Has Future Task: ${taskContext.hasFutureTask ? 'Yes' : 'No'}
- Next Task: ${taskContext.nextTaskAt ? formatDate(taskContext.nextTaskAt) : 'None scheduled'}
- Overdue Tasks: ${taskContext.overdueTaskCount}

## Activities to Analyze
${activitiesList}

## Instructions
Analyze ALL activities listed above. For each activity, identify semantic tags and sentiment.
Then provide an overall assessment of lead engagement.

## Output Field Definitions
- overall_sentiment: The trajectory of engagement across all activities
  - "positive": Enthusiastic, moving forward, good signals
  - "negative": Problems, blockers, declining interest
  - "neutral": Informational, no strong signals
  - "mixed": Both positive and negative signals present
  - "declining": Was positive, now trending negative

- narrative_summary: 2-3 sentence summary of lead engagement trajectory for record display

- confidence_score: Your confidence in the analysis (0.4 to 0.95)
  - Higher if: clear evidence, multiple supporting signals, explicit language
  - Lower if: ambiguous language, single weak signal, inference required

- requires_finding: Set to true ONLY when ALL conditions met:
  1. HIGH-IMPACT signal detected (competitor_active, budget_concern, ghosting_risk, buying_signal, decision_maker_engaged)
  2. Signal is ACTIONABLE (suggests specific action for rep)
  3. Clear evidence exists (not inferred)

- finding_category: (Only if requires_finding=true) Risk or opportunity category
  - Risk: "Ghosting", "Competitor", "Budget"
  - Opportunity: "Urgency", "Momentum", "Decision Maker", "Ready to Engage"

- finding_explanation: (Only if requires_finding=true) Specific explanation of the signal detected and recommended action. Do NOT summarize overall history - focus on the finding only.

## Response Schema
{
  "activity_results": [
    { "activity_id": "uuid", "semantic_tags": ["tag1"], "sentiment_score": 0.5 }
  ],
  "overall_sentiment": "positive|negative|neutral|mixed|declining",
  "narrative_summary": "2-3 sentences describing engagement trajectory",
  "all_tags_detected": ["tag1", "tag2"],
  "requires_finding": false,
  "finding_category": "Ghosting|Competitor|Budget|Urgency|Momentum|Decision Maker|Ready to Engage|null",
  "finding_explanation": "Specific signal explanation if finding required|null",
  "confidence_score": 0.75${options?.customKeywords?.length ? ',\n  "custom_keywords_found": []' : ''}${options?.competitors?.length ? ',\n  "competitors_mentioned": []' : ''}
}

Respond with JSON only:`;
}

// =============================================================================
// DAILY SYNC PROMPT
// =============================================================================

/**
 * Build prompt for daily sync (incremental analysis of new activities)
 *
 * Used when:
 * - Nightly sync processes new activities
 * - Lead already has previous analysis context
 *
 * Key differences from initial sync:
 * - Includes previously analyzed activities as dated timeline (for context)
 * - Only analyzes NEW activities
 * - Detects sentiment SHIFT from previous state
 */
export function buildDailySyncPrompt(
  lead: LeadWithEnhancedSignals,
  newActivities: ActivityForAnalysis[],
  previouslyAnalyzedActivities: AnalyzedActivity[],
  taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
  options?: LLMAnalysisOptions,
  customFieldBlock?: string | null
): string {
  const previousSentiment = lead.signals.existing_sentiment_label || 'neutral';

  const previousActivitiesList =
    previouslyAnalyzedActivities.length > 0
      ? previouslyAnalyzedActivities
          .map(
            (a) =>
              `- ${formatDate(a.activity_timestamp)} [${a.activity_category}]: ${a.semantic_tags?.length ? a.semantic_tags.join(', ') : 'no tags'}`
          )
          .join('\n')
      : '- No previous activities analyzed';

  const newActivitiesList = newActivities
    .map(
      (a, i) => `
### ${i + 1}. ${formatDate(a.activity_timestamp)} [${a.activity_category}] ${a.activity_direction ? `(${a.activity_direction})` : ''}
ID: ${a.id}
${a.activity_notes}
`
    )
    .join('\n');

  return `## Lead Information
- Name: ${lead.full_name || 'Unknown'}
- Company: ${lead.company_name || 'Unknown'}
- Status: ${lead.status || 'Unknown'}
- Days in Status: ${lead.signals.days_in_status ?? 'Unknown'}
${customFieldBlock ? '\n' + customFieldBlock : ''}
## Task Status
- Has Future Task: ${taskContext.hasFutureTask ? 'Yes' : 'No'}
- Overdue Tasks: ${taskContext.overdueTaskCount}

## Previously Analyzed Activities (for context - DO NOT re-analyze)
Current Overall Sentiment: ${previousSentiment}
${previousActivitiesList}

## NEW Activities to Analyze
${newActivitiesList}

## Instructions
1. Analyze ONLY the NEW activities listed above
2. Consider the previously analyzed activities for context when assessing trajectory
3. Detect if overall sentiment has SHIFTED from "${previousSentiment}"
4. Create finding only if HIGH-IMPACT signal detected or significant sentiment shift

## Output Field Definitions
- overall_sentiment: Updated trajectory considering full history (previous + new)
  - "positive", "negative", "neutral", "mixed", "declining"

- narrative_summary: Updated 2-3 sentence summary considering FULL history (previous + new activities)

- is_sentiment_shift: true if sentiment changed significantly from "${previousSentiment}"

- shift_explanation: (If is_sentiment_shift=true) What changed and why

- confidence_score: Your confidence in the analysis (0.4 to 0.95)

- requires_finding: Set to true ONLY when HIGH-IMPACT signal in NEW activities

- finding_category: (Only if requires_finding=true) The category of signal detected

- finding_explanation: (Only if requires_finding=true) Specific explanation of the NEW signal detected. Focus on what triggered this finding.

## Response Schema
{
  "activity_results": [
    { "activity_id": "uuid", "semantic_tags": ["tag1"], "sentiment_score": 0.5 }
  ],
  "overall_sentiment": "positive|negative|neutral|mixed|declining",
  "narrative_summary": "Updated summary considering full history",
  "all_tags_detected": ["tag1", "tag2"],
  "is_sentiment_shift": false,
  "shift_explanation": "What changed and why|null",
  "requires_finding": false,
  "finding_category": "Ghosting|Competitor|Budget|Urgency|Momentum|Decision Maker|Ready to Engage|null",
  "finding_explanation": "Specific signal explanation|null",
  "confidence_score": 0.75${options?.customKeywords?.length ? ',\n  "custom_keywords_found": []' : ''}${options?.competitors?.length ? ',\n  "competitors_mentioned": []' : ''}
}

Respond with JSON only:`;
}

// =============================================================================
// OUTPUT SCHEMA (for structured output validation)
// =============================================================================

export const BATCH_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    activity_results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          activity_id: { type: 'string' },
          semantic_tags: { type: 'array', items: { type: 'string' } },
          sentiment_score: { type: 'number', minimum: -1, maximum: 1 },
        },
        required: ['activity_id', 'semantic_tags', 'sentiment_score'],
      },
    },
    overall_sentiment: {
      type: 'string',
      enum: ['positive', 'negative', 'neutral', 'mixed', 'declining'],
    },
    narrative_summary: {
      type: 'string',
      maxLength: 300,
    },
    all_tags_detected: {
      type: 'array',
      items: { type: 'string' },
    },
    is_sentiment_shift: {
      type: 'boolean',
    },
    shift_explanation: {
      type: ['string', 'null'],
    },
    requires_finding: {
      type: 'boolean',
    },
    finding_category: {
      type: ['string', 'null'],
    },
    finding_explanation: {
      type: ['string', 'null'],
      maxLength: 300,
    },
    confidence_score: {
      type: 'number',
      minimum: 0.4,
      maximum: 0.95,
    },
    custom_keywords_found: {
      type: 'array',
      items: { type: 'string' },
    },
    competitors_mentioned: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'activity_results',
    'overall_sentiment',
    'narrative_summary',
    'all_tags_detected',
    'requires_finding',
    'confidence_score',
  ],
};
