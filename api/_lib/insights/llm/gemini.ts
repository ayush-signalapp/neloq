/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Gemini Insight Provider
 *
 * Uses Google's Gemini API (Flash by default) to generate structured
 * agent insights. Wrapped with timeout and retry per reliability policy.
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { getTimeoutMs, withTimeout } from '../../utils/timeout.js';
import { retryWithBackoff } from '../../utils/retry.js';
import { parseAndValidateJson } from '../../agents/shared/json-response.js';
import {
  InsightResponseSchema,
  type IInsightLLMProvider,
  type InsightContext,
  type InsightLLMResponse,
  type InsightTokenUsage,
} from './types.js';
import { buildInsightSystemPrompt, buildInsightUserPrompt } from './prompts.js';

// =============================================================================
// CONSTANTS
// =============================================================================

const DEFAULT_MODEL = 'gemini-3-flash-preview';
const MAX_OUTPUT_TOKENS = 1024;
const TEMPERATURE = 0.3;
const INSIGHT_TIMEOUT_MS = getTimeoutMs(process.env.INSIGHT_LLM_TIMEOUT_MS, 15000);

// =============================================================================
// GEMINI INSIGHT PROVIDER
// =============================================================================

export class InsightGeminiProvider implements IInsightLLMProvider {
  private client: GoogleGenerativeAI;
  private model: string;

  // Token usage tracking
  private totalInputTokens: number = 0;
  private totalOutputTokens: number = 0;

  constructor(model?: string) {
    const apiKey = process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error('GOOGLE_AI_API_KEY or GEMINI_API_KEY environment variable is required');
    }
    this.client = new GoogleGenerativeAI(apiKey);
    this.model = model || process.env.DEFAULT_INSIGHT_LLM_MODEL || DEFAULT_MODEL;
  }

  /**
   * Get a configured Gemini model instance
   */
  private getModel(systemPrompt: string) {
    return this.client.getGenerativeModel({
      model: this.model,
      systemInstruction: systemPrompt,
      generationConfig: {
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        temperature: TEMPERATURE,
        responseMimeType: 'application/json',
      },
    });
  }

  /**
   * Generate a structured insight from findings context.
   * Internally handles timeout + retry for transient errors only.
   */
  async generateInsight(context: InsightContext): Promise<InsightLLMResponse> {
    const systemPrompt = buildInsightSystemPrompt();
    const userPrompt = buildInsightUserPrompt(context);
    const model = this.getModel(systemPrompt);

    // Retry wrapper: max 1 retry for transient errors (timeout, 5xx, 429)
    const response = await retryWithBackoff(
      async () => {
        return await withTimeout(
          model.generateContent(userPrompt),
          INSIGHT_TIMEOUT_MS,
          'Insight LLM call (Gemini)'
        );
      },
      {
        maxRetries: 1,
        baseDelayMs: 2000,
        shouldRetry: (error) => {
          if (error instanceof Error && error.message.includes('timed out')) return true;
          const status = (error as any)?.status ?? (error as any)?.statusCode;
          if (status === 429 || (status >= 500 && status < 600)) return true;
          return false;
        },
        onRetry: (error, ctx) => {
          console.warn(
            `[Insight Gemini] Retry attempt ${ctx.attempt + 1}: ${(error as Error).message}`
          );
        },
      }
    );

    // Track token usage
    const usage = response.response.usageMetadata;
    if (usage) {
      this.totalInputTokens += usage.promptTokenCount ?? 0;
      this.totalOutputTokens += usage.candidatesTokenCount ?? 0;
    }

    // Extract text content
    const textContent = response.response.text();

    if (!textContent) {
      throw new Error('Empty response from Gemini insight generation');
    }

    // Defensively parse and validate with Zod schema
    const result = parseAndValidateJson(textContent, InsightResponseSchema);

    if (!result.isValid || !result.parsed) {
      throw new Error(
        `Failed to parse Gemini insight response (source: ${result.source}): ${result.error || 'Unknown error'}`
      );
    }

    // Zod validated the shape; cast to our interface type
    const validated: InsightLLMResponse = {
      headline: result.parsed.headline!,
      bullets: result.parsed.bullets!,
    };
    return validated;
  }

  getTokenUsage(): InsightTokenUsage {
    return {
      input_tokens: this.totalInputTokens,
      output_tokens: this.totalOutputTokens,
      provider: 'gemini',
    };
  }

  resetTokenUsage(): void {
    this.totalInputTokens = 0;
    this.totalOutputTokens = 0;
  }
}
