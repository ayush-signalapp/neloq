/**
 * Types for HubSpot Initial Data Sync
 */

// ============================================================================
// Event Types
// ============================================================================

export interface InitialSyncStartEvent {
  name: 'crm/hubspot/initial-sync-start';
  data: {
    workspaceId: string;
  };
}

export interface FetchLeadsEvent {
  name: 'crm/hubspot/initial-sync/fetch-leads';
  data: {
    workspaceId: string;
    jobId: string;
    invocationToken: string;
  };
}

export interface FetchDealsEvent {
  name: 'crm/hubspot/initial-sync/fetch-deals';
  data: {
    workspaceId: string;
    jobId: string;
    invocationToken: string;
  };
}

export interface FetchDealContactsEvent {
  name: 'crm/hubspot/initial-sync/fetch-deal-contacts';
  data: {
    workspaceId: string;
    jobId: string;
    dealIds: string[];
    invocationToken: string;
  };
}

export interface FetchActivitiesEvent {
  name: 'crm/hubspot/initial-sync/fetch-activities';
  data: {
    workspaceId: string;
    jobId: string;
    invocationToken: string;
  };
}

export interface FetchPropertyChangesEvent {
  name: 'crm/hubspot/initial-sync/fetch-property-changes';
  data: {
    workspaceId: string;
    jobId: string;
    invocationToken: string;
  };
}

export interface FetchActivitiesTypeEvent {
  name: `crm/hubspot/initial-sync/fetch-activities-${'emails' | 'calls' | 'meetings' | 'notes' | 'tasks'}`;
  data: {
    workspaceId: string;
    jobId: string;
    invocationToken: string;
  };
}

// Completion events
export interface FetchLeadsCompleteEvent {
  name: 'crm/hubspot/initial-sync/fetch-leads-complete';
  data: {
    workspaceId: string;
    jobId: string;
    leadCount: number;
    leadIds: string[];
  };
}

export interface FetchDealsCompleteEvent {
  name: 'crm/hubspot/initial-sync/fetch-deals-complete';
  data: {
    workspaceId: string;
    jobId: string;
    dealCount: number;
    dealIds: string[];
  };
}

export interface FetchDealContactsCompleteEvent {
  name: 'crm/hubspot/initial-sync/fetch-deal-contacts-complete';
  data: {
    workspaceId: string;
    jobId: string;
    contactCount: number;
  };
}

export interface FetchActivitiesCompleteEvent {
  name: 'crm/hubspot/initial-sync/fetch-activities-complete';
  data: {
    workspaceId: string;
    jobId: string;
    totalActivities: number;
  };
}

export interface FetchPropertyChangesCompleteEvent {
  name: 'crm/hubspot/initial-sync/fetch-property-changes-complete';
  data: {
    workspaceId: string;
    jobId: string;
    leadPropertyChanges: number;
    dealPropertyChanges: number;
  };
}

// =============================================================================
// Iris Agent Events
// =============================================================================

export interface IrisInitialSyncEvent {
  name: 'iris/initial-sync';
  data: {
    workspaceId: string;
    agentConfigurationId: string;
  };
}

export interface IrisDailyAnalysisEvent {
  name: 'iris/daily-analysis';
  data: {
    workspaceId: string;
    agentConfigurationId: string;
  };
}

export interface FetchActivitiesTypeCompleteEvent {
  name: `crm/hubspot/initial-sync/fetch-activities-${'emails' | 'calls' | 'meetings' | 'notes' | 'tasks'}-complete`;
  data: {
    workspaceId: string;
    jobId: string;
    count: number;
  };
}

// ============================================================================
// Checkpoint Types
// ============================================================================

export type SyncPhase =
  | 'leads'
  | 'deals'
  | 'deal_contacts'
  | 'activities_emails'
  | 'activities_calls'
  | 'activities_meetings'
  | 'activities_notes'
  | 'activities_tasks';

export type SyncStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export interface SyncCheckpoint {
  id?: string;
  workspace_id: string;
  job_type: 'initial_sync';
  job_id: string;
  phase: SyncPhase;
  status: SyncStatus;
  progress: SyncProgress;
  started_at?: string;
  completed_at?: string;
  error_message?: string;
  created_at?: string;
}

export interface SyncProgress {
  // For leads/deals pagination
  cursor?: string;
  fetched_count?: number;
  total_estimated?: number;

  // For deal_contacts
  deal_index?: number;
  deals_processed?: number;
  total_deals?: number;

  // For activities
  record_index?: number;
  records_processed?: number;
  total_records?: number;
  current_record_type?: 'contacts' | 'deals';
}

// ============================================================================
// HubSpot Data Types
// ============================================================================

