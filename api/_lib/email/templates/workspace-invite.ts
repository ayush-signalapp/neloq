/**
 * Email template for workspace invitation
 *
 * Generates a responsive HTML email inviting users to join a workspace
 */

export interface WorkspaceInviteParams {
  recipientName: string;
  recipientEmail: string;
  workspaceName: string;
  inviterName: string;
  inviteUrl: string;
  expiresAt: Date;
}

function formatExpirationDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

export function generateWorkspaceInviteHtml(params: WorkspaceInviteParams): string {
  const { recipientName, workspaceName, inviterName, inviteUrl, expiresAt } = params;
  const displayName = recipientName || 'there';
  const expirationText = formatExpirationDate(expiresAt);

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>You're Invited to ${workspaceName}</title>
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

      <!-- Invitation Message -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        <strong>${inviterName}</strong> has invited you to join <strong>${workspaceName}</strong> on Neloq.
        Neloq helps revenue teams identify at-risk deals and uncover hidden opportunities using AI-powered insights.
      </div>

      <!-- CTA Button -->
      <div style="text-align: center; margin-bottom: 28px;">
        <a href="${inviteUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          padding: 14px 32px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          font-size: 15px;
        ">Accept Invitation</a>
      </div>

      <!-- Expiration Notice -->
      <div style="
        background-color: #FEF3C7;
        border: 1px solid #FCD34D;
        border-radius: 8px;
        padding: 12px 16px;
        margin-bottom: 24px;
      ">
        <div style="
          font-size: 13px;
          color: #92400E;
        ">
          This invitation expires on <strong>${expirationText}</strong>.
          Please accept before then to join the workspace.
        </div>
      </div>

      <!-- Alternative Link -->
      <div style="
        font-size: 13px;
        color: #6B7280;
        margin-bottom: 24px;
      ">
        If the button above doesn't work, copy and paste this link into your browser:
        <div style="
          margin-top: 8px;
          word-break: break-all;
          color: #292524;
        ">${inviteUrl}</div>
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
        ">Best,<br/>Neloq Team</div>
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
        You received this email because ${inviterName} invited you to join ${workspaceName}.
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

/**
 * Generate email subject line for workspace invitation
 */
export function generateInviteSubject(workspaceName: string): string {
  return `You've been invited to join ${workspaceName} on Neloq`;
}
