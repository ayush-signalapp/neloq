import type { ActivityForEvaluation, DealForEvaluation, LeadForEvaluation } from './types.js';

export interface AssociatedContactInfo {
  id: string;
  full_name: string | null;
  email: string | null;
  last_activity_at?: string | null;
  last_human_activity_at?: string | null;
  status?: string | null;
}

function formatDateShort(dateString?: string | null): string {
  if (!dateString) return 'Unknown';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleDateString('en-US', {
    month: '2-digit',
    day: '2-digit',
    year: '2-digit',
  });
}

function diffDays(dateString?: string | null): string {
  if (!dateString) return 'Unknown';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 0) return '0';
  return String(Math.floor(diffMs / (1000 * 60 * 60 * 24)));
}

function buildDealMetadataBlock(deal: DealForEvaluation): string {
  const daysInStage = diffDays(deal.stage_changed_at);
  const daysSinceLastActivity = diffDays(deal.last_activity_at);

  return `## Deal Metadata
- Deal Name: ${deal.deal_name || 'Unknown'}
- Amount: ${deal.amount != null ? '$' + deal.amount.toLocaleString() : 'Not specified'}
- Pipeline: ${deal.pipeline || 'Unknown'}
- Stage: ${deal.stage || 'Unknown'}
- Created Date: ${formatDateShort(deal.created_at)}
- Close Date: ${formatDateShort(deal.close_date)}
- Days In Stage: ${daysInStage}
- Last Activity: ${formatDateShort(deal.last_activity_at)}
- Days Since Last Activity: ${daysSinceLastActivity}`;
}

function buildLeadMetadataBlock(lead: LeadForEvaluation): string {
  const daysSinceCreated = diffDays(lead.created_at);
  const daysSinceLastActivity = diffDays(lead.last_activity_at);

  return `## Lead Metadata
- Name: ${lead.full_name || 'Unknown'}
- Email: ${lead.email || 'Unknown'}
- Company: ${lead.company_name || 'Unknown'}
- Status: ${lead.status || 'Unknown'}
- Employee Count: ${lead.employee_count || 'Unknown'}
- Created Date: ${formatDateShort(lead.created_at)}
- Days Since Created: ${daysSinceCreated}
- Last Activity: ${formatDateShort(lead.last_activity_at)}
- Days Since Last Activity: ${daysSinceLastActivity}`;
}

function buildAssociatedContactsBlock(contacts: AssociatedContactInfo[]): string {
  if (!contacts || contacts.length === 0) return '';

  const rows = contacts.map((c) => {
    const label = c.full_name || c.email || 'Unknown';
    return `- ${label} | Last Activity: ${formatDateShort(c.last_activity_at)} | Days Since Last: ${diffDays(c.last_activity_at)}`;
  });

  return `## Associated Contacts
${rows.join('\n')}`;
}

function buildUnifiedTimeline(
  activities: ActivityForEvaluation[],
  options?: { maxEntries?: number; maxTotalLength?: number }
): string {
  if (!activities || activities.length === 0) return '';

  const maxEntries = options?.maxEntries ?? 40;
  const maxTotalLength = options?.maxTotalLength ?? 12000;

  const seen = new Set<string>();
  const filtered = activities
    .filter((a) => a.activity_notes && a.activity_notes.trim().length > 0)
    .filter((a) => {
      if (seen.has(a.id)) return false;
      seen.add(a.id);
      return true;
    })
    .sort(
      (a, b) =>
        new Date(a.activity_timestamp || 0).getTime() -
        new Date(b.activity_timestamp || 0).getTime()
    )
    .slice(0, maxEntries);

  let totalLength = 0;
  const entries: string[] = [];

  for (const activity of filtered) {
    const date = formatDateShort(activity.activity_timestamp);
    const category = activity.activity_category || 'activity';
    const direction = activity.activity_direction ? ` (${activity.activity_direction})` : '';
    const prefix = activity.source_entity_type === 'lead' ? '👤 LEAD' : '📊 DEAL';
    const sourceLabel = activity.source_entity_label ? ` - ${activity.source_entity_label}` : '';
    const notes = activity.activity_notes || '';
    const truncatedNotes = notes.length > 700 ? notes.substring(0, 697) + '...' : notes;

    const entry = `- ${date} ${prefix}${sourceLabel} [${category}${direction}]\n  ${truncatedNotes}`;

    if (totalLength + entry.length > maxTotalLength) break;
    entries.push(entry);
    totalLength += entry.length;
  }

  return entries.join('\n');
}

export function buildResurrectionActivityContext(
  entity: DealForEvaluation | LeadForEvaluation,
  entityType: 'deal' | 'lead',
  options?: { maxEntries?: number; maxTotalLength?: number },
  customFieldBlock?: string | null
): string {
  const activities = entity.activities || [];
  const timeline = buildUnifiedTimeline(activities, options);

  if (!timeline) return '';

  const metadataBlock =
    entityType === 'deal'
      ? buildDealMetadataBlock(entity as DealForEvaluation)
      : buildLeadMetadataBlock(entity as LeadForEvaluation);

  const contactsBlock =
    entityType === 'deal'
      ? buildAssociatedContactsBlock((entity as DealForEvaluation).associated_contacts || [])
      : '';

  return [
    metadataBlock,
    customFieldBlock,
    contactsBlock,
    '## Unified Activity Timeline (Chronological, De-duplicated)',
    timeline,
  ]
    .filter(Boolean)
    .join('\n\n');
}
