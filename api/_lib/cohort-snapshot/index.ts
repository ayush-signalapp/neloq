/**
 * Cohort Snapshot Module
 *
 * Pre-computes and stores cohort data for the Trigger Phoenix/Ember Run wizard.
 * Provides fast lookups for cohort selection charts and preview data.
 */

// Types
export * from './types.js';

// Segments
export {
  getDealStageSegments,
  getLeadStatusSegments,
  getEmployeeCountSegments,
  getValueTierSegments,
  getSegmentsForConfig,
  mapValueToSegment,
  getPipelines,
  buildSegmentLabelMap,
} from './segments.js';

// Value Tiers
export {
  calculateValuePercentiles,
  getValueTier,
  getValueTierLabel,
  formatValueForDisplay,
  calculateValueStats,
} from './value-tiers.js';

// Recommendations
export {
  generateRecommendationQueue,
  calculateRuleSuggestions,
  advanceRecommendation,
  resetRecommendationQueue,
  getCurrentRecommendation,
  storeRecommendations,
} from './recommendations.js';

// Rate Limiter
export {
  RateLimitError,
  withRetry,
  withRateLimitRetry,
  isRateLimitError,
  isRetryableError,
  getRetryAfter,
  processBatched,
  createThrottled,
  sleep,
  timeout,
} from './rate-limiter.js';

// Snapshot Generation
export { generateSingleSnapshot } from './generate-single.js';
