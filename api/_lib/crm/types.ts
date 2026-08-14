/**
 * CRM Provider Abstraction Layer - Type Definitions
 *
 * This module defines the canonical data shapes and interfaces that all CRM providers must implement.
 * The goal is to normalize data from different CRMs (HubSpot, Pipedrive, Salesforce) into a common format.
 */

// ============================================================================
// Canonical Data Shapes (CRM-agnostic)
// ============================================================================

/**
 * Canonical deal representation - normalized from any CRM
 */
export interface CanonicalDeal {
  crm_id: string;
  name: string | null;
  amount: number | null;
  pipeline_id: string | null;
  stage_id: string | null;
  owner_id: string | null;
  close_date: string | null;
  created_at: string | null;
  custom_properties?: Record<string, unknown>;
}

/**
 * Canonical lead/contact representation - normalized from any CRM
 */
export interface CanonicalLead {
  crm_id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  employee_count: number | null;
  owner_id: string | null;
  status: string | null;
  source: string | null;
  created_at: string | null;
  custom_properties?: Record<string, unknown>;
}

/**
 * Activity categories supported across CRMs
 */
export type ActivityCategory = 'email' | 'call' | 'meeting' | 'note' | 'task';

/**
 * Activity direction (for emails and calls)
 */
export type ActivityDirection = 'inbound' | 'outbound' | null;

/**
 * Canonical activity/engagement representation - normalized from any CRM
 */
export interface CanonicalActivity {
  crm_id: string;
  category: ActivityCategory;
  timestamp: string;
  direction: ActivityDirection;
  subject: string | null;
  body: string | null;
  metadata?: Record<string, unknown>;
}

// ============================================================================
// Filter Types (CRM-agnostic query building)
// ============================================================================

/**
 * Supported filter operators across all CRMs
 */
export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'is_known'
  | 'is_unknown';

/**
 * A single filter condition in canonical format
 */
export interface CanonicalFilter {
  field: string; // Canonical field name (e.g., 'deal.stage', 'lead.status')
  operator: FilterOperator;
  value: unknown; // Single value, array for 'in' operators, etc.
}

/**
 * Filter group with AND/OR logic
 */
export interface CanonicalFilterGroup {
  operator: 'AND' | 'OR';
  filters: CanonicalFilter[];
}

/**
 * Pagination options for search queries
 */
export interface PaginationOptions {
  limit: number;
  cursor?: string; // Opaque cursor for next page
}

/**
 * Paginated result from search queries
 */
export interface PaginatedResult<T> {
  items: T[];
  nextCursor?: string; // If present, more results available
  total?: number; // Total count if available from CRM
}

// ============================================================================
// Metadata Types
// ============================================================================

/**
 * Pipeline representation
 */
export interface Pipeline {
  id: string;
  name: string;
  display_order?: number;
  stages: Stage[];
}

/**
 * Pipeline stage representation
 */
export interface Stage {
  id: string;
  name: string;
  display_order: number;
  is_closed?: boolean;
  is_won?: boolean;
}

/**
 * Owner/user representation
 */
export interface Owner {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string;
  is_active: boolean;
  team_ids?: string[];
}

/**
 * Team representation
 */
export interface Team {
  id: string;
  name: string;
}

/**
 * Property/field definition from CRM
 */
export interface PropertyDefinition {
  name: string;
  label: string;
  type: 'string' | 'number' | 'date' | 'datetime' | 'enumeration' | 'boolean';
  description?: string | null; // CRM property description for semantic context
  fieldType?: string | null; // Raw CRM field type (e.g., HubSpot's 'calculation', 'currency')
  referencedObjectType?: string | null; // CRM reference type (e.g., 'OWNER' for owner properties)
  options?: PropertyOption[]; // For enumeration types
  is_custom?: boolean;
}

/**
 * Option for enumeration properties
 */
export interface PropertyOption {
  value: string;
  label: string;
}

/**
 * Activity type definition (e.g., call types, meeting types)
 */
export interface ActivityTypeDefinition {
  value: string;
  label: string;
  category: ActivityCategory;
  is_human: boolean; // Whether this activity represents human interaction
}

/**
 * CRM account/workspace-level metadata
 */
export interface CRMAccountInfo {
  portal_id?: string | null;
  currency?: string | null;
  timezone?: string | null;
  utc_offset?: string | null;
}

// ============================================================================
// OAuth Types
// ============================================================================

/**
 * Token set returned from OAuth flows
 */
export interface TokenSet {
  access_token: string;
  refresh_token: string;
  expires_at: string; // ISO timestamp
}

/**
 * Rate limit configuration per CRM
 */
export interface RateLimitConfig {
  requests_per_window: number;
  window_ms: number;
}

// ============================================================================
// CRM Provider Interface
// ============================================================================

/**
 * Supported CRM providers
 */
export type CRMProviderName = 'hubspot' | 'pipedrive' | 'salesforce';

/**
 * The main interface that all CRM providers must implement.
 *
 * This provides a unified API for interacting with any CRM.
 * Each provider translates these operations to their specific API.
 */
export interface CRMProvider {
  /**
   * The name of this CRM provider
   */
  readonly name: CRMProviderName;

  /**
   * The workspace this provider instance is configured for
   */
  readonly workspaceId: string;

  // ==========================================================================
  // OAuth Methods
  // ==========================================================================

