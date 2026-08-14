/**
 * Email templates for resurrection run notifications (Phoenix/Ember)
 *
 * Success: sent to the user who triggered the run
 * Failure: sent to the user + internal team alert
 */

export interface RunCompletedEmailParams {
  recipientName: string;
  agentName: 'Phoenix' | 'Ember';
  cohortName: string;
  opportunitiesFound: number;
  reviewUrl: string;
}

export interface RunFailedEmailParams {
  recipientName: string;
  agentName: 'Phoenix' | 'Ember';
  cohortName: string;
}

export interface TeamAlertEmailParams {
  agentName: 'Phoenix' | 'Ember';
  cohortName: string;
  workspaceId: string;
  agentRunId: string;
}

// ---------------------------------------------------------------------------
// Subject lines
// ---------------------------------------------------------------------------

export function generateRunCompletedSubject(agentName: string): string {
  return `${agentName} Run Completed`;
}

export function generateRunFailedSubject(agentName: string): string {
  return `${agentName} Run Failure`;
}

export function generateTeamAlertSubject(agentName: string, cohortName: string): string {
  return `[Alert] ${agentName} Run Failed — ${cohortName}`;
}

// ---------------------------------------------------------------------------
// Success email
// ---------------------------------------------------------------------------

export function generateRunCompletedEmailHtml(params: RunCompletedEmailParams): string {
  const { recipientName, agentName, cohortName, opportunitiesFound, reviewUrl } = params;
  const displayName = recipientName || 'there';

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${agentName} Run Completed</title>
</head>
<body style="
  margin: 0;
  padding: 0;
  font-family: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  background-color: #F3F4F6;
">
  <div style="
    max-width: 600px;
    margin: 0 auto;
    padding: 40px 20px;
  ">
    <!-- Header -->
    <div style="
      background-color: #FFFFFF;
      border-radius: 12px 12px 0 0;
      padding: 24px;
      text-align: center;
      border-bottom: 1px solid #E5E7EB;
    ">
      <div style="
        font-size: 24px;
        font-weight: 700;
        color: #111827;
        letter-spacing: -0.5px;
      ">Neloq</div>
      <div style="
        font-size: 13px;
        color: #6B7280;
        margin-top: 4px;
      ">Revenue Intelligence</div>
    </div>

    <!-- Content -->
    <div style="
      background-color: #FFFFFF;
      padding: 32px 24px;
      border-radius: 0 0 12px 12px;
    ">
      <!-- Greeting -->
      <div style="
        font-size: 18px;
        color: #111827;
        margin-bottom: 20px;
        font-weight: 600;
      ">Hi ${displayName},</div>

      <!-- Message -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        I have completed the task assigned and have analysed the <strong>${cohortName}</strong> successfully. I found <strong>${opportunitiesFound} ${opportunitiesFound === 1 ? 'opportunity' : 'opportunities'}</strong> in this run.
      </div>

      <!-- CTA Button -->
      <div style="text-align: center; margin-bottom: 28px;">
        <a href="${reviewUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          padding: 14px 32px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          font-size: 15px;
        ">Review Findings</a>
      </div>

      <!-- Footer -->
      <div style="
        border-top: 1px solid #E5E7EB;
        padding-top: 20px;
        margin-top: 24px;
      ">
        <div style="
          font-size: 14px;
          color: #374151;
        ">Best,<br/>${agentName}</div>
      </div>
    </div>

    <!-- Email Footer -->
    <div style="
      text-align: center;
      padding: 20px;
      font-size: 12px;
      color: #9CA3AF;
    ">
      <p style="margin: 0;">
        You received this email because you triggered a ${agentName} run on Neloq.
      </p>
      <p style="margin: 8px 0 0 0;">
        <a href="https://neloq.com" style="color: #6B7280; text-decoration: none;">neloq.com</a>
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();
}

