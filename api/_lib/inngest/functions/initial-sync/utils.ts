/* eslint-disable no-console, @typescript-eslint/no-explicit-any */
/**
 * Utility functions for HubSpot Initial Data Sync
 */

import { createHash } from 'node:crypto';
import type {
  HubSpotContact,
  HubSpotDeal,
  HubSpotEngagement,
  LeadInsert,
  DealInsert,
  ActivityInsert,
  EngagementType,
} from './types.js';
import { toHubSpotProperties } from '../../../hubspot/response-guards.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { type FieldMapping, resolveField } from '../../../shared/workspace-field-mappings.js';

// ============================================================================
// Contact/Lead Transformation
// ============================================================================

/**
 * Options for lead categorization flags
 */
export interface LeadFlagsOptions {
  /** Contact is in Iris "Active Leads" scope */
  isActiveLead?: boolean;
  /** Contact is associated with at least one active deal */
  isDealAssociated?: boolean;
}

export async function assertActiveHubSpotCRMIntegration(workspaceId: string): Promise<void> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const { data, error } = await supabase
    .from('integrations')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('provider', 'hubspot')
    .eq('is_active', true)
    .or('category.eq.crm,category.is.null')
    .maybeSingle();

  if (error) {
    throw new Error(
      `[initial-sync] Failed to validate active HubSpot CRM integration for workspace ${workspaceId}: ${error.message}`
    );
  }

  if (!data?.id) {
    throw new Error(
      `[initial-sync] No active HubSpot CRM integration found for workspace ${workspaceId}`
    );
  }
}

export async function assertInitialSyncJobInProgress(
  workspaceId: string,
  jobId: string
): Promise<void> {
  const supabase = await createWorkspaceScopedClient(workspaceId);
  const { data, error } = await supabase
    .from('workspace_settings')
    .select('initial_sync_status, initial_sync_job_id')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (error) {
    throw new Error(
      `[initial-sync] Failed to validate sync job state for workspace ${workspaceId}: ${error.message}`
    );
  }

  if (!data) {
    throw new Error(`[initial-sync] Missing workspace settings for workspace ${workspaceId}`);
  }

  if (data.initial_sync_status !== 'in_progress' || data.initial_sync_job_id !== jobId) {
    throw new Error(
      `[initial-sync] Rejected invocation for workspace ${workspaceId}; expected active in-progress job ${jobId} but workspace_settings has status=${String(
        data.initial_sync_status
      )} job_id=${String(data.initial_sync_job_id)}`
    );
  }
}

export function hashInitialSyncInvocationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function assertInitialSyncWorkerInvocationAuthorized(
  workspaceId: string,
  jobId: string,
  invocationToken: string | undefined
): Promise<void> {
  if (!invocationToken || invocationToken.trim().length === 0) {
    throw new Error(
      `[initial-sync] Rejected invocation for workspace ${workspaceId}; missing invocation token`
    );
  }

  const supabase = await createWorkspaceScopedClient(workspaceId);
  const { data, error } = await (supabase
    .from('workspace_settings')
    .select('initial_sync_status, initial_sync_job_id, initial_sync_invocation_token_hash')
    .eq('workspace_id', workspaceId)
    .maybeSingle() as any);

  if (error) {
    throw new Error(
      `[initial-sync] Failed to validate worker invocation for workspace ${workspaceId}: ${error.message}`
    );
  }

  if (!data) {
    throw new Error(`[initial-sync] Missing workspace settings for workspace ${workspaceId}`);
  }

  if (data.initial_sync_status !== 'in_progress' || data.initial_sync_job_id !== jobId) {
    throw new Error(
      `[initial-sync] Rejected invocation for workspace ${workspaceId}; expected active in-progress job ${jobId} but workspace_settings has status=${String(
        data.initial_sync_status
      )} job_id=${String(data.initial_sync_job_id)}`
    );
  }

  const expectedHash = (data as any).initial_sync_invocation_token_hash as string | null;
  if (!expectedHash) {
    throw new Error(
      `[initial-sync] Rejected invocation for workspace ${workspaceId}; missing stored invocation token hash`
    );
  }

  const receivedHash = hashInitialSyncInvocationToken(invocationToken);
  if (receivedHash !== expectedHash) {
    throw new Error(
      `[initial-sync] Rejected invocation for workspace ${workspaceId}; invalid invocation token`
    );
  }
}

