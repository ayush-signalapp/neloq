/**
 * LLM Provider Factory for Atlas Agent (Deal Guardian)
 *
 * Manages LLM provider selection and instantiation.
 */

import { ClaudeDealProvider } from './claude.js';
import { GeminiDealProvider } from './gemini.js';
import type { IDealLLMProvider } from '../types.js';

// =============================================================================
// TYPES
// =============================================================================

export type LLMProviderType = 'claude' | 'gemini';

// =============================================================================
// PROVIDER FACTORY
// =============================================================================

// Singleton instances
let claudeProvider: ClaudeDealProvider | null = null;
let geminiProvider: GeminiDealProvider | null = null;

/**
 * Get LLM provider by type
 */
export function getDealLLMProvider(type: LLMProviderType): IDealLLMProvider {
  switch (type) {
    case 'claude':
      if (!claudeProvider) {
        claudeProvider = new ClaudeDealProvider();
      }
      return claudeProvider;

    case 'gemini':
      if (!geminiProvider) {
        geminiProvider = new GeminiDealProvider();
      }
      return geminiProvider;

    default:
      throw new Error(`Unknown LLM provider type: ${type}`);
  }
}

/**
 * Get LLM provider for a specific workspace
 * Can be extended to support workspace-specific provider settings
 */
export function getDealLLMProviderForWorkspace(workspaceId: string): IDealLLMProvider {
  // For now, use the default provider
  // In the future, this could read workspace settings to determine provider
  const defaultProvider = getDefaultDealProvider();
  return getDealLLMProvider(defaultProvider);
}

/**
 * Get the default LLM provider
 * Uses DEFAULT_LLM_PROVIDER env var, falling back to the other provider only if API key is missing
 */
export function getDefaultDealProvider(): LLMProviderType {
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

// Aliases for consistent API with Iris provider
export const getLLMProvider = getDealLLMProvider;
export const getDefaultProvider = getDefaultDealProvider;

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
