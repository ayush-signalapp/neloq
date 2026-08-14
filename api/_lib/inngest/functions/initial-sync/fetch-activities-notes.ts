/**
 * Fetch Note Activities from HubSpot
 */

import { inngest } from '../../../inngest.js';
import { sendErrorAlert } from '../../../utils/email.js';
import { fetchActivitiesForType } from './fetch-activities-base.js';

export const fetchActivitiesNotes = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-notes',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities-notes' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;

    try {
      const result = await fetchActivitiesForType({
        workspaceId,
        jobId,
        invocationToken,
        engagementType: 'notes',
        step,
      });

      // Emit completion event
      await step.sendEvent('notes-complete', {
        name: 'crm/hubspot/initial-sync/fetch-activities-notes-complete',
        data: {
          workspaceId,
          jobId,
          count: result.count,
        },
      });

      return {
        success: true,
        workspaceId,
        jobId,
        count: result.count,
      };
    } catch (error) {
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-activities-notes' });
      throw error;
    }
  }
);
