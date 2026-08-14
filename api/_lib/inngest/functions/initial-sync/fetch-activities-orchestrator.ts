/**
 * Activities Fetch Orchestrator
 * Coordinates fetching of different engagement types
 *
 * OPTIMIZED: Runs activity type fetchers in parallel groups to reduce total time.
 * - Group 1: emails + calls (parallel)
 * - Group 2: meetings + notes (parallel)
 * - Group 3: tasks + communications (parallel)
 *
 * Each group runs sequentially after the previous to manage HubSpot rate limits,
 * but within each group, the two types run in parallel.
 *
 * Performance improvement: ~50% faster (from ~15 min to ~7.5 min for large workspaces)
 */

import { referenceFunction } from 'inngest';
import { inngest } from '../../../inngest.js';
import { assertInitialSyncWorkerInvocationAuthorized, logPrefix } from './utils.js';

// Type for activity fetch results
interface ActivityFetchResult {
  success: boolean;
  workspaceId: string;
  jobId: string;
  count: number;
}

// Function references for step.invoke
const fetchEmailsRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-emails',
});
const fetchCallsRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-calls',
});
const fetchMeetingsRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-meetings',
});
const fetchNotesRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-notes',
});
const fetchTasksRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-tasks',
});
const fetchCommunicationsRef = referenceFunction({
  functionId: 'crm-hubspot-initial-sync-fetch-activities-communications',
});

export const fetchActivitiesOrchestrator = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-orchestrator',
    retries: 2,
    concurrency: {
      limit: 3,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;
    const log = (msg: string) =>
      console.log(`${logPrefix('activities-orchestrator', workspaceId)} ${msg}`);

    log(`Starting activities orchestrator for job: ${jobId} (parallel mode)`);

    await step.run('validate-sync-job', async () => {
      await assertInitialSyncWorkerInvocationAuthorized(workspaceId, jobId, invocationToken);
      return { valid: true };
    });

    // ========================================================================
    // GROUP 1: Emails + Calls (parallel)
    // ========================================================================
    log('Group 1: Fetching emails and calls in parallel...');

    const [emailsResult, callsResult] = await Promise.all([
      step.invoke('invoke-fetch-emails', {
        function: fetchEmailsRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,

      step.invoke('invoke-fetch-calls', {
        function: fetchCallsRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,
    ]);

    log(`Group 1 complete: Emails=${emailsResult?.count || 0}, Calls=${callsResult?.count || 0}`);

    // ========================================================================
    // GROUP 2: Meetings + Notes (parallel)
    // ========================================================================
    log('Group 2: Fetching meetings and notes in parallel...');

    const [meetingsResult, notesResult] = await Promise.all([
      step.invoke('invoke-fetch-meetings', {
        function: fetchMeetingsRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,

      step.invoke('invoke-fetch-notes', {
        function: fetchNotesRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,
    ]);

    log(
      `Group 2 complete: Meetings=${meetingsResult?.count || 0}, Notes=${notesResult?.count || 0}`
    );

    // ========================================================================
    // GROUP 3: Tasks + Communications (parallel)
    // ========================================================================
    log('Group 3: Fetching tasks and communications in parallel...');

    const [tasksResult, communicationsResult] = await Promise.all([
      step.invoke('invoke-fetch-tasks', {
        function: fetchTasksRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,

      step.invoke('invoke-fetch-communications', {
        function: fetchCommunicationsRef,
        data: { workspaceId, jobId, invocationToken },
      }) as Promise<ActivityFetchResult | null>,
    ]);

    log(
      `Group 3 complete: Tasks=${tasksResult?.count || 0}, Communications=${communicationsResult?.count || 0}`
    );

    // ========================================================================
    // Summary
    // ========================================================================
    const totalActivities =
      (emailsResult?.count || 0) +
      (callsResult?.count || 0) +
      (meetingsResult?.count || 0) +
      (notesResult?.count || 0) +
      (tasksResult?.count || 0) +
      (communicationsResult?.count || 0);

    log(`All activity fetchers completed. Total activities: ${totalActivities}`);
    log(`  - Emails: ${emailsResult?.count || 0}`);
    log(`  - Calls: ${callsResult?.count || 0}`);
    log(`  - Meetings: ${meetingsResult?.count || 0}`);
    log(`  - Notes: ${notesResult?.count || 0}`);
    log(`  - Tasks: ${tasksResult?.count || 0}`);
    log(`  - Communications: ${communicationsResult?.count || 0}`);

    return {
      success: true,
      workspaceId,
      jobId,
      totalActivities,
      breakdown: {
        emails: emailsResult?.count || 0,
        calls: callsResult?.count || 0,
        meetings: meetingsResult?.count || 0,
        notes: notesResult?.count || 0,
        tasks: tasksResult?.count || 0,
        communications: communicationsResult?.count || 0,
      },
    };
  }
);
