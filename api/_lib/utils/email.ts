// Simplified email utility - no Resend dependency for now
export async function sendErrorAlert(error: Error, context: any): Promise<void> {
  // Log error instead of sending email in dev
  console.error('[Error Alert]', {
    message: error.message,
    stack: error.stack,
    context,
    timestamp: new Date().toISOString(),
  });
}
