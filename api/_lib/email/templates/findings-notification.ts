/**
 * Email template for bulk findings notifications
 *
 * Generates a responsive HTML email with findings cards
 */
import { formatCurrencyCompact } from '../../shared/format-currency.js';

export interface FindingEmailData {
  entityName: string;
  entityType: 'deal' | 'lead';
  companyName: string;
  value: number;
  signalCategory: string;
  explanation: string;
  hubspotUrl: string;
  feedbackUrl?: string;
}

export interface EmailTemplateParams {
  recipientName: string;
  findings: FindingEmailData[];
  currency: string;
}

// Signal category to type mapping
const CATEGORY_TO_TYPE: Record<string, string> = {
  Ghosting: 'at_risk',
  Competitor: 'at_risk',
  Budget: 'at_risk',
  'Champion Risk': 'at_risk',
  Timeline: 'at_risk',
  Stalled: 'stalled',
  'Decision Blocked': 'stalled',
  Urgency: 'opportunity',
  Momentum: 'opportunity',
  'Ready to Close': 'opportunity',
  'Ready to Engage': 'opportunity',
  Expansion: 'opportunity',
  'Decision Maker': 'opportunity',
};

// Signal type to display label
const SIGNAL_LABELS: Record<string, string> = {
  at_risk: 'At Risk',
  stalled: 'Stalled',
  resurface: 'Resurface',
  opportunity: 'Opportunity',
};

// Signal type to color
const SIGNAL_COLORS: Record<string, { bg: string; text: string }> = {
  at_risk: { bg: '#FEE2E2', text: '#991B1B' },
  stalled: { bg: '#FEF3C7', text: '#92400E' },
  resurface: { bg: '#DBEAFE', text: '#1E40AF' },
  opportunity: { bg: '#D1FAE5', text: '#065F46' },
};

function deriveSignalType(signalCategory: string): string {
  return CATEGORY_TO_TYPE[signalCategory] || 'at_risk';
}

function getSignalBadge(signalType: string): string {
  const label = SIGNAL_LABELS[signalType] || signalType;
  const colors = SIGNAL_COLORS[signalType] || { bg: '#F3F4F6', text: '#374151' };

  return `
    <span style="
      display: inline-block;
      padding: 4px 10px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 500;
      background-color: ${colors.bg};
      color: ${colors.text};
    ">${label}</span>
  `;
}

function getCategoryBadge(category: string): string {
  return `
    <span style="
      display: inline-block;
      padding: 4px 10px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 500;
      background-color: #F3F4F6;
      color: #374151;
      margin-left: 6px;
    ">${category}</span>
  `;
}

function generateFindingCard(finding: FindingEmailData, currency: string): string {
  const entityLabel = finding.entityType === 'deal' ? 'Deal' : 'Lead';
  const showValue = finding.entityType === 'deal' && finding.value > 0;

  return `
    <div style="
      background-color: #FFFFFF;
      border: 1px solid #E5E7EB;
      border-radius: 8px;
      padding: 16px;
      margin-bottom: 12px;
    ">
      <!-- Header Row: Entity Name + Value -->
      <div style="margin-bottom: 12px;">
        <span style="
          color: #111827;
          font-weight: 600;
          font-size: 16px;
        ">${finding.entityName}</span>
        ${
          showValue
            ? `
          <span style="
            color: #374151;
            font-weight: 600;
            font-size: 14px;
            float: right;
          ">${formatCurrencyCompact(finding.value, currency)}</span>
        `
            : ''
        }
      </div>

      <!-- Company Name -->
      ${
        finding.companyName
          ? `
        <div style="
          color: #6B7280;
          font-size: 13px;
          margin-bottom: 10px;
        ">${finding.companyName}</div>
      `
          : ''
      }

      <!-- Signal + Category Badges -->
      <div style="margin-bottom: 12px;">
        ${getSignalBadge(deriveSignalType(finding.signalCategory))}
        ${finding.signalCategory ? getCategoryBadge(finding.signalCategory) : ''}
      </div>

      <!-- Explanation -->
      <div style="
        color: #4B5563;
        font-size: 14px;
        line-height: 1.5;
        background-color: #F9FAFB;
        padding: 12px;
        border-radius: 6px;
      ">${finding.explanation}</div>

      <!-- Actions Row -->
      <div style="margin-top: 12px; display: flex; justify-content: space-between; align-items: center;">
        <a href="${finding.hubspotUrl}" style="
          color: #6B7280;
          font-size: 13px;
          text-decoration: none;
        " target="_blank">View ${entityLabel} in HubSpot</a>
        ${
          finding.feedbackUrl
            ? `
          <a href="${finding.feedbackUrl}" style="
            color: #9CA3AF;
            font-size: 12px;
            text-decoration: none;
          " target="_blank">Not relevant?</a>
        `
            : ''
        }
      </div>
    </div>
  `;
}

export function generateFindingsEmailHtml(params: EmailTemplateParams): string {
  const { recipientName, findings, currency } = params;

  const dealCount = findings.filter((f) => f.entityType === 'deal').length;
  const leadCount = findings.filter((f) => f.entityType === 'lead').length;

  let entitySummary = '';
  if (dealCount > 0 && leadCount > 0) {
    entitySummary = `${dealCount} deal${dealCount > 1 ? 's' : ''} and ${leadCount} lead${leadCount > 1 ? 's' : ''}`;
  } else if (dealCount > 0) {
    entitySummary = `${dealCount} deal${dealCount > 1 ? 's' : ''}`;
  } else {
    entitySummary = `${leadCount} lead${leadCount > 1 ? 's' : ''}`;
  }

  const findingCards = findings.map((f) => generateFindingCard(f, currency)).join('');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Neloq Findings Alert</title>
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
      padding: 24px;
      border-radius: 0 0 12px 12px;
    ">
      <!-- Greeting -->
      <div style="
        font-size: 16px;
        color: #111827;
        margin-bottom: 16px;
      ">Hi ${recipientName},</div>

      <!-- Context -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 24px;
        line-height: 1.6;
      ">
        Neloq agent has flagged <strong>${entitySummary}</strong> for your review.
        Please take a moment to review these findings and take appropriate action.
      </div>

      <!-- Findings Cards -->
      <div style="margin-bottom: 24px;">
        ${findingCards}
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
      <p style="margin: 0;">This email was sent by Neloq on behalf of your organization.</p>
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
 * Generate email subject line based on findings
 */
export function generateEmailSubject(findings: FindingEmailData[]): string {
  const dealCount = findings.filter((f) => f.entityType === 'deal').length;
  const leadCount = findings.filter((f) => f.entityType === 'lead').length;

  if (dealCount > 0 && leadCount > 0) {
    return `[Neloq] ${findings.length} records flagged for your attention`;
  } else if (dealCount > 0) {
    return `[Neloq] ${dealCount} deal${dealCount > 1 ? 's' : ''} flagged for your attention`;
  } else {
    return `[Neloq] ${leadCount} lead${leadCount > 1 ? 's' : ''} flagged for your attention`;
  }
}
