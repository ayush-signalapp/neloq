/**
 * Daily Briefing Email — Inngest Cron Function
 *
 * Runs every hour. For each workspace where at least one user has their
 * briefing scheduled at the current local hour, queries yesterday's newly
 * flagged findings (stalled/at_risk) and sends a consolidated email.
 *
 * Sections:
 *   1. Atlas (Deal Guardian) — newly flagged deal findings
 *   2. Iris (Lead Monitor) — newly flagged lead findings
 *
 * Skips sending if there are zero stalled/at_risk findings across both sections.
 */

import { inngest } from '../../../inngest.js';
import { createServiceRoleClient, createWorkspaceScopedClient } from '../../../supabase/client.js';
import { fetchAllRows } from '../initial-sync/utils.js';
import { sendEmail } from '../../../email/resend.js';
import { getAppBaseUrl } from '../../../shared/app-url.js';
import { getLocalHourFromTimezone } from '../../../shared/timezone.js';
import {
  generateDailyBriefingEmailHtml,
  generateDailyBriefingSubject,
  type DailyBriefingSection,
  type DailyBriefingFinding,
} from '../../../email/templates/daily-briefing.js';
import { buildFeedbackUrl } from '../../../../findings/email-feedback.js';

// =============================================================================
// TYPES
// =============================================================================

interface EligibleUser {
  id: string;
  email: string;
  full_name: string | null;
  workspace_id: string;
  daily_briefing_time: string;
  daily_briefing_last_sent_at: string | null;
}

interface WorkspaceInfo {
  id: string;
  timezone: string;
  currency: string;
}

// =============================================================================
// MAIN FUNCTION
// =============================================================================

