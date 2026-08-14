import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * GET /api/settings
 * Returns all settings data for the Settings modal
 * - User profile (id, email, full_name, role, avatar_url)
 * - Workspace info (id, name, timezone, currency)
 * - Notification preferences (daily_briefing_enabled, daily_briefing_time, weekly_summary_enabled)
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    const supabase = createRlsClient(auth.authToken);

    // Fetch user data
    const { data: user, error: userError } = await supabase
      .from('users')
      .select(
        'id, email, full_name, role, avatar_url, daily_briefing_enabled, daily_briefing_time, weekly_summary_enabled'
      )
      .eq('auth_user_id', auth.user.id)
      .single();

    if (userError || !user) {
      console.error('[settings] Error fetching user:', userError);
      return res.status(404).json({ error: 'User not found' });
    }

    // Fetch workspace data
    const { data: workspace, error: workspaceError } = await supabase
      .from('workspaces')
      .select('id, name, timezone, currency')
      .eq('id', auth.workspaceId)
      .single();

    if (workspaceError || !workspace) {
      console.error('[settings] Error fetching workspace:', workspaceError);
      return res.status(404).json({ error: 'Workspace not found' });
    }

    // Legacy fallback from workspace_settings.general_settings during migration.
    const { data: workspaceSettings, error: settingsError } = await supabase
      .from('workspace_settings')
      .select('general_settings')
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (settingsError) {
      console.error('[settings] Error fetching workspace settings:', settingsError);
      // Don't fail - use defaults
    }

    // User-level notification settings with legacy fallback + defaults.
    const generalSettings = workspaceSettings?.general_settings as Record<string, unknown> | null;
    const notifications = {
      daily_briefing_enabled:
        user.daily_briefing_enabled ?? generalSettings?.daily_briefing_enabled ?? true,
      daily_briefing_time:
        user.daily_briefing_time ?? generalSettings?.daily_briefing_time ?? '09:00',
      weekly_summary_enabled:
        user.weekly_summary_enabled ?? generalSettings?.weekly_summary_enabled ?? true,
    };

    return res.status(200).json({
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        avatar_url: user.avatar_url,
      },
      workspace: {
        id: workspace.id,
        name: workspace.name,
        timezone: workspace.timezone,
        currency: workspace.currency,
      },
      notifications,
    });
  } catch (error) {
    console.error('[settings] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'GET', auth: 'required' }, handler);
