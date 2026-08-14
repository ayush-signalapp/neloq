/**
 * Rule Evaluator — Integration & Orchestration Tests
 *
 * Tests the complete 6-stage evaluation pipeline in rule-evaluator.ts.
 * The individual sub-modules (attribute-filter, activity-filter, semantic-filter,
 * exclusion-filter) already have their own unit tests. These tests focus on:
 *
 * 1. Pipeline orchestration — stages execute in the correct order
 * 2. Early exits — expensive LLM calls are skipped when cheaper checks fail
 * 3. LLM call count verification — cost optimization is preserved
 * 4. End-to-end evaluation paths for deals and leads
 * 5. Error handling — LLM failures don't crash the pipeline
 * 6. Batch evaluation — multiple entities evaluated correctly
 * 7. Finding generation — headline and snapshot creation
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type {
  ResurrectionRuleSetConfig,
  DealForEvaluation,
  LeadForEvaluation,
  ActivityForEvaluation,
} from './types.js';
import type { LLMProvider } from './rule-evaluator.js';

// ---------------------------------------------------------------------------
// We mock the sub-module dependencies so we can control their responses
// without depending on real evaluation logic. This lets us test the
// ORCHESTRATION in rule-evaluator.ts in isolation.
// ---------------------------------------------------------------------------

vi.mock('./attribute-filter.js', () => ({
  evaluateAttributeFilters: vi.fn(),
}));

vi.mock('./activity-filter.js', () => ({
  evaluateActivityFilters: vi.fn(),
  hasEnoughActivityData: vi.fn(),
  getActivityDataSufficiencyDetails: vi.fn(),
  getActivityStatistics: vi.fn(),
  batchEvaluateActivityFilters: vi.fn(),
}));

vi.mock('./exclusion-filter.js', () => ({
  evaluateAttributeExclusions: vi.fn(),
  prepareActivityContextForExclusion: vi.fn(),
  buildSemanticExclusionPrompt: vi.fn(),
  parseSemanticExclusionResponse: vi.fn(),
  parseSemanticExclusionResponseWithValidation: vi.fn(),
  semanticExclusionToResult: vi.fn(),
  batchEvaluateAttributeExclusions: vi.fn(),
}));

vi.mock('./semantic-filter.js', () => ({
  prepareActivityContext: vi.fn(),
  buildSemanticFilterPrompt: vi.fn(),
  parseSemanticFilterResponse: vi.fn(),
  parseSemanticFilterResponseWithValidation: vi.fn(),
  evaluateSemanticFilterResult: vi.fn(),
  adjustConfidence: vi.fn(),
  getConfidenceTier: vi.fn(),
}));

// Import mocked sub-modules
import { evaluateAttributeFilters } from './attribute-filter.js';
import { evaluateActivityFilters, hasEnoughActivityData } from './activity-filter.js';
import {
  evaluateAttributeExclusions,
  prepareActivityContextForExclusion,
  buildSemanticExclusionPrompt,
  parseSemanticExclusionResponseWithValidation,
  semanticExclusionToResult,
} from './exclusion-filter.js';
import {
  prepareActivityContext,
  buildSemanticFilterPrompt,
  parseSemanticFilterResponseWithValidation,
  evaluateSemanticFilterResult,
  adjustConfidence,
} from './semantic-filter.js';

// Import functions under test (they use the mocked sub-modules)
import {
  evaluateFastFilters,
  evaluateRuleSet,
  batchEvaluateFastFilters,
  generateResurrectionHeadline,
  generateResurrectionExplanation,
  deriveSignalCategories,
  createEntitySnapshot,
} from './rule-evaluator.js';

// =============================================================================
// FIXTURES
// =============================================================================

/** Factory for a tracked mock LLM provider */
function makeLLMProvider(responses: string[] = []): {
  provider: LLMProvider;
  callSpy: ReturnType<typeof vi.fn>;
} {
  let callIndex = 0;
  const callSpy = vi.fn(async (_prompt: string) => {
    const response = responses[callIndex] || '{}';
    callIndex++;
    return response;
  });

  return {
    provider: { call: callSpy, getName: () => 'test-llm' },
    callSpy,
  };
}

const SAMPLE_ACTIVITIES: ActivityForEvaluation[] = [
  {
    id: 'act-1',
    activity_category: 'email',
    activity_notes:
      'Discussed budget constraints and asked to revisit next quarter. The team is interested but timing is not right.',
    activity_direction: 'outbound',
    activity_timestamp: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 'act-2',
    activity_category: 'call',
    activity_notes:
      'Follow-up call. Decision maker was engaged and asked good questions about integration.',
    activity_direction: 'inbound',
    activity_timestamp: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
  },
  {
    id: 'act-3',
    activity_category: 'meeting',
    activity_notes:
      'Demo meeting with VP of Engineering. Strong rapport, discussed clear use case.',
    activity_direction: null,
    activity_timestamp: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  },
];

