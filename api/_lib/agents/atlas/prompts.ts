/**
 * Atlas Agent (Deal Guardian) LLM Prompts
 *
 * Prompts for deal activity analysis:
 * - System prompt (shared for both flows)
 * - Initial sync prompt (all activities, first-time analysis)
 * - Daily sync prompt (new activities only, with previous context)
 */

import type {
  ActivityForAnalysis,
  LLMAnalysisOptions,
  DealWithEnhancedSignals,
  DealContext,
  LeadActivityContext,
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

/**
 * Format a single lead activity for prompt inclusion
 *
 * For analyzed activities: shows semantic tags (compact, saves tokens)
 * For unanalyzed activities: includes raw notes/content (for LLM context)
 */
function formatLeadActivity(a: {
  timestamp: string;
  category: string;
  direction: string | null;
  notes?: string;
  semanticTags?: string[];
}): string {
  const date = formatDate(a.timestamp);
  const direction = a.direction ? ` (${a.direction})` : '';

  // If activity has semantic tags (already analyzed), show tags
  if (a.semanticTags?.length) {
    return `  - ${date} [${a.category}]${direction}: [Tags: ${a.semanticTags.join(', ')}]`;
  }

  // If activity has notes (unanalyzed), include the raw content
  if (a.notes) {
    // Truncate very long notes to avoid token bloat
    const truncatedNotes = a.notes.length > 500 ? a.notes.slice(0, 500) + '...' : a.notes;
    return `  - ${date} [${a.category}]${direction}: ${truncatedNotes}`;
  }

  // Fallback: no content available
  return `  - ${date} [${a.category}]${direction}: (no content)`;
}

/**
 * Format lead activities section for inclusion in prompts (LEGACY - kept for backward compatibility)
 *
 * For full integration mode: includes raw content for unanalyzed activities
 * so LLM can analyze them alongside deal activities.
 * Sends semantic tags for analyzed activities (not raw notes) to save tokens.
 */
function _formatLeadActivitiesSection(
  leadActivities: LeadActivityContext[],
  includeForAnalysis: boolean = false
): string {
  if (!leadActivities || leadActivities.length === 0) {
    return '';
  }

  const sections: string[] = [];

  for (const lead of leadActivities) {
    const leadHeader = `### Lead: ${lead.leadName || 'Unknown'} (${lead.leadEmail || 'No email'})`;

    // Format pre-deal activities (before deal creation)
    let preDealSection = '';
    if (lead.preDealActivities.length > 0) {
      // For analysis mode, include more activities with full content
      const activitiesToShow = includeForAnalysis
        ? lead.preDealActivities.slice(-8) // More context for analysis
        : lead.preDealActivities.slice(-5);
      const preDealItems = activitiesToShow.map(formatLeadActivity).join('\n');
      preDealSection = `\n#### Before Deal Created\n${preDealItems}`;
    }

    // Format post-deal activities (after deal creation)
    let postDealSection = '';
    if (lead.postDealActivities.length > 0) {
      const activitiesToShow = includeForAnalysis
        ? lead.postDealActivities.slice(-8)
        : lead.postDealActivities.slice(-5);
      const postDealItems = activitiesToShow.map(formatLeadActivity).join('\n');
      postDealSection = `\n#### After Deal Created\n${postDealItems}`;
    }

    if (preDealSection || postDealSection) {
      sections.push(`${leadHeader}${preDealSection}${postDealSection}`);
    }
  }

  if (sections.length === 0) {
    return '';
  }

  return sections.join('\n\n');
}

// =============================================================================
// UNIFIED CHRONOLOGICAL TIMELINE FORMAT
// =============================================================================

/**
 * Represents a unified activity entry for the chronological timeline
 */
interface UnifiedActivityEntry {
  timestamp: string;
  source: 'DEAL' | 'LEAD';
  category: string;
  direction: string | null;
  contactName: string | null;
  contactEmail: string | null;
  content: string | null;
  semanticTags: string[];
  activityId: string;
  isAnalyzed: boolean;
}

/**
 * Build a unified chronological timeline combining deal and lead activities
 *
 * This format helps the LLM:
 * 1. See the natural narrative flow of the deal
 * 2. Detect unresolved concerns from earlier activities
 * 3. Identify patterns like "junior progressing while senior is silent"
 * 4. Understand recency of signals
 */
function buildUnifiedTimeline(
  dealActivities: ActivityForAnalysis[],
  leadActivities: LeadActivityContext[],
  _contactMap: Map<string, { name: string; email: string | null }>
): UnifiedActivityEntry[] {
  const entries: UnifiedActivityEntry[] = [];

  // Add deal-level activities
  for (const activity of dealActivities) {
    entries.push({
      timestamp: activity.activity_timestamp,
      source: 'DEAL',
      category: activity.activity_category,
      direction: activity.activity_direction,
      contactName: null, // Deal activities may not have specific contact
      contactEmail: null,
      content: activity.activity_notes,
      semanticTags: [],
      activityId: activity.id,
      isAnalyzed: false,
    });
  }

  // Add lead-level activities
  for (const lead of leadActivities) {
    const allLeadActivities = [...lead.preDealActivities, ...lead.postDealActivities];

    for (const activity of allLeadActivities) {
      entries.push({
        timestamp: activity.timestamp,
        source: 'LEAD',
        category: activity.category,
        direction: activity.direction,
        contactName: lead.leadName,
        contactEmail: lead.leadEmail,
        content: activity.notes || null,
        semanticTags: activity.semanticTags || [],
        activityId: activity.activityId,
        isAnalyzed: !!activity.semanticTags?.length,
      });
    }
  }

  // Sort by timestamp ascending (oldest first) for narrative flow
  entries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  return entries;
}

/**
 * Format signal annotations for timeline entries
 */
function formatSignalAnnotations(tags: string[]): string {
  if (!tags || tags.length === 0) return '';

  const riskTags = [
    'competitor_active',
    'budget_concern',
    'ghosting_risk',
    'champion_risk',
    'timeline_slipping',
    'decision_blocked',
  ];
  const opportunityTags = [
    'deal_committed',
    'urgency_shift',
    'positive_momentum',
    'expansion_signal',
    'buying_signal',
  ];

  const annotations: string[] = [];

  for (const tag of tags) {
    if (riskTags.includes(tag)) {
      annotations.push(`⚠️ ${tag.toUpperCase().replace(/_/g, ' ')}`);
    } else if (opportunityTags.includes(tag)) {
      annotations.push(`✅ ${tag.toUpperCase().replace(/_/g, ' ')}`);
    } else {
      annotations.push(`📌 ${tag.replace(/_/g, ' ')}`);
    }
  }

  return annotations.length > 0 ? `\n[${annotations.join(' | ')}]` : '';
}

/**
 * Format a single unified timeline entry
 */
function formatTimelineEntry(entry: UnifiedActivityEntry, index: number): string {
  const date = formatDate(entry.timestamp);
  const direction = entry.direction ? ` (${entry.direction})` : '';
  const sourceLabel = entry.source === 'DEAL' ? '📊 DEAL' : '👤 LEAD';

  // Contact info line
  const contactLine = entry.contactName
    ? `\nContact: ${entry.contactName}${entry.contactEmail ? ` (${entry.contactEmail})` : ''}`
    : '';

  // Signal annotations from existing tags
  const signalAnnotations = formatSignalAnnotations(entry.semanticTags);

  // Content - truncate if very long
  let contentLine = '';
  if (entry.isAnalyzed && entry.semanticTags.length > 0) {
    // Already analyzed - show tags instead of content
    contentLine = `\n[Previously analyzed - Tags: ${entry.semanticTags.join(', ')}]`;
  } else if (entry.content) {
    const truncatedContent =
      entry.content.length > 400 ? entry.content.slice(0, 400) + '...' : entry.content;
    contentLine = `\n${truncatedContent}`;
  } else {
    contentLine = '\n(no content)';
  }

  // Activity ID for reference
  const idLine = `\nID: ${entry.activityId}`;

  return `### ${index + 1}. ${date} | ${sourceLabel} | ${entry.category}${direction}${contactLine}${signalAnnotations}${contentLine}${idLine}`;
}

/**
 * Format the unified chronological timeline section
 */
function formatUnifiedTimelineSection(
  dealActivities: ActivityForAnalysis[],
  leadActivities: LeadActivityContext[],
  contactMap: Map<string, { name: string; email: string | null }>,
  maxEntries: number = 50
): string {
  const timeline = buildUnifiedTimeline(dealActivities, leadActivities, contactMap);

  if (timeline.length === 0) {
    return '(No activities to analyze)';
  }

  // Take most recent entries if too many
  const entriesToShow = timeline.length > maxEntries ? timeline.slice(-maxEntries) : timeline;

  const formattedEntries = entriesToShow.map((entry, index) => formatTimelineEntry(entry, index));

  // Add note if we truncated
  const truncationNote =
    timeline.length > maxEntries
      ? `\n\n*Note: Showing ${maxEntries} most recent of ${timeline.length} total activities*\n`
      : '';

  return truncationNote + formattedEntries.join('\n\n');
}

/**
 * Build stakeholder summary header
 *
 * Provides a quick overview of all stakeholders before the timeline:
 * - Who they are
 * - When they last engaged
 * - Key signals detected for each
 * - Warnings about missing decision makers
 */
function buildStakeholderSummaryHeader(
  leadActivities: LeadActivityContext[],
  associatedContacts: Array<{ name: string; email: string | null; role: string | null }>
): string {
  if (leadActivities.length === 0 && associatedContacts.length === 0) {
    return '';
  }

  const rows: string[] = [];
  const warnings: string[] = [];

  // Track which contacts have activities
  const contactsWithActivities = new Set<string>();

  for (const lead of leadActivities) {
    const allActivities = [...lead.preDealActivities, ...lead.postDealActivities];
    if (allActivities.length === 0) continue;

    contactsWithActivities.add(lead.leadEmail || lead.leadName || 'Unknown');

    // Find last activity
    const sortedActivities = allActivities.sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    const lastActivity = sortedActivities[0];
    const lastActivityDate = formatDate(lastActivity.timestamp);

    // Collect all tags from this lead's activities
    const allTags = allActivities.flatMap((a) => a.semanticTags || []);
    const uniqueTags = Array.from(new Set(allTags));

    // Determine last direction (for engagement status)
    const lastDirection = lastActivity.direction;
    const daysSinceLastActivity = Math.floor(
      (Date.now() - new Date(lastActivity.timestamp).getTime()) / (1000 * 60 * 60 * 24)
    );

    // Check for concerning patterns
    const isDisengaged = daysSinceLastActivity > 14 && lastDirection === 'outbound';
    const mentionedNotDecisionMaker = allActivities.some(
      (a) =>
        a.notes?.toLowerCase().includes('not the decision maker') ||
        a.notes?.toLowerCase().includes('not the final decision')
    );

    // Find role from associated contacts
    const contactInfo = associatedContacts.find((c) => c.email === lead.leadEmail);
    let roleNote = contactInfo?.role || 'Unknown role';

    if (mentionedNotDecisionMaker) {
      roleNote += ' ⚠️ (stated: not decision maker)';
      warnings.push(
        `${lead.leadName || lead.leadEmail} flagged themselves as NOT the decision maker`
      );
    }

    // Build engagement status
    let engagementStatus = '';
    if (isDisengaged) {
      engagementStatus = '🔴 Disengaged';
      warnings.push(
        `${lead.leadName || lead.leadEmail} has not responded in ${daysSinceLastActivity} days`
      );
    } else if (daysSinceLastActivity > 7) {
      engagementStatus = '🟡 Quiet';
    } else {
      engagementStatus = '🟢 Active';
    }

    // Format tags for display (max 4)
    const displayTags = uniqueTags.slice(0, 4).join(', ') || 'none detected';

    rows.push(
      `| ${lead.leadName || 'Unknown'} | ${roleNote} | ${lastActivityDate} | ${engagementStatus} | ${displayTags} |`
    );
  }

  // Check for contacts without activities
  for (const contact of associatedContacts) {
    const hasActivity = leadActivities.some(
      (l) => l.leadEmail === contact.email || l.leadName === contact.name
    );
    if (!hasActivity) {
      warnings.push(`${contact.name} is associated but has NO recorded activities`);
    }
  }

  // Check for mentioned but not engaged decision makers
  const allContent = leadActivities
    .flatMap((l) => [...l.preDealActivities, ...l.postDealActivities].map((a) => a.notes || ''))
    .join(' ')
    .toLowerCase();

  if (allContent.includes('cto') && !allContent.includes('cto')) {
    // This is a simplified check - in reality we'd want more sophisticated detection
  }
  if (
    (allContent.includes('loop in') || allContent.includes('need to involve')) &&
    (allContent.includes('cto') || allContent.includes('vp') || allContent.includes('ceo'))
  ) {
    warnings.push(
      'Stakeholders mentioned needing to involve senior leadership (CTO/VP/CEO) - verify engagement'
    );
  }

  // Build the output
  let output = `## Stakeholder Summary\n\n`;
  output += `| Contact | Role | Last Activity | Status | Key Signals |\n`;
  output += `|---------|------|---------------|--------|-------------|\n`;
  output += rows.join('\n');

  if (warnings.length > 0) {
    output += `\n\n### ⚠️ Attention Required\n`;
    for (const warning of warnings) {
      output += `- ${warning}\n`;
    }
  }

  return output;
}

// =============================================================================
// SYSTEM PROMPT
// =============================================================================

/**
 * Build system prompt for deal activity analysis
 *
 * This is shared for both Initial Sync and Daily Sync flows.
 * Contains tag definitions, assignment rules, and output format.
 */
export function buildDealSystemPrompt(options?: LLMAnalysisOptions): string {
  const competitorSection = options?.competitors?.length
    ? `
## Competitor Names to Watch
The following competitor company names are configured for tracking. If ANY of these are mentioned (case-insensitive), tag as "competitor_active":
${options.competitors.map((c) => `- ${c}`).join('\n')}
`
    : '';

  const customKeywordSection = options?.customKeywords?.length
    ? `
## Custom Keywords to Track
The following keywords are configured for tracking. If ANY are mentioned (case-insensitive), tag as "custom_keyword_detected":
${options.customKeywords.map((k) => `- ${k}`).join('\n')}
`
    : '';

  return `You are an AI assistant analyzing sales deal activities to detect signals for deal health, risk, or opportunity.

## Semantic Tags (ONLY use these - apply conservatively)

### Risk Tags
- timeline_slipping: EXPLICIT mention of close date being pushed or timeline concerns
- ghosting_risk: No response to MULTIPLE outreach attempts (requires evidence)
- champion_risk: Key contact EXPLICITLY mentioned as leaving or role changed
- competitor_active: Competitor company explicitly mentioned by name
- budget_concern: EXPLICIT pricing/budget pushback, cut, or freeze
- decision_blocked: REPEATED mentions of waiting on approval across activities (single mention is normal process)

### Opportunity Tags
- deal_committed: EXPLICIT verbal commit, contract requested, or agreement to proceed
- urgency_shift: EXPLICIT timeline acceleration ("need this sooner", "moved up deadline")
- next_step_clear: Specific action items or meeting scheduled with date/time
- positive_momentum: Clear enthusiasm, praise, or explicit forward movement
- expansion_signal: EXPLICIT mention of upsell, additional users, or expanded scope

### Informational Tags
- decision_maker_engaged: Direct communication with decision maker, VP, C-level, or budget holder
- pricing_discussed: Pricing or commercial terms mentioned (neutral, not concern)
- custom_keyword_detected: Configured keyword found (see section below if configured)
${competitorSection}${customKeywordSection}

## Tag Assignment Rules
- Only assign tags when CLEAR evidence exists in the text
- decision_blocked requires REPEATED mentions across multiple activities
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
 * - Deal has never been analyzed before
 * - Re-analysis is requested
 */
export function buildDealInitialSyncPrompt(
  deal: DealWithEnhancedSignals,
  activities: ActivityForAnalysis[],
  dealContext: DealContext,
  leadActivities: LeadActivityContext[],
  taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
  options?: LLMAnalysisOptions
): string {
  // Build stakeholder summary header
  const stakeholderSummary = buildStakeholderSummaryHeader(
    leadActivities,
    dealContext.associatedContacts
  );

  // Build unified chronological timeline
  const contactMap = new Map(
    dealContext.associatedContacts.map((c) => [c.email || c.name, { name: c.name, email: c.email }])
  );
  const unifiedTimeline = formatUnifiedTimelineSection(
    activities,
    leadActivities,
    contactMap,
    50 // Max entries for initial sync
  );

  return `## Deal Information
- Deal Name: ${dealContext.dealName || 'Unknown'}
- Amount: ${dealContext.amount ? '$' + dealContext.amount.toLocaleString() : 'Not specified'}
- Pipeline: ${dealContext.pipelineName}
- Stage: ${dealContext.stageName} (${dealContext.stageOrder}/${dealContext.totalStages})
- Days in Stage: ${dealContext.daysInStage ?? 'Unknown'}
- Days to Close: ${dealContext.daysToClose ?? 'Not specified'}
${dealContext.closeDatePushCount > 0 ? `- Close Date Pushed: ${dealContext.closeDatePushCount} times` : ''}
${dealContext.customFieldBlock ? '\n' + dealContext.customFieldBlock : ''}
## Task Status
- Has Future Task: ${taskContext.hasFutureTask ? 'Yes' : 'No'}
- Next Task: ${taskContext.nextTaskAt ? formatDate(taskContext.nextTaskAt) : 'None scheduled'}
- Overdue Tasks: ${taskContext.overdueTaskCount}

${stakeholderSummary}

## Unified Engagement Timeline
The following timeline shows ALL activities (deal-level and lead-level) in chronological order. Each entry is marked with:
- 📊 DEAL = Deal-level activity
- 👤 LEAD = Lead/contact-level activity
- ⚠️ = Risk signal detected
- ✅ = Opportunity signal detected

${unifiedTimeline}

## Instructions
**IMPORTANT: Holistic Deal Analysis with Risk Pattern Detection**

Analyze the unified timeline to build a complete picture of this deal. Pay special attention to:

### 1. Unresolved Concerns Pattern
Look for concerns raised by ANY stakeholder (especially senior ones) that were never addressed:
- Budget concerns without subsequent resolution
- Technical requirements without confirmation they were met
- Requests to involve senior leadership that weren't followed up
- Objections that were raised but conversation moved on without addressing them

### 2. Silent Stakeholder Pattern
Detect when a stakeholder who raised concerns has gone silent while others continue:
- Senior contact raised concern → No follow-up from them → Junior contacts progressing
- Decision maker flagged as needed → Never engaged → Deal moving forward anyway

### 3. Conflicting Signals Pattern
Identify when different stakeholders have conflicting positions:
- One ready to sign, another has unresolved budget concerns
- Champion pushing forward, but technical team has blockers
- Recent positive signals don't address earlier objections

### 4. Missing Decision Maker Pattern
Flag when decision makers are mentioned but not engaged:
- "Need to loop in CTO" but no CTO activity
- Contact stated "I'm not the decision maker" but deal has no activity from actual DM

For the narrative_summary: Synthesize the FULL picture including any unresolved concerns or risks from earlier in the timeline.

For semantic_tags: Aggregate tags from ALL activities. Include risk tags for unresolved concerns even if recent activities are positive.

For lead_insights: For EACH lead, note their stance AND whether they have any unresolved concerns from the timeline.

## Output Field Definitions
- overall_sentiment: The HOLISTIC trajectory considering the ENTIRE timeline
  - "positive": Clear path forward, concerns addressed, stakeholders aligned
  - "negative": Major blockers, unresolved objections, key stakeholders disengaged
  - "neutral": Standard process, no strong signals
  - "mixed": Conflicting signals - some positive momentum but unresolved concerns exist
  - "declining": Recent activities don't address earlier concerns, momentum stalling

- narrative_summary: 2-3 sentences that MUST mention:
  1. Current momentum/state
  2. Any unresolved concerns from earlier in timeline (if any)
  3. Which stakeholders are aligned vs. which may be blockers

- lead_insights: Array of per-lead summaries (REQUIRED):
  - lead_email: The lead's email address
  - stance: "champion" | "neutral" | "blocker" | "disengaged"
  - summary: 1 sentence - include any unresolved concerns this person raised
  - key_tags: Tags detected for THIS lead, including unresolved risk tags

- unresolved_concerns: Array of concerns from the timeline that were never addressed (IMPORTANT)
  - Each entry: { "stakeholder": "name", "concern": "brief description", "date": "when raised", "severity": "high|medium|low" }

- confidence_score: Your confidence in the analysis (0.4 to 0.95)

- requires_finding: Set to true for:
  1. HIGH-IMPACT unresolved concern from senior stakeholder
  2. Silent decision maker pattern
  3. Standard high-impact signals (competitor, budget, ghosting, etc.)

- finding_category: (Only if requires_finding=true)
  - Risk: "Timeline", "Champion Risk", "Competitor", "Budget", "Ghosting", "Decision Blocked"
  - Opportunity: "Urgency", "Expansion", "Momentum", "Ready to Close"

- finding_explanation: If finding is about unresolved concern, mention WHO raised it and WHEN.

## Response Schema
{
  "activity_results": [
    { "activity_id": "uuid", "semantic_tags": ["tag1"], "sentiment_score": 0.5 }
  ],
  "lead_insights": [
    { "lead_email": "email@example.com", "stance": "champion|neutral|blocker|disengaged", "summary": "One sentence including unresolved concerns", "key_tags": ["tag1"] }
  ],
  "unresolved_concerns": [
    { "stakeholder": "Name", "concern": "Budget concern about pricing", "date": "12/20/25", "severity": "high|medium|low" }
  ],
  "overall_sentiment": "positive|negative|neutral|mixed|declining",
  "narrative_summary": "2-3 sentences covering current state AND unresolved concerns",
  "all_tags_detected": ["tag1", "tag2"],
  "requires_finding": false,
  "finding_category": "Timeline|Champion Risk|Competitor|Budget|Ghosting|Decision Blocked|Urgency|Expansion|Momentum|Ready to Close|null",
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
 * - Deal already has previous analysis context
 *
 * Key differences from initial sync:
 * - Includes previously analyzed activities as dated timeline (for context)
 * - Only analyzes NEW activities
 * - Detects sentiment SHIFT from previous state
 */
export function buildDealDailySyncPrompt(
  deal: DealWithEnhancedSignals,
  newActivities: ActivityForAnalysis[],
  previouslyAnalyzedActivities: AnalyzedActivity[],
  dealContext: DealContext,
  leadActivities: LeadActivityContext[],
  taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
  options?: LLMAnalysisOptions
): string {
  const previousSentiment = deal.signals.existing_sentiment_label || 'neutral';

  // Build stakeholder summary header
  const stakeholderSummary = buildStakeholderSummaryHeader(
    leadActivities,
    dealContext.associatedContacts
  );

  // Format previously analyzed activities as compact timeline
  const previousActivitiesList =
    previouslyAnalyzedActivities.length > 0
      ? previouslyAnalyzedActivities
          .map(
            (a) =>
              `- ${formatDate(a.activity_timestamp)} [${a.activity_category}]: ${a.semantic_tags?.length ? a.semantic_tags.join(', ') : 'no tags'}`
          )
          .join('\n')
      : '- No previous activities analyzed';

  // Build unified timeline for NEW activities only
  const contactMap = new Map(
    dealContext.associatedContacts.map((c) => [c.email || c.name, { name: c.name, email: c.email }])
  );

  // Filter lead activities to only include unanalyzed ones (new since last sync)
  const newLeadActivities: LeadActivityContext[] = leadActivities
    .map((lead) => ({
      ...lead,
      preDealActivities: lead.preDealActivities.filter((a) => !a.semanticTags?.length),
      postDealActivities: lead.postDealActivities.filter((a) => !a.semanticTags?.length),
    }))
    .filter((lead) => lead.preDealActivities.length > 0 || lead.postDealActivities.length > 0);

  const newActivitiesTimeline = formatUnifiedTimelineSection(
    newActivities,
    newLeadActivities,
    contactMap,
    30 // Max entries for daily sync
  );

  return `## Deal Information
- Deal Name: ${dealContext.dealName || 'Unknown'}
- Amount: ${dealContext.amount ? '$' + dealContext.amount.toLocaleString() : 'Not specified'}
- Stage: ${dealContext.stageName} (${dealContext.stageOrder}/${dealContext.totalStages})
- Days in Stage: ${dealContext.daysInStage ?? 'Unknown'}
- Days to Close: ${dealContext.daysToClose ?? 'Not specified'}
${dealContext.customFieldBlock ? '\n' + dealContext.customFieldBlock : ''}
## Task Status
- Has Future Task: ${taskContext.hasFutureTask ? 'Yes' : 'No'}
- Overdue Tasks: ${taskContext.overdueTaskCount}

${stakeholderSummary}

## Previously Analyzed Activities (for context - DO NOT re-analyze)
Current Overall Sentiment: ${previousSentiment}
${previousActivitiesList}

## NEW Activities to Analyze (Unified Timeline)
The following shows NEW activities since last analysis in chronological order:
- 📊 DEAL = Deal-level activity
- 👤 LEAD = Lead/contact-level activity

${newActivitiesTimeline}

## Instructions
**IMPORTANT: Incremental Analysis with Full Context**

Analyze the NEW activities while considering the full timeline context. Pay attention to:

### 1. Sentiment Shift Detection
Compare new activities against the previous sentiment of "${previousSentiment}":
- Do new activities address previous concerns?
- Are there NEW concerns that weren't present before?
- Has stakeholder engagement improved or declined?

### 2. Unresolved Concerns Check
Look at the stakeholder summary for any unresolved concerns from earlier:
- Do the new activities address those concerns?
- If concerns remain unaddressed, flag them in the output

### 3. Pattern Changes
Detect if any stakeholders have changed their stance:
- Previous blocker now showing positive signals?
- Previous champion going silent?
- Decision maker finally engaging (or still missing)?

For the narrative_summary: Update to reflect NEW developments AND note if previous concerns remain unresolved.

## Output Field Definitions
- overall_sentiment: Updated trajectory based on full context + new activities
  - "positive", "negative", "neutral", "mixed", "declining"

- narrative_summary: 2-3 sentences covering:
  1. What changed with new activities
  2. Whether previous concerns are now addressed or still pending
  3. Current stakeholder alignment

- lead_insights: Per-lead summaries (REQUIRED) with updated stance based on new activities

- unresolved_concerns: Concerns from the timeline still not addressed

- is_sentiment_shift: true if sentiment changed significantly from "${previousSentiment}"

- shift_explanation: What specifically changed and which stakeholders drove the shift

- confidence_score: Your confidence in the analysis (0.4 to 0.95)

- requires_finding: Set to true for HIGH-IMPACT signals in NEW activities OR long-standing unresolved concerns

- finding_category: The category of signal detected

- finding_explanation: Specific explanation - mention stakeholder and timing

## Response Schema
{
  "activity_results": [
    { "activity_id": "uuid", "semantic_tags": ["tag1"], "sentiment_score": 0.5 }
  ],
  "lead_insights": [
    { "lead_email": "email@example.com", "stance": "champion|neutral|blocker|disengaged", "summary": "One sentence with current state", "key_tags": ["tag1"] }
  ],
  "unresolved_concerns": [
    { "stakeholder": "Name", "concern": "Description", "date": "MM/DD/YY", "severity": "high|medium|low" }
  ],
  "overall_sentiment": "positive|negative|neutral|mixed|declining",
  "narrative_summary": "Updated summary with new developments and concern status",
  "all_tags_detected": ["tag1", "tag2"],
  "is_sentiment_shift": false,
  "shift_explanation": "What changed and why|null",
  "requires_finding": false,
  "finding_category": "Timeline|Champion Risk|Competitor|Budget|Ghosting|Decision Blocked|Urgency|Expansion|Momentum|Ready to Close|null",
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
    lead_insights: {
      type: 'array',
      description: "Per-lead analysis showing each stakeholder's stance and key signals",
      items: {
        type: 'object',
        properties: {
          lead_email: { type: 'string' },
          stance: {
            type: 'string',
            enum: ['champion', 'neutral', 'blocker', 'disengaged'],
          },
          summary: { type: 'string', maxLength: 150 },
          key_tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['lead_email', 'stance', 'summary', 'key_tags'],
      },
    },
    unresolved_concerns: {
      type: 'array',
      description: 'Concerns raised in the timeline that were never addressed',
      items: {
        type: 'object',
        properties: {
          stakeholder: { type: 'string', description: 'Name of person who raised the concern' },
          concern: {
            type: 'string',
            description: 'Brief description of the concern',
            maxLength: 100,
          },
          date: { type: 'string', description: 'When the concern was raised' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['stakeholder', 'concern', 'date', 'severity'],
      },
    },
    overall_sentiment: {
      type: 'string',
      enum: ['positive', 'negative', 'neutral', 'mixed', 'declining'],
    },
    narrative_summary: {
      type: 'string',
      maxLength: 400, // Increased to accommodate multi-stakeholder summary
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
