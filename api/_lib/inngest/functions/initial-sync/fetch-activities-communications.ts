/**
 * Fetch Communication Activities from HubSpot
 *
 * Handles custom communications logged in HubSpot:
 * - LinkedIn messages (LINKEDIN_MESSAGE)
 * - WhatsApp messages (WHATS_APP)
 * - SMS messages (SMS)
 *
 * Uses the HubSpot Communications object type: /crm/v3/objects/communications
 */

import { inngest } from '../../../inngest.js';
import { sendErrorAlert } from '../../../utils/email.js';
import { fetchActivitiesForType } from './fetch-activities-base.js';

export const fetchActivitiesCommunications = inngest.createFunction(
  {
    id: 'crm-hubspot-initial-sync-fetch-activities-communications',
    retries: 3,
    concurrency: {
      limit: 5,
      key: 'event.data.workspaceId',
    },
  },
  { event: 'crm/hubspot/initial-sync/fetch-activities-communications' },
  async ({ event, step }) => {
    const { workspaceId, jobId, invocationToken } = event.data;

    try {
      const result = await fetchActivitiesForType({
        workspaceId,
        jobId,
        invocationToken,
        engagementType: 'communications',
        step,
      });

      // Emit completion event
      await step.sendEvent('communications-complete', {
        name: 'crm/hubspot/initial-sync/fetch-activities-communications-complete',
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
        step: 'fetch-activities-communications',
      });
      throw error;
    }
  }
);