const SAMPLE_DEAL: DealForEvaluation = {
  id: 'deal-1',
  deal_name: 'Acme Corp Enterprise',
  amount: 50000,
  pipeline: 'Sales Pipeline',
  stage: 'Closed Lost',
  close_date: '2025-09-15',
  created_at: '2025-06-01',
  owner_id: 'owner-1',
  last_activity_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  last_human_activity_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
  stage_changed_at: '2025-09-15',
  associated_contact_ids: ['contact-1'],
  activities: SAMPLE_ACTIVITIES,
};

const SAMPLE_LEAD: LeadForEvaluation = {
  id: 'lead-1',
  full_name: 'Jane Smith',
  email: 'jane@example.com',
  company_name: 'Beta Inc',
  status: 'Disqualified',
  source: 'Webinar',
  created_at: '2025-07-01',
  owner_id: 'owner-2',
  last_activity_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
  last_human_activity_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
  stage_changed_at: '2025-08-20',
  employee_count: '51-200',
  activities: SAMPLE_ACTIVITIES,
};

function makeRuleSetConfig(
  overrides: Partial<ResurrectionRuleSetConfig> = {}
): ResurrectionRuleSetConfig {
  return {
    name: 'Test Rule Set',
    sectionLogic: 'OR',
    semanticFilters: {
      lossReasons: ['Budget Constraints', 'Timing Issue'],
      lossReasonKeywords: {},
      customLossReasons: [],
      relationshipQuality: ['Decision Maker Engaged'],
      relationshipQualityKeywords: {},
      dealQuality: ['High Intent Shown'],
      dealQualityKeywords: {},
    },
    attributeFilters: {
      rules: [{ id: 'attr-1', field: 'amount', operator: 'greater_than', value: '10000' }],
      activityRules: [
        {
          id: 'act-rule-1',
          activityField: 'total',
          operator: 'greater_than',
          count: 1,
          timeframe: 'overall',
        },
      ],
    },
    exclusions: {
      lossReasons: ['Product Mismatch'],
      personas: ['Competitor'],
      attributeRules: [],
    },
    ...overrides,
  };
}

/** Helper to set up all sub-modules to "pass" so tests can selectively break one stage */
function setupAllPassing() {
  vi.mocked(evaluateAttributeFilters).mockReturnValue({
    passes: true,
    matchedRules: ['amount > 10000'],
  });
  vi.mocked(evaluateActivityFilters).mockReturnValue({
    passes: true,
    matchedRules: ['total > 1'],
  });
  vi.mocked(evaluateAttributeExclusions).mockReturnValue({
    excluded: false,
  });
  vi.mocked(hasEnoughActivityData).mockReturnValue(true);
  vi.mocked(prepareActivityContextForExclusion).mockReturnValue('exclusion context');
  vi.mocked(buildSemanticExclusionPrompt).mockReturnValue('exclusion prompt');
  vi.mocked(parseSemanticExclusionResponseWithValidation).mockReturnValue({
    parsed: {
      shouldExclude: false,
      matchedLossReason: null,
      matchedPersona: null,
      confidence: 0.2,
      explanation: 'No exclusion signals detected',
    },
    isValid: true,
    source: 'raw',
  });
  vi.mocked(prepareActivityContext).mockReturnValue('activity context');
  vi.mocked(buildSemanticFilterPrompt).mockReturnValue('semantic prompt');
  vi.mocked(parseSemanticFilterResponseWithValidation).mockReturnValue({
    parsed: {
      matchedLossReasons: ['Budget Constraints'],
      matchedRelationshipQuality: ['Decision Maker Engaged'],
      matchedDealQuality: ['High Intent Shown'],
      confidence: 0.8,
      explanation: 'Strong resurrection candidate',
    },
    isValid: true,
    source: 'raw',
  });
  vi.mocked(evaluateSemanticFilterResult).mockReturnValue({
    passes: true,
    matchedCategories: {
      lossReasons: ['Budget Constraints'],
      relationshipQuality: ['Decision Maker Engaged'],
      dealQuality: ['High Intent Shown'],
    },
    confidence: 0.8,
    explanation: 'Matched filters: Budget Constraints, Decision Maker Engaged',
  });
  vi.mocked(adjustConfidence).mockReturnValue(0.85);
}

// =============================================================================
// TESTS — evaluateFastFilters
// =============================================================================

