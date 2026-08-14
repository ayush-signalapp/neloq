/**
 * Claude LLM Provider for Atlas Agent (Deal Guardian)
 *
 * Uses Anthropic's Claude API with prompt caching for cost efficiency.
 * Prompt caching provides 90% cost reduction on cached context.
 */

import Anthropic from '@anthropic-ai/sdk';
import { Sentry } from '../../../sentry.js';
import { getTimeoutMs, withTimeout } from '../../../utils/timeout.js';
import {
  LLM_FAILURE_SUMMARY,
  type IDealLLMProvider,
  type LLMCacheHandle,
  type LLMAnalysisOptions,
  type ActivityForAnalysis,
  type AnalyzedActivity,
  type DealSemanticTag,
  type SentimentLabel,
  type TokenUsage,
  type BatchDealActivityAnalysisResult,
  type DealSignalCategory,
  type DealWithEnhancedSignals,
  type DealContext,
  type LeadActivityContext,
} from '../types.js';
import {
  buildDealSystemPrompt,
  buildDealInitialSyncPrompt,
  buildDealDailySyncPrompt,
} from '../prompts.js';
import { parseDealBatchResponse } from './response-schema.js';

// =============================================================================
// CONSTANTS
// =============================================================================

const DEFAULT_MODEL = 'claude-haiku-4-5-20250514';
const MAX_TOKENS = 2048;
const TEMPERATURE = 0.2;
const MAX_JSON_ATTEMPTS = 2;
const RETRY_RESPONSE_PREVIEW_CHARS = 1400;
const LLM_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.LLM_REQUEST_TIMEOUT_MS, 60000);

// =============================================================================
// CLAUDE PROVIDER FOR DEALS
// =============================================================================

export class ClaudeDealProvider implements IDealLLMProvider {
  private client: Anthropic;
  private cachedSystemBlocks: Map<string, Anthropic.Messages.TextBlockParam[]> = new Map();

  // Token usage tracking
  private totalInputTokens: number = 0;
  private totalOutputTokens: number = 0;

  constructor() {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
  }

  /**
   * Get accumulated token usage
   */
  getTokenUsage(): TokenUsage {
    return {
      input_tokens: this.totalInputTokens,
      output_tokens: this.totalOutputTokens,
      provider: 'claude',
    };
  }

  /**
   * Reset token usage counters
   */
  resetTokenUsage(): void {
    this.totalInputTokens = 0;
    this.totalOutputTokens = 0;
  }

  /**
   * Track token usage from a response
   */
  private trackTokenUsage(response: Anthropic.Messages.Message): void {
    this.totalInputTokens += response.usage.input_tokens;
    this.totalOutputTokens += response.usage.output_tokens;
  }

  /**
   * Create or get cached system context
   * Uses Claude's cache_control for prompt caching
   */
  async getOrCreateCache(
    workspaceId: string,
    options?: LLMAnalysisOptions
  ): Promise<LLMCacheHandle> {
    const cacheKey = this.buildCacheKey(workspaceId, options);

    if (!this.cachedSystemBlocks.has(cacheKey)) {
      const systemPrompt = buildDealSystemPrompt(options);

      // Build cacheable system blocks with cache_control
      const systemBlocks: Anthropic.Messages.TextBlockParam[] = [
        {
          type: 'text',
          text: systemPrompt,
          cache_control: { type: 'ephemeral' }, // 5 min TTL
        },
      ];

      this.cachedSystemBlocks.set(cacheKey, systemBlocks);
    }

    return {
      provider: 'claude',
      created_at: new Date().toISOString(),
    };
  }