/**
 * Transform a HubSpot contact to a lead record for insertion
 *
 * @param contact - HubSpot contact data
 * @param workspaceId - Workspace ID
 * @param flags - Categorization flags for the lead
 * @param portalId - HubSpot portal ID for building CRM record URL
 */
export function transformContactToLead(
  contact: HubSpotContact,
  workspaceId: string,
  flags: LeadFlagsOptions = { isActiveLead: true },
  portalId?: string | null,
  mappings?: FieldMapping[],
  importedFields?: string[]
): LeadInsert {
  const props = toHubSpotProperties(contact?.properties);
  const firstName = props.firstname || '';
  const lastName = props.lastname || '';

  // Configurable fields: use mapping if provided, else hardcoded default
  const ownerField = mappings
    ? resolveField(mappings, 'lead_owner') || 'hubspot_owner_id'
    : 'hubspot_owner_id';
  const sourceField = mappings
    ? resolveField(mappings, 'lead_source') || 'hs_object_source_label'
    : 'hs_object_source_label';

  // Extract imported custom properties
  const customProperties: Record<string, string | null> = {};
  if (importedFields?.length) {
    for (const field of importedFields) {
      customProperties[field] = props[field] ?? null;
    }
  }

  return {
    workspace_id: workspaceId,
    crm_id: contact.id,
    first_name: firstName || null,
    last_name: lastName || null,
    full_name: `${firstName} ${lastName}`.trim() || null,
    email: props.email || null,
    phone: props.phone || null,
    company_name: props.company || null,
    employee_count: props.numemployees || null,
    owner_id: props[ownerField] || null,
    status: props.hs_lead_status || null,
    lifecyclestage: props.lifecyclestage || null,
    source: props[sourceField] || null,
    created_at: props.createdate || null,
    last_modified_at: props.lastmodifieddate || null,
    is_active_lead: flags.isActiveLead ?? false,
    is_deal_associated: flags.isDealAssociated ?? false,
    crm_record_url: portalId ? buildHubSpotRecordUrl(portalId, 'contact', contact.id) : null,
    ...(Object.keys(customProperties).length > 0 ? { custom_properties: customProperties } : {}),
  };
}

// ============================================================================
// Deal Transformation
// ============================================================================

/**
 * Transform a HubSpot deal to a deal record for insertion
 *
 * @param deal - HubSpot deal data
 * @param workspaceId - Workspace ID
 * @param isActiveSync - Whether the deal is in active monitoring scope (default: true)
 * @param portalId - HubSpot portal ID for building CRM record URL
 */
export function transformHubSpotDeal(
  deal: HubSpotDeal,
  workspaceId: string,
  isActiveSync: boolean = true,
  portalId?: string | null,
  mappings?: FieldMapping[],
  importedFields?: string[]
): DealInsert {
  const props = toHubSpotProperties(deal?.properties);

  // Configurable fields: use mapping if provided, else hardcoded default
  const valueField = mappings ? resolveField(mappings, 'deal_value') || 'amount' : 'amount';
  const ownerField = mappings
    ? resolveField(mappings, 'deal_owner') || 'hubspot_owner_id'
    : 'hubspot_owner_id';
  const closeDateField = mappings
    ? resolveField(mappings, 'close_date') || 'closedate'
    : 'closedate';

  // Extract imported custom properties
  const customProperties: Record<string, string | null> = {};
  if (importedFields?.length) {
    for (const field of importedFields) {
      customProperties[field] = props[field] ?? null;
    }
  }

  return {
    workspace_id: workspaceId,
    crm_id: deal.id,
    deal_name: props.dealname || null,
    amount: props[valueField] ? parseFloat(props[valueField]) || null : null,
    pipeline: props.pipeline || null,
    stage: props.dealstage || null,
    owner_id: props[ownerField] || null,
    close_date: props[closeDateField] || null,
    created_at: props.createdate || null,
    last_modified_at: props.hs_lastmodifieddate || null,
    is_active_sync: isActiveSync,
    crm_record_url: portalId ? buildHubSpotRecordUrl(portalId, 'deal', deal.id) : null,
    ...(Object.keys(customProperties).length > 0 ? { custom_properties: customProperties } : {}),
  };
}

// ============================================================================
// Activity/Engagement Transformation
// ============================================================================

/**
 * Transform a HubSpot engagement to an activity record for insertion
 */
