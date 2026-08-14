/**
 * Gemini LLM Provider for Atlas Agent (Deal Guardian)
 *
 * Uses Google's Gemini API with context caching for cost efficiency.
 * Context caching provides 90% cost reduction on cached context.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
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

const DEFAULT_MODEL = 'gemini-3-flash-preview';
const MAX_OUTPUT_TOKENS = 8192;
const TEMPERATURE = 0.2;
const MAX_JSON_ATTEMPTS = 2;
const RETRY_RESPONSE_PREVIEW_CHARS = 1400;
const LLM_REQUEST_TIMEOUT_MS = getTimeoutMs(process.env.LLM_REQUEST_TIMEOUT_MS, 60000);

// =============================================================================
// GEMINI PROVIDER FOR DEALS
// =============================================================================

export class GeminiDealProvider implements IDealLLMProvider {
  private client: GoogleGenerativeAI;
  private cachedContexts: Map<string, string> = new Map(); // system prompt by cache key

  // Token usage tracking
  private totalInputTokens: number = 0;
  private totalOutputTokens: number = 0;

  constructor() {
    const apiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GOOGLE_AI_API_KEY or GEMINI_API_KEY environment variable is required');
    }
    this.client = new GoogleGenerativeAI(apiKey);
  }

  /**
   * Create a model instance with proper configuration
   */
  private getModel(systemPrompt?: string) {
    return this.client.getGenerativeModel({
      model: DEFAULT_MODEL,
      systemInstruction: systemPrompt,
      generationConfig: {
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: TEMPERATURE,
        responseMimeType: 'application/json',
        // @ts-expect-error - thinkingConfig is available in Gemini 3 but not yet in SDK types
        thinkingConfig: {
          thinkingLevel: 'minimal',
        },
      },
    });
  }

  /**
   * Get accumulated token usage
   */
  getTokenUsage(): TokenUsage {
    return {
      input_tokens: this.totalInputTokens,
      output_tokens: this.totalOutputTokens,
      provider: 'gemini',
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
  private trackTokenUsage(response: any): void {
    const usage = response.usageMetadata;
    if (usage) {
      this.totalInputTokens += usage.promptTokenCount || 0;
      this.totalOutputTokens += usage.candidatesTokenCount || 0;
    }
  }

  /**
   * Create or get cached system context
   * Uses Gemini's systemInstruction for implicit caching
   */
  async getOrCreateCache(
    workspaceId: string,
    options?: LLMAnalysisOptions
  ): Promise<LLMCacheHandle> {
    const cacheKey = this.buildCacheKey(workspaceId, options);

    if (!this.cachedContexts.has(cacheKey)) {
      const systemPrompt = buildDealSystemPrompt(options);
      this.cachedContexts.set(cacheKey, systemPrompt);
    }

    return {
      provider: 'gemini',
      cache_name: cacheKey,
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

    if (!this.cachedContexts.has(cacheKey)) {
      await this.getOrCreateCache(workspaceId, options);
    }

    const systemPrompt = this.cachedContexts.get(cacheKey)!;
    const model = this.getModel(systemPrompt);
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
        model,
        userPrompt,
        activities,
        options,
        `atlas_initial_sync:${deal.id}`
      );
    } catch (error: any) {
      console.error('[Gemini] Initial sync analysis failed for deal:', deal.id);
      console.error('[Gemini] Error type:', error?.constructor?.name);
      console.error('[Gemini] Error message:', error?.message);
      console.error('[Gemini] Error details:', JSON.stringify(error, null, 2));
      console.error('[Gemini] Activities count:', activities.length);
      console.error('[Gemini] Lead activities count:', leadActivities.length);
      Sentry.captureException(error, {
        tags: { llm_provider: 'gemini', agent: 'atlas', sync_type: 'initial' },
        extra: {
          dealId: deal.id,
          activityCount: activities.length,
          leadActivitiesCount: leadActivities.length,
        },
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

    if (!this.cachedContexts.has(cacheKey)) {
      await this.getOrCreateCache(workspaceId, options);
    }

    const systemPrompt = this.cachedContexts.get(cacheKey)!;
    const model = this.getModel(systemPrompt);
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
        model,
        userPrompt,
        newActivities,
        options,
        `atlas_daily_sync:${deal.id}`
      );
    } catch (error: any) {
      console.error('[Gemini] Daily sync analysis failed for deal:', deal.id);
      console.error('[Gemini] Error type:', error?.constructor?.name);
      console.error('[Gemini] Error message:', error?.message);
      console.error('[Gemini] Error details:', JSON.stringify(error, null, 2));
      console.error('[Gemini] New activities count:', newActivities.length);
      console.error('[Gemini] Previously analyzed count:', previouslyAnalyzedActivities.length);
      Sentry.captureException(error, {
        tags: { llm_provider: 'gemini', agent: 'atlas', sync_type: 'daily' },
        extra: {
          dealId: deal.id,
          activityCount: newActivities.length,
          previouslyAnalyzedCount: previouslyAnalyzedActivities.length,
        },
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
    text: string,
    activities: ActivityForAnalysis[],
    options?: LLMAnalysisOptions
  ): BatchDealActivityAnalysisResult {
    const parsed = parseDealBatchResponse(text);
    if (!parsed.isValid || !parsed.parsed) {
      console.error('[Gemini] Failed to parse/validate batch response');
      console.error('[Gemini] Parse error:', parsed.error);
      console.error('[Gemini] Raw response (first 500 chars):', text?.slice(0, 500));
      console.error('[Gemini] Activities expected:', activities.length);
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

  private async analyzeWithRetry(
    model: ReturnType<GeminiDealProvider['getModel']>,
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
      const result = await withTimeout(
        Sentry.startSpan(
          {
            name: 'llm.request',
            op: 'ai.chat',
            attributes: { 'ai.model': DEFAULT_MODEL, 'ai.attempt': attempt },
          },
          () => model.generateContent(prompt)
        ),
        LLM_REQUEST_TIMEOUT_MS,
        `Gemini request (${contextLabel})`
      );
      const response = result.response;
      this.trackTokenUsage(response);

      const text = response.text();
      const parsed = parseDealBatchResponse(text);

      if (parsed.isValid && parsed.parsed) {
        if (parsed.source === 'repaired' || attempt > 1) {
          console.warn(
            `[Gemini][${contextLabel}] Parsed after ${parsed.source}${attempt > 1 ? ` on attempt ${attempt}` : ''}`
          );
        }
        return this.parseBatchResponse(text, activities, options);
      }

      lastError = parsed.error || 'Unknown parsing error';
      lastResult = this.getEmptyBatchResult(activities);

      Sentry.addBreadcrumb({
        category: 'llm.retry',
        message: `Gemini JSON parse failed (attempt ${attempt}/${MAX_JSON_ATTEMPTS})`,
        level: 'warning',
        data: { contextLabel, error: lastError, agent: 'atlas' },
      });

      if (attempt < MAX_JSON_ATTEMPTS) {
        prompt = this.buildJsonRetryPrompt(userPrompt, text, lastError);
      }
    }

    console.warn(`[Gemini][${contextLabel}] Failed JSON parse after retries: ${lastError}`);
    Sentry.captureMessage(`LLM JSON parse failed after ${MAX_JSON_ATTEMPTS} retries`, {
      level: 'warning',
      tags: { llm_provider: 'gemini', agent: 'atlas' },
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
