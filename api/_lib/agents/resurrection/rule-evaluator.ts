/**
 * Rule Set Evaluator
 *
 * Orchestrates the complete rule set evaluation for resurrection agents.
 * Combines attribute, activity, exclusion, and semantic filter evaluation
 * in the correct order to minimize LLM costs.
 *
 * Evaluation Order (Critical for Cost Optimization):
 * 1. Attribute filters (fast, code-based) - exit early if fails
 * 2. Activity filters (fast, code-based) - exit early if fails
 * 3. Attribute-based exclusions (fast, code-based) - exit early if matches
 * 4. Check activity data sufficiency - exit early if insufficient
 * 5. Semantic exclusions (LLM-based) - exit early if matches
 * 6. Semantic filters (LLM-based) - most expensive, run last
 */

import type {
  ResurrectionRuleSetConfig,
  RuleSetEvaluationResult,
  EntityForEvaluation,
  DealForEvaluation,
  LeadForEvaluation,
  SemanticFilterResult,
} from './types.js';

import { evaluateAttributeFilters, type AttributeFilterResult } from './attribute-filter.js';

import {
  evaluateActivityFilters,
  hasEnoughActivityData,
  getActivityDataSufficiencyDetails,
  type ActivityFilterResult,
} from './activity-filter.js';

import {
  evaluateAttributeExclusions,
  prepareActivityContextForExclusion,
  buildSemanticExclusionPrompt,
  parseSemanticExclusionResponse,
  parseSemanticExclusionResponseWithValidation,
  semanticExclusionToResult,
  type ExclusionFilterResult,
  type SemanticExclusionLLMResponse,
} from './exclusion-filter.js';

import {
  prepareActivityContext,
  buildSemanticFilterPrompt,
  parseSemanticFilterResponse,
  parseSemanticFilterResponseWithValidation,
  evaluateSemanticFilterResult,
  adjustConfidence,
  getConfidenceTier,
  type SemanticFilterLLMResponse,
} from './semantic-filter.js';

// =============================================================================
// TYPES
// =============================================================================

/**
 * LLM Provider interface for rule evaluation.
 * Allows injection of different LLM providers (Claude, Gemini, etc.)
 */
export interface LLMProvider {
  /**
   * Call LLM with a prompt and get response.
   */
  call(prompt: string): Promise<string>;

  /**
   * Get provider name for logging.
   */
  getName(): string;
}

/**
 * Options for rule set evaluation.
 */
export interface RuleEvaluationOptions {
  /**
   * LLM provider for semantic evaluation.
   * If not provided, semantic filters will be skipped.
   */
  llmProvider?: LLMProvider;

  /**
   * Skip semantic evaluation (useful for fast filtering in orchestrator).
   */
  skipSemanticEvaluation?: boolean;

  /**
   * Include detailed reasoning in result.
   */
  includeDetailedReasoning?: boolean;
}

const MAX_JSON_RESPONSE_ATTEMPTS = 2;
const RETRY_RESPONSE_PREVIEW_CHARS = 1400;

type ParseWithValidationResult<T> = {
  parsed: T;
  isValid: boolean;
  source: 'raw' | 'repaired' | 'none';
  error?: string;
};

function buildJsonRetryPrompt(
  basePrompt: string,
  previousResponse: string,
  error?: string
): string {
  const responsePreview = previousResponse.slice(0, RETRY_RESPONSE_PREVIEW_CHARS);
  const errorLine = error
    ? `Validation/parsing error: ${error}`
    : 'Validation/parsing error: unknown';

  return `${basePrompt}

CRITICAL RETRY INSTRUCTION:
Your previous output was not valid JSON for the required schema.
- Return exactly one JSON object.
- Do not include markdown, code fences, commentary, or extra keys.
- Keep category names exactly as provided in the prompt.

Previous invalid output (for correction only):
${responsePreview}

${errorLine}`;
}