export interface HubSpotContact {
  id: string;
  properties: {
    firstname?: string;
    lastname?: string;
    email?: string;
    phone?: string;
    company?: string;
    numemployees?: string;
    hubspot_owner_id?: string;
    hs_lead_status?: string;
    lifecyclestage?: string;
    createdate?: string;
    lastmodifieddate?: string;
    hs_analytics_source?: string;
    hs_object_source_label?: string;
    [key: string]: string | undefined; // Support dynamic property access via resolveField
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface HubSpotDeal {
  id: string;
  properties: {
    dealname?: string;
    amount?: string;
    pipeline?: string;
    dealstage?: string;
    hubspot_owner_id?: string;
    closedate?: string;
    createdate?: string;
    hs_lastmodifieddate?: string;
    notes_last_updated?: string;
  };
  createdAt?: string;
  updatedAt?: string;
}

export interface HubSpotAssociation {
  id: string;
  type: string;
}

export interface HubSpotEngagement {
  id: string;
  properties: Record<string, string | undefined>;
  createdAt?: string;
  updatedAt?: string;
}

// ============================================================================
// Database Record Types
// ============================================================================

export interface LeadInsert {
  workspace_id: string;
  crm_id: string;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  company_name?: string | null;
  employee_count?: string | null;
  owner_id?: string | null;
  status?: string | null;
  lifecyclestage?: string | null;
  source?: string | null;
  created_at?: string | null;
  last_modified_at?: string | null;
  is_active_lead?: boolean;
  is_deal_associated?: boolean;
  crm_record_url?: string | null;
  custom_properties?: Record<string, string | null>;
}

export interface DealInsert {
  workspace_id: string;
  crm_id: string;
  deal_name?: string | null;
  amount?: number | null;
  pipeline?: string | null;
  stage?: string | null;
  owner_id?: string | null;
  close_date?: string | null;
  created_at?: string | null;
  last_modified_at?: string | null;
  associated_contact_ids?: string[];
  is_active_sync?: boolean;
  crm_record_url?: string | null;
  custom_properties?: Record<string, string | null>;
}

export interface ActivityInsert {
  workspace_id: string;
  lead_id?: string | null;
  deal_id?: string | null;
  activity_category: string;
  activity_schema_key?: string | null;
  activity_type_id?: string | null;
  activity_timestamp: string;
  activity_direction?: string | null;
  activity_notes?: string | null;
  is_human?: boolean | null;
  integration_name?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any> | null;
}

// ============================================================================
// Engagement Type Constants
// ============================================================================

// Standard HubSpot engagement types + communications for LinkedIn/WhatsApp/SMS
export const ENGAGEMENT_TYPES = [
  'emails',
  'calls',
  'meetings',
  'notes',
  'tasks',
  'communications',
] as const;
export type EngagementType = (typeof ENGAGEMENT_TYPES)[number];

// HubSpot properties to fetch for each object type
// System properties always fetched regardless of workspace field mappings.
// These are structural (accessed by hardcoded name in transforms).
// Configurable properties (value, owner, close_date, source) come from DB mappings.
export const SYSTEM_DEAL_PROPERTIES = [
  'hs_object_id',
  'dealname',
  'pipeline',
  'dealstage',
  'createdate',
  'hs_lastmodifieddate',
  'notes_last_updated',
  'hs_is_closed',
];

export const SYSTEM_CONTACT_PROPERTIES = [
  'hs_object_id',
  'firstname',
  'lastname',
  'email',
  'phone',
  'company',
  'numemployees',
  'createdate',
  'lastmodifieddate',
  'lifecyclestage',
  'hs_lead_status',
];

export const EMAIL_PROPERTIES = [
  'hs_email_subject',
  'hs_email_direction',
  'hs_timestamp',
  'hs_email_from_email',
  'hs_email_to_email',
  'hs_email_text',
];

export const CALL_PROPERTIES = [
  'hs_call_title',
  'hs_call_duration',
  'hs_call_direction',
  'hs_timestamp',
  'hs_call_body',
];

export const MEETING_PROPERTIES = [
  'hs_meeting_title',
  'hs_meeting_start_time',
  'hs_meeting_end_time',
  'hs_meeting_location',
  'hs_meeting_body',
];

export const NOTE_PROPERTIES = ['hs_note_body', 'hs_timestamp'];

export const TASK_PROPERTIES = [
  'hs_task_subject',
  'hs_task_status',
  'hs_timestamp',
  'hs_task_priority',
  'hs_task_body',
];

// Communications properties for LinkedIn, WhatsApp, SMS
export const COMMUNICATION_PROPERTIES = [
  'hs_communication_channel_type', // WHATS_APP, LINKEDIN_MESSAGE, SMS
  'hs_communication_body',
  'hs_timestamp',
  'hs_communication_logged_from',
  'hubspot_owner_id',
];

export const ENGAGEMENT_PROPERTIES: Record<EngagementType, string[]> = {
  emails: EMAIL_PROPERTIES,
  calls: CALL_PROPERTIES,
  meetings: MEETING_PROPERTIES,
  notes: NOTE_PROPERTIES,
  tasks: TASK_PROPERTIES,
  communications: COMMUNICATION_PROPERTIES,
};
