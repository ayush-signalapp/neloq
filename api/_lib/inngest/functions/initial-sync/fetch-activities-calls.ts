/**
 * Fetch Call Activities from HubSpot
 */

import { inngest } from '../../../inngest.js';
import { sendErrorAlert } from '../../../utils/email.js';
import { fetchActivitiesForType } from './fetch-activities-base.js';

export const fetchActivitiesCalls = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-calls',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities-calls' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;

    try {
      const result = await fetchActivitiesForType({
        workspaceId,
        jobId,
        invocationToken,
        engagementType: 'calls',
        step,
      });

      // Emit completion event
      await step.sendEvent('calls-complete', {
        name: 'crm/hubspot/initial-sync/fetch-activities-calls-complete',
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
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-activities-calls' });
      throw error;
    }
  }
);