async function callAndParseWithRetry<T>(
  llmProvider: LLMProvider,
  basePrompt: string,
  parse: (rawResponse: string) => ParseWithValidationResult<T>,
  stepName: string
): Promise<{ parsed: T; isValid: boolean; attempts: number }> {
  let attempts = 0;
  let prompt = basePrompt;
  let lastRawResponse = '';
  let lastParseResult: ParseWithValidationResult<T> | null = null;

  while (attempts < MAX_JSON_RESPONSE_ATTEMPTS) {
    attempts += 1;
    lastRawResponse = await llmProvider.call(prompt);
    lastParseResult = parse(lastRawResponse);

    if (lastParseResult.isValid) {
      if (lastParseResult.source === 'repaired') {
        console.warn(
          `[Resurrection][${stepName}] Parsed successfully after JSON repair (provider=${llmProvider.getName()})`
        );
      }
      return {
        parsed: lastParseResult.parsed,
        isValid: true,
        attempts,
      };
    }

    if (attempts < MAX_JSON_RESPONSE_ATTEMPTS) {
      prompt = buildJsonRetryPrompt(basePrompt, lastRawResponse, lastParseResult.error);
    }
  }

  console.warn(
    `[Resurrection][${stepName}] Failed to produce schema-valid JSON after ${attempts} attempts (provider=${llmProvider.getName()}). Error: ${lastParseResult?.error || 'unknown'}`
  );

  return {
    parsed: lastParseResult!.parsed,
    isValid: false,
    attempts,
  };
}

// =============================================================================
// FAST EVALUATION (No LLM)
// =============================================================================

/**
 * Evaluate fast filters only (no LLM calls).
 * Use this in the orchestrator to quickly filter out entities before chunking.
 *
 * @param entity - Entity to evaluate
 * @param ruleSetConfig - Rule set configuration
 * @returns Object with pass/fail and reason
 */
/**
 * Options for fast filter evaluation.
 */
export interface FastFilterOptions {
  /**
   * If true, skip activity-based filters (layer 2) and data sufficiency check (layer 4).
   * Used by the orchestrator in the Two-Phase Architecture to filter entities
   * before activities are fetched by chunk processors.
   */
  attributeOnly?: boolean;
}

export function evaluateFastFilters(
  entity: EntityForEvaluation | Record<string, any>,
  ruleSetConfig: ResurrectionRuleSetConfig,
  options?: FastFilterOptions
): {
  passes: boolean;
  skippedReason?: 'attribute_filter' | 'activity_filter' | 'exclusion' | 'insufficient_data';
  attributeResult: AttributeFilterResult;
  activityResult: ActivityFilterResult;
  exclusionResult: ExclusionFilterResult;
} {
  const attributeOnly = options?.attributeOnly ?? false;

  // Step 1: Attribute filters
  const attributeResult = evaluateAttributeFilters(entity, ruleSetConfig.attributeFilters.rules);

  if (!attributeResult.passes) {
    return {
      passes: false,
      skippedReason: 'attribute_filter',
      attributeResult,
      activityResult: { passes: true, matchedRules: [] },
      exclusionResult: { excluded: false },
    };
  }

  // Step 2: Activity filters (skipped in attribute-only mode)
  let activityResult: ActivityFilterResult = { passes: true, matchedRules: [] };
  if (!attributeOnly) {
    activityResult = evaluateActivityFilters(
      entity as EntityForEvaluation,
      ruleSetConfig.attributeFilters.activityRules
    );

    if (!activityResult.passes) {
      return {
        passes: false,
        skippedReason: 'activity_filter',
        attributeResult,
        activityResult,
        exclusionResult: { excluded: false },
      };
    }
  }

  // Step 3: Attribute-based exclusions
  const exclusionResult = evaluateAttributeExclusions(
    entity,
    ruleSetConfig.exclusions.attributeRules
  );

  if (exclusionResult.excluded) {
    return {
      passes: false,
      skippedReason: 'exclusion',
      attributeResult,
      activityResult,
      exclusionResult,
    };
  }

  // Step 4: Check activity data sufficiency (skipped in attribute-only mode)
  if (!attributeOnly && !hasEnoughActivityData(entity as EntityForEvaluation)) {
    return {
      passes: false,
      skippedReason: 'insufficient_data',
      attributeResult,
      activityResult,
      exclusionResult,
    };
  }

  return {
    passes: true,
    attributeResult,
    activityResult,
    exclusionResult,
  };
}

