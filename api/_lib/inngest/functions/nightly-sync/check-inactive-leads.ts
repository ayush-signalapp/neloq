/**
 * Check Inactive Leads for Nightly Sync
 *
 * Evaluates existing active leads against the Active Filters from
 * agent_configurations.configuration.scope.
 *
 * If a lead no longer matches the filters (e.g., status changed to
 * a non-active status), mark it as `is_active_lead = false`.
 *
 * Note: This only manages the is_active_lead flag (Iris scope).
 * The is_deal_associated flag is managed separately by check-inactive-deals.
 *
 * This uses LOCAL DB evaluation only - no HubSpot API calls.
 */

import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { fetchAllRows } from '../initial-sync/utils.js';
import { evaluateValueOperator } from '../../../shared/operators/index.js';
import {
  matchesScopeDateFilter,
  resolveScopeFilterField,
  type ScopeCustomFilter,
  type ScopeDateFilter,
} from './scope-filters.js';

// =============================================================================
// TYPES
// =============================================================================

interface CheckInactiveLeadsResult {
  deactivatedCount: number;
}

interface ActiveFilters {
  active_statuses?: string[];
  date_filters?: ScopeDateFilter[];
  custom_filters?: ScopeCustomFilter[];
}

interface Lead {
  id: string;
  status: string | null;
  created_at: string | null;
  lifecyclestage: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any; // Allow dynamic field access for custom_filters evaluation
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export async function checkInactiveLeads(workspaceId: string): Promise<CheckInactiveLeadsResult> {
  const supabase = await createWorkspaceScopedClient(workspaceId);

  // Get active filters from Iris agent configuration
  const { data: agentConfig } = await supabase
    .from('agent_configurations')
    .select('configuration')
    .eq('workspace_id', workspaceId)
    .eq('agent_type', 'active_lead_monitor')
    .single();

  const scope = (agentConfig?.configuration as { scope?: ActiveFilters })?.scope;
  const activeStatuses = scope?.active_statuses || [];
  const dateFilters = scope?.date_filters || [];
  const customFilters = scope?.custom_filters || [];

  // If no active statuses/date/custom filters configured, skip deactivation check
  if (activeStatuses.length === 0 && dateFilters.length === 0 && customFilters.length === 0) {
    console.info(`[Check Inactive] No active filters configured, skipping`);
    return { deactivatedCount: 0 };
  }

  // Get all leads currently in Iris scope (is_active_lead = true)
  // Uses fetchAllRows to paginate past PostgREST's 1,000-row default limit
  // Note: is_active_lead column added via migration - use any cast until types are regenerated
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let activeLeads: any[];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    activeLeads = await fetchAllRows<any>((from, to) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase.from('leads').select('*').eq('workspace_id', workspaceId) as any)
        .eq('is_active_lead', true)
        .range(from, to)
    );
  } catch (fetchError) {
    console.error(`[Check Inactive] Error fetching active leads:`, fetchError);
    return { deactivatedCount: 0 };
  }

  if (activeLeads.length === 0) {
    console.info(`[Check Inactive] No active leads found`);
    return { deactivatedCount: 0 };
  }

  console.info(`[Check Inactive] Checking ${activeLeads.length} active leads against filters`);

  // Find leads that no longer match the active statuses
  const leadsToDeactivate: string[] = [];

  for (const lead of activeLeads as Lead[]) {
    if (!matchesActiveFilters(lead, activeStatuses, scope)) {
      leadsToDeactivate.push(lead.id);
    }
  }

  if (leadsToDeactivate.length === 0) {
    console.info(`[Check Inactive] All leads still match active filters`);
    return { deactivatedCount: 0 };
  }

  console.info(`[Check Inactive] Found ${leadsToDeactivate.length} leads to deactivate`);

  // Deactivate leads in batches of 200 (PostgREST URL safety for .in() with UUIDs)
  const BATCH_SIZE = 200;
  for (let i = 0; i < leadsToDeactivate.length; i += BATCH_SIZE) {
    const batch = leadsToDeactivate.slice(i, i + BATCH_SIZE);

    // Note: is_active_lead column added via migration - use any cast until types are regenerated
    const { error: updateError } = await (supabase
      .from('leads')
      .update({
        is_active_lead: false,
        updated_at: new Date().toISOString(),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .in('id', batch) as any);

    if (updateError) {
      console.error(`[Check Inactive] Error deactivating leads:`, updateError);
    }
  }

  console.info(`[Check Inactive] Deactivated ${leadsToDeactivate.length} leads`);

  return { deactivatedCount: leadsToDeactivate.length };
}

/**
 * Map from scope field names (CRM attribute keys) to the corresponding
 * column names in the local `leads` table. Add entries here as new
 * filterable columns are added to the leads table.
 */
const FIELD_TO_COLUMN: Record<string, string> = {
  hs_lead_status: 'status',
  status: 'status',
  lifecyclestage: 'lifecyclestage',
  lastmodifieddate: 'last_modified_at',
  created_at: 'created_at',
  createdate: 'created_at',
  company: 'company_name',
  company_name: 'company_name',
  numemployees: 'employee_count',
  employee_count: 'employee_count',
  hubspot_owner_id: 'owner_id',
  owner_id: 'owner_id',
  last_activity_at: 'last_activity_at',
  last_human_activity_at: 'last_human_activity_at',
  next_task_at: 'next_task_at',
};

const WARNED_UNSUPPORTED_DATE_FIELDS = new Set<string>();
const WARNED_UNSUPPORTED_CUSTOM_FIELDS = new Set<string>();

/**
 * Check if a lead matches the active filters
 */
function matchesActiveFilters(
  lead: Lead,
  activeStatuses: string[],
  scope?: ActiveFilters
): boolean {
  // 1. Check status filter from active_statuses (is_any_of semantics)
  if (activeStatuses.length > 0) {
    if (!lead.status || !activeStatuses.includes(lead.status)) {
      return false;
    }
  }

  // 2. Check date filters (if configured)
  if (scope?.date_filters && scope.date_filters.length > 0) {
    for (const filter of scope.date_filters) {
      if (
        !matchesScopeDateFilter(
          lead,
          filter,
          FIELD_TO_COLUMN,
          WARNED_UNSUPPORTED_DATE_FIELDS,
          'check-inactive-leads'
        )
      ) {
        return false;
      }
    }
  }

  // 3. Check custom_filters (handles is_none_of, is_any_of, etc.)
  if (scope?.custom_filters && scope.custom_filters.length > 0) {
    for (const filter of scope.custom_filters) {
      const filterField = resolveScopeFilterField(filter);
      if (!filterField) continue;

      // Map CRM field name to local DB column name
      const columnName = FIELD_TO_COLUMN[filterField] || filterField;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let entityValue: any;

      if (columnName in lead) {
        entityValue = lead[columnName] ?? null;
      } else if (
        lead.custom_properties &&
        filterField in (lead.custom_properties as Record<string, unknown>)
      ) {
        // Fallback: check custom_properties JSONB for imported custom fields
        entityValue = (lead.custom_properties as Record<string, unknown>)[filterField] ?? null;
      } else {
        // Field truly unknown — skip this filter (treat as pass-through)
        // rather than treating as non-matching which would deactivate all leads
        const warnKey = `${filterField}->${columnName}`;
        if (!WARNED_UNSUPPORTED_CUSTOM_FIELDS.has(warnKey)) {
          WARNED_UNSUPPORTED_CUSTOM_FIELDS.add(warnKey);
          console.warn(
            '[check-inactive-leads] Skipping unevaluable custom filter field (custom_properties fallback missed)',
            { field: filterField, columnName }
          );
        }
        continue;
      }

      if (!evaluateValueOperator(entityValue, filter.operator, filter.value)) {
        return false;
      }
    }
  }

  return true;
}