describe('evaluateFastFilters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAllPassing();
  });

  it('returns passes=true when all fast filters pass', () => {
    const result = evaluateFastFilters(SAMPLE_DEAL, makeRuleSetConfig());

    expect(result.passes).toBe(true);
    expect(result.skippedReason).toBeUndefined();
    expect(result.attributeResult.passes).toBe(true);
    expect(result.activityResult.passes).toBe(true);
    expect(result.exclusionResult.excluded).toBe(false);
  });

  it('exits early when attribute filter fails (stage 1)', () => {
    vi.mocked(evaluateAttributeFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
      failedRule: { id: 'attr-1', field: 'amount', operator: 'greater_than', value: '10000' },
    });

    const result = evaluateFastFilters(SAMPLE_DEAL, makeRuleSetConfig());

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('attribute_filter');
    // Activity filter should NOT have been called
    expect(evaluateActivityFilters).not.toHaveBeenCalled();
    // Exclusion filter should NOT have been called
    expect(evaluateAttributeExclusions).not.toHaveBeenCalled();
    // hasEnoughActivityData should NOT have been called
    expect(hasEnoughActivityData).not.toHaveBeenCalled();
  });

  it('exits early when activity filter fails (stage 2)', () => {
    vi.mocked(evaluateActivityFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
      failedRule: {
        id: 'act-rule-1',
        activityField: 'total',
        operator: 'greater_than',
        count: 5,
        timeframe: 'overall',
      },
    });

    const result = evaluateFastFilters(SAMPLE_DEAL, makeRuleSetConfig());

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('activity_filter');
    // Attribute filter WAS called (it passed)
    expect(evaluateAttributeFilters).toHaveBeenCalledOnce();
    // Exclusion filter should NOT have been called
    expect(evaluateAttributeExclusions).not.toHaveBeenCalled();
  });

  it('exits early when attribute exclusion matches (stage 3)', () => {
    vi.mocked(evaluateAttributeExclusions).mockReturnValue({
      excluded: true,
      excludedBy: 'status equals Do Not Contact',
      exclusionType: 'attribute',
    });

    const result = evaluateFastFilters(SAMPLE_DEAL, makeRuleSetConfig());

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('exclusion');
    expect(result.exclusionResult.excluded).toBe(true);
    // hasEnoughActivityData should NOT have been called
    expect(hasEnoughActivityData).not.toHaveBeenCalled();
  });

  it('exits early when insufficient activity data (stage 4)', () => {
    vi.mocked(hasEnoughActivityData).mockReturnValue(false);

    const result = evaluateFastFilters(SAMPLE_DEAL, makeRuleSetConfig());

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('insufficient_data');
  });

  it('calls sub-modules with correct arguments', () => {
    const config = makeRuleSetConfig();

    evaluateFastFilters(SAMPLE_DEAL, config);

    expect(evaluateAttributeFilters).toHaveBeenCalledWith(
      SAMPLE_DEAL,
      config.attributeFilters.rules
    );
    expect(evaluateActivityFilters).toHaveBeenCalledWith(
      SAMPLE_DEAL,
      config.attributeFilters.activityRules
    );
    expect(evaluateAttributeExclusions).toHaveBeenCalledWith(
      SAMPLE_DEAL,
      config.exclusions.attributeRules
    );
    expect(hasEnoughActivityData).toHaveBeenCalledWith(SAMPLE_DEAL);
  });
});

// =============================================================================
// TESTS — batchEvaluateFastFilters
// =============================================================================

describe('batchEvaluateFastFilters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns passing entities and skipped counts', () => {
    const deal2: DealForEvaluation = { ...SAMPLE_DEAL, id: 'deal-2', deal_name: 'Small Deal' };
    const deal3: DealForEvaluation = { ...SAMPLE_DEAL, id: 'deal-3', deal_name: 'No Activity' };

    // deal-1 passes all
    // deal-2 fails attribute filter
    // deal-3 fails activity filter
    vi.mocked(evaluateAttributeFilters).mockImplementation((_entity) => {
      const ent = _entity as any;
      if (ent.id === 'deal-2') {
        return {
          passes: false,
          matchedRules: [],
          failedRule: {
            id: 'r1',
            field: 'amount',
            operator: 'greater_than' as const,
            value: '10000',
          },
        };
      }
      return { passes: true, matchedRules: ['amount > 10000'] };
    });
    vi.mocked(evaluateActivityFilters).mockImplementation((_entity) => {
      const ent = _entity as any;
      if (ent.id === 'deal-3') {
        return {
          passes: false,
          matchedRules: [],
          failedRule: {
            id: 'ar1',
            activityField: 'total' as const,
            operator: 'greater_than' as const,
            count: 1,
            timeframe: 'overall' as const,
          },
        };
      }
      return { passes: true, matchedRules: ['total > 1'] };
    });
    vi.mocked(evaluateAttributeExclusions).mockReturnValue({ excluded: false });
    vi.mocked(hasEnoughActivityData).mockReturnValue(true);

    const config = makeRuleSetConfig();
    const result = batchEvaluateFastFilters([SAMPLE_DEAL, deal2, deal3], config);

    expect(result.passingEntities).toHaveLength(1);
    expect(result.passingIds).toEqual(['deal-1']);
    expect(result.skippedCounts.attribute_filter).toBe(1);
    expect(result.skippedCounts.activity_filter).toBe(1);
    expect(result.skippedCounts.exclusion).toBe(0);
    expect(result.skippedCounts.insufficient_data).toBe(0);
  });

  it('returns empty results when all entities are filtered', () => {
    vi.mocked(evaluateAttributeFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
      failedRule: { id: 'r1', field: 'amount', operator: 'greater_than' as const, value: '10000' },
    });

    const result = batchEvaluateFastFilters([SAMPLE_DEAL], makeRuleSetConfig());

    expect(result.passingEntities).toHaveLength(0);
    expect(result.passingIds).toHaveLength(0);
    expect(result.skippedCounts.attribute_filter).toBe(1);
  });
});

