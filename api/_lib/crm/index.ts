/**
 * CRM Abstraction Layer
 *
 * This module provides a unified interface for interacting with different CRM providers.
 * The main entry points are:
 *
 * - `getCRMProvider(workspaceId)` - Get the CRM provider for a workspace (auto-detects which CRM)
 * - `getCRMProviderByName(name, workspaceId)` - Get a specific CRM provider by name
 *
 * Example usage:
 *
 * ```typescript
 * import { getCRMProvider } from '../crm/index.js';
 *
 * const crm = await getCRMProvider(workspaceId);
 *
 * // Search for deals
 * const deals = await crm.searchDeals(
 *   [{ operator: 'AND', filters: [{ field: 'stage', operator: 'eq', value: 'won' }] }],
 *   ['name', 'amount'],
 *   { limit: 100 }
 * );
 *
 * // Fetch metadata
 * const pipelines = await crm.fetchPipelines();
 * const owners = await crm.fetchOwners();
 * ```
 *
 * ## Migration Guide
 *
 * To migrate existing code from direct HubSpot API usage:
 *
 * 1. Replace `new HubSpotAPI(workspaceId)` with `await getCRMProvider(workspaceId)`
 * 2. Use `crm.searchDeals()` instead of `hubspot.searchDealsWithProperties()`
 * 3. Use `canonicalDealToRecord()` from compat.js to convert to database format
 *
 * For backward compatibility during migration, the HubSpot-specific code in
 * `api/_lib/hubspot/` continues to work. New code should use this CRM layer.
 */

// Re-export factory functions
export {
  getCRMProvider,
  getCRMProviderByName,
  isProviderAvailable,
  getAvailableProviders,
} from './factory.js';

// Re-export compatibility helpers
export {
  canonicalDealToRecord,
  canonicalDealsToRecords,
  canonicalLeadToRecord,
  canonicalLeadsToRecords,
  generateActivitySchemaKey,
  getCRMClient,
  hasActiveCRMIntegration,
  getWorkspaceCRMProvider,
} from './compat.js';

// Re-export types
export type {
  // Provider interface
  CRMProvider,
  CRMProviderName,

  // Canonical data shapes
  CanonicalDeal,
  CanonicalLead,
  CanonicalActivity,
  ActivityCategory,
  ActivityDirection,

  // Filter types
  FilterOperator,
  CanonicalFilter,
  CanonicalFilterGroup,
  PaginationOptions,
  PaginatedResult,

  // Metadata types
  Pipeline,
  Stage,
  Owner,
  Team,
  PropertyDefinition,
  PropertyOption,
  ActivityTypeDefinition,
  CRMAccountInfo,

  // OAuth types
  TokenSet,
  RateLimitConfig,

  // Database record types
  DealRecord,
  LeadRecord,
  ActivityRecord,
} from './types.js';
