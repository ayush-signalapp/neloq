import { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestAuth, withApiHandler } from '../_lib/api-handler.js';
import { createRlsClient } from '../_lib/supabase/client.js';

/**
 * PUT /api/settings/notifications
 * Updates notification preferences stored on the authenticated user row.
 */
async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = getRequestAuth(req);

  try {
    let { daily_briefing_enabled, daily_briefing_time, weekly_summary_enabled } = req.body;

    // Validate time format if provided (HH:MM)
    if (daily_briefing_time !== undefined) {
      if (typeof daily_briefing_time !== 'string') {
        return res.status(400).json({ error: 'daily_briefing_time must be a string' });
      }
      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
      if (!timeRegex.test(daily_briefing_time)) {
        return res
          .status(400)
          .json({ error: 'daily_briefing_time must be in HH:MM format (24-hour)' });
      }
      // Normalize to hour-only (cron matches on the hour)
      const hour = daily_briefing_time.split(':')[0];
      daily_briefing_time = `${hour}:00`;
    }

    // Validate boolean fields if provided
    if (daily_briefing_enabled !== undefined && typeof daily_briefing_enabled !== 'boolean') {
      return res.status(400).json({ error: 'daily_briefing_enabled must be a boolean' });
    }
    if (weekly_summary_enabled !== undefined && typeof weekly_summary_enabled !== 'boolean') {
      return res.status(400).json({ error: 'weekly_summary_enabled must be a boolean' });
    }

    const supabase = createRlsClient(auth.authToken);

    // Ensure user exists in this workspace.
    const { data: user, error: fetchError } = await supabase
      .from('users')
      .select('id, daily_briefing_enabled, daily_briefing_time, weekly_summary_enabled')
      .eq('auth_user_id', auth.user.id)
      .eq('workspace_id', auth.workspaceId)
      .single();

    if (fetchError || !user) {
      console.error('[settings/notifications] Error fetching user:', fetchError);
      return res.status(404).json({ error: 'User not found in workspace' });
    }

    const updatedUserSettings = {
      daily_briefing_enabled: daily_briefing_enabled ?? user.daily_briefing_enabled ?? true,
      daily_briefing_time: daily_briefing_time ?? user.daily_briefing_time ?? '09:00',
      weekly_summary_enabled: weekly_summary_enabled ?? user.weekly_summary_enabled ?? true,
    };

    const { error: updateError } = await supabase
      .from('users')
      .update(updatedUserSettings)
      .eq('id', user.id)
      .eq('workspace_id', auth.workspaceId);

    if (updateError) {
      console.error('[settings/notifications] Error updating user settings:', updateError);
      return res.status(500).json({ error: 'Failed to update notification settings' });
    }

    const notifications = {
      daily_briefing_enabled: updatedUserSettings.daily_briefing_enabled,
      daily_briefing_time: updatedUserSettings.daily_briefing_time,
      weekly_summary_enabled: updatedUserSettings.weekly_summary_enabled,
    };

    return res.status(200).json({
      success: true,
      notifications,
    });
  } catch (error) {
    console.error('[settings/notifications] Error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withApiHandler({ method: 'PUT', auth: 'required' }, handler);