// =============================================================================
// TESTS — evaluateRuleSet (Full Pipeline)
// =============================================================================

describe('evaluateRuleSet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAllPassing();
  });

  // -------------------------------------------------------------------------
  // Early exit paths
  // -------------------------------------------------------------------------

  it('returns fast-filter failure without any LLM calls (attribute filter)', async () => {
    vi.mocked(evaluateAttributeFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
      failedRule: { id: 'r1', field: 'amount', operator: 'greater_than' as const, value: '10000' },
    });

    const { callSpy, provider } = makeLLMProvider();
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('attribute_filter');
    expect(result.overallConfidence).toBe(0);
    expect(callSpy).not.toHaveBeenCalled();
  });

  it('returns fast-filter failure without any LLM calls (activity filter)', async () => {
    vi.mocked(evaluateActivityFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
    });

    const { callSpy, provider } = makeLLMProvider();
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('activity_filter');
    expect(callSpy).not.toHaveBeenCalled();
  });

  it('returns fast-filter failure without any LLM calls (exclusion)', async () => {
    vi.mocked(evaluateAttributeExclusions).mockReturnValue({
      excluded: true,
      excludedBy: 'status matches exclusion',
      exclusionType: 'attribute',
    });

    const { callSpy, provider } = makeLLMProvider();
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('exclusion');
    expect(callSpy).not.toHaveBeenCalled();
  });

  it('returns fast-filter failure without any LLM calls (insufficient data)', async () => {
    vi.mocked(hasEnoughActivityData).mockReturnValue(false);

    const { callSpy, provider } = makeLLMProvider();
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('insufficient_data');
    expect(callSpy).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // No LLM provider / skip semantic
  // -------------------------------------------------------------------------

  it('returns medium confidence when no LLM provider is given', async () => {
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {});

    expect(result.passes).toBe(true);
    expect(result.overallConfidence).toBe(0.5);
    expect(result.explanation).toContain('semantic evaluation skipped');
    expect(result.semanticResult).toBeUndefined();
  });

  it('returns medium confidence when skipSemanticEvaluation is true', async () => {
    const { callSpy, provider } = makeLLMProvider();
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
      skipSemanticEvaluation: true,
    });

    expect(result.passes).toBe(true);
    expect(result.overallConfidence).toBe(0.5);
    expect(callSpy).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Semantic exclusion (LLM stage 5)
  // -------------------------------------------------------------------------

  it('exits at semantic exclusion with exactly 1 LLM call', async () => {
    vi.mocked(parseSemanticExclusionResponseWithValidation).mockReturnValue({
      parsed: {
        shouldExclude: true,
        matchedLossReason: 'Product Mismatch',
        matchedPersona: null,
        confidence: 0.9,
        explanation: 'Clear product mismatch detected',
      },
      isValid: true,
      source: 'raw',
    });
    vi.mocked(semanticExclusionToResult).mockReturnValue({
      excluded: true,
      excludedBy: 'Loss Reason: Product Mismatch',
      exclusionType: 'semantic_loss_reason',
      explanation: 'Clear product mismatch detected',
    });

    const { callSpy, provider } = makeLLMProvider(['{"shouldExclude":true}']);
    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('exclusion');
    expect(result.exclusionResult.excluded).toBe(true);
    // Semantic filter should NOT have been called — only the exclusion call
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  it('skips semantic exclusion when no exclusion loss reasons or personas configured', async () => {
    const config = makeRuleSetConfig({
      exclusions: { lossReasons: [], personas: [], attributeRules: [] },
    });

    const { callSpy, provider } = makeLLMProvider(['{"semantic":"filter response"}']);

    await evaluateRuleSet(SAMPLE_DEAL, config, 'deal', { llmProvider: provider });

    // Only 1 call — the semantic filter, NOT the exclusion
    expect(callSpy).toHaveBeenCalledTimes(1);
    // The exclusion prompt builder should NOT have been called
    expect(buildSemanticExclusionPrompt).not.toHaveBeenCalled();
  });

  it('skips semantic exclusion when exclusion context is empty', async () => {
    vi.mocked(prepareActivityContextForExclusion).mockReturnValue('');

    const { callSpy, provider } = makeLLMProvider(['{"semantic":"filter response"}']);

    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });

    // Only 1 call — the semantic filter (exclusion was skipped due to empty context)
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // Full pass path (LLM stages 5 + 6)
  // -------------------------------------------------------------------------

  it('completes full pipeline with exactly 2 LLM calls when exclusions pass and semantic passes', async () => {
    const { callSpy, provider } = makeLLMProvider([
      '{"shouldExclude":false}',
      '{"matchedLossReasons":["Budget Constraints"]}',
    ]);

    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(true);
    expect(result.semanticResult).toBeDefined();
    expect(result.semanticResult!.passes).toBe(true);
    expect(result.overallConfidence).toBe(0.85); // from adjustConfidence mock
    expect(callSpy).toHaveBeenCalledTimes(2);
  });

  it('returns semantic filter failure with 2 LLM calls', async () => {
    vi.mocked(evaluateSemanticFilterResult).mockReturnValue({
      passes: false,
      matchedCategories: {
        lossReasons: [],
        relationshipQuality: [],
      },
      confidence: 0.2,
      explanation: 'Did not match required filters with AND logic',
    });
    vi.mocked(adjustConfidence).mockReturnValue(0.15);

    const { callSpy, provider } = makeLLMProvider([
      '{"shouldExclude":false}',
      '{"matchedLossReasons":[]}',
    ]);

    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.explanation).toContain('Not a candidate');
    expect(callSpy).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // Insufficient activity context for semantic filter
  // -------------------------------------------------------------------------

  it('returns insufficient data when prepareActivityContext returns empty', async () => {
    vi.mocked(prepareActivityContext).mockReturnValue('');

    const { callSpy, provider } = makeLLMProvider(['{"shouldExclude":false}']);

    const result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    expect(result.passes).toBe(false);
    expect(result.skippedReason).toBe('insufficient_data');
    expect(result.explanation).toContain('No activity content');
    // 1 call for exclusion, 0 for semantic filter
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // Entity type propagation
  // -------------------------------------------------------------------------

  it('passes entityType="deal" through to sub-modules', async () => {
    const { provider } = makeLLMProvider(['{"shouldExclude":false}', '{}']);

    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });

    expect(prepareActivityContextForExclusion).toHaveBeenCalledWith(SAMPLE_DEAL, 'deal');
    expect(buildSemanticExclusionPrompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Array),
      expect.any(Array),
      'deal'
    );
    expect(prepareActivityContext).toHaveBeenCalledWith(SAMPLE_DEAL, 'deal');
    expect(buildSemanticFilterPrompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      'deal'
    );
  });

  it('passes entityType="lead" through to sub-modules', async () => {
    const config = makeRuleSetConfig({
      semanticFilters: {
        lossReasons: ['No Response'],
        lossReasonKeywords: {},
        customLossReasons: [],
        relationshipQuality: ['High Engagement'],
        relationshipQualityKeywords: {},
        leadQuality: ['Decision Maker'],
        leadQualityKeywords: {},
      },
    });

    const { provider } = makeLLMProvider(['{"shouldExclude":false}', '{}']);

    await evaluateRuleSet(SAMPLE_LEAD, config, 'lead', { llmProvider: provider });

    expect(prepareActivityContextForExclusion).toHaveBeenCalledWith(SAMPLE_LEAD, 'lead');
    expect(buildSemanticFilterPrompt).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Object),
      'lead'
    );
  });

  // -------------------------------------------------------------------------
  // Confidence adjustment
  // -------------------------------------------------------------------------

  it('calls adjustConfidence with correct arguments', async () => {
    const { provider } = makeLLMProvider(['{"shouldExclude":false}', '{}']);

    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });

    expect(adjustConfidence).toHaveBeenCalledWith(
      0.8, // from evaluateSemanticFilterResult mock confidence
      expect.objectContaining({
        lossReasons: expect.any(Array),
        relationshipQuality: expect.any(Array),
      }),
      SAMPLE_DEAL.activities.length
    );
  });

  // -------------------------------------------------------------------------
  // Rule set with only attribute filters (no semantic configured)
  // -------------------------------------------------------------------------

  it('passes without LLM when semantic filters are empty', async () => {
    const config = makeRuleSetConfig({
      semanticFilters: {
        lossReasons: [],
        lossReasonKeywords: {},
        customLossReasons: [],
        relationshipQuality: [],
        relationshipQualityKeywords: {},
      },
      exclusions: { lossReasons: [], personas: [], attributeRules: [] },
    });

    // evaluateSemanticFilterResult returns passes=true when no filters configured
    vi.mocked(evaluateSemanticFilterResult).mockReturnValue({
      passes: true,
      matchedCategories: { lossReasons: [], relationshipQuality: [] },
      confidence: 0.5,
      explanation: 'No semantic filters configured',
    });

    const { callSpy, provider } = makeLLMProvider(['{}']);

    const result = await evaluateRuleSet(SAMPLE_DEAL, config, 'deal', { llmProvider: provider });

    expect(result.passes).toBe(true);
    // No exclusion call (empty exclusions), but still 1 semantic filter call
    // because evaluateRuleSet always calls semantic filter if LLM is available
    expect(callSpy).toHaveBeenCalledTimes(1);
  });
});