export function transformEngagement(
  engagement: HubSpotEngagement,
  engagementType: EngagementType,
  workspaceId: string,
  leadId: string | null,
  dealId: string | null
): ActivityInsert {
  const props = toHubSpotProperties(engagement?.properties);

  // Use HubSpot engagement ID in activity_schema_key for uniqueness
  // Format: HUBSPOT_{TYPE}_{ID} (e.g., HUBSPOT_EMAILS_12345)
  // Note: is_human is now derived dynamically via activities_with_is_human view
  // by joining with activity_types table using activity_type_id FK
  const baseActivity: ActivityInsert = {
    workspace_id: workspaceId,
    lead_id: leadId,
    deal_id: dealId,
    activity_category: mapEngagementTypeToCategory(engagementType),
    activity_schema_key: `HUBSPOT_${engagementType.toUpperCase()}_${engagement.id}`,
    activity_timestamp: getEngagementTimestamp(props, engagementType),
    integration_name: 'hubspot',
    metadata: {},
  };

  // Add type-specific fields
  switch (engagementType) {
    case 'emails':
      return {
        ...baseActivity,
        activity_direction: normalizeDirection(props.hs_email_direction),
        activity_notes: props.hs_email_subject || null,
        metadata: {
          from: props.hs_email_from_email,
          to: props.hs_email_to_email,
          body_preview: truncateText(props.hs_email_text, 500),
        },
      };

    case 'calls':
      return {
        ...baseActivity,
        activity_direction: normalizeDirection(props.hs_call_direction),
        activity_notes: props.hs_call_title || null,
        metadata: {
          duration_ms: props.hs_call_duration ? parseInt(props.hs_call_duration, 10) * 1000 : null,
          body: truncateText(props.hs_call_body, 500),
        },
      };

    case 'meetings':
      return {
        ...baseActivity,
        activity_direction: null,
        activity_notes: props.hs_meeting_title || null,
        metadata: {
          start_time: props.hs_meeting_start_time,
          end_time: props.hs_meeting_end_time,
          location: props.hs_meeting_location,
          body: truncateText(props.hs_meeting_body, 500),
        },
      };

    case 'notes':
      return {
        ...baseActivity,
        activity_direction: null,
        activity_notes: truncateText(props.hs_note_body, 500),
        metadata: {
          full_body: props.hs_note_body,
        },
      };

    case 'tasks': {
      // Determine if task is completed based on HubSpot task status
      // HubSpot task statuses: NOT_STARTED, IN_PROGRESS, WAITING, COMPLETED, DEFERRED
      const taskStatus = props.hs_task_status?.toUpperCase();
      const isCompleted = taskStatus === 'COMPLETED';
      const dueDate = parseHubSpotTimestamp(props.hs_timestamp);

      return {
        ...baseActivity,
        activity_direction: null,
        activity_notes: props.hs_task_subject || null,
        metadata: {
          status: props.hs_task_status,
          priority: props.hs_task_priority,
          body: truncateText(props.hs_task_body, 500),
          due_date: dueDate,
          is_completed: isCompleted,
        },
      };
    }

    case 'communications': {
      // Communications: LinkedIn messages, WhatsApp, SMS
      // Channel types: WHATS_APP, LINKEDIN_MESSAGE, SMS
      const channelType = props.hs_communication_channel_type?.toUpperCase();
      return {
        ...baseActivity,
        activity_category: mapCommunicationChannelToCategory(channelType),
        activity_direction: 'outbound', // Communications are typically logged outbound
        activity_notes: truncateText(props.hs_communication_body, 500),
        metadata: {
          channel_type: props.hs_communication_channel_type,
          logged_from: props.hs_communication_logged_from,
          full_body: props.hs_communication_body,
        },
      };
    }

    default:
      return baseActivity;
  }
}

/**
 * Map engagement type to activity category
 */
function mapEngagementTypeToCategory(type: EngagementType): string {
  const mapping: Record<EngagementType, string> = {
    emails: 'email',
    calls: 'call',
    meetings: 'meeting',
    notes: 'note',
    tasks: 'task',
    communications: 'communication', // Default, overridden by channel type
  };
  return mapping[type] || type;
}

/**
 * Map communication channel type to activity category
 * Allows more granular categorization for LinkedIn, WhatsApp, SMS
 */