  /**
   * Get the OAuth authorization URL for this CRM
   * @param state - CSRF protection token
   * @param redirectUri - Where to redirect after auth
   */
  getAuthUrl(state: string, redirectUri: string): string;

  /**
   * Exchange an authorization code for tokens
   * @param code - Authorization code from OAuth callback
   * @param redirectUri - Must match the redirect used in getAuthUrl
   */
  exchangeCodeForTokens(code: string, redirectUri: string): Promise<TokenSet>;

  /**
   * Refresh an expired access token
   * @param refreshToken - The refresh token to use
   */
  refreshToken(refreshToken: string): Promise<TokenSet>;

  // ==========================================================================
  // Metadata Methods
  // ==========================================================================

  /**
   * Fetch all deal pipelines with their stages
   */
  fetchPipelines(): Promise<Pipeline[]>;

  /**
   * Fetch all owners/users who can be assigned records
   */
  fetchOwners(): Promise<Owner[]>;

  /**
   * Fetch all teams
   */
  fetchTeams(): Promise<Team[]>;

  /**
   * Fetch deal property definitions
   */
  fetchDealProperties(): Promise<PropertyDefinition[]>;

  /**
   * Fetch contact/lead property definitions
   */
  fetchContactProperties(): Promise<PropertyDefinition[]>;

  /**
   * Fetch activity type definitions (call types, meeting types, etc.)
   */
  fetchActivityTypes(): Promise<ActivityTypeDefinition[]>;

  /**
   * Fetch account-level metadata (optional; provider-specific availability)
   */
  fetchAccountInfo?(): Promise<CRMAccountInfo>;

  // ==========================================================================
  // Search/Query Methods (return canonical types)
  // ==========================================================================

  /**
   * Search for deals matching filters
   * @param filters - Canonical filter groups
   * @param properties - Property names to fetch (canonical names)
   * @param options - Pagination options
   */
  searchDeals(
    filters: CanonicalFilterGroup[],
    properties: string[],
    options: PaginationOptions
  ): Promise<PaginatedResult<CanonicalDeal>>;

  /**
   * Search for contacts/leads matching filters
   * @param filters - Canonical filter groups
   * @param properties - Property names to fetch (canonical names)
   * @param options - Pagination options
   */
  searchContacts(
    filters: CanonicalFilterGroup[],
    properties: string[],
    options: PaginationOptions
  ): Promise<PaginatedResult<CanonicalLead>>;

  // ==========================================================================
  // Batch Read Methods
  // ==========================================================================

  /**
   * Batch read deals by their IDs
   * @param ids - Array of CRM deal IDs
   * @param properties - Property names to fetch (canonical names)
   */
  batchReadDeals(ids: string[], properties: string[]): Promise<CanonicalDeal[]>;

  /**
   * Batch read contacts by their IDs
   * @param ids - Array of CRM contact IDs
   * @param properties - Property names to fetch (canonical names)
   */
  batchReadContacts(ids: string[], properties: string[]): Promise<CanonicalLead[]>;

  // ==========================================================================
  // Association Methods
  // ==========================================================================

  /**
   * Get contact IDs associated with deals
   * @param dealIds - Array of deal IDs
   * @returns Map of deal ID to array of contact IDs
   */
  getDealContactAssociations(dealIds: string[]): Promise<Map<string, string[]>>;

  // ==========================================================================
  // Utility Methods
  // ==========================================================================

  /**
   * Get rate limit configuration for this CRM
   */
  getRateLimitConfig(): RateLimitConfig;

  /**
   * Translate a canonical field name to the CRM-specific field name
   * @param canonicalField - e.g., 'deal.name', 'lead.status'
   */
  translateFieldName(canonicalField: string): string;

  /**
   * Translate a CRM-specific field name to canonical
   * @param crmField - The CRM-specific field name
   * @param entityType - 'deal', 'contact', or 'activity'
   */
  toCanonicalFieldName(crmField: string, entityType: 'deal' | 'contact' | 'activity'): string;
}

// ============================================================================
// Database Record Types (what gets stored after transformation)
// ============================================================================

/**
 * Deal record as stored in the database
 */
export interface DealRecord {
  workspace_id: string;
  crm_id: string;
  deal_name: string | null;
  amount: number | null;
  pipeline: string | null;
  stage: string | null;
  owner_id: string | null;
  close_date: string | null;
  created_at: string | null;
  is_active_sync: boolean;
}

/**
 * Lead record as stored in the database
 */
export interface LeadRecord {
  workspace_id: string;
  crm_id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  company_name: string | null;
  employee_count: number | null;
  owner_id: string | null;
  status: string | null;
  source: string | null;
  created_at: string | null;
  is_active_lead: boolean;
  is_deal_associated: boolean;
}

/**
 * Activity record as stored in the database
 * Note: is_human is now derived via activities_with_is_human view using activity_type_id FK
 */
export interface ActivityRecord {
  workspace_id: string;
  lead_id: string | null;
  deal_id: string | null;
  activity_category: ActivityCategory;
  activity_schema_key: string; // Format: {PROVIDER}_{TYPE}_{ID}
  activity_timestamp: string;
  activity_direction: ActivityDirection;
  activity_notes: string | null;
  integration_name: CRMProviderName;
  metadata: Record<string, unknown>;
}
