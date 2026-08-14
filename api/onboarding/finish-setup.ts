import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { inngest } from '../_lib/inngest.js';
import { createRlsClient } from '../_lib/supabase/client.js';
import {
  SettingsAgentsUpdatePayloadSchema,
  type SettingsAgentsUpdatePayload,
} from '../_lib/contracts/settings-agents.js';
import { debugLog } from '../_lib/logging.js';

// ============================================================================
// Handler
// ============================================================================

async function handler(req: VercelRequest, res: VercelResponse) {
  // Only allow POST

  // Require authentication
  const auth = getRequestAuth(req);

  try {
    const parseResult = SettingsAgentsUpdatePayloadSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json({
        error: 'Invalid payload',
        details: parseResult.error.errors,
      });
    }
    const payload: SettingsAgentsUpdatePayload = parseResult.data;

    // Debug logging (sanitized): never log full request bodies / rule sets / signals in production.
    debugLog('[finish-setup] Payload summary', {
      team_scope_mode: payload.team_scope?.mode,
      team_scope_count: Array.isArray(payload.team_scope?.included_ids)
        ? payload.team_scope?.included_ids.length
        : undefined,
      deal_guardian_enabled: payload.agents?.deal_guardian_enabled,
      lead_monitor_enabled: payload.agents?.lead_monitor_enabled,
      deal_guardians_count: Array.isArray(payload.agents?.deal_guardians)
        ? payload.agents?.deal_guardians.length
        : 0,
      lead_monitor_active_statuses_count:
        payload.agents?.lead_monitor?.active_statuses?.length || 0,
    });

    const workspace_id = auth.workspaceId;

    // Verify workspace exists
    const supabase = createRlsClient(auth.authToken);
    const { data: workspace, error: workspaceError } = await supabase
      .from('workspaces')
      .select('id')
      .eq('id', workspace_id)
      .single();

    if (workspaceError || !workspace) {
      return res.status(404).json({
        error: 'Workspace not found',
        message: `No workspace found with ID: ${workspace_id}`,
      });
    }

    // Trigger the Inngest function and get the run ID
    const sendResult = await inngest.send({
      name: 'crm/save-agent-rules',
      data: {
        workspaceId: workspace_id,
        payload,
      },
    });

    // The sendResult contains the event IDs which can be used for tracking
    const eventIds = sendResult.ids || [];
    const inngestRunId = eventIds[0] || null;

    // Update onboarding_step to completed
    const { error: stepError } = await supabase
      .from('workspace_settings')
      .update({ onboarding_step: 'completed' })
      .eq('workspace_id', workspace_id);

    if (stepError) {
      console.error('[finish-setup] Error updating onboarding_step:', stepError);
      // Don't block the response for this
    }

    return res.status(202).json({
      success: true,
      message: 'Agent rules save initiated',
      workspace_id,
      inngest_run_id: inngestRunId,
      status: 'processing',
    });
  } catch (error) {
    console.error('[finish-setup] Error:', error);

    return res.status(500).json({
      error: 'Internal server error',
      message: error instanceof Error ? error.message : 'Unknown error occurred',
    });
  }
}

export default withApiHandler({ method: 'POST', auth: 'required' }, handler);