function mapCommunicationChannelToCategory(channelType: string | undefined): string {
  if (!channelType) return 'communication';

  const mapping: Record<string, string> = {
    LINKEDIN_MESSAGE: 'linkedin_message',
    WHATS_APP: 'whatsapp',
    SMS: 'sms',
  };
  return mapping[channelType.toUpperCase()] || 'communication';
}

/**
 * Get timestamp from engagement properties based on type
 */
function getEngagementTimestamp(
  props: Record<string, string | undefined>,
  type: EngagementType
): string {
  let timestamp: string | undefined;

  switch (type) {
    case 'meetings':
      timestamp = props.hs_meeting_start_time;
      break;
    default:
      timestamp = props.hs_timestamp;
  }

  const normalizedTimestamp = parseHubSpotTimestamp(timestamp);
  return normalizedTimestamp || new Date().toISOString();
}

function parseHubSpotTimestamp(value: string | undefined): string | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    return new Date(parseInt(value, 10)).toISOString();
  }
  return value;
}

/**
 * Normalize HubSpot direction values to lowercase
 */
function normalizeDirection(direction: string | undefined): string | null {
  if (!direction) return null;

  const normalized = direction.toLowerCase();
  // Map HubSpot values to our schema
  if (normalized === 'inbound' || normalized === 'incoming') return 'inbound';
  if (normalized === 'outbound' || normalized === 'outgoing') return 'outbound';
  return normalized;
}

/**
 * Truncate text to specified length
 */
function truncateText(text: string | undefined, maxLength: number): string | null {
  if (!text) return null;
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
}

// ============================================================================
// CRM URL Utilities
// ============================================================================

/**
 * Build a direct URL to a HubSpot record
 *
 * @param portalId - HubSpot portal ID (stored in integrations.remote_id)
 * @param recordType - 'contact' or 'deal'
 * @param crmId - The HubSpot record ID
 */
export function buildHubSpotRecordUrl(
  portalId: string,
  recordType: 'contact' | 'deal',
  crmId: string
): string {
  // HubSpot object type IDs: 0-1 = contacts, 0-3 = deals
  const objectTypeId = recordType === 'contact' ? '0-1' : '0-3';
  return `https://app.hubspot.com/contacts/${portalId}/record/${objectTypeId}/${crmId}`;
}

// ============================================================================
// Batch Processing Utilities
// ============================================================================

/**
 * Split an array into chunks of specified size
 */
export function chunk<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

/**
 * Deduplicate an array of IDs
 */
export function deduplicateIds(ids: string[]): string[] {
  return [...new Set(ids)];
}

// ============================================================================
// PostgREST Pagination Utilities
// ============================================================================

/**
 * Fetch all rows from a Supabase query, paginating past PostgREST max_rows (1,000).
 *
 * Supabase PostgREST silently truncates results at max_rows without error.
 * This helper fetches in pages of PAGE_SIZE until a partial page is returned.
 *
 * Uses a callback factory because `.range()` must be chained onto the same
 * query builder — you can't retroactively add it to a completed chain.
 *
 * @example
 * const leads = await fetchAllRows<{ id: string; crm_id: string }>(
 *   (from, to) => supabase.from('leads').select('id, crm_id')
 *     .eq('workspace_id', workspaceId).range(from, to)
 * );
 */
const POSTGREST_PAGE_SIZE = 1000;

export async function fetchAllRows<T>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize: number = POSTGREST_PAGE_SIZE
): Promise<T[]> {
  const allRows: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await buildQuery(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`[fetchAllRows] Query failed at offset ${offset}: ${error.message}`, {
        cause: error,
      });
    }

    if (!data || data.length === 0) break;
    allRows.push(...data);

    // If we got fewer than pageSize rows, we've reached the end
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

// ============================================================================
// Logging Utilities
// ============================================================================

/**
 * Create a logger prefix for consistent logging
 */
export function logPrefix(phase: string, workspaceId: string): string {
  return `[initial-sync:${phase}] [workspace:${workspaceId.slice(0, 8)}]`;
}

/**
 * Log progress for a phase
 */
export function logProgress(
  phase: string,
  workspaceId: string,
  current: number,
  total: number,
  message?: string
): void {
  const percent = total > 0 ? Math.round((current / total) * 100) : 0;
  console.log(
    `${logPrefix(phase, workspaceId)} Progress: ${current}/${total} (${percent}%)${message ? ` - ${message}` : ''}`
  );
}
