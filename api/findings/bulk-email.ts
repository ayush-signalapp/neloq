import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import { sendEmail } from '../_lib/email/resend.js';
import { getAppBaseUrl } from '../_lib/shared/app-url.js';
import {
  generateFindingsEmailHtml,
  generateEmailSubject,
  type FindingEmailData,
} from '../_lib/email/templates/findings-notification.js';
import { buildFeedbackUrl } from './email-feedback.js';
import { queryFindings, parseFilterList } from '../_lib/findings/query.js';

interface BulkEmailRequest {
  findingIds?: string[];
  selectAll?: boolean;
  filters?: {
    agent_type: string;
    month?: string;
    cohort_id?: string;
    signal?: string;
    teams?: string;
    pipeline?: string;
  };
  owner_fields?: string[]; // Which owner canonical fields to send to, e.g. ['deal_owner', 'deal_owner_2']
}

interface RecipientResult {
  email: string;
  name: string;
  findingCount: number;
}

interface ErrorResult {
  email: string;
  error: string;
}

interface BulkEmailResponse {
  success: boolean;
  emailsSent: number;
  recipients: RecipientResult[];
  errors?: ErrorResult[];
  skippedNoEmail?: number;
}

/**
 * POST /api/findings/bulk-email
 *
 * Sends bulk email notifications to owners for selected findings.
 * Groups findings by owner and sends a consolidated email to each.
 *
 * Request body (one of):
 * - findingIds: string[] - array of finding IDs to include (page-level selection)
 * - selectAll: true + filters: { agent_type, month?, cohort_id?, signal?, teams?, pipeline? }
 *   (cross-page selection — resolves all matching finding IDs server-side)
 *
 * Response:
 * - success: boolean
 * - emailsSent: number
 * - recipients: array of { email, name, findingCount }
 * - errors: optional array of { email, error }
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const workspaceId = auth.workspaceId;
    const { findingIds, selectAll, filters } = req.body as BulkEmailRequest;

    const supabase = createRlsClient(auth.authToken);

    const { data: requester, error: requesterError } = await supabase
      .from('users')
      .select('role')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', workspaceId)
      .single();

    if (requesterError || !requester) {
      return res.status(403).json({ error: 'User not found in workspace' });
    }

    if (requester.role !== 'admin' && requester.role !== 'super_admin') {
      return res.status(403).json({ error: 'Only admins can send bulk emails' });
    }

    // Validate input: either findingIds OR (selectAll + filters) must be provided
    let resolvedFindingIds: string[];

    if (selectAll && filters) {
      // Cross-page selection: resolve all matching finding IDs via shared query helper
      const signals = filters.signal ? filters.signal.split(',') : undefined;
      const result = await queryFindings({
        authToken: auth.authToken,
        workspaceId,
        agentType: filters.agent_type,
        month: filters.month,
        cohortId: filters.cohort_id,
        signals,
        teamFilters: parseFilterList(filters.teams),
        pipelineFilters: parseFilterList(filters.pipeline),
      });
      resolvedFindingIds = result.findings.map((f) => f.id);
    } else if (findingIds && Array.isArray(findingIds) && findingIds.length > 0) {
      if (findingIds.length > 500) {
        return res.status(400).json({ error: 'Maximum 500 findings per request' });
      }
      resolvedFindingIds = findingIds;
    } else {
      return res
        .status(400)
        .json({ error: 'Either findingIds array or selectAll with filters is required' });
    }

    if (resolvedFindingIds.length === 0) {
      return res.status(404).json({ error: 'No findings matched the given criteria' });
    }

    // Fetch workspace currency
    const { data: wsData } = await supabase
      .from('workspaces')
      .select('currency')
      .eq('id', workspaceId)
      .single();
    const currency = (wsData as Record<string, string>)?.currency || 'INR';

    // Step 1: Fetch findings - using new column names
    interface FindingRow {
      id: string;
      deal_id: string | null;
      lead_id: string | null;
      entity_type: string;
      current_signal_category: string | null;
      ai_summary: string | null;
    }
    const { data: findings, error: findingsError } = (await supabase
      .from('findings')
      .select('id, deal_id, lead_id, entity_type, current_signal_category, ai_summary')
      .eq('workspace_id', workspaceId)
      .in('id', resolvedFindingIds)
      .neq('current_signal', 'not_flagged')) as { data: FindingRow[] | null; error: unknown };

    if (findingsError) {
      console.error('[Bulk Email] Failed to fetch findings:', findingsError);
      return res.status(500).json({ error: 'Failed to fetch findings' });
    }

    if (!findings || findings.length === 0) {
      return res.status(404).json({ error: 'No findings found for given IDs' });
    }

    // Step 2: Fetch deals and leads
    const dealIds = findings.filter((f) => f.deal_id).map((f) => f.deal_id);
    const leadIds = findings.filter((f) => f.lead_id).map((f) => f.lead_id);

    const [dealsResult, leadsResult] = await Promise.all([
      dealIds.length > 0
        ? supabase
            .from('deals')
            .select('id, deal_name, amount, owner_id, crm_record_url, custom_properties')
            .in('id', dealIds)
        : { data: [] },
      leadIds.length > 0
        ? supabase
            .from('leads')
            .select(
              'id, first_name, last_name, company_name, email, owner_id, crm_record_url, custom_properties'
            )
            .in('id', leadIds)
        : { data: [] },
    ]);

    if ('error' in dealsResult && dealsResult.error) {
      console.error('[Bulk Email] Failed to fetch deals:', dealsResult.error);
    }
    if ('error' in leadsResult && leadsResult.error) {
      console.error('[Bulk Email] Failed to fetch leads:', leadsResult.error);
    }

    interface DealRow {
      id: string;
      deal_name: string;
      amount: number;
      owner_id: string | null;
      crm_record_url: string | null;
      custom_properties: Record<string, string | null> | null;
    }
    interface LeadRow {
      id: string;
      first_name: string | null;
      last_name: string | null;
      company_name: string | null;
      email: string | null;
      owner_id: string | null;
      crm_record_url: string | null;
      custom_properties: Record<string, string | null> | null;
    }

    const dealMap = new Map((dealsResult.data || []).map((d) => [d.id, d as DealRow]));
    const leadMap = new Map((leadsResult.data || []).map((l) => [l.id, l as LeadRow]));

    // Step 3: Load owner field mappings and resolve ALL owner IDs
    //
    // Owner resolution supports primary owners (from deals.owner_id / leads.owner_id column)
    // and secondary owners (from custom_properties JSONB, mapped via workspace_field_mappings).
    //
    // Resolution chain for secondary owners:
    //   workspace_field_mappings WHERE canonical_field = 'deal_owner_2'
    //     → crm_property = 'custom_secondary_owner'
    //       → deals.custom_properties['custom_secondary_owner'] = '12345678'
    //         → users WHERE crm_id = '12345678' → users.email

    const { owner_fields: requestedOwnerFields } = req.body as BulkEmailRequest;

    // Load owner field mappings from workspace_field_mappings
    type OwnerMapping = { canonical_field: string; crm_property: string };
    const { data: ownerMappings } = await (supabase
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .from('workspace_field_mappings' as any)
      .select('canonical_field, crm_property')
      .eq('workspace_id', workspaceId)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .or('canonical_field.like.deal_owner%,canonical_field.like.lead_owner%') as any);

    const allOwnerMappings = (ownerMappings || []) as OwnerMapping[];

    // Filter to requested owner fields. Fallback: primary owners only (preserves pre-Phase 3B behavior).
    const activeOwnerMappings = requestedOwnerFields?.length
      ? allOwnerMappings.filter((m) => requestedOwnerFields.includes(m.canonical_field))
      : allOwnerMappings.length > 0
        ? allOwnerMappings.filter(
            (m) => m.canonical_field === 'deal_owner' || m.canonical_field === 'lead_owner'
          )
        : []; // No mappings at all — handled by fallback below

    // Collect ALL owner CRM IDs (primary from owner_id column + secondary from custom_properties)
    const ownerIds = new Set<string>();
    const useFallback = activeOwnerMappings.length === 0;

    if (useFallback) {
      // No mappings in DB — fall back to direct owner_id column (pre-Phase 3 behavior)
      (dealsResult.data || []).forEach((d) => {
        if ((d as DealRow).owner_id) ownerIds.add((d as DealRow).owner_id!);
      });
      (leadsResult.data || []).forEach((l) => {
        if ((l as LeadRow).owner_id) ownerIds.add((l as LeadRow).owner_id!);
      });
    } else {
      for (const deal of (dealsResult.data || []) as DealRow[]) {
        for (const mapping of activeOwnerMappings) {
          if (!mapping.canonical_field.startsWith('deal_owner')) continue;
          if (mapping.canonical_field === 'deal_owner') {
            if (deal.owner_id) ownerIds.add(deal.owner_id);
          } else {
            const secondaryId = deal.custom_properties?.[mapping.crm_property];
            if (secondaryId) ownerIds.add(secondaryId);
          }
        }
      }
      for (const lead of (leadsResult.data || []) as LeadRow[]) {
        for (const mapping of activeOwnerMappings) {
          if (!mapping.canonical_field.startsWith('lead_owner')) continue;
          if (mapping.canonical_field === 'lead_owner') {
            if (lead.owner_id) ownerIds.add(lead.owner_id);
          } else {
            const secondaryId = lead.custom_properties?.[mapping.crm_property];
            if (secondaryId) ownerIds.add(secondaryId);
          }
        }
      }
    }

    // Fetch owner details (name + email) from users table
    interface OwnerRow {
      crm_id: string;
      full_name: string | null;
      email: string | null;
    }
    const ownerMap = new Map<string, { name: string; email: string | null }>();
    if (ownerIds.size > 0) {
      const ownerIdArray = Array.from(ownerIds) as string[];
      const { data: owners } = await supabase
        .from('users')
        .select('crm_id, full_name, email')
        .eq('workspace_id', workspaceId)
        .in('crm_id', ownerIdArray);

      ((owners || []) as OwnerRow[]).forEach((o) => {
        const name = o.full_name || 'Unknown';
        ownerMap.set(o.crm_id, { name, email: o.email });
      });
    }

    // Step 4: Group findings by owner (track finding IDs for notification stamping)
    // Each finding can be assigned to multiple owners (primary + secondary).
    // Uses Set for O(1) finding ID dedup.
    const appBaseUrl = getAppBaseUrl();
    const findingsByOwner = new Map<
      string,
      {
        ownerName: string;
        ownerEmail: string | null;
        findings: FindingEmailData[];
        findingIds: string[];
        findingIdSet: Set<string>;
      }
    >();

    for (const finding of findings) {
      const deal = finding.deal_id ? dealMap.get(finding.deal_id) : null;
      const lead = finding.lead_id ? leadMap.get(finding.lead_id) : null;

      const entityName = deal
        ? deal.deal_name
        : lead
          ? `${lead.first_name || ''} ${lead.last_name || ''}`.trim() || lead.email
          : 'Unknown';
      const companyName = lead?.company_name || '';
      const value = deal?.amount || 0;
      const crmRecordUrl = deal?.crm_record_url || lead?.crm_record_url;

      const findingData: FindingEmailData = {
        entityName,
        entityType: finding.entity_type as 'deal' | 'lead',
        companyName,
        value,
        signalCategory: finding.current_signal_category || '',
        explanation: finding.ai_summary || '',
        hubspotUrl: crmRecordUrl || '#',
        feedbackUrl: buildFeedbackUrl(finding.id, workspaceId, appBaseUrl),
      };

      // Resolve all owner IDs for this finding
      const entityOwnerIds = new Set<string>();
      const ownerPrefix = deal ? 'deal_owner' : 'lead_owner';
      const entity = (deal || lead) as (DealRow | LeadRow) | null;

      if (useFallback) {
        // No mappings — use direct owner_id
        if (entity?.owner_id) entityOwnerIds.add(entity.owner_id);
      } else {
        for (const mapping of activeOwnerMappings) {
          if (!mapping.canonical_field.startsWith(ownerPrefix)) continue;
          if (mapping.canonical_field === ownerPrefix) {
            if (entity?.owner_id) entityOwnerIds.add(entity.owner_id);
          } else {
            const secondaryId = entity?.custom_properties?.[mapping.crm_property];
            if (secondaryId) entityOwnerIds.add(secondaryId);
          }
        }
      }

      // Add finding to each matching owner's group
      for (const ownerId of entityOwnerIds) {
        const owner = ownerMap.get(ownerId);
        if (!owner) continue;

        if (!findingsByOwner.has(ownerId)) {
          findingsByOwner.set(ownerId, {
            ownerName: owner.name,
            ownerEmail: owner.email,
            findings: [],
            findingIds: [],
            findingIdSet: new Set(),
          });
        }
        const group = findingsByOwner.get(ownerId)!;
        group.findings.push(findingData);
        if (!group.findingIdSet.has(finding.id)) {
          group.findingIds.push(finding.id);
          group.findingIdSet.add(finding.id);
        }
      }
    }

    // Step 5: Send emails
    const recipients: RecipientResult[] = [];
    const errors: ErrorResult[] = [];
    let skippedNoEmail = 0;

    for (const [ownerId, ownerData] of findingsByOwner) {
      if (!ownerData.ownerEmail) {
        skippedNoEmail++;
        console.warn(`[Bulk Email] Skipping owner ${ownerId} - no email address`);
        continue;
      }

      const emailHtml = generateFindingsEmailHtml({
        recipientName: ownerData.ownerName,
        findings: ownerData.findings,
        currency,
      });

      const subject = generateEmailSubject(ownerData.findings);

      const result = await sendEmail({
        from: 'Neloq <pulse@neloq.com>',
        to: ownerData.ownerEmail,
        subject,
        html: emailHtml,
      });

      if (result.success) {
        recipients.push({
          email: ownerData.ownerEmail,
          name: ownerData.ownerName,
          findingCount: ownerData.findings.length,
        });

        // Stamp owner_notified_at on findings for this successfully-emailed owner
        const idsToStamp = ownerData.findingIds;
        if (idsToStamp.length > 0) {
          const { error: stampError } = await supabase
            .from('findings')
            .update({ owner_notified_at: new Date().toISOString() } as Record<string, string>)
            .in('id', idsToStamp);

          if (stampError) {
            console.error(
              `[Bulk Email] Failed to stamp owner_notified_at for owner ${ownerId}:`,
              stampError
            );
          }
        }
      } else {
        errors.push({
          email: ownerData.ownerEmail,
          error: result.error || 'Unknown error',
        });
      }
    }

    const response: BulkEmailResponse = {
      success: errors.length === 0,
      emailsSent: recipients.length,
      recipients,
    };

    if (errors.length > 0) {
      response.errors = errors;
    }

    if (skippedNoEmail > 0) {
      response.skippedNoEmail = skippedNoEmail;
    }

    return res.status(200).json(response);
  } catch (err) {
    console.error('[Bulk Email] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
