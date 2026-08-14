import { z } from 'zod';
import type { DealSignalCategory, SentimentLabel } from '../types.js';
import { parseAndValidateJson, type JsonValidationResult } from '../../shared/json-response.js';

const SENTIMENT_LABELS: SentimentLabel[] = [
  'positive',
  'negative',
  'neutral',
  'mixed',
  'declining',
];

function normalizeStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((v) => v.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return Boolean(value);
}

function normalizeSentiment(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-1, Math.min(1, num));
}

function normalizeConfidence(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

const activityResultSchema = z.object({
  activity_id: z.string().min(1),
  semantic_tags: z.preprocess(normalizeStringArray, z.array(z.string())),
  sentiment_score: z.preprocess(normalizeSentiment, z.number()),
  key_phrases: z.preprocess(normalizeStringArray, z.array(z.string())),
});

const dealBatchSchema = z.object({
  activity_results: z.array(activityResultSchema),
  overall_sentiment: z.preprocess(
    (value) => (typeof value === 'string' ? value.trim().toLowerCase() : ''),
    z.string().min(1)
  ),
  narrative_summary: z.preprocess((value) => (typeof value === 'string' ? value : ''), z.string()),
  requires_finding: z.preprocess(normalizeBoolean, z.boolean()),
  finding_category: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined),
    z.string().optional()
  ),
  finding_explanation: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined),
    z.string().optional()
  ),
  confidence_score: z.preprocess(normalizeConfidence, z.number().optional()),
  all_tags_detected: z.preprocess(normalizeStringArray, z.array(z.string())),
  is_sentiment_shift: z.preprocess(normalizeBoolean, z.boolean().optional()),
  shift_explanation: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined),
    z.string().optional()
  ),
  custom_keywords_found: z.preprocess(normalizeStringArray, z.array(z.string()).optional()),
  competitors_mentioned: z.preprocess(normalizeStringArray, z.array(z.string()).optional()),
});

export type ParsedDealBatchResponse = {
  activity_results: Array<{
    activity_id: string;
    semantic_tags: string[];
    sentiment_score: number;
    key_phrases: string[];
  }>;
  overall_sentiment: SentimentLabel;
  narrative_summary: string;
  requires_finding: boolean;
  finding_category?: DealSignalCategory;
  finding_explanation?: string;
  confidence_score?: number;
  all_tags_detected: string[];
  is_sentiment_shift?: boolean;
  shift_explanation?: string;
  custom_keywords_found?: string[];
  competitors_mentioned?: string[];
};

export function parseDealBatchResponse(
  rawResponse: string
): JsonValidationResult<ParsedDealBatchResponse> {
  const result = parseAndValidateJson(rawResponse, dealBatchSchema);
  if (!result.isValid || !result.parsed) {
    return {
      parsed: null,
      isValid: false,
      source: result.source,
      error: result.error,
    };
  }

  const raw = result.parsed as Record<string, unknown>;
  const rawActivities = Array.isArray(raw.activity_results) ? raw.activity_results : [];
  const activityResults = rawActivities.map((item: unknown) => {
    const activity = item as Record<string, unknown>;
    return {
      activity_id: typeof activity.activity_id === 'string' ? activity.activity_id : '',
      semantic_tags: normalizeStringArray(activity.semantic_tags),
      sentiment_score: normalizeSentiment(activity.sentiment_score),
      key_phrases: normalizeStringArray(activity.key_phrases),
    };
  });

  const overallSentimentRaw =
    typeof raw.overall_sentiment === 'string' ? raw.overall_sentiment : 'neutral';

  const normalized: ParsedDealBatchResponse = {
    activity_results: activityResults,
    overall_sentiment: SENTIMENT_LABELS.includes(overallSentimentRaw as SentimentLabel)
      ? (overallSentimentRaw as SentimentLabel)
      : 'neutral',
    narrative_summary: typeof raw.narrative_summary === 'string' ? raw.narrative_summary : '',
    requires_finding: normalizeBoolean(raw.requires_finding),
    finding_category: asOptionalString(raw.finding_category) as DealSignalCategory | undefined,
    finding_explanation: asOptionalString(raw.finding_explanation),
    confidence_score: normalizeConfidence(raw.confidence_score),
    all_tags_detected: normalizeStringArray(raw.all_tags_detected),
    is_sentiment_shift:
      raw.is_sentiment_shift === undefined ? undefined : normalizeBoolean(raw.is_sentiment_shift),
    shift_explanation: asOptionalString(raw.shift_explanation),
    custom_keywords_found:
      raw.custom_keywords_found === undefined
        ? undefined
        : normalizeStringArray(raw.custom_keywords_found),
    competitors_mentioned:
      raw.competitors_mentioned === undefined
        ? undefined
        : normalizeStringArray(raw.competitors_mentioned),
  };

  return {
    parsed: normalized,
    isValid: true,
    source: result.source,
  };
}
