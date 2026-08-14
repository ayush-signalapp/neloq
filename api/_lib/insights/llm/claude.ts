/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Claude Insight Provider
 *
 * Uses Anthropic's Claude API (Haiku by default) to generate structured
 * agent insights. Wrapped with timeout and retry per reliability policy.
 */

import Anthropic from '@anthropic-ai/sdk';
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

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 1024;
const TEMPERATURE = 0.3;
const INSIGHT_TIMEOUT_MS = getTimeoutMs(process.env.INSIGHT_LLM_TIMEOUT_MS, 15000);

// =============================================================================
// CLAUDE INSIGHT PROVIDER
// =============================================================================

export class InsightClaudeProvider implements IInsightLLMProvider {
  private client: Anthropic;
  private model: string;

  // Token usage tracking
  private totalInputTokens: number = 0;
  private totalOutputTokens: number = 0;

  constructor(model?: string) {
    this.client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
    });
    this.model = model || process.env.DEFAULT_INSIGHT_LLM_MODEL || DEFAULT_MODEL;
  }

  /**
   * Generate a structured insight from findings context.
   * Internally handles timeout + retry for transient errors only.
   */
  async generateInsight(context: InsightContext): Promise<InsightLLMResponse> {
    const systemPrompt = buildInsightSystemPrompt();
    const userPrompt = buildInsightUserPrompt(context);

    // Retry wrapper: max 1 retry for transient errors (timeout, 5xx, 429)
    const response = await retryWithBackoff(
      async () => {
        return await withTimeout(
          this.client.messages.create({
            model: this.model,
            max_tokens: MAX_TOKENS,
            temperature: TEMPERATURE,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
          INSIGHT_TIMEOUT_MS,
          'Insight LLM call (Claude)'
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
            `[Insight Claude] Retry attempt ${ctx.attempt + 1}: ${(error as Error).message}`
          );
        },
      }
    );

    // Track token usage
    if (response.usage) {
      this.totalInputTokens += response.usage.input_tokens || 0;
      this.totalOutputTokens += response.usage.output_tokens || 0;
    }

    // Extract text content from response
    const textContent = response.content
      .filter((block): block is Anthropic.Messages.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('');

    if (!textContent) {
      throw new Error('Empty response from Claude insight generation');
    }

    // Defensively parse and validate with Zod schema
    const result = parseAndValidateJson(textContent, InsightResponseSchema);

    if (!result.isValid || !result.parsed) {
      throw new Error(
        `Failed to parse Claude insight response (source: ${result.source}): ${result.error || 'Unknown error'}`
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
      provider: 'claude',
    };
  }

  resetTokenUsage(): void {
    this.totalInputTokens = 0;
    this.totalOutputTokens = 0;
  }
}