// =============================================================================
// TESTS — LLM Retry Behavior (callAndParseWithRetry)
// =============================================================================

describe('evaluateRuleSet — LLM retry behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAllPassing();
  });

  it('retries semantic exclusion when first parse is invalid', async () => {
    // First parse: invalid, second parse: valid
    let exclusionParseCallCount = 0;
    vi.mocked(parseSemanticExclusionResponseWithValidation).mockImplementation(() => {
      exclusionParseCallCount++;
      if (exclusionParseCallCount === 1) {
        return {
          parsed: {
            shouldExclude: false,
            matchedLossReason: null,
            matchedPersona: null,
            confidence: 0,
            explanation: 'parse error',
          },
          isValid: false,
          source: 'none' as const,
          error: 'Invalid JSON',
        };
      }
      return {
        parsed: {
          shouldExclude: false,
          matchedLossReason: null,
          matchedPersona: null,
          confidence: 0.2,
          explanation: 'ok',
        },
        isValid: true,
        source: 'raw' as const,
      };
    });

    const { callSpy, provider } = makeLLMProvider([
      'bad json',
      '{"shouldExclude":false}',
      '{"matchedLossReasons":[]}',
    ]);

    const _result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    // 2 calls for exclusion retry + 1 for semantic filter = 3 total
    expect(callSpy).toHaveBeenCalledTimes(3);
    // Second call should include "CRITICAL RETRY INSTRUCTION" in the prompt
    const secondCallPrompt = callSpy.mock.calls[1][0] as string;
    expect(secondCallPrompt).toContain('CRITICAL RETRY INSTRUCTION');
  });

  it('uses fallback when all retry attempts fail', async () => {
    // Both parse attempts fail
    vi.mocked(parseSemanticExclusionResponseWithValidation).mockReturnValue({
      parsed: {
        shouldExclude: false,
        matchedLossReason: null,
        matchedPersona: null,
        confidence: 0,
        explanation: 'fallback',
      },
      isValid: false,
      source: 'none' as const,
      error: 'Persistent parse failure',
    });

    const { callSpy, provider } = makeLLMProvider([
      'bad1',
      'bad2', // 2 attempts for exclusion
      '{}', // semantic filter
    ]);

    // Should still continue — the fallback has shouldExclude=false, so pipeline continues
    const _result = await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', {
      llmProvider: provider,
    });

    // 2 exclusion retries + 1 semantic filter = 3
    expect(callSpy).toHaveBeenCalledTimes(3);
  });
});

