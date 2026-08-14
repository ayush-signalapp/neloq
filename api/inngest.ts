import { serve } from 'inngest/next';
import { inngest } from './_lib/inngest.js';
import { fetchMetadata } from './_lib/inngest/functions/fetch-metadata.js';
import { calculateCounts } from './_lib/inngest/functions/calculate-counts.js';
import { saveAgentRules } from './_lib/inngest/functions/save-agent-rules.js';
import {
  crmFetchMetadataDispatch,
  crmCalculateCountsDispatch,
  crmSaveAgentRulesDispatch,
  crmInitialSyncStartDispatch,
  crmNightlySyncStartDispatch,
  crmCohortGenerateSnapshotDispatch,
  crmCohortMonthlyRefreshDispatch,
  crmOutcomeDataRefreshDispatch,
} from './_lib/inngest/functions/crm-dispatch.js';

// Initial sync functions
import {
  initialSyncOrchestrator,
  fetchLeads,
  fetchDeals,
  fetchDealContacts,
  fetchActivitiesOrchestrator,
  fetchActivitiesEmails,
  fetchActivitiesCalls,
  fetchActivitiesMeetings,
  fetchActivitiesNotes,
  fetchActivitiesTasks,
  fetchActivitiesCommunications,
  fetchPropertyChanges,
} from './_lib/inngest/functions/initial-sync/index.js';

// Nightly HubSpot sync functions
import {
  nightlyCRMSyncOrchestrator,
  nightlyHubspotSync,
} from './_lib/inngest/functions/nightly-sync/index.js';

// Outcome tracking functions
import {
  outcomeDataRefresh,
  outcomeTracker,
  monthlySnapshotFinalize,
} from './_lib/inngest/functions/outcome-tracking/index.js';

// Agent functions
import {
  // Iris Agent (Lead Monitor) - 3-phase fan-out architecture
  irisInitialSync,
  irisInitialSyncFinalize,
  irisInitialSyncPostProcess,
  irisAnalyzeLead,
  irisDailySync,
  // Atlas Agent (Deal Guardian) - 3-phase fan-out architecture
  atlasInitialSync,
  atlasInitialSyncFinalize,
  atlasInitialSyncPostProcess,
  atlasAnalyzeDeal,
  atlasDailySync,
  atlasInitialSyncTrigger, // Triggered by iris/initial-sync-complete
  atlasDailySyncTrigger, // Triggered by iris/daily-sync-complete
  // Resurrection Agents (Phoenix/Ember)
  resurrectionOrchestrator,
  phoenixChunkProcessor,
  emberChunkProcessor,
  resurrectionRunNotifier,
  // Onboarding completion notifier
  onboardingCompleteNotifier,
  // Post-onboarding agent re-sync notifier
  agentResyncNotifier,
} from './_lib/inngest/functions/agents/index.js';

// Daily briefing email
import { sendDailyBriefing } from './_lib/inngest/functions/daily-briefing/send-daily-briefing.js';

// Cohort Snapshot functions
import { generateCohortSnapshot } from './_lib/inngest/functions/cohort-snapshot/index.js';

// Inngest v3 serve handler for Vercel (uses Next.js compatibility)
export default serve({
  client: inngest,
  functions: [
    // Onboarding functions
    fetchMetadata,
    calculateCounts,
    saveAgentRules,
    crmFetchMetadataDispatch,
    crmCalculateCountsDispatch,
    crmSaveAgentRulesDispatch,
    crmInitialSyncStartDispatch,
    crmNightlySyncStartDispatch,
    crmCohortGenerateSnapshotDispatch,
    crmCohortMonthlyRefreshDispatch,
    crmOutcomeDataRefreshDispatch,

    // Initial sync functions
    initialSyncOrchestrator,
    fetchLeads,
    fetchDeals,
    fetchDealContacts,
    fetchActivitiesOrchestrator,
    fetchActivitiesEmails,
    fetchActivitiesCalls,
    fetchActivitiesMeetings,
    fetchActivitiesNotes,
    fetchActivitiesTasks,
    fetchActivitiesCommunications,
    fetchPropertyChanges,

    // Nightly HubSpot sync functions
    nightlyCRMSyncOrchestrator,
    nightlyHubspotSync,

    // Iris Agent (Lead Monitor) functions - 3-phase fan-out architecture
    irisInitialSync, // Phase 1: Orchestrator → fan-out → poll → complete
    irisInitialSyncFinalize, // Phase 2: Atlas check + outcome tracker
    irisInitialSyncPostProcess, // Phase 3: Cohort + notify + insight
    irisAnalyzeLead, // Worker: processes individual leads in parallel
    irisDailySync,

    // Atlas Agent (Deal Guardian) functions - 3-phase fan-out architecture
    atlasInitialSync, // Phase 1: Orchestrator → fan-out → poll → complete
    atlasInitialSyncFinalize, // Phase 2: Outcome tracker
    atlasInitialSyncPostProcess, // Phase 3: Cohort + notify + insight
    atlasAnalyzeDeal, // Worker: processes individual deals in parallel
    atlasDailySync,
    atlasInitialSyncTrigger, // Triggered by iris/initial-sync-complete
    atlasDailySyncTrigger, // Triggered by iris/daily-sync-complete

    // Resurrection Agents (Phoenix/Ember) functions
    resurrectionOrchestrator,
    phoenixChunkProcessor,
    emberChunkProcessor,
    resurrectionRunNotifier,

    // Onboarding completion notifier
    onboardingCompleteNotifier,

    // Post-onboarding agent re-sync notifier
    agentResyncNotifier,

    // Daily briefing email
    sendDailyBriefing,

    // Outcome tracking functions
    outcomeDataRefresh, // Refreshes stale HubSpot data before outcome detection
    outcomeTracker,
    monthlySnapshotFinalize,

    // Cohort Snapshot functions
    generateCohortSnapshot,
  ],
});
