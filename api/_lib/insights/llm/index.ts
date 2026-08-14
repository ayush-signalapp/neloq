/**
 * Insight LLM Provider Factory
 *
 * Manages LLM provider selection and instantiation for insight generation.
 * Follows the same singleton + env var fallback pattern as atlas/iris providers.
 *
 * Env vars:
 *   DEFAULT_INSIGHT_LLM_PROVIDER - 'claude' | 'gemini' (separate from DEFAULT_LLM_PROVIDER used by agent analysis)
 *   DEFAULT_INSIGHT_LLM_MODEL    - model name string (provider-specific)
 *   INSIGHT_LLM_TIMEOUT_MS       - timeout in ms (default: 15000)
 */

import { InsightClaudeProvider } from './claude.js';
import { InsightGeminiProvider } from './gemini.js';
import type { IInsightLLMProvider } from './types.js';

// =============================================================================
// TYPES
// =============================================================================

export type InsightLLMProviderType = 'claude' | 'gemini';

// =============================================================================
// SINGLETON INSTANCES
// =============================================================================

let claudeProvider: InsightClaudeProvider | null = null;
let geminiProvider: InsightGeminiProvider | null = null;

// =============================================================================
// PROVIDER FACTORY
// =============================================================================

/**
 * Get insight LLM provider by type (lazy singleton)
 */
export function getInsightLLMProvider(type: InsightLLMProviderType): IInsightLLMProvider {
  switch (type) {
    case 'claude':
      if (!claudeProvider) {
        claudeProvider = new InsightClaudeProvider();
      }
      return claudeProvider;

    case 'gemini':
      if (!geminiProvider) {
        geminiProvider = new InsightGeminiProvider();
      }
      return geminiProvider;

    default:
      throw new Error(`Unknown insight LLM provider type: ${type}`);
  }
}

/**
 * Get the default insight LLM provider.
 * Uses DEFAULT_INSIGHT_LLM_PROVIDER env var, with key-availability fallback.
 */
export function getDefaultInsightProvider(): InsightLLMProviderType {
  const envProvider = process.env.DEFAULT_INSIGHT_LLM_PROVIDER?.toLowerCase() as
    | InsightLLMProviderType
    | undefined;
  const hasGeminiKey = Boolean(process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY);
  const hasClaudeKey = Boolean(process.env.ANTHROPIC_API_KEY);

  // If DEFAULT_INSIGHT_LLM_PROVIDER is set, use it if the API key is available
  if (envProvider === 'gemini') {
    if (hasGeminiKey) return 'gemini';
    if (hasClaudeKey) {
      console.warn(
        '[Insight LLM] DEFAULT_INSIGHT_LLM_PROVIDER is gemini but GOOGLE_AI_API_KEY is missing. Falling back to Claude.'
      );
      return 'claude';
    }
  }

  if (envProvider === 'claude') {
    if (hasClaudeKey) return 'claude';
    if (hasGeminiKey) {
      console.warn(
        '[Insight LLM] DEFAULT_INSIGHT_LLM_PROVIDER is claude but ANTHROPIC_API_KEY is missing. Falling back to Gemini.'
      );
      return 'gemini';
    }
  }

  // No DEFAULT_INSIGHT_LLM_PROVIDER set — use whichever key is available (prefer Claude for quality)
  if (hasClaudeKey) return 'claude';
  if (hasGeminiKey) return 'gemini';

  console.warn(
    '[Insight LLM] No LLM API keys configured. Set ANTHROPIC_API_KEY or GOOGLE_AI_API_KEY.'
  );
  return 'claude';
}

/**
 * Get the default insight provider instance (convenience wrapper)
 */
export function getDefaultInsightLLMProvider(): IInsightLLMProvider {
  return getInsightLLMProvider(getDefaultInsightProvider());
}

// =============================================================================
// TOKEN USAGE TRACKING
// =============================================================================

/**
 * Get combined token usage from all instantiated insight providers
 */
export function getInsightProvidersTokenUsage(): Record<
  string,
  { input_tokens: number; output_tokens: number }
> {
  const usage: Record<string, { input_tokens: number; output_tokens: number }> = {};

  if (claudeProvider) {
    const u = claudeProvider.getTokenUsage();
    if (u.input_tokens > 0 || u.output_tokens > 0) {
      usage['anthropic'] = { input_tokens: u.input_tokens, output_tokens: u.output_tokens };
    }
  }

  if (geminiProvider) {
    const u = geminiProvider.getTokenUsage();
    if (u.input_tokens > 0 || u.output_tokens > 0) {
      usage['gemini'] = { input_tokens: u.input_tokens, output_tokens: u.output_tokens };
    }
  }

  return usage;
}

/**
 * Reset token usage for all instantiated insight providers
 */
export function resetInsightProvidersTokenUsage(): void {
  claudeProvider?.resetTokenUsage();
  geminiProvider?.resetTokenUsage();
}

/**
 * Clear singleton providers (for testing)
 */
export function clearInsightProviders(): void {
  claudeProvider = null;
  geminiProvider = null;
}
