/**
 * Email template for the Daily Briefing
 *
 * Generates a responsive HTML email with two sections:
 * - Atlas (Deal Guardian) findings
 * - Iris (Lead Monitor) findings
 *
 * Each section shows finding cards with signal badges and HubSpot links,
 * a momentum summary line, and a "View in Neloq" CTA.
 */
import { formatCurrencyCompact } from '../../shared/format-currency.js';

export interface DailyBriefingFinding {
  entityName: string;
  entityType: 'deal' | 'lead';
  companyName: string;
  value: number;
  currentSignal: string; // 'stalled' | 'at_risk'
  signalCategory: string; // e.g. 'Ghosting', 'Stalled'
  aiSummary: string;
  hubspotUrl: string;
  feedbackUrl?: string;
}

export interface DailyBriefingSection {
  agentLabel: string; // 'Atlas' or 'Iris'
  agentDescription: string; // 'Deal Guardian' or 'Lead Monitor'
  findings: DailyBriefingFinding[];
  momentumCount: number;
  viewInNeloqUrl: string;
}

export interface DailyBriefingEmailParams {
  recipientName: string;
  sections: DailyBriefingSection[];
  currency: string;
  settingsUrl: string;
}

// Signal category to type mapping (same as findings-notification)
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

const SIGNAL_LABELS: Record<string, string> = {
  at_risk: 'At Risk',
  stalled: 'Stalled',
  resurface: 'Resurface',
  opportunity: 'Opportunity',
};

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
  return `<span style="
    display: inline-block;
    padding: 4px 10px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 500;
    background-color: ${colors.bg};
    color: ${colors.text};
  ">${label}</span>`;
}

function getCategoryBadge(category: string): string {
  return `<span style="
    display: inline-block;
    padding: 4px 10px;
    border-radius: 9999px;
    font-size: 12px;
    font-weight: 500;
    background-color: #F3F4F6;
    color: #374151;
    margin-left: 6px;
  ">${category}</span>`;
}

function generateFindingCard(finding: DailyBriefingFinding, currency: string): string {
  const entityLabel = finding.entityType === 'deal' ? 'Deal' : 'Lead';
  const showValue = finding.entityType === 'deal' && finding.value > 0;
  const signalType = deriveSignalType(finding.signalCategory);

  return `
    <div style="
      background-color: #FFFFFF;
      border: 1px solid #E5E7EB;
      border-radius: 8px;
      padding: 16px;
      margin-bottom: 12px;
    ">
      <!-- Entity Name + Value -->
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
        ${getSignalBadge(signalType)}
        ${finding.signalCategory ? getCategoryBadge(finding.signalCategory) : ''}
      </div>

      <!-- AI Summary -->
      <div style="
        color: #4B5563;
        font-size: 14px;
        line-height: 1.5;
        background-color: #F9FAFB;
        padding: 12px;
        border-radius: 6px;
      ">${finding.aiSummary}</div>

      <!-- Actions Row -->
      <div style="margin-top: 12px; display: flex; justify-content: space-between; align-items: center;">
        <a href="${finding.hubspotUrl}" style="
          color: #6B7280;
          font-size: 13px;
          text-decoration: none;
        " target="_blank">View ${entityLabel} in HubSpot &rarr;</a>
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

function generateSectionHtml(section: DailyBriefingSection, currency: string): string {
  const entityWord = section.agentLabel === 'Atlas' ? 'deal' : 'lead';
  const findingCards = section.findings.map((f) => generateFindingCard(f, currency)).join('');

  const momentumLine =
    section.momentumCount > 0
      ? `<div style="
        padding: 10px 0;
        color: #059669;
        font-size: 14px;
        font-weight: 500;
      ">&#9679; ${section.momentumCount} ${entityWord}${section.momentumCount !== 1 ? 's' : ''} also showing momentum</div>`
      : '';

  return `
    <!-- Section: ${section.agentLabel} -->
    <div style="margin-top: 28px;">
      <!-- Section Header -->
      <div style="
        border-bottom: 2px solid #E5E7EB;
        padding-bottom: 10px;
        margin-bottom: 16px;
      ">
        <span style="
          font-size: 16px;
          font-weight: 600;
          color: #111827;
        ">${section.agentLabel}</span>
        <span style="
          font-size: 14px;
          color: #6B7280;
          margin-left: 8px;
        ">${section.agentDescription}</span>
        <span style="
          font-size: 13px;
          color: #9CA3AF;
          margin-left: 8px;
        ">(${section.findings.length} flagged)</span>
      </div>

      <!-- Finding Cards -->
      ${findingCards}

      <!-- Momentum Line -->
      ${momentumLine}

      <!-- View in Neloq CTA -->
      <div style="text-align: center; margin: 20px 0 8px 0;">
        <a href="${section.viewInNeloqUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          text-decoration: none;
          padding: 12px 28px;
          border-radius: 8px;
          font-size: 14px;
          font-weight: 500;
        " target="_blank">View ${section.agentLabel} Findings in Neloq</a>
      </div>
    </div>
  `;
}

export function generateDailyBriefingEmailHtml(params: DailyBriefingEmailParams): string {
  const { recipientName, sections, currency, settingsUrl } = params;

  const sectionHtml = sections.map((s) => generateSectionHtml(s, currency)).join('');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Neloq Daily Briefing</title>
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
        font-size: 16px;
        color: #111827;
        margin-bottom: 8px;
      ">Hi ${recipientName},</div>

      <!-- Intro -->
      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 4px;
        line-height: 1.6;
      ">Here's what changed in your pipeline yesterday.</div>

      <!-- Sections -->
      ${sectionHtml}

      <!-- Footer -->
      <div style="
        border-top: 1px solid #E5E7EB;
        padding-top: 20px;
        margin-top: 32px;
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
      <p style="margin: 0;">This is your daily briefing from Neloq.</p>
      <p style="margin: 8px 0 0 0;">
        To stop receiving these emails, turn off daily briefings from your
        <a href="${settingsUrl}" style="color: #6B7280; text-decoration: underline;">notification settings</a>.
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

export function generateDailyBriefingSubject(params: DailyBriefingEmailParams): string {
  const totalFindings = params.sections.reduce((sum, s) => sum + s.findings.length, 0);
  const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `Your Daily Briefing \u2014 ${totalFindings} signal${totalFindings !== 1 ? 's' : ''} flagged (${date})`;
}