// =============================================================================
// TESTS — generateResurrectionHeadline
// =============================================================================

describe('generateResurrectionHeadline', () => {
  it('uses primary loss reason for deal headline', () => {
    const headline = generateResurrectionHeadline(SAMPLE_DEAL, 'deal', {
      passes: true,
      matchedCategories: {
        lossReasons: ['Budget Constraints', 'Timing Issue'],
        relationshipQuality: ['Decision Maker Engaged'],
        dealQuality: ['High Intent Shown'],
      },
      confidence: 0.85,
      explanation: 'Strong candidate',
    });

    expect(headline).toBe('Win-back opportunity: Acme Corp Enterprise - Budget Constraints');
  });

  it('falls back to relationship quality when no loss reasons', () => {
    const headline = generateResurrectionHeadline(SAMPLE_DEAL, 'deal', {
      passes: true,
      matchedCategories: {
        lossReasons: [],
        relationshipQuality: ['Strong Rapport'],
        dealQuality: ['High Intent Shown'],
      },
      confidence: 0.7,
      explanation: '',
    });

    expect(headline).toBe('Win-back opportunity: Acme Corp Enterprise - Strong Rapport');
  });

  it('uses generic headline when no categories matched', () => {
    const headline = generateResurrectionHeadline(SAMPLE_DEAL, 'deal', {
      passes: true,
      matchedCategories: {
        lossReasons: [],
        relationshipQuality: [],
      },
      confidence: 0.5,
      explanation: '',
    });

    expect(headline).toBe('Win-back opportunity identified: Acme Corp Enterprise');
  });

  it('uses full_name for lead headline', () => {
    const headline = generateResurrectionHeadline(SAMPLE_LEAD, 'lead', {
      passes: true,
      matchedCategories: {
        lossReasons: ['No Response'],
        relationshipQuality: [],
      },
      confidence: 0.6,
      explanation: '',
    });

    expect(headline).toBe('Win-back opportunity: Jane Smith - No Response');
  });

  it('falls back to email when lead has no full_name', () => {
    const leadNoName: LeadForEvaluation = { ...SAMPLE_LEAD, full_name: null };

    const headline = generateResurrectionHeadline(leadNoName, 'lead', {
      passes: true,
      matchedCategories: {
        lossReasons: ['Timing Issue'],
        relationshipQuality: [],
      },
      confidence: 0.6,
      explanation: '',
    });

    expect(headline).toBe('Win-back opportunity: jane@example.com - Timing Issue');
  });
});

