/* eslint-disable no-console */
/**
 * Resurrection Run Notifier
 *
 * Listens for resurrection/run-completed and resurrection/run-failed events.
 * Sends email notifications to the user who triggered the run.
 * On failure, also sends an internal alert to the Neloq team.
 */

import { inngest } from '../../../inngest.js';
import { createWorkspaceScopedClient } from '../../../supabase/client.js';
import { sendEmail } from '../../../email/resend.js';
import { getAppBaseUrl } from '../../../shared/app-url.js';
import {
  generateRunCompletedEmailHtml,
  generateRunCompletedSubject,
  generateRunFailedEmailHtml,
  generateRunFailedSubject,
  generateTeamAlertEmailHtml,
  generateTeamAlertSubject,
} from '../../../email/templates/resurrection-run.js';

// =============================================================================
// CONSTANTS
// =============================================================================

const EMAIL_FROM = 'Neloq <pulse@neloq.com>';
const APP_URL = getAppBaseUrl();
const isProduction = process.env.NODE_ENV === 'production';
const ISSUES_EMAIL =
  process.env.NELOQ_ISSUES_EMAIL ||
  (isProduction ? 'production-issues@neloq.com' : 'staging-issues@neloq.com');

// =============================================================================
// EVENT DATA TYPES
// =============================================================================

interface ResurrectionRunCompletedEventData {
  workspaceId: string;
  agentRunId: string;
  resurrectionCohortId: string;
  cohortName: string;
  agentType: 'deal_resurrection' | 'lead_resurrection';
  triggeredByUserId: string;
  findingsCreated: number;
}

interface ResurrectionRunFailedEventData {
  workspaceId: string;
  agentRunId: string | undefined;
  resurrectionCohortId: string | undefined;
  agentType: 'deal_resurrection' | 'lead_resurrection' | null;
}

type NotifierEventData = ResurrectionRunCompletedEventData | ResurrectionRunFailedEventData;

// =============================================================================
// HELPERS
// =============================================================================

/** @internal Exported for unit testing */
export function getAgentName(agentType: string | null): 'Phoenix' | 'Ember' {
  return agentType === 'deal_resurrection' ? 'Phoenix' : 'Ember';
}

/** @internal Exported for unit testing */
export function getAgentRouteId(agentType: string | null): string {
  return agentType === 'deal_resurrection' ? 'deal-resurrection' : 'lead-resurrection';
}

/** @internal Exported for unit testing */
export function buildUserEmailIdempotencyKey(agentRunId: string, isSuccess: boolean): string {
  return `resurrection-run-notifier:user:${isSuccess ? 'completed' : 'failed'}:${agentRunId}`;
}

/** @internal Exported for unit testing */
export function buildTeamAlertIdempotencyKey(agentRunId: string): string {
  return `resurrection-run-notifier:team-alert:failed:${agentRunId}`;
}

/** @internal Exported for unit testing */
export function buildReviewUrl(
  appUrl: string,
  agentRouteId: string,
  cohortId: string | null
): string {
  return `${appUrl}/findings/${agentRouteId}?cohort_id=${cohortId}&signal=opportunities`;
}

// =============================================================================
// NOTIFIER FUNCTION
// =============================================================================

