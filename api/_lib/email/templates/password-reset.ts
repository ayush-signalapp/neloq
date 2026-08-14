/**
 * Email template for password reset
 *
 * Sent when a user requests to reset their password
 */

export interface PasswordResetParams {
  resetUrl: string;
}

export function generatePasswordResetHtml(params: PasswordResetParams): string {
  const { resetUrl } = params;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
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
      ">Reset your password</div>

      <div style="
        font-size: 15px;
        color: #374151;
        margin-bottom: 28px;
        line-height: 1.6;
      ">
        We received a request to reset your password. Click the button below to choose a new one. If you didn't make this request, you can safely ignore this email.
      </div>

      <!-- CTA Button -->
      <div style="text-align: center; margin-bottom: 28px;">
        <a href="${resetUrl}" style="
          display: inline-block;
          background-color: #292524;
          color: #FFFFFF;
          padding: 14px 32px;
          border-radius: 8px;
          text-decoration: none;
          font-weight: 600;
          font-size: 15px;
        ">Reset Password</a>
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
          This link will expire in <strong>1 hour</strong>. After that, you'll need to request a new reset.
        </div>
      </div>

      <!-- Alternative Link -->
      <div style="
        font-size: 13px;
        color: #6B7280;
        margin-bottom: 24px;
        line-height: 1.5;
      ">
        If the button above doesn't work, copy and paste this link into your browser:<br/>
        <a href="${resetUrl}" style="color: #292524; word-break: break-all;">${resetUrl}</a>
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
        You received this email because a password reset was requested for your Neloq account.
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

export function generatePasswordResetSubject(): string {
  return 'Reset your Neloq password';
}