/**
 * Evaluate activity-based fast filters only (layers 2 + 4).
 * Used by chunk processors in the Two-Phase Architecture after
 * activities have been fetched.
 *
 * @returns passes=true if entity should proceed to LLM evaluation
 */
export function evaluateActivityFastFilters(
  entity: EntityForEvaluation,
  ruleSetConfig: ResurrectionRuleSetConfig
): { passes: boolean; reason?: 'activity_filter' | 'insufficient_data' } {
  // Layer 2: Activity filters (counts by timeframe)
  const activityResult = evaluateActivityFilters(
    entity,
    ruleSetConfig.attributeFilters.activityRules
  );

  if (!activityResult.passes) {
    return { passes: false, reason: 'activity_filter' };
  }

  // Layer 4: Activity data sufficiency
  if (!hasEnoughActivityData(entity)) {
    return { passes: false, reason: 'insufficient_data' };
  }

  return { passes: true };
}

/**
 * Batch evaluate fast filters for multiple entities.
 * Returns entities that pass all fast filters.
 */
export function batchEvaluateFastFilters(
  entities: (EntityForEvaluation | Record<string, any>)[],
  ruleSetConfig: ResurrectionRuleSetConfig,
  options?: FastFilterOptions
): {
  passingEntities: (EntityForEvaluation | Record<string, any>)[];
  passingIds: string[];
  totalBefore: number;
  skippedCounts: {
    attribute_filter: number;
    activity_filter: number;
    exclusion: number;
    insufficient_data: number;
  };
} {
  const passingEntities: (EntityForEvaluation | Record<string, any>)[] = [];
  const passingIds: string[] = [];
  const skippedCounts = {
    attribute_filter: 0,
    activity_filter: 0,
    exclusion: 0,
    insufficient_data: 0,
  };

  for (const entity of entities) {
    const result = evaluateFastFilters(entity, ruleSetConfig, options);

    if (result.passes) {
      passingEntities.push(entity);
      passingIds.push((entity as any).id);
    } else if (result.skippedReason) {
      skippedCounts[result.skippedReason]++;
    }
  }

  return { passingEntities, passingIds, totalBefore: entities.length, skippedCounts };
}

// =============================================================================
// COMPLETE EVALUATION (With LLM)
// =============================================================================

/**
 * Evaluate a complete rule set against an entity.
 * This is the main function called by chunk processors.
 *
 * @param entity - Entity to evaluate
 * @param ruleSetConfig - Rule set configuration
 * @param entityType - 'deal' or 'lead'
 * @param options - Evaluation options including LLM provider
 * @returns Complete rule set evaluation result
 */
