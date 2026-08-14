/**
 * Email template for agent re-sync completion notification
 *
 * Sent when an agent (Atlas or Iris) finishes its initial sync after being
 * re-enabled from Settings. Distinct from the onboarding completion email.
 */

export interface AgentResyncCompleteEmailParams {
  recipientName: string;
  agentName: string; // 'Atlas' or 'Iris'
  recordsAnalysed: number;
  findingsFlagged: number;
  reviewUrl: string;
}

// ---------------------------------------------------------------------------
// Subject lines
// ---------------------------------------------------------------------------

export function generateAgentResyncCompleteSubject(params: {
  agentName: string;
  findingsFlagged: number;
}): string {
  const { agentName, findingsFlagged } = params;
  if (findingsFlagged === 0) {
    return `${agentName} is back online - scan complete`;
  }
  return `${agentName} is back online - ${findingsFlagged} new finding${findingsFlagged === 1 ? '' : 's'}`;
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

export function generateAgentResyncCompleteEmailHtml(
  params: AgentResyncCompleteEmailParams
): string {
  const { recipientName, agentName, recordsAnalysed, findingsFlagged, reviewUrl } = params;
  const displayName = recipientName || 'there';
  const isAtlas = agentName === 'Atlas';
  const pronoun = isAtlas ? 'his' : 'her';
  const recordLabel = isAtlas ? 'Deals analysed' : 'Leads analysed';

  const message =
    findingsFlagged === 0
      ? `${agentName} has completed ${pronoun} scan of your pipeline. No new findings were flagged - your pipeline looks healthy.`
      : `${agentName} has completed ${pronoun} scan and flagged ${findingsFlagged} new finding${findingsFlagged === 1 ? '' : 's'} for your review.`;

  const closingLine = isAtlas
    ? "Atlas is now running continuously. He'll keep watching your deals and alert you when something needs your attention."
    : "Iris is now running continuously. She'll keep watching your leads and alert you when something needs your attention.";

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${agentName} is back online</title>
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
      ">Agents built for Sales Leaders</div>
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
        margin-bottom: 24px;
        line-height: 1.6;
      ">${message}</div>

      <!-- Stats Table -->
      <div style="
        margin-bottom: 28px;
      ">
        <table style="
          width: 100%;
          border-collapse: collapse;
          background-color: #F9FAFB;
          border-radius: 8px;
          overflow: hidden;
        " cellpadding="0" cellspacing="0">
          <tr>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #374151;
              border-bottom: 1px solid #F3F4F6;
            ">${recordLabel}</td>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #111827;
              font-weight: 600;
              text-align: right;
              border-bottom: 1px solid #F3F4F6;
            ">${recordsAnalysed.toLocaleString()}</td>
          </tr>
          <tr>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #374151;
            ">Findings flagged</td>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #111827;
              font-weight: 600;
              text-align: right;
            ">${findingsFlagged.toLocaleString()}</td>
          </tr>
        </table>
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
        ">${findingsFlagged > 0 ? 'Review Findings' : 'View Dashboard'}</a>
      </div>

      <!-- Closing -->
      <div style="
        font-size: 14px;
        color: #6B7280;
        margin-bottom: 24px;
        line-height: 1.6;
      ">${closingLine}</div>

      <!-- Sign-off -->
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
        You received this email because your agent was re-enabled on Neloq.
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