// =============================================================================
// TESTS — generateResurrectionExplanation
// =============================================================================

describe('generateResurrectionExplanation', () => {
  it('returns fallback when no semantic result', () => {
    const explanation = generateResurrectionExplanation(
      {
        passes: true,
        attributeResult: { passes: true, matchedRules: [] },
        activityResult: { passes: true, matchedRules: [] },
        exclusionResult: { excluded: false },
        overallConfidence: 0.5,
        explanation: '',
      },
      'deal'
    );

    expect(explanation).toBe('Entity passed attribute and activity filters.');
  });

  it('returns raw LLM response when available', () => {
    const explanation = generateResurrectionExplanation(
      {
        passes: true,
        attributeResult: { passes: true, matchedRules: [] },
        activityResult: { passes: true, matchedRules: [] },
        exclusionResult: { excluded: false },
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: ['Budget Constraints'],
            relationshipQuality: ['Decision Maker Engaged'],
            dealQuality: ['High Intent Shown'],
          },
          confidence: 0.85,
          explanation: 'Strong candidate',
          rawLLMResponse: 'The prospect showed strong engagement before budget freeze.',
        },
        overallConfidence: 0.85,
        explanation: '',
      },
      'deal'
    );

    expect(explanation).toBe('The prospect showed strong engagement before budget freeze.');
  });

  it('falls back to semantic explanation when no raw LLM response', () => {
    const explanation = generateResurrectionExplanation(
      {
        passes: true,
        attributeResult: { passes: true, matchedRules: [] },
        activityResult: { passes: true, matchedRules: [] },
        exclusionResult: { excluded: false },
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: ['No Response'],
            relationshipQuality: [],
            leadQuality: ['High Engagement'],
          },
          confidence: 0.7,
          explanation: 'Active lead',
        },
        overallConfidence: 0.7,
        explanation: '',
      },
      'lead'
    );

    expect(explanation).toBe('Active lead');
  });
});

// =============================================================================
// TESTS — deriveSignalCategories
// =============================================================================

describe('deriveSignalCategories', () => {
  const baseResult = {
    passes: true,
    attributeResult: { passes: true, matchedRules: [] },
    activityResult: { passes: true, matchedRules: [] },
    exclusionResult: { excluded: false },
    overallConfidence: 0.8,
    explanation: '',
  };

  it('returns fallback when no semantic result', () => {
    expect(deriveSignalCategories(baseResult, 'deal')).toEqual(['Resurrection Opportunity']);
  });

  it('prioritizes loss reasons, then quality, then relationship', () => {
    const result = deriveSignalCategories(
      {
        ...baseResult,
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: ['Went Dark'],
            relationshipQuality: ['Executive Sponsor'],
            dealQuality: ['High Intent Shown'],
          },
          confidence: 0.8,
          explanation: '',
        },
      },
      'deal'
    );
    expect(result).toEqual(['Went Dark', 'High Intent Shown', 'Executive Sponsor']);
  });

  it('caps at maxCategories', () => {
    const result = deriveSignalCategories(
      {
        ...baseResult,
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: ['Went Dark', 'Budget Constraints'],
            relationshipQuality: ['Executive Sponsor', 'Multi-Threaded'],
            dealQuality: ['High Intent Shown', 'Budget Approved'],
          },
          confidence: 0.8,
          explanation: '',
        },
      },
      'deal',
      3
    );
    expect(result).toHaveLength(3);
    expect(result).toEqual(['Went Dark', 'Budget Constraints', 'High Intent Shown']);
  });

  it('returns fallback when all category arrays are empty', () => {
    const result = deriveSignalCategories(
      {
        ...baseResult,
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: [],
            relationshipQuality: [],
            dealQuality: [],
          },
          confidence: 0.3,
          explanation: '',
        },
      },
      'deal'
    );
    expect(result).toEqual(['Resurrection Opportunity']);
  });

  it('uses leadQuality for lead entity type', () => {
    const result = deriveSignalCategories(
      {
        ...baseResult,
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: ['No Response'],
            relationshipQuality: [],
            leadQuality: ['High Engagement'],
          },
          confidence: 0.7,
          explanation: '',
        },
      },
      'lead'
    );
    expect(result).toEqual(['No Response', 'High Engagement']);
  });

  it('ignores dealQuality when entity type is lead', () => {
    const result = deriveSignalCategories(
      {
        ...baseResult,
        semanticResult: {
          passes: true,
          matchedCategories: {
            lossReasons: [],
            relationshipQuality: ['Champion Identified'],
            dealQuality: ['High Intent Shown'],
          },
          confidence: 0.6,
          explanation: '',
        },
      },
      'lead'
    );
    // dealQuality should be ignored for leads; only relationship picked up
    expect(result).toEqual(['Champion Identified']);
  });
});