export const sendDailyBriefing = inngest.createFunction(
  {
    id: 'send-daily-briefing',
    concurrency: { limit: 5 },
    retries: 2,
    priority: { run: '600' },
  },
  { cron: '0 * * * *' }, // Every hour on the hour
  async ({ step }) => {
    const currentHourUTC = new Date().getUTCHours();
    console.info(`[Daily Briefing] Running at UTC hour ${currentHourUTC}`);

    // =========================================================================
    // Step 1: Find eligible users (matching briefing hour in their timezone)
    // =========================================================================
    const eligibleByWorkspace = await step.run('get-eligible-users', async () => {
      const supabase = createServiceRoleClient();

      // Get all workspaces with timezone set
      const { data: workspaces, error: wsError } = await supabase
        .from('workspaces')
        .select('id, timezone, currency')
        .not('timezone', 'is', null);

      if (wsError || !workspaces || workspaces.length === 0) {
        console.info('[Daily Briefing] No workspaces with timezone found');
        return {} as Record<string, { workspace: WorkspaceInfo; users: EligibleUser[] }>;
      }

      // Build a map of workspace timezone info
      const workspaceMap = new Map<string, WorkspaceInfo>();
      const workspaceIds: string[] = [];
      for (const w of workspaces) {
        if (!w.timezone) continue;
        workspaceMap.set(w.id, {
          id: w.id,
          timezone: w.timezone,
          currency: w.currency || 'INR',
        });
        workspaceIds.push(w.id);
      }

      // Get all users with daily briefing enabled
      const { data: users, error: usersError } = (await supabase
        .from('users')
        .select(
          'id, email, full_name, workspace_id, daily_briefing_time, daily_briefing_last_sent_at'
        )
        .eq('daily_briefing_enabled', true)
        .eq('status', 'active')
        .in('workspace_id', workspaceIds)) as { data: EligibleUser[] | null; error: unknown };

      if (usersError || !users || users.length === 0) {
        console.info('[Daily Briefing] No eligible users found');
        return {} as Record<string, { workspace: WorkspaceInfo; users: EligibleUser[] }>;
      }

      // Filter users whose local briefing hour matches now
      const twentyHoursAgo = Date.now() - 20 * 60 * 60 * 1000;
      const result: Record<string, { workspace: WorkspaceInfo; users: EligibleUser[] }> = {};

      for (const user of users) {
        if (!user.email) continue;

        const ws = workspaceMap.get(user.workspace_id);
        if (!ws) continue;

        // Check if local hour matches user's briefing hour
        const localHour = getLocalHourFromTimezone(currentHourUTC, ws.timezone);
        const userHour = parseInt(user.daily_briefing_time?.split(':')[0] || '9', 10);
        if (localHour !== userHour) continue;

        // Check dedup
        if (user.daily_briefing_last_sent_at) {
          const lastSent = new Date(user.daily_briefing_last_sent_at).getTime();
          if (lastSent > twentyHoursAgo) continue;
        }

        if (!result[user.workspace_id]) {
          result[user.workspace_id] = { workspace: ws, users: [] };
        }
        result[user.workspace_id].users.push(user);
      }

      const totalUsers = Object.values(result).reduce((sum, r) => sum + r.users.length, 0);
      console.info(
        `[Daily Briefing] Found ${totalUsers} eligible users across ${Object.keys(result).length} workspaces`
      );
      return result;
    });

    const workspaceIds = Object.keys(eligibleByWorkspace);
    if (workspaceIds.length === 0) {
      return { status: 'completed', message: 'No eligible users this hour', emailsSent: 0 };
    }

    // =========================================================================
    // Step 2: Process each workspace
    // =========================================================================
    let totalEmailsSent = 0;
    let totalEmailsFailed = 0;

    for (const workspaceId of workspaceIds) {
      const wsResult = await step.run(`process-workspace-${workspaceId}`, async () => {
        const { workspace, users } = eligibleByWorkspace[workspaceId];
        console.info(
          `[Daily Briefing] Processing workspace ${workspaceId} (${workspace.timezone}), ${users.length} users`
        );

        const supabase = await createWorkspaceScopedClient(workspaceId);

        // -----------------------------------------------------------------
        // A) Get active agent configurations
        // -----------------------------------------------------------------
        const { data: agentConfigs } = await supabase
          .from('agent_configurations')
          .select('id, agent_type, configuration')
          .eq('workspace_id', workspaceId)
          .in('agent_type', ['active_deal_guardian', 'active_lead_monitor']);

        const activeConfigs = (agentConfigs || []).filter(
          (c) => (c.configuration as Record<string, unknown> | null)?.is_active
        );

        const atlasConfigs = activeConfigs.filter((c) => c.agent_type === 'active_deal_guardian');
        const irisConfig = activeConfigs.find((c) => c.agent_type === 'active_lead_monitor');

        if (atlasConfigs.length === 0 && !irisConfig) {
          console.info(`[Daily Briefing] No active agents for workspace ${workspaceId}, skipping`);
          return { emailsSent: 0, emailsFailed: 0 };
        }

        const atlasConfigIds = atlasConfigs.map((c) => c.id);
        const irisConfigId = irisConfig?.id || null;

        // -----------------------------------------------------------------
        // B) Query findings flagged in last 24h
        // -----------------------------------------------------------------
        const appBaseUrl = getAppBaseUrl();
        const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

        // Atlas findings (deals)
        type BriefingFindingRow = {
          id: string;
          deal_id: string | null;
          lead_id?: string | null;
          current_signal: string;
          current_signal_category: string | null;
          ai_summary: string | null;
        };
        let atlasFindings: DailyBriefingFinding[] = [];
        let atlasMomentumCount = 0;

        if (atlasConfigIds.length > 0) {
          // Flagged findings
          let atlasFindingsRaw: BriefingFindingRow[] = [];
          try {
            atlasFindingsRaw = await fetchAllRows<BriefingFindingRow>(
              (from, to) =>
                supabase
                  .from('findings')
                  .select('id, deal_id, current_signal, current_signal_category, ai_summary')
                  .eq('workspace_id', workspaceId)
                  .in('agent_configuration_id', atlasConfigIds)
                  .in('current_signal', ['stalled', 'at_risk'])
                  .gte('first_flagged_at', twentyFourHoursAgo)
                  .order('first_flagged_at', { ascending: false })
                  .range(from, to) as PromiseLike<{
                  data: BriefingFindingRow[] | null;
                  error: unknown;
                }>
            );
          } catch (err) {
            console.error('[Daily Briefing] Failed to fetch Atlas findings:', err);
          }

          if (atlasFindingsRaw.length > 0) {
            const dealIds = atlasFindingsRaw.map((f) => f.deal_id).filter(Boolean) as string[];

            const { data: deals } =
              dealIds.length > 0
                ? await supabase
                    .from('deals')
                    .select('id, deal_name, amount, crm_record_url')
                    .in('id', dealIds)
                : { data: [] };

            const dealMap = new Map((deals || []).map((d) => [d.id, d]));

            atlasFindings = atlasFindingsRaw.map((f) => {
              const deal = f.deal_id ? dealMap.get(f.deal_id) : null;
              return {
                entityName: deal?.deal_name || 'Unknown Deal',
                entityType: 'deal' as const,
                companyName: '',
                value: deal?.amount || 0,
                currentSignal: f.current_signal,
                signalCategory: f.current_signal_category || '',
                aiSummary: f.ai_summary || '',
                hubspotUrl: deal?.crm_record_url || '#',
                feedbackUrl: buildFeedbackUrl(f.id, workspaceId, appBaseUrl),
              };
            });
          }

          // Momentum count
          const { count } = await supabase
            .from('findings')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId)
            .in('agent_configuration_id', atlasConfigIds)
            .eq('current_signal', 'opportunity')
            .gte('first_flagged_at', twentyFourHoursAgo);

          atlasMomentumCount = count || 0;
        }

        // Iris findings (leads)
        let irisFindings: DailyBriefingFinding[] = [];
        let irisMomentumCount = 0;

        if (irisConfigId) {
          // Flagged findings
          let irisFindingsRaw: BriefingFindingRow[] = [];
          try {
            irisFindingsRaw = await fetchAllRows<BriefingFindingRow>(
              (from, to) =>
                supabase
                  .from('findings')
                  .select('id, lead_id, current_signal, current_signal_category, ai_summary')
                  .eq('workspace_id', workspaceId)
                  .eq('agent_configuration_id', irisConfigId)
                  .in('current_signal', ['stalled', 'at_risk'])
                  .gte('first_flagged_at', twentyFourHoursAgo)
                  .order('first_flagged_at', { ascending: false })
                  .range(from, to) as PromiseLike<{
                  data: BriefingFindingRow[] | null;
                  error: unknown;
                }>
            );
          } catch (err) {
            console.error('[Daily Briefing] Failed to fetch Iris findings:', err);
          }

          if (irisFindingsRaw.length > 0) {
            const leadIds = irisFindingsRaw.map((f) => f.lead_id).filter(Boolean) as string[];

            const { data: leads } =
              leadIds.length > 0
                ? await supabase
                    .from('leads')
                    .select('id, first_name, last_name, company_name, email, crm_record_url')
                    .in('id', leadIds)
                : { data: [] };

            const leadMap = new Map((leads || []).map((l) => [l.id, l]));

            irisFindings = irisFindingsRaw.map((f) => {
              const lead = f.lead_id ? leadMap.get(f.lead_id) : null;
              const name = lead
                ? `${lead.first_name || ''} ${lead.last_name || ''}`.trim() ||
                  lead.email ||
                  'Unknown Lead'
                : 'Unknown Lead';
              return {
                entityName: name,
                entityType: 'lead' as const,
                companyName: lead?.company_name || '',
                value: 0,
                currentSignal: f.current_signal,
                signalCategory: f.current_signal_category || '',
                aiSummary: f.ai_summary || '',
                hubspotUrl: lead?.crm_record_url || '#',
                feedbackUrl: buildFeedbackUrl(f.id, workspaceId, appBaseUrl),
              };
            });
          }

          // Momentum count
          const { count } = await supabase
            .from('findings')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId)
            .eq('agent_configuration_id', irisConfigId)
            .eq('current_signal', 'opportunity')
            .gte('first_flagged_at', twentyFourHoursAgo);

          irisMomentumCount = count || 0;
        }

        // -----------------------------------------------------------------
        // C) Skip if zero findings
        // -----------------------------------------------------------------
        if (atlasFindings.length === 0 && irisFindings.length === 0) {
          console.info(`[Daily Briefing] No new findings for workspace ${workspaceId}, skipping`);
          return { emailsSent: 0, emailsFailed: 0 };
        }

        // -----------------------------------------------------------------
        // D) Build sections
        // -----------------------------------------------------------------
        const settingsUrl = `${appBaseUrl}/settings/notifications`;
        const sections: DailyBriefingSection[] = [];

        if (atlasFindings.length > 0) {
          sections.push({
            agentLabel: 'Atlas',
            agentDescription: 'Deal Guardian',
            findings: atlasFindings,
            momentumCount: atlasMomentumCount,
            viewInNeloqUrl: `${appBaseUrl}/findings/${atlasConfigIds[0]}`,
          });
        }

        if (irisFindings.length > 0) {
          sections.push({
            agentLabel: 'Iris',
            agentDescription: 'Lead Monitor',
            findings: irisFindings,
            momentumCount: irisMomentumCount,
            viewInNeloqUrl: `${appBaseUrl}/findings/${irisConfigId}`,
          });
        }

        // -----------------------------------------------------------------
        // E) Send email to each eligible user
        // -----------------------------------------------------------------
        let emailsSent = 0;
        let emailsFailed = 0;

        for (const user of users) {
          if (!user.email) {
            console.warn(`[Daily Briefing] Skipping user ${user.id} — no email`);
            continue;
          }

          try {
            const params = {
              recipientName: user.full_name || 'there',
              sections,
              currency: workspace.currency,
              settingsUrl,
            };

            const html = generateDailyBriefingEmailHtml(params);
            const subject = generateDailyBriefingSubject(params);

            const result = await sendEmail({
              from: 'Neloq <pulse@neloq.com>',
              to: user.email,
              subject,
              html,
            });

            if (result.success) {
              // Stamp dedup timestamp
              await supabase
                .from('users')
                .update({ daily_briefing_last_sent_at: new Date().toISOString() } as Record<
                  string,
                  unknown
                >)
                .eq('id', user.id);

              emailsSent++;
              console.info(`[Daily Briefing] Sent to ${user.email}`);
            } else {
              emailsFailed++;
              console.error(`[Daily Briefing] Failed for ${user.email}: ${result.error}`);
            }
          } catch (err) {
            emailsFailed++;
            console.error(`[Daily Briefing] Error sending to ${user.email}:`, err);
          }
        }

        console.info(
          `[Daily Briefing] Workspace ${workspaceId}: ${emailsSent} sent, ${emailsFailed} failed`
        );
        return { emailsSent, emailsFailed };
      });

      totalEmailsSent += wsResult.emailsSent;
      totalEmailsFailed += wsResult.emailsFailed;
    }

    console.info(
      `[Daily Briefing] Completed: ${totalEmailsSent} sent, ${totalEmailsFailed} failed across ${workspaceIds.length} workspaces`
    );

    return {
      status: 'completed',
      workspacesProcessed: workspaceIds.length,
      emailsSent: totalEmailsSent,
      emailsFailed: totalEmailsFailed,
    };
  }
);
