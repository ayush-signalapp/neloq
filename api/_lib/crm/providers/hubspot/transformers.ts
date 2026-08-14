/**
 * HubSpot Data Transformers
 *
 * Transforms HubSpot API responses into canonical data shapes.
 * These are internal to the HubSpot provider and not exposed to consumers.
 */

import type {
  CanonicalDeal,
  CanonicalLead,
  CanonicalActivity,
  ActivityCategory,
  ActivityDirection,
  Pipeline,
  Owner,
  Team,
  PropertyDefinition,
  ActivityTypeDefinition,
} from '../../types.js';
import { parseHubSpotStageFlags } from '../../../hubspot/stage-flags.js';

// ============================================================================
// Deal Transformers
// ============================================================================

interface HubSpotDeal {
  id: string;
  properties: Record<string, string | null>;
}

/**
 * Transform a HubSpot deal to canonical format
 */
export function transformDeal(deal: HubSpotDeal): CanonicalDeal {
  const props = deal.properties;

  return {
    crm_id: deal.id,
    name: props.dealname || null,
    amount: props.amount ? parseFloat(props.amount) || null : null,
    pipeline_id: props.pipeline || null,
    stage_id: props.dealstage || null,
    owner_id: props.hubspot_owner_id || null,
    close_date: props.closedate || null,
    created_at: props.createdate || null,
    custom_properties: extractCustomProperties(props, [
      'dealname',
      'amount',
      'pipeline',
      'dealstage',
      'hubspot_owner_id',
      'closedate',
      'createdate',
    ]),
  };
}

/**
 * Transform multiple HubSpot deals to canonical format
 */
export function transformDeals(deals: HubSpotDeal[]): CanonicalDeal[] {
  return deals.map(transformDeal);
}

// ============================================================================
// Contact/Lead Transformers
// ============================================================================

interface HubSpotContact {
  id: string;
  properties: Record<string, string | null>;
}

/**
 * Transform a HubSpot contact to canonical lead format
 */
export function transformContact(contact: HubSpotContact): CanonicalLead {
  const props = contact.properties;
  const firstName = props.firstname || '';
  const lastName = props.lastname || '';

  return {
    crm_id: contact.id,
    first_name: firstName || null,
    last_name: lastName || null,
    full_name: `${firstName} ${lastName}`.trim() || null,
    email: props.email || null,
    phone: props.phone || null,
    company_name: props.company || null,
    employee_count: props.numemployees ? parseInt(props.numemployees, 10) || null : null,
    owner_id: props.hubspot_owner_id || null,
    status: props.hs_lead_status || null,
    source: props.hs_object_source_label || null,
    created_at: props.createdate || null,
    custom_properties: extractCustomProperties(props, [
      'firstname',
      'lastname',
      'email',
      'phone',
      'company',
      'numemployees',
      'hubspot_owner_id',
      'hs_lead_status',
      'hs_object_source_label',
      'createdate',
    ]),
  };
}

/**
 * Transform multiple HubSpot contacts to canonical format
 */
export function transformContacts(contacts: HubSpotContact[]): CanonicalLead[] {
  return contacts.map(transformContact);
}

// ============================================================================
// Activity/Engagement Transformers
// ============================================================================

interface HubSpotEngagement {
  id: string;
  properties: Record<string, string | null>;
}

/**
 * Map HubSpot engagement type to canonical activity category
 */
function mapEngagementTypeToCategory(type: string): ActivityCategory {
  const mapping: Record<string, ActivityCategory> = {
    emails: 'email',
    calls: 'call',
    meetings: 'meeting',
    notes: 'note',
    tasks: 'task',
  };
  return mapping[type] || 'note';
}

/**
 * Normalize HubSpot direction values
 */
function normalizeDirection(direction: string | null | undefined): ActivityDirection {
  if (!direction) return null;

  const normalized = direction.toLowerCase();
  if (normalized === 'inbound' || normalized === 'incoming') return 'inbound';
  if (normalized === 'outbound' || normalized === 'outgoing') return 'outbound';

  return null;
}

/**
 * Get timestamp from engagement based on type
 */
function getEngagementTimestamp(props: Record<string, string | null>, type: string): string {
  let timestamp: string | null = null;

  switch (type) {
    case 'meetings':
      timestamp = props.hs_meeting_start_time;
      break;
    default:
      timestamp = props.hs_timestamp;
  }

  // Convert milliseconds to ISO string if needed
  if (timestamp && /^\d+$/.test(timestamp)) {
    return new Date(parseInt(timestamp, 10)).toISOString();
  }

  return timestamp || new Date().toISOString();
}

/**
 * Truncate text to specified length
 */
function truncateText(text: string | null | undefined, maxLength: number): string | null {
  if (!text) return null;
  if (text.length <= maxLength) return text;
  return text.substring(0, maxLength) + '...';
}

/**
 * Transform a HubSpot engagement to canonical activity format
 */