// =============================================================================
// TESTS — createEntitySnapshot
// =============================================================================

describe('createEntitySnapshot', () => {
  it('creates deal snapshot with correct fields', () => {
    const snapshot = createEntitySnapshot(SAMPLE_DEAL, 'deal');

    expect(snapshot).toEqual({
      stage: 'Closed Lost',
      amount: 50000,
      pipeline: 'Sales Pipeline',
      close_date: '2025-09-15',
      last_activity_at: SAMPLE_DEAL.last_activity_at,
      stage_changed_at: '2025-09-15',
    });
  });

  it('creates lead snapshot with correct fields', () => {
    const snapshot = createEntitySnapshot(SAMPLE_LEAD, 'lead');

    expect(snapshot).toEqual({
      status: 'Disqualified',
      company_name: 'Beta Inc',
      last_activity_at: SAMPLE_LEAD.last_activity_at,
      stage_changed_at: '2025-08-20',
      employee_count: '51-200',
    });
  });

  it('handles null fields in deal snapshot', () => {
    const deal: DealForEvaluation = {
      ...SAMPLE_DEAL,
      amount: null,
      pipeline: null,
      close_date: null,
    };

    const snapshot = createEntitySnapshot(deal, 'deal');

    expect(snapshot.amount).toBeNull();
    expect(snapshot.pipeline).toBeNull();
    expect(snapshot.close_date).toBeNull();
  });
});

// =============================================================================
// TESTS — Cost Optimization Verification
// =============================================================================

describe('cost optimization — LLM call count verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupAllPassing();
  });

  it('0 LLM calls when attribute filter fails', async () => {
    vi.mocked(evaluateAttributeFilters).mockReturnValue({
      passes: false,
      matchedRules: [],
      failedRule: { id: 'r1', field: 'amount', operator: 'greater_than' as const, value: '10000' },
    });
    const { callSpy, provider } = makeLLMProvider();
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(0);
  });

  it('0 LLM calls when activity filter fails', async () => {
    vi.mocked(evaluateActivityFilters).mockReturnValue({ passes: false, matchedRules: [] });
    const { callSpy, provider } = makeLLMProvider();
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(0);
  });

  it('0 LLM calls when attribute exclusion matches', async () => {
    vi.mocked(evaluateAttributeExclusions).mockReturnValue({
      excluded: true,
      excludedBy: 'rule',
      exclusionType: 'attribute',
    });
    const { callSpy, provider } = makeLLMProvider();
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(0);
  });

  it('0 LLM calls when insufficient data', async () => {
    vi.mocked(hasEnoughActivityData).mockReturnValue(false);
    const { callSpy, provider } = makeLLMProvider();
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(0);
  });

  it('1 LLM call when semantic exclusion matches (exclusion only)', async () => {
    vi.mocked(parseSemanticExclusionResponseWithValidation).mockReturnValue({
      parsed: {
        shouldExclude: true,
        matchedLossReason: 'Product Mismatch',
        matchedPersona: null,
        confidence: 0.9,
        explanation: 'excluded',
      },
      isValid: true,
      source: 'raw',
    });
    vi.mocked(semanticExclusionToResult).mockReturnValue({
      excluded: true,
      excludedBy: 'Loss Reason: Product Mismatch',
      exclusionType: 'semantic_loss_reason',
    });
    const { callSpy, provider } = makeLLMProvider(['{"shouldExclude":true}']);
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(1);
  });

  it('2 LLM calls on full pass (exclusion + semantic filter)', async () => {
    const { callSpy, provider } = makeLLMProvider(['{"shouldExclude":false}', '{}']);
    await evaluateRuleSet(SAMPLE_DEAL, makeRuleSetConfig(), 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(2);
  });

  it('1 LLM call when no exclusion rules but semantic filter runs', async () => {
    const config = makeRuleSetConfig({
      exclusions: { lossReasons: [], personas: [], attributeRules: [] },
    });
    const { callSpy, provider } = makeLLMProvider(['{}']);
    await evaluateRuleSet(SAMPLE_DEAL, config, 'deal', { llmProvider: provider });
    expect(callSpy).toHaveBeenCalledTimes(1);
  });
});
