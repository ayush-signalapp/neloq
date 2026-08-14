/**
 * Email template for onboarding agents completion notification
 *
 * Sent when Iris (Lead Monitor) and/or Atlas (Deal Guardian) finish
 * their initial analysis after onboarding. Adapts content based on
 * which agents are active.
 */

export interface OnboardingCompleteEmailParams {
  recipientName: string;
  irisActive: boolean;
  atlasActive: boolean;
  dealsAnalysed: number;
  leadsAnalysed: number;
  findingsFlagged: number;
  reviewUrl: string;
  settingsUrl?: string;
}

// ---------------------------------------------------------------------------
// Subject lines
// ---------------------------------------------------------------------------

export function generateOnboardingCompleteSubject(params: {
  irisActive: boolean;
  atlasActive: boolean;
  findingsFlagged?: number;
}): string {
  const { irisActive, atlasActive, findingsFlagged = 0 } = params;

  // Zero findings — different subject line
  if (findingsFlagged === 0) {
    if (irisActive && atlasActive) {
      return 'Your agents have completed their first scan';
    }
    if (irisActive) {
      return 'Iris has completed her first scan';
    }
    return 'Atlas has completed his first scan';
  }

  if (irisActive && atlasActive) {
    return 'Your agents are ready - review your first findings';
  }
  if (irisActive) {
    return 'Iris has completed her first scan - review your findings';
  }
  return 'Atlas has completed his first scan - review your findings';
}

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

export function generateOnboardingCompleteEmailHtml(params: OnboardingCompleteEmailParams): string {
  const {
    recipientName,
    irisActive,
    atlasActive,
    dealsAnalysed,
    leadsAnalysed,
    findingsFlagged,
    reviewUrl,
    settingsUrl,
  } = params;
  const displayName = recipientName || 'there';
  const isZeroFindings = findingsFlagged === 0;

  // Build agent description paragraphs
  let agentDescription = '';
  if (irisActive && atlasActive) {
    agentDescription = `
        <strong>Atlas</strong>, your Deal Guardian, has scanned your active deals and flagged anything that needs attention — at-risk signals, competitor threats, stalled timelines, and more.
        <br/><br/>
        <strong>Iris</strong>, your Lead Monitor, has reviewed your leads and identified the ones going cold before they slip away.
    `;
  } else if (irisActive) {
    agentDescription = `
        Your Lead Monitor has reviewed your leads and identified the ones going cold before they slip away.
    `;
  } else {
    agentDescription = `
        Your Deal Guardian has scanned your active deals and flagged anything that needs attention — at-risk signals, competitor threats, stalled timelines, and more.
    `;
  }

  // Build stats rows
  let statsRows = '';
  if (atlasActive) {
    statsRows += `
          <tr>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #374151;
              border-bottom: 1px solid #F3F4F6;
            ">Deals analysed</td>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #111827;
              font-weight: 600;
              text-align: right;
              border-bottom: 1px solid #F3F4F6;
            ">${dealsAnalysed.toLocaleString()}</td>
          </tr>
    `;
  }
  if (irisActive) {
    statsRows += `
          <tr>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #374151;
              border-bottom: 1px solid #F3F4F6;
            ">Leads analysed</td>
            <td style="
              padding: 12px 16px;
              font-size: 14px;
              color: #111827;
              font-weight: 600;
              text-align: right;
              border-bottom: 1px solid #F3F4F6;
            ">${leadsAnalysed.toLocaleString()}</td>
          </tr>
    `;
  }
  statsRows += `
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
  `;

  // Build closing line
  let closingLine = '';
  if (irisActive && atlasActive) {
    closingLine =
      "Both agents are now running continuously — they'll keep watching your pipeline and alert you when something needs your attention.";
  } else if (irisActive) {
    closingLine =
      "Iris is now running continuously — she'll keep watching your leads and alert you when something needs your attention.";
  } else {
    closingLine =
      "Atlas is now running continuously — he'll keep watching your deals and alert you when something needs your attention.";
  }

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your agents are ready</title>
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
      ">
        ${
          isZeroFindings
            ? `${irisActive && atlasActive ? 'Your agents have' : irisActive ? 'Iris has' : 'Atlas has'} completed ${irisActive && atlasActive ? 'their' : irisActive ? 'her' : 'his'} initial analysis of your pipeline.`
            : `Great news — ${irisActive && atlasActive ? 'your agents have' : irisActive ? 'Iris has' : 'Atlas has'} completed ${irisActive && atlasActive ? 'their' : irisActive ? 'her' : 'his'} initial analysis and your findings are ready.`
        }
      </div>

      ${
        isZeroFindings
          ? `
      <!-- Zero findings guidance -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 24px;
        line-height: 1.6;
      ">
        ${agentDescription}
      </div>

      <!-- Stats Table (records processed, zero findings) -->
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
          ${statsRows}
        </table>
      </div>

      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        No risks were flagged in this scan. This could mean your pipeline is in good shape, or it could indicate that your active filters or rule sets are too restrictive. You can review and adjust these in your Agent Settings.
      </div>

      <!-- CTA Button — Settings -->
      <div style="text-align: center; margin-bottom: 28px;">
        <a href="${settingsUrl || reviewUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          padding: 14px 32px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          font-size: 15px;
        ">Review Agent Settings</a>
      </div>
      `
          : `
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        ${agentDescription}
      </div>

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
          ${statsRows}
        </table>
      </div>

      <!-- CTA Button — Review Findings -->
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
      `
      }

      <!-- Closing -->
      <div style="
        font-size: 14px;
        color: #6B7280;
        margin-bottom: 24px;
        line-height: 1.6;
      ">
        ${closingLine}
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
        You received this email because your agents completed their initial analysis on Neloq.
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