export async function evaluateRuleSet(
  entity: EntityForEvaluation,
  ruleSetConfig: ResurrectionRuleSetConfig,
  entityType: 'deal' | 'lead',
  options: RuleEvaluationOptions = {}
): Promise<RuleSetEvaluationResult> {
  const { llmProvider, skipSemanticEvaluation } = options;

  // Step 1-4: Fast filters
  const fastResult = evaluateFastFilters(entity, ruleSetConfig);

  if (!fastResult.passes) {
    return {
      passes: false,
      attributeResult: fastResult.attributeResult,
      activityResult: fastResult.activityResult,
      exclusionResult: fastResult.exclusionResult,
      overallConfidence: 0,
      explanation: `Skipped: ${fastResult.skippedReason}`,
      skippedReason: fastResult.skippedReason,
    };
  }

  // If no LLM provider or skipping semantic, return based on fast filters
  if (!llmProvider || skipSemanticEvaluation) {
    return {
      passes: true,
      attributeResult: fastResult.attributeResult,
      activityResult: fastResult.activityResult,
      exclusionResult: fastResult.exclusionResult,
      overallConfidence: 0.5, // Medium confidence without semantic analysis
      explanation: 'Passed fast filters (semantic evaluation skipped)',
    };
  }

  // Step 5: Semantic exclusions (LLM-based)
  const semanticExclusions = ruleSetConfig.exclusions;
  const hasSemanticExclusions =
    semanticExclusions.lossReasons.length > 0 || semanticExclusions.personas.length > 0;

  if (hasSemanticExclusions) {
    const exclusionContext = prepareActivityContextForExclusion(entity, entityType);

    if (exclusionContext) {
      const exclusionPrompt = buildSemanticExclusionPrompt(
        exclusionContext,
        semanticExclusions.lossReasons,
        semanticExclusions.personas,
        entityType
      );

      const exclusionCall = await callAndParseWithRetry<SemanticExclusionLLMResponse>(
        llmProvider,
        exclusionPrompt,
        (raw) => parseSemanticExclusionResponseWithValidation(raw),
        'semantic_exclusion'
      );
      const parsedExclusion = exclusionCall.parsed;

      if (parsedExclusion.shouldExclude) {
        const semanticExclusionResult = semanticExclusionToResult(parsedExclusion);
        return {
          passes: false,
          attributeResult: fastResult.attributeResult,
          activityResult: fastResult.activityResult,
          exclusionResult: semanticExclusionResult,
          overallConfidence: parsedExclusion.confidence,
          explanation: `Excluded by semantic rule: ${semanticExclusionResult.excludedBy}`,
          skippedReason: 'exclusion',
        };
      }
    }
  }

  // Step 6: Semantic filters (LLM-based)
  const activityContext = prepareActivityContext(entity, entityType);

  if (!activityContext) {
    return {
      passes: false,
      attributeResult: fastResult.attributeResult,
      activityResult: fastResult.activityResult,
      exclusionResult: fastResult.exclusionResult,
      overallConfidence: 0,
      explanation: 'No activity content for semantic analysis',
      skippedReason: 'insufficient_data',
    };
  }

  const semanticPrompt = buildSemanticFilterPrompt(
    activityContext,
    ruleSetConfig.semanticFilters,
    entityType
  );

  const semanticCall = await callAndParseWithRetry<SemanticFilterLLMResponse>(
    llmProvider,
    semanticPrompt,
    (raw) => parseSemanticFilterResponseWithValidation(raw, entityType),
    'semantic_filter'
  );
  const parsedSemantic = semanticCall.parsed;

  const semanticResult = evaluateSemanticFilterResult(
    parsedSemantic,
    ruleSetConfig.semanticFilters,
    ruleSetConfig.sectionLogic,
    entityType
  );

  // Calculate final confidence
  const adjustedConfidence = adjustConfidence(
    semanticResult.confidence,
    semanticResult.matchedCategories,
    entity.activities.length
  );

  return {
    passes: semanticResult.passes,
    attributeResult: fastResult.attributeResult,
    activityResult: fastResult.activityResult,
    exclusionResult: fastResult.exclusionResult,
    semanticResult: {
      ...semanticResult,
      confidence: adjustedConfidence,
    },
    overallConfidence: adjustedConfidence,
    explanation: semanticResult.passes
      ? `Resurrection candidate: ${semanticResult.explanation}`
      : `Not a candidate: ${semanticResult.explanation}`,
  };
}

// =============================================================================
// FINDING GENERATION
// =============================================================================

/**
 * Generate headline for resurrection finding.
 */
export function generateResurrectionHeadline(
  entity: DealForEvaluation | LeadForEvaluation,
  entityType: 'deal' | 'lead',
  semanticResult: SemanticFilterResult
): string {
  const entityName =
    entityType === 'deal'
      ? (entity as DealForEvaluation).deal_name
      : (entity as LeadForEvaluation).full_name || (entity as LeadForEvaluation).email;

  const matchedCategories = semanticResult.matchedCategories;

  // Prioritize loss reasons for headline
  if (matchedCategories.lossReasons.length > 0) {
    const primaryReason = matchedCategories.lossReasons[0];
    return `Win-back opportunity: ${entityName} - ${primaryReason}`;
  }

  // Fall back to relationship quality
  if (matchedCategories.relationshipQuality.length > 0) {
    const primaryQuality = matchedCategories.relationshipQuality[0];
    return `Win-back opportunity: ${entityName} - ${primaryQuality}`;
  }

  // Generic headline
  return `Win-back opportunity identified: ${entityName}`;
}

