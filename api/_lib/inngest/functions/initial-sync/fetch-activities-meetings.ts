/**
 * Fetch Meeting Activities from HubSpot
 */

import { inngest } from '../../../inngest.js';
import { sendErrorAlert } from '../../../utils/email.js';
import { fetchActivitiesForType } from './fetch-activities-base.js';

export const fetchActivitiesMeetings = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-meetings',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities-meetings' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;

    try {
      const result = await fetchActivitiesForType({
        workspaceId,
        jobId,
        invocationToken,
        engagementType: 'meetings',
        step,
      });

      // Emit completion event
      await step.sendEvent('meetings-complete', {
        name: 'crm/hubspot/initial-sync/fetch-activities-meetings-complete',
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
      await sendErrorAlert(error as Error, {
        workspaceId,
        jobId,
        step: 'fetch-activities-meetings',
      });
      throw error;
    }
  }
);
