/**
 * CRM Compatibility Layer
 *
 * Provides backward-compatible functions for existing sync code.
 * These functions work with both the old HubSpotAPI class and the new CRM abstraction.
 *
 * This allows gradual migration: existing code continues to work while new code
 * can use the CRM provider interface directly.
 */

import { getCRMProvider } from './factory.js';
import type {
  CanonicalDeal,
  CanonicalLead,
  DealRecord,
  LeadRecord,
  ActivityRecord,
  CRMProviderName,
  ActivityCategory,
} from './types.js';

// ============================================================================
// Database Record Transformers
// ============================================================================

/**
 * Transform a canonical deal to a database record
 */
export function canonicalDealToRecord(
  deal: CanonicalDeal,
  workspaceId: string,
  isActiveSync: boolean = true
): DealRecord {
  return {
    workspace_id: workspaceId,
    crm_id: deal.crm_id,
    deal_name: deal.name,
    amount: deal.amount,
    pipeline: deal.pipeline_id,
    stage: deal.stage_id,
    owner_id: deal.owner_id,
    close_date: deal.close_date,
    created_at: deal.created_at,
    is_active_sync: isActiveSync,
  };
}

/**
 * Transform multiple canonical deals to database records
 */
export function canonicalDealsToRecords(
  deals: CanonicalDeal[],
  workspaceId: string,
  isActiveSync: boolean = true
): DealRecord[] {
  return deals.map((deal) => canonicalDealToRecord(deal, workspaceId, isActiveSync));
}

/**
 * Options for lead categorization flags
 */
export interface LeadFlagsOptions {
  /** Contact is in Iris "Active Leads" scope */
  isActiveLead?: boolean;
  /** Contact is associated with at least one active deal */
  isDealAssociated?: boolean;
}

/**
 * Transform a canonical lead to a database record
 */
export function canonicalLeadToRecord(
  lead: CanonicalLead,
  workspaceId: string,
  flags: LeadFlagsOptions = { isActiveLead: true }
): LeadRecord {
  return {
    workspace_id: workspaceId,
    crm_id: lead.crm_id,
    first_name: lead.first_name,
    last_name: lead.last_name,
    full_name: lead.full_name,
    email: lead.email,
    phone: lead.phone,
    company_name: lead.company_name,
    employee_count: lead.employee_count,
    owner_id: lead.owner_id,
    status: lead.status,
    source: lead.source,
    created_at: lead.created_at,
    is_active_lead: flags.isActiveLead ?? false,
    is_deal_associated: flags.isDealAssociated ?? false,
  };
}

/**
 * Transform multiple canonical leads to database records
 */
export function canonicalLeadsToRecords(
  leads: CanonicalLead[],
  workspaceId: string,
  flags: LeadFlagsOptions = { isActiveLead: true }
): LeadRecord[] {
  return leads.map((lead) => canonicalLeadToRecord(lead, workspaceId, flags));
}

// ============================================================================
// Activity Schema Key Generation
// ============================================================================

/**
 * Generate an activity schema key for database uniqueness
 *
 * Format: {PROVIDER}_{CATEGORY}_{CRM_ID}
 * Example: HUBSPOT_EMAIL_12345
 */
export function generateActivitySchemaKey(
  provider: CRMProviderName,
  category: ActivityCategory,
  crmId: string
): string {
  const categoryMap: Record<ActivityCategory, string> = {
    email: 'EMAILS',
    call: 'CALLS',
    meeting: 'MEETINGS',
    note: 'NOTES',
    task: 'TASKS',
  };

  return `${provider.toUpperCase()}_${categoryMap[category]}_${crmId}`;
}

// ============================================================================
// Legacy Adapter Functions
// ============================================================================

/**
 * Get a CRM API client that's compatible with existing code
 *
 * This function returns the new CRM provider but provides a hint
 * to the caller about what interface to expect.
 *
 * For gradual migration, you can use this instead of `new HubSpotAPI(workspaceId)`
 */
export async function getCRMClient(workspaceId: string) {
  return getCRMProvider(workspaceId);
}

/**
 * Check if a workspace has an active CRM integration
 */
export async function hasActiveCRMIntegration(workspaceId: string): Promise<boolean> {
  try {
    await getCRMProvider(workspaceId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get the CRM provider name for a workspace
 */
export async function getWorkspaceCRMProvider(
  workspaceId: string
): Promise<CRMProviderName | null> {
  try {
    const provider = await getCRMProvider(workspaceId);
    return provider.name;
  } catch {
    return null;
  }
}