/**
 * Generate explanation for resurrection finding.
 */
export function generateResurrectionExplanation(
  evaluationResult: RuleSetEvaluationResult,
  _entityType: 'deal' | 'lead'
): string {
  if (!evaluationResult.semanticResult) {
    return 'Entity passed attribute and activity filters.';
  }

  const semantic = evaluationResult.semanticResult;

  // Use the LLM's explanation directly — it produces clean, actionable prose.
  // Matched categories are captured separately via deriveSignalCategories() for chip display
  // and in supporting_data.matched_filters for audit.
  return semantic.rawLLMResponse || semantic.explanation;
}

/**
 * Derive up to `maxCategories` signal category labels from the evaluation result.
 * Priority: loss reasons (why it was lost) → deal/lead quality (why resurrect) → relationship quality.
 * Returns ['Resurrection Opportunity'] as fallback when no categories matched.
 */
export function deriveSignalCategories(
  evaluationResult: RuleSetEvaluationResult,
  entityType: 'deal' | 'lead',
  maxCategories = 3
): string[] {
  if (!evaluationResult.semanticResult) {
    return ['Resurrection Opportunity'];
  }

  const { matchedCategories } = evaluationResult.semanticResult;
  const categories: string[] = [];

  // 1. Loss reasons — most informative (why the deal/lead was lost)
  for (const reason of matchedCategories.lossReasons) {
    if (categories.length >= maxCategories) break;
    categories.push(reason);
  }

  // 2. Deal/Lead quality — why it's worth resurrecting
  const qualitySignals =
    entityType === 'deal'
      ? matchedCategories.dealQuality || []
      : matchedCategories.leadQuality || [];
  for (const signal of qualitySignals) {
    if (categories.length >= maxCategories) break;
    categories.push(signal);
  }

  // 3. Relationship quality — supporting strength
  for (const signal of matchedCategories.relationshipQuality) {
    if (categories.length >= maxCategories) break;
    categories.push(signal);
  }

  return categories.length > 0 ? categories : ['Resurrection Opportunity'];
}

/**
 * Create entity snapshot for finding.
 */
export function createEntitySnapshot(
  entity: DealForEvaluation | LeadForEvaluation,
  entityType: 'deal' | 'lead'
): Record<string, any> {
  if (entityType === 'deal') {
    const deal = entity as DealForEvaluation;
    return {
      stage: deal.stage,
      amount: deal.amount,
      pipeline: deal.pipeline,
      close_date: deal.close_date,
      last_activity_at: deal.last_activity_at,
      stage_changed_at: deal.stage_changed_at,
    };
  }

  const lead = entity as LeadForEvaluation;
  return {
    status: lead.status,
    company_name: lead.company_name,
    last_activity_at: lead.last_activity_at,
    stage_changed_at: lead.stage_changed_at,
    employee_count: lead.employee_count,
  };
}

// =============================================================================
// EXPORTS
// =============================================================================

export {
  // From attribute-filter
  evaluateAttributeFilters,
  getNestedValue,
  batchEvaluateAttributeFilters,
} from './attribute-filter.js';

export {
  // From activity-filter
  evaluateActivityFilters,
  hasEnoughActivityData,
  getActivityDataSufficiencyDetails,
  getActivityStatistics,
  batchEvaluateActivityFilters,
} from './activity-filter.js';

export {
  // From exclusion-filter
  evaluateAttributeExclusions,
  prepareActivityContextForExclusion,
  buildSemanticExclusionPrompt,
  parseSemanticExclusionResponse,
  semanticExclusionToResult,
  batchEvaluateAttributeExclusions,
} from './exclusion-filter.js';

export {
  // From semantic-filter
  prepareActivityContext,
  buildSemanticFilterPrompt,
  parseSemanticFilterResponse,
  evaluateSemanticFilterResult,
  adjustConfidence,
  getConfidenceTier,
} from './semantic-filter.js';