// ---------------------------------------------------------------------------
// Failure email (to user)
// ---------------------------------------------------------------------------

export function generateRunFailedEmailHtml(params: RunFailedEmailParams): string {
  const { recipientName, agentName, cohortName } = params;
  const displayName = recipientName || 'there';

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${agentName} Run Failure</title>
</head>
<body style="
  margin: 0;
  padding: 0;
  font-family: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  background-color: #F3F4F6;
">
  <div style="
    max-width: 600px;
    margin: 0 auto;
    padding: 40px 20px;
  ">
    <!-- Header -->
    <div style="
      background-color: #FFFFFF;
      border-radius: 12px 12px 0 0;
      padding: 24px;
      text-align: center;
      border-bottom: 1px solid #E5E7EB;
    ">
      <div style="
        font-size: 24px;
        font-weight: 700;
        color: #111827;
        letter-spacing: -0.5px;
      ">Neloq</div>
      <div style="
        font-size: 13px;
        color: #6B7280;
        margin-top: 4px;
      ">Revenue Intelligence</div>
    </div>

    <!-- Content -->
    <div style="
      background-color: #FFFFFF;
      padding: 32px 24px;
      border-radius: 0 0 12px 12px;
    ">
      <!-- Greeting -->
      <div style="
        font-size: 18px;
        color: #111827;
        margin-bottom: 20px;
        font-weight: 600;
      ">Hi ${displayName},</div>

      <!-- Message -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        I could not complete the task assigned to me. The analysis of <strong>${cohortName}</strong> has failed. Don't worry, I've notified Neloq team about the failed run. Someone will reach out to you soon.
      </div>

      <!-- Footer -->
      <div style="
        border-top: 1px solid #E5E7EB;
        padding-top: 20px;
        margin-top: 24px;
      ">
        <div style="
          font-size: 14px;
          color: #374151;
        ">Best,<br/>${agentName}</div>
      </div>
    </div>

    <!-- Email Footer -->
    <div style="
      text-align: center;
      padding: 20px;
      font-size: 12px;
      color: #9CA3AF;
    ">
      <p style="margin: 0;">
        You received this email because you triggered a ${agentName} run on Neloq.
      </p>
      <p style="margin: 8px 0 0 0;">
        <a href="https://neloq.com" style="color: #6B7280; text-decoration: none;">neloq.com</a>
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();
}

// ---------------------------------------------------------------------------
// Team alert email (failure only, internal)
// ---------------------------------------------------------------------------

export function generateTeamAlertEmailHtml(params: TeamAlertEmailParams): string {
  const { agentName, cohortName, workspaceId, agentRunId } = params;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Resurrection Run Failed</title>
</head>
<body style="
  margin: 0;
  padding: 0;
  font-family: 'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  background-color: #F3F4F6;
">
  <div style="
    max-width: 600px;
    margin: 0 auto;
    padding: 40px 20px;
  ">
    <div style="
      background-color: #FFFFFF;
      padding: 24px;
      border-radius: 12px;
    ">
      <div style="
        font-size: 16px;
        font-weight: 600;
        color: #DC2626;
        margin-bottom: 16px;
      ">${agentName} Run Failed</div>

      <table style="font-size: 14px; color: #374151; line-height: 1.8;">
        <tr><td style="padding-right: 16px; font-weight: 600;">Agent</td><td>${agentName}</td></tr>
        <tr><td style="padding-right: 16px; font-weight: 600;">Cohort</td><td>${cohortName}</td></tr>
        <tr><td style="padding-right: 16px; font-weight: 600;">Workspace ID</td><td style="font-family: monospace; font-size: 13px;">${workspaceId}</td></tr>
        <tr><td style="padding-right: 16px; font-weight: 600;">Agent Run ID</td><td style="font-family: monospace; font-size: 13px;">${agentRunId}</td></tr>
      </table>
    </div>
  </div>
</body>
</html>
  `.trim();
}