export const resurrectionRunNotifier = inngest.createFunction(
  {
    id: 'resurrection-run-notifier',
    retries: 3,
  },
  [{ event: 'resurrection/run-completed' }, { event: 'resurrection/run-failed' }],
  async ({ event, step }) => {
    const isSuccess = event.name === 'resurrection/run-completed';
    const eventData = event.data as NotifierEventData;
    const { workspaceId, agentRunId } = eventData;

    if (!workspaceId || !agentRunId) {
      console.warn(
        '[resurrection-run-notifier] Missing workspaceId or agentRunId, skipping notification'
      );
      return { skipped: true, reason: 'missing-identifiers' };
    }

    // -------------------------------------------------------------------------
    // Step 1: Fetch run context (user, cohort, agent type)
    // -------------------------------------------------------------------------
    const context = await step.run('fetch-context', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      // Fetch agent run details
      const { data: run, error: runError } = await supabase
        .from('agent_runs')
        .select('triggered_by_user_id, cohort_name, findings_created, resurrection_cohort_id')
        .eq('id', agentRunId)
        .single();

      if (runError || !run) {
        throw new Error(
          `Failed to fetch agent run ${agentRunId}: ${runError?.message || 'not found'}`
        );
      }

      if (!run.triggered_by_user_id) {
        console.warn('[resurrection-run-notifier] No triggered_by_user_id on run, skipping');
        return null;
      }

      // Fetch agent type from cohort
      let agentType: string | null =
        (eventData as ResurrectionRunCompletedEventData).agentType || null;
      if (!agentType && run.resurrection_cohort_id) {
        const { data: cohort } = await supabase
          .from('resurrection_cohorts')
          .select('agent_type')
          .eq('id', run.resurrection_cohort_id)
          .single();
        agentType = cohort?.agent_type || null;
      }

      // Fetch user details
      const { data: user, error: userError } = await supabase
        .from('users')
        .select('email, full_name')
        .eq('id', run.triggered_by_user_id)
        .single();

      if (userError || !user) {
        throw new Error(
          `Failed to fetch user ${run.triggered_by_user_id}: ${userError?.message || 'not found'}`
        );
      }

      return {
        userEmail: user.email,
        userName: user.full_name || '',
        cohortName: run.cohort_name || 'Unknown Cohort',
        findingsCreated: run.findings_created || 0,
        resurrectionCohortId: run.resurrection_cohort_id,
        agentType,
      };
    });

    if (!context) {
      return { skipped: true, reason: 'no-triggered-user' };
    }

    const agentName = getAgentName(context.agentType);
    const agentRouteId = getAgentRouteId(context.agentType);

    // -------------------------------------------------------------------------
    // Step 2: Send user email
    // -------------------------------------------------------------------------
    await step.run('send-user-email', async () => {
      const supabase = await createWorkspaceScopedClient(workspaceId);

      if (isSuccess) {
        const { data: run, error: runError } = await supabase
          .from('agent_runs')
          .select('completed_notification_email_sent_at')
          .eq('id', agentRunId)
          .single();

        if (runError || !run) {
          throw new Error(
            `Failed to load notification dedup state for run ${agentRunId}: ${runError?.message || 'not found'}`
          );
        }

        if (run.completed_notification_email_sent_at) {
          console.log(
            `[resurrection-run-notifier] Skipping completed user email for run ${agentRunId} (already sent)`
          );
          return;
        }

        const reviewUrl = `${APP_URL}/findings/${agentRouteId}?cohort_id=${context.resurrectionCohortId}`;

        const result = await sendEmail({
          from: EMAIL_FROM,
          to: context.userEmail,
          idempotencyKey: buildUserEmailIdempotencyKey(agentRunId, true),
          subject: generateRunCompletedSubject(agentName),
          html: generateRunCompletedEmailHtml({
            recipientName: context.userName,
            agentName,
            cohortName: context.cohortName,
            opportunitiesFound: context.findingsCreated,
            reviewUrl,
          }),
        });

        if (!result.success) {
          throw new Error(`Failed to send success email: ${result.error}`);
        }

        const { error: updateError } = await supabase
          .from('agent_runs')
          .update({ completed_notification_email_sent_at: new Date().toISOString() })
          .eq('id', agentRunId);

        if (updateError) {
          throw new Error(
            `Failed to mark completed user email sent for run ${agentRunId}: ${updateError.message}`
          );
        }

        console.log(
          `[resurrection-run-notifier] Sent success email to ${context.userEmail} for run ${agentRunId}`
        );
      } else {
        const { data: run, error: runError } = await supabase
          .from('agent_runs')
          .select('failed_notification_email_sent_at')
          .eq('id', agentRunId)
          .single();

        if (runError || !run) {
          throw new Error(
            `Failed to load notification dedup state for run ${agentRunId}: ${runError?.message || 'not found'}`
          );
        }

        if (run.failed_notification_email_sent_at) {
          console.log(
            `[resurrection-run-notifier] Skipping failed user email for run ${agentRunId} (already sent)`
          );
          return;
        }

        const result = await sendEmail({
          from: EMAIL_FROM,
          to: context.userEmail,
          idempotencyKey: buildUserEmailIdempotencyKey(agentRunId, false),
          subject: generateRunFailedSubject(agentName),
          html: generateRunFailedEmailHtml({
            recipientName: context.userName,
            agentName,
            cohortName: context.cohortName,
          }),
        });

        if (!result.success) {
          throw new Error(`Failed to send failure email: ${result.error}`);
        }

        const { error: updateError } = await supabase
          .from('agent_runs')
          .update({ failed_notification_email_sent_at: new Date().toISOString() })
          .eq('id', agentRunId);

        if (updateError) {
          throw new Error(
            `Failed to mark failed user email sent for run ${agentRunId}: ${updateError.message}`
          );
        }

        console.log(
          `[resurrection-run-notifier] Sent failure email to ${context.userEmail} for run ${agentRunId}`
        );
      }
    });

    // -------------------------------------------------------------------------
    // Step 3: Send team alert (failure only)
    // -------------------------------------------------------------------------
    if (!isSuccess) {
      await step.run('send-team-alert', async () => {
        const supabase = await createWorkspaceScopedClient(workspaceId);

        const { data: run, error: runError } = await supabase
          .from('agent_runs')
          .select('failed_notification_team_alert_sent_at')
          .eq('id', agentRunId)
          .single();

        if (!runError && run?.failed_notification_team_alert_sent_at) {
          console.log(
            `[resurrection-run-notifier] Skipping failed team alert for run ${agentRunId} (already sent)`
          );
          return;
        }

        if (runError || !run) {
          console.warn(
            `[resurrection-run-notifier] Proceeding without team alert dedup state for run ${agentRunId}: ${runError?.message || 'not found'}`
          );
        }

        const result = await sendEmail({
          from: EMAIL_FROM,
          to: ISSUES_EMAIL,
          idempotencyKey: buildTeamAlertIdempotencyKey(agentRunId),
          subject: generateTeamAlertSubject(agentName, context.cohortName),
          html: generateTeamAlertEmailHtml({
            agentName,
            cohortName: context.cohortName,
            workspaceId,
            agentRunId,
          }),
        });

        if (!result.success) {
          console.error(`[resurrection-run-notifier] Failed to send team alert: ${result.error}`);
          // Don't throw — user email was already sent, team alert is best-effort
        } else {
          const { error: updateError } = await supabase
            .from('agent_runs')
            .update({ failed_notification_team_alert_sent_at: new Date().toISOString() })
            .eq('id', agentRunId);

          if (updateError) {
            console.error(
              `[resurrection-run-notifier] Failed to mark team alert sent for run ${agentRunId}: ${updateError.message}`
            );
          }

          console.log(
            `[resurrection-run-notifier] Sent team alert to ${ISSUES_EMAIL} for run ${agentRunId}`
          );
        }
      });
    }

    return {
      success: true,
      type: isSuccess ? 'completed' : 'failed',
      agentRunId,
      emailSentTo: context.userEmail,
    };
  }
);
