/**
 * Email template for signup invite codes
 *
 * Sent when an admin creates an invite for a new user to sign up
 */

import { getAppBaseUrl } from '../../shared/app-url.js';

export interface SignupInviteParams {
  recipientEmail: string;
  inviteCode: string;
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

const APP_URL = getAppBaseUrl();

export function generateSignupInviteHtml(params: SignupInviteParams): string {
  const { inviteCode, expiresAt } = params;
  const expirationText = formatExpirationDate(expiresAt);
  const signupUrl = `${APP_URL}/auth/signup`;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>You're Invited to Neloq</title>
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
      <div style="
        font-size: 18px;
        color: #111827;
        margin-bottom: 20px;
        font-weight: 600;
      ">You're invited to try Neloq</div>

      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        Use the invite code below to create your account. Neloq helps revenue teams identify at-risk deals and uncover hidden opportunities using agents they can deploy in 10 mins.
      </div>

      <!-- Invite Code -->
      <div style="
        text-align: center;
        margin-bottom: 28px;
      ">
        <div style="
          font-size: 13px;
          color: #6B7280;
          margin-bottom: 8px;
          text-transform: uppercase;
          letter-spacing: 1px;
        ">Your Invite Code</div>
        <div style="
          display: inline-block;
          background-color: #F3F4F6;
          border: 2px dashed #D1D5DB;
          border-radius: 8px;
          padding: 16px 32px;
          font-size: 32px;
          font-weight: 700;
          font-family: 'Courier New', Courier, monospace;
          color: #111827;
          letter-spacing: 6px;
        ">${inviteCode}</div>
      </div>

      <!-- CTA Button -->
      <div style="text-align: center; margin-bottom: 28px;">
        <a href="${signupUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          padding: 14px 32px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          font-size: 15px;
        ">Sign Up Now</a>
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
          This invite code expires on <strong>${expirationText}</strong>.
        </div>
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
        You received this email because you were invited to join Neloq.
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

export function generateSignupInviteSubject(): string {
  return "You're invited to try Neloq";
}
