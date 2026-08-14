/**
 * Insight LLM Provider Types
 *
 * Interface, context types, and response Zod schemas for LLM-powered
 * agent insight generation (Atlas and Iris agents).
 */

import { z } from 'zod';

// =============================================================================
// TOKEN USAGE
// =============================================================================

export interface InsightTokenUsage {
  input_tokens: number;
  output_tokens: number;
  provider: string;
}

// =============================================================================
// PROVIDER INTERFACE
// =============================================================================

export interface IInsightLLMProvider {
  /**
   * Generate a structured insight (headline + bullets) from the given context.
   * Internally handles timeout wrapping and retry with backoff.
   */
  generateInsight(context: InsightContext): Promise<InsightLLMResponse>;

  /** Get accumulated token usage since last reset. */
  getTokenUsage(): InsightTokenUsage;

  /** Reset accumulated token counters. */
  resetTokenUsage(): void;
}

// =============================================================================
// INPUT CONTEXT — fed to the LLM prompt
// =============================================================================

/** Summary of a single finding, optionally with entity name */
export interface FindingDetail {
  signalCategory: string;
  entityName: string | null; // deal name or lead/company name
  valueAtStake: number | null;
}

/** Data for one pipeline (Atlas) or the whole agent (Iris) */
export interface PipelineInsightData {
  pipelineName: string | null; // null for Iris (no pipeline concept)
  totalFindings: number;
  categoryBreakdown: Record<string, number>; // current_signal_category → count
  totalValueAtStake: string; // pre-formatted via formatCurrencyCompact
  recentCount: number; // findings in last 48h
  topFindings: FindingDetail[]; // top 10 by value/confidence, capped
}

/** Full context passed to the LLM for insight generation */
export interface InsightContext {
  agentType: 'active_deal_guardian' | 'active_lead_monitor';
  workspaceCurrency: string;
  pipelines: PipelineInsightData[]; // 1 item for Iris, 1 per pipeline for Atlas
}

// =============================================================================
// LLM RESPONSE — structured output from the LLM
// =============================================================================

/** Parsed and validated LLM response */
export interface InsightLLMResponse {
  headline: string;
  bullets: string[];
}

// =============================================================================
// ZOD SCHEMAS — for defensive parsing of LLM JSON output
// =============================================================================

const InsightBulletSchema = z.string().min(1).max(500);

/**
 * Schema for insight response (used for both Atlas per-pipeline and Iris).
 * Daily sync is per-agentConfigurationId, so each call produces one insight.
 */
export const InsightResponseSchema = z.object({
  headline: z.string().min(1).max(200),
  bullets: z.array(InsightBulletSchema).min(1).max(6),
});

export type InsightResponseSchemaType = z.infer<typeof InsightResponseSchema>;