export function transformEngagement(
  engagement: HubSpotEngagement,
  engagementType: string
): CanonicalActivity {
  const props = engagement.properties;
  const category = mapEngagementTypeToCategory(engagementType);

  const baseActivity: CanonicalActivity = {
    crm_id: engagement.id,
    category,
    timestamp: getEngagementTimestamp(props, engagementType),
    direction: null,
    subject: null,
    body: null,
    metadata: {},
  };

  // Add type-specific fields
  switch (engagementType) {
    case 'emails':
      return {
        ...baseActivity,
        direction: normalizeDirection(props.hs_email_direction),
        subject: props.hs_email_subject || null,
        body: truncateText(props.hs_email_text, 500),
        metadata: {
          from: props.hs_email_from_email,
          to: props.hs_email_to_email,
        },
      };

    case 'calls':
      return {
        ...baseActivity,
        direction: normalizeDirection(props.hs_call_direction),
        subject: props.hs_call_title || null,
        body: truncateText(props.hs_call_body, 500),
        metadata: {
          duration_ms: props.hs_call_duration ? parseInt(props.hs_call_duration, 10) * 1000 : null,
        },
      };

    case 'meetings':
      return {
        ...baseActivity,
        direction: null,
        subject: props.hs_meeting_title || null,
        body: truncateText(props.hs_meeting_body, 500),
        metadata: {
          start_time: props.hs_meeting_start_time,
          end_time: props.hs_meeting_end_time,
          location: props.hs_meeting_location,
        },
      };

    case 'notes':
      return {
        ...baseActivity,
        direction: null,
        subject: null,
        body: truncateText(props.hs_note_body, 500),
        metadata: {},
      };

    case 'tasks':
      return {
        ...baseActivity,
        direction: null,
        subject: props.hs_task_subject || null,
        body: truncateText(props.hs_task_body, 500),
        metadata: {
          status: props.hs_task_status,
          priority: props.hs_task_priority,
        },
      };

    default:
      return baseActivity;
  }
}

/**
 * Transform multiple engagements
 */
export function transformEngagements(
  engagements: HubSpotEngagement[],
  engagementType: string
): CanonicalActivity[] {
  return engagements.map((e) => transformEngagement(e, engagementType));
}

// ============================================================================
// Metadata Transformers
// ============================================================================

interface HubSpotPipeline {
  id: string;
  label: string;
  displayOrder?: number;
  stages: Array<{
    id: string;
    label: string;
    displayOrder: number;
    metadata?: {
      isClosed?: string;
      probability?: string;
    };
  }>;
}

/**
 * Transform HubSpot pipeline to canonical format
 */
export function transformPipeline(pipeline: HubSpotPipeline): Pipeline {
  return {
    id: pipeline.id,
    name: pipeline.label,
    display_order: pipeline.displayOrder,
    stages: pipeline.stages.map((stage) => {
      const { isClosed, isWon } = parseHubSpotStageFlags(stage);
      return {
        id: stage.id,
        name: stage.label,
        display_order: stage.displayOrder,
        is_closed: isClosed,
        is_won: isWon,
      };
    }),
  };
}

/**
 * Transform multiple pipelines
 */
export function transformPipelines(pipelines: HubSpotPipeline[]): Pipeline[] {
  return pipelines.map(transformPipeline);
}

interface HubSpotOwner {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  archived: boolean;
  teams?: Array<{ id?: string }>;
}

/**
 * Transform HubSpot owner to canonical format
 */
export function transformOwner(owner: HubSpotOwner): Owner {
  const firstName = owner.firstName || '';
  const lastName = owner.lastName || '';

  return {
    id: owner.id,
    email: owner.email,
    first_name: firstName || null,
    last_name: lastName || null,
    full_name: `${firstName} ${lastName}`.trim() || owner.email,
    is_active: !owner.archived,
    team_ids: Array.isArray(owner.teams)
      ? owner.teams
          .map((team) => team.id)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [],
  };
}

/**
 * Transform multiple owners
 */
export function transformOwners(owners: HubSpotOwner[]): Owner[] {
  return owners.map(transformOwner);
}

interface HubSpotTeam {
  id: string;
  name: string;
}

/**
 * Transform HubSpot team to canonical format
 */
export function transformTeam(team: HubSpotTeam): Team {
  return {
    id: team.id,
    name: team.name,
  };
}

/**
 * Transform multiple teams
 */
export function transformTeams(teams: HubSpotTeam[]): Team[] {
  return teams.map(transformTeam);
}

interface HubSpotProperty {
  name: string;
  label: string;
  type: string;
  description?: string;
  fieldType?: string; // Raw HubSpot fieldType (e.g., 'calculation', 'currency', 'number')
  referencedObjectType?: string; // HubSpot reference type (e.g., 'OWNER' for owner properties)
  options?: Array<{ value: string; label: string }>;
  hubspotDefined?: boolean;
}

/**
 * Transform HubSpot property definition to canonical format
 */
export function transformProperty(prop: HubSpotProperty): PropertyDefinition {
  const typeMap: Record<string, PropertyDefinition['type']> = {
    string: 'string',
    number: 'number',
    date: 'date',
    datetime: 'datetime',
    enumeration: 'enumeration',
    bool: 'boolean',
  };

  return {
    name: prop.name,
    label: prop.label,
    type: typeMap[prop.type] || 'string',
    description: prop.description || null,
    fieldType: prop.fieldType || null,
    referencedObjectType: prop.referencedObjectType || null,
    options: prop.options?.map((opt) => ({
      value: opt.value,
      label: opt.label,
    })),
    is_custom: !prop.hubspotDefined,
  };
}

/**
 * Transform multiple properties
 */
export function transformProperties(properties: HubSpotProperty[]): PropertyDefinition[] {
  return properties.map(transformProperty);
}

interface HubSpotActivityTypeOption {
  value: string;
  label: string;
}

/**
 * Transform HubSpot activity type options to canonical format
 */
export function transformActivityTypes(
  options: HubSpotActivityTypeOption[],
  category: ActivityCategory
): ActivityTypeDefinition[] {
  return options.map((opt) => ({
    value: opt.value,
    label: opt.label,
    category,
    is_human: true, // Default, can be overridden based on specific values
  }));
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Extract custom properties (those not in the standard list)
 */
function extractCustomProperties(
  props: Record<string, string | null>,
  standardFields: string[]
): Record<string, unknown> {
  const custom: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(props)) {
    if (!standardFields.includes(key) && value !== null) {
      custom[key] = value;
    }
  }

  return Object.keys(custom).length > 0 ? custom : {};
}
