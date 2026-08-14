/**
 * Fetch Task Activities from HubSpot
 */

import { inngest } from '../../../inngest.js';
import { sendErrorAlert } from '../../../utils/email.js';
import { fetchActivitiesForType } from './fetch-activities-base.js';

export const fetchActivitiesTasks = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-tasks',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities-tasks' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;

    try {
      const result = await fetchActivitiesForType({
        workspaceId,
        jobId,
        invocationToken,
        engagementType: 'tasks',
        step,
      });

      // Emit completion event
      await step.sendEvent('tasks-complete', {
        name: 'crm/hubspot/initial-sync/fetch-activities-tasks-complete',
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
      await sendErrorAlert(error as Error, { workspaceId, jobId, step: 'fetch-activities-tasks' });
      throw error;
    }
  }
);