  /**
   * Analyze activities for initial sync (first-time analysis)
   *
   * Used when all activities need to be analyzed from scratch.
   */
  async analyzeActivitiesInitialSync(
    workspaceId: string,
    cache: LLMCacheHandle,
    deal: DealWithEnhancedSignals,
    activities: ActivityForAnalysis[],
    dealContext: DealContext,
    leadActivities: LeadActivityContext[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions
  ): Promise<BatchDealActivityAnalysisResult> {
    const cacheKey = this.buildCacheKey(workspaceId, options);

    if (!this.cachedSystemBlocks.has(cacheKey)) {
      await this.getOrCreateCache(workspaceId, options);
    }

    const userPrompt = buildDealInitialSyncPrompt(
      deal,
      activities,
      dealContext,
      leadActivities,
      taskContext,
      options
    );

    try {
      return await this.analyzeWithRetry(
        cacheKey,
        userPrompt,
        activities,
        options,
        `atlas_initial_sync:${deal.id}`
      );
    } catch (error) {
      console.error('Claude deal initial sync analysis failed:', error);
      Sentry.captureException(error, {
        tags: { llm_provider: 'claude', agent: 'atlas', sync_type: 'initial' },
        extra: { dealId: deal.id, activityCount: activities.length },
      });
      return this.getEmptyBatchResult(activities);
    }
  }

  /**
   * Analyze activities for daily sync (incremental analysis)
   *
   * Used when only new activities need to be analyzed, with context from previous analysis.
   */
  async analyzeActivitiesDailySync(
    workspaceId: string,
    cache: LLMCacheHandle,
    deal: DealWithEnhancedSignals,
    newActivities: ActivityForAnalysis[],
    previouslyAnalyzedActivities: AnalyzedActivity[],
    dealContext: DealContext,
    leadActivities: LeadActivityContext[],
    taskContext: { hasFutureTask: boolean; nextTaskAt: string | null; overdueTaskCount: number },
    options?: LLMAnalysisOptions
  ): Promise<BatchDealActivityAnalysisResult> {
    const cacheKey = this.buildCacheKey(workspaceId, options);

    if (!this.cachedSystemBlocks.has(cacheKey)) {
      await this.getOrCreateCache(workspaceId, options);
    }

    const userPrompt = buildDealDailySyncPrompt(
      deal,
      newActivities,
      previouslyAnalyzedActivities,
      dealContext,
      leadActivities,
      taskContext,
      options
    );

    try {
      return await this.analyzeWithRetry(
        cacheKey,
        userPrompt,
        newActivities,
        options,
        `atlas_daily_sync:${deal.id}`
      );
    } catch (error) {
      console.error('Claude deal daily sync analysis failed:', error);
      Sentry.captureException(error, {
        tags: { llm_provider: 'claude', agent: 'atlas', sync_type: 'daily' },
        extra: { dealId: deal.id, activityCount: newActivities.length },
      });
      return this.getEmptyBatchResult(newActivities);
    }
  }

  // ===========================================================================
  // PRIVATE HELPERS
  // ===========================================================================

  private buildCacheKey(workspaceId: string, options?: LLMAnalysisOptions): string {
    const parts = ['atlas', workspaceId];
    if (options?.competitors?.length) {
      parts.push(`c:${options.competitors.sort().join(',')}`);
    }
    if (options?.customKeywords?.length) {
      parts.push(`k:${options.customKeywords.sort().join(',')}`);
    }
    return parts.join('|');
  }

  private getEmptyBatchResult(activities: ActivityForAnalysis[]): BatchDealActivityAnalysisResult {
    return {
      activity_results: activities.map((a) => ({
        activity_id: a.id,
        semantic_tags: [],
        sentiment_score: 0,
        key_phrases: [],
      })),
      overall_sentiment: 'neutral',
      narrative_summary: LLM_FAILURE_SUMMARY,
      requires_finding: false,
      all_tags_detected: [],
    };
  }

  private parseBatchResponse(
    response: Anthropic.Messages.Message,
    activities: ActivityForAnalysis[],
    options?: LLMAnalysisOptions
  ): BatchDealActivityAnalysisResult {
    const rawText = this.extractTextFromResponse(response);
    if (!rawText) {
      return this.getEmptyBatchResult(activities);
    }

    const parsed = parseDealBatchResponse(rawText);
    if (!parsed.isValid || !parsed.parsed) {
      console.error('Failed to parse/validate deal batch response:', parsed.error);
      return this.getEmptyBatchResult(activities);
    }

    const activityResults = parsed.parsed.activity_results.map((r) => ({
      activity_id: r.activity_id,
      semantic_tags: this.validateTags(r.semantic_tags),
      sentiment_score: this.clampSentiment(r.sentiment_score),
      key_phrases: r.key_phrases,
    }));

    return {
      activity_results: activityResults,
      overall_sentiment: this.validateSentimentLabel(parsed.parsed.overall_sentiment),
      narrative_summary: parsed.parsed.narrative_summary || '',
      requires_finding: parsed.parsed.requires_finding,
      finding_category: parsed.parsed.finding_category as DealSignalCategory | undefined,
      finding_explanation: parsed.parsed.finding_explanation || undefined,
      confidence_score: parsed.parsed.confidence_score,
      all_tags_detected: this.validateTags(parsed.parsed.all_tags_detected),
      is_sentiment_shift: parsed.parsed.is_sentiment_shift || false,
      shift_explanation: parsed.parsed.shift_explanation || undefined,
      custom_keywords_found: options?.customKeywords?.length
        ? parsed.parsed.custom_keywords_found
        : undefined,
      competitors_mentioned: options?.competitors?.length
        ? parsed.parsed.competitors_mentioned
        : undefined,
    };
  }

  private buildJsonRetryPrompt(
    basePrompt: string,
    previousResponse: string,
    error?: string
  ): string {
    const preview = previousResponse.slice(0, RETRY_RESPONSE_PREVIEW_CHARS);
    const errorLine = error
      ? `Validation/parsing error: ${error}`
      : 'Validation/parsing error: unknown';

    return `${basePrompt}

CRITICAL RETRY INSTRUCTION:
Your previous output was not valid JSON for the required schema.
- Return exactly one JSON object.
- Do not include markdown, code fences, commentary, or extra keys.
- Ensure all required fields are present with valid types.

Previous invalid output (for correction only):
${preview}

${errorLine}`;
  }

  private extractTextFromResponse(response: Anthropic.Messages.Message): string {
    const blocks = response.content.filter(
      (block): block is Anthropic.Messages.TextBlock => block.type === 'text'
    );
    return blocks
      .map((block) => block.text)
      .join('\n')
      .trim();
  }

  private async analyzeWithRetry(
    cacheKey: string,
    userPrompt: string,
    activities: ActivityForAnalysis[],
    options: LLMAnalysisOptions | undefined,
    contextLabel: string
  ): Promise<BatchDealActivityAnalysisResult> {
    let prompt = userPrompt;
    let lastResult: BatchDealActivityAnalysisResult = this.getEmptyBatchResult(activities);
    let lastError = '';

    for (let attempt = 1; attempt <= MAX_JSON_ATTEMPTS; attempt++) {
      // withTimeout wraps startSpan so timeouts are always enforced,
      // and the span cleanly captures API call duration + token usage.
      const response = await withTimeout(
        Sentry.startSpan(
          {
            name: 'llm.request',
            op: 'ai.chat',
            attributes: { 'ai.model': DEFAULT_MODEL, 'ai.attempt': attempt },
          },
          () =>
            this.client.messages.create({
              model: DEFAULT_MODEL,
              max_tokens: MAX_TOKENS,
              temperature: TEMPERATURE,
              system: this.cachedSystemBlocks.get(cacheKey)!,
              messages: [{ role: 'user', content: prompt }],
            })
        ),
        LLM_REQUEST_TIMEOUT_MS,
        `Claude request (${contextLabel})`
      );

      this.trackTokenUsage(response);

      const rawText = this.extractTextFromResponse(response);
      const parsed = parseDealBatchResponse(rawText);
      if (parsed.isValid && parsed.parsed) {
        if (parsed.source === 'repaired' || attempt > 1) {
          console.warn(
            `[Claude][${contextLabel}] Parsed after ${parsed.source}${attempt > 1 ? ` on attempt ${attempt}` : ''}`
          );
        }
        return this.parseBatchResponse(response, activities, options);
      }

      lastError = parsed.error || 'Unknown parsing error';
      lastResult = this.getEmptyBatchResult(activities);

      Sentry.addBreadcrumb({
        category: 'llm.retry',
        message: `Claude JSON parse failed (attempt ${attempt}/${MAX_JSON_ATTEMPTS})`,
        level: 'warning',
        data: { contextLabel, error: lastError, agent: 'atlas' },
      });

      if (attempt < MAX_JSON_ATTEMPTS) {
        prompt = this.buildJsonRetryPrompt(userPrompt, rawText, lastError);
      }
    }

    console.warn(`[Claude][${contextLabel}] Failed JSON parse after retries: ${lastError}`);
    Sentry.captureMessage(`LLM JSON parse failed after ${MAX_JSON_ATTEMPTS} retries`, {
      level: 'warning',
      tags: { llm_provider: 'claude', agent: 'atlas' },
      extra: { contextLabel, lastError },
    });
    return lastResult;
  }

  private validateTags(tags: unknown[]): DealSemanticTag[] {
    if (!Array.isArray(tags)) return [];
    // We allow any string tags since the LLM might return valid tags
    return tags.filter((t): t is DealSemanticTag => typeof t === 'string');
  }

  private clampSentiment(score: number): number {
    if (typeof score !== 'number' || isNaN(score)) return 0;
    return Math.max(-1, Math.min(1, score));
  }

  private validateSentimentLabel(label: unknown): SentimentLabel {
    const valid: SentimentLabel[] = ['positive', 'negative', 'neutral', 'mixed', 'declining'];
    if (typeof label === 'string' && valid.includes(label as SentimentLabel)) {
      return label as SentimentLabel;
    }
    return 'neutral';
  }
}
