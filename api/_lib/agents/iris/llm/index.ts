/**
 * LLM Provider Factory
 *
 * Creates and manages LLM provider instances for the Iris agent.
 * Supports Claude and Gemini with automatic fallback.
 */

import type { ILLMProvider } from '../types.js';
import { ClaudeProvider } from './claude.js';
import { GeminiProvider } from './gemini.js';

// =============================================================================
// TYPES
// =============================================================================

export type LLMProviderType = 'claude' | 'gemini';

// =============================================================================
// PROVIDER INSTANCES (singleton pattern)
// =============================================================================

let claudeProvider: ClaudeProvider | null = null;
let geminiProvider: GeminiProvider | null = null;

// =============================================================================
// FACTORY FUNCTIONS
// =============================================================================

/**
 * Get the default LLM provider based on environment configuration
 * Uses DEFAULT_LLM_PROVIDER env var, falling back to the other provider only if API key is missing
 */
export function getDefaultProvider(): LLMProviderType {
  const envProvider = process.env.DEFAULT_LLM_PROVIDER?.toLowerCase() as
    | LLMProviderType
    | undefined;
  const hasGeminiKey = Boolean(process.env.GOOGLE_AI_API_KEY || process.env.GEMINI_API_KEY);
  const hasClaudeKey = Boolean(process.env.ANTHROPIC_API_KEY);

  // If DEFAULT_LLM_PROVIDER is set, use it if the API key is available
  if (envProvider === 'gemini') {
    if (hasGeminiKey) return 'gemini';
    if (hasClaudeKey) {
      console.warn(
        'DEFAULT_LLM_PROVIDER is gemini but GOOGLE_AI_API_KEY is missing. Falling back to Claude.'
      );
      return 'claude';
    }
  }

  if (envProvider === 'claude') {
    if (hasClaudeKey) return 'claude';
    if (hasGeminiKey) {
      console.warn(
        'DEFAULT_LLM_PROVIDER is claude but ANTHROPIC_API_KEY is missing. Falling back to Gemini.'
      );
      return 'gemini';
    }
  }

  // No DEFAULT_LLM_PROVIDER set - use whichever key is available (prefer Gemini for cost)
  if (hasGeminiKey) return 'gemini';
  if (hasClaudeKey) return 'claude';

  console.warn('No LLM API keys configured. Set ANTHROPIC_API_KEY or GOOGLE_AI_API_KEY.');
  return 'gemini';
}

/**
 * Get LLM provider instance
 * Uses singleton pattern to reuse connections
 */
export function getLLMProvider(providerType?: LLMProviderType): ILLMProvider {
  const type = providerType || getDefaultProvider();

  if (type === 'claude') {
    if (!claudeProvider) {
      if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error('ANTHROPIC_API_KEY environment variable is required for Claude provider');
      }
      claudeProvider = new ClaudeProvider();
    }
    return claudeProvider;
  }

  if (type === 'gemini') {
    if (!geminiProvider) {
      if (!process.env.GOOGLE_AI_API_KEY && !process.env.GEMINI_API_KEY) {
        throw new Error(
          'GOOGLE_AI_API_KEY or GEMINI_API_KEY environment variable is required for Gemini provider'
        );
      }
      geminiProvider = new GeminiProvider();
    }
    return geminiProvider;
  }

  throw new Error(`Unknown LLM provider type: ${type}`);
}

/**
 * Get LLM provider for a specific workspace
 * Allows workspace-level provider configuration in the future
 */
export function getLLMProviderForWorkspace(workspaceId: string): ILLMProvider {
  // In the future, we could look up workspace-specific provider preferences
  // For now, use the default provider
  return getLLMProvider();
}

/**
 * Clear provider instances (useful for testing)
 */
export function clearProviders(): void {
  claudeProvider = null;
  geminiProvider = null;
}

/**
 * Get combined token usage from ALL providers that have been used
 * Returns usage keyed by provider name for multi-provider tracking
 */
export function getAllProvidersTokenUsage(): Record<
  string,
  { input_tokens: number; output_tokens: number }
> {
  const usage: Record<string, { input_tokens: number; output_tokens: number }> = {};

  if (geminiProvider) {
    const geminiUsage = geminiProvider.getTokenUsage();
    if (geminiUsage.input_tokens > 0 || geminiUsage.output_tokens > 0) {
      usage['gemini'] = {
        input_tokens: geminiUsage.input_tokens,
        output_tokens: geminiUsage.output_tokens,
      };
    }
  }

  if (claudeProvider) {
    const claudeUsage = claudeProvider.getTokenUsage();
    if (claudeUsage.input_tokens > 0 || claudeUsage.output_tokens > 0) {
      usage['anthropic'] = {
        input_tokens: claudeUsage.input_tokens,
        output_tokens: claudeUsage.output_tokens,
      };
    }
  }

  return usage;
}

/**
 * Reset token usage for ALL providers
 */
export function resetAllProvidersTokenUsage(): void {
  if (geminiProvider) {
    geminiProvider.resetTokenUsage();
  }
  if (claudeProvider) {
    claudeProvider.resetTokenUsage();
  }
}

// Re-export provider classes for direct use
export { ClaudeProvider } from './claude.js';
export { GeminiProvider } from './gemini.js';
