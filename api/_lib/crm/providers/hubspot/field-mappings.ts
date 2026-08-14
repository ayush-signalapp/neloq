/**
 * HubSpot Field Mappings
 *
 * Maps between canonical field names and HubSpot-specific field names.
 * This enables the abstraction layer to work with consistent field names
 * while translating to HubSpot's specific naming conventions.
 */

// ============================================================================
// Canonical to HubSpot Field Mapping
// ============================================================================

/**
 * Deal field mappings: canonical -> HubSpot
 */
export const DEAL_FIELD_MAP: Record<string, string> = {
  // Core fields
  name: 'dealname',
  amount: 'amount',
  pipeline: 'pipeline',
  stage: 'dealstage',
  owner_id: 'hubspot_owner_id',
  team_id: 'hubspot_team_id',
  close_date: 'closedate',
  created_at: 'createdate',
  updated_at: 'hs_lastmodifieddate',

  // Status fields
  is_closed: 'hs_is_closed',

  // System fields
  id: 'hs_object_id',
};

/**
 * Contact/Lead field mappings: canonical -> HubSpot
 */
export const CONTACT_FIELD_MAP: Record<string, string> = {
  // Core fields
  first_name: 'firstname',
  last_name: 'lastname',
  email: 'email',
  phone: 'phone',
  company_name: 'company',
  employee_count: 'numemployees',
  owner_id: 'hubspot_owner_id',
  team_id: 'hubspot_team_id',

  // Status fields
  status: 'hs_lead_status',
  lifecycle_stage: 'lifecyclestage',
  source: 'hs_object_source_label',

  // Dates
  created_at: 'createdate',
  updated_at: 'lastmodifieddate',

  // System fields
  id: 'hs_object_id',
};

/**
 * Activity field mappings by activity type
 */
export const ACTIVITY_FIELD_MAP: Record<string, Record<string, string>> = {
  emails: {
    direction: 'hs_email_direction',
    subject: 'hs_email_subject',
    from: 'hs_email_from_email',
    to: 'hs_email_to_email',
    body: 'hs_email_text',
    timestamp: 'hs_timestamp',
  },
  calls: {
    direction: 'hs_call_direction',
    subject: 'hs_call_title',
    body: 'hs_call_body',
    duration_ms: 'hs_call_duration',
    timestamp: 'hs_timestamp',
  },
  meetings: {
    subject: 'hs_meeting_title',
    body: 'hs_meeting_body',
    location: 'hs_meeting_location',
    start_time: 'hs_meeting_start_time',
    end_time: 'hs_meeting_end_time',
    timestamp: 'hs_meeting_start_time',
  },
  notes: {
    body: 'hs_note_body',
    timestamp: 'hs_timestamp',
  },
  tasks: {
    subject: 'hs_task_subject',
    body: 'hs_task_body',
    status: 'hs_task_status',
    priority: 'hs_task_priority',
    timestamp: 'hs_timestamp',
  },
};

// ============================================================================
// Reverse Mappings (HubSpot -> Canonical)
// ============================================================================

function invertMap(map: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(map).map(([key, value]) => [value, key]));
}

export const HUBSPOT_TO_DEAL_FIELD = invertMap(DEAL_FIELD_MAP);
export const HUBSPOT_TO_CONTACT_FIELD = invertMap(CONTACT_FIELD_MAP);

// ============================================================================
// Default Properties to Fetch
// ============================================================================

/**
 * Default deal properties to fetch from HubSpot
 */
export const DEFAULT_DEAL_PROPERTIES = [
  'dealname',
  'amount',
  'pipeline',
  'dealstage',
  'hubspot_owner_id',
  'closedate',
  'createdate',
  'hs_lastmodifieddate',
  'hs_is_closed',
];

/**
 * Default contact properties to fetch from HubSpot
 */
export const DEFAULT_CONTACT_PROPERTIES = [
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
];

/**
 * Activity properties by type
 */
export const ACTIVITY_PROPERTIES: Record<string, string[]> = {
  emails: [
    'hs_email_direction',
    'hs_email_subject',
    'hs_email_from_email',
    'hs_email_to_email',
    'hs_email_text',
    'hs_timestamp',
  ],
  calls: ['hs_call_direction', 'hs_call_title', 'hs_call_body', 'hs_call_duration', 'hs_timestamp'],
  meetings: [
    'hs_meeting_title',
    'hs_meeting_body',
    'hs_meeting_location',
    'hs_meeting_start_time',
    'hs_meeting_end_time',
  ],
  notes: ['hs_note_body', 'hs_timestamp'],
  tasks: ['hs_task_subject', 'hs_task_body', 'hs_task_status', 'hs_task_priority', 'hs_timestamp'],
};

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Translate a canonical field name to HubSpot field name
 */
export function toHubSpotField(
  canonicalField: string,
  entityType: 'deal' | 'contact' | 'activity',
  activityType?: string
): string {
  if (entityType === 'deal') {
    return DEAL_FIELD_MAP[canonicalField] || canonicalField;
  }
  if (entityType === 'contact') {
    return CONTACT_FIELD_MAP[canonicalField] || canonicalField;
  }
  if (entityType === 'activity' && activityType) {
    const activityMap = ACTIVITY_FIELD_MAP[activityType];
    return activityMap?.[canonicalField] || canonicalField;
  }
  return canonicalField;
}

/**
 * Translate a HubSpot field name to canonical
 */
export function toCanonicalField(hubspotField: string, entityType: 'deal' | 'contact'): string {
  if (entityType === 'deal') {
    return HUBSPOT_TO_DEAL_FIELD[hubspotField] || hubspotField;
  }
  if (entityType === 'contact') {
    return HUBSPOT_TO_CONTACT_FIELD[hubspotField] || hubspotField;
  }
  return hubspotField;
}

/**
 * Translate an array of canonical field names to HubSpot field names
 */
export function toHubSpotFields(
  canonicalFields: string[],
  entityType: 'deal' | 'contact'
): string[] {
  return canonicalFields.map((field) => toHubSpotField(field, entityType));
}
