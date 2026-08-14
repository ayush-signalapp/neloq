/**
 * Email template for access request notifications
 *
 * Sent to admin (hey@neloq.com) when someone submits a request access form
 */

export interface AccessRequestNotificationParams {
  name: string;
  email: string;
  currentCrm: string | null;
  openToCall: boolean;
}

export function generateAccessRequestNotificationHtml(
  params: AccessRequestNotificationParams
): string {
  const { name, email, currentCrm, openToCall } = params;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New Access Request</title>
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
      ">Access Request</div>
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
      ">New access request from ${name}</div>

      <!-- Details Table -->
      <table style="
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 24px;
      ">
        <tr>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #6B7280;
            border-bottom: 1px solid #E5E7EB;
            width: 120px;
          ">Name</td>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #111827;
            font-weight: 500;
            border-bottom: 1px solid #E5E7EB;
          ">${name}</td>
        </tr>
        <tr>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #6B7280;
            border-bottom: 1px solid #E5E7EB;
          ">Email</td>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #111827;
            font-weight: 500;
            border-bottom: 1px solid #E5E7EB;
          "><a href="mailto:${email}" style="color: #2563EB; text-decoration: none;">${email}</a></td>
        </tr>
        <tr>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #6B7280;
            border-bottom: 1px solid #E5E7EB;
          ">Current CRM</td>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #111827;
            font-weight: 500;
            border-bottom: 1px solid #E5E7EB;
          ">${currentCrm || 'Not specified'}</td>
        </tr>
        <tr>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #6B7280;
          ">Open to call</td>
          <td style="
            padding: 12px 16px;
            font-size: 14px;
            color: #111827;
            font-weight: 500;
          ">${openToCall ? 'Yes' : 'No'}</td>
        </tr>
      </table>

      <div style="
        font-size: 13px;
        color: #6B7280;
      ">
        To send an invite, use the admin API or dashboard.
      </div>
    </div>

    <!-- Email Footer -->
    <div style="
      text-align: center;
      padding: 20px;
      font-size: 12px;
      color: #9CA3AF;
    ">
      <p style="margin: 0;">Neloq Admin Notification</p>
    </div>
  </div>
</body>
</html>
  `.trim();
}

export function generateAccessRequestSubject(name: string): string {
  return `New access request from ${name}`;
}
