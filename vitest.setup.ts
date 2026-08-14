// =============================================================================
// Browser API polyfills for jsdom (used by Radix UI components)
// Only applied when running in jsdom environment (not Node)
// =============================================================================

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

// Element-based polyfills only when DOM is available (jsdom, not Node)
if (typeof globalThis.Element !== 'undefined') {
  if (typeof Element.prototype.hasPointerCapture === 'undefined') {
    Element.prototype.hasPointerCapture = () => false;
  }

  if (typeof Element.prototype.scrollIntoView === 'undefined') {
    Element.prototype.scrollIntoView = () => {};
  }
}

// =============================================================================
// Environment variable defaults for tests
// =============================================================================

// Ensure tests that touch CRM token refresh logic have an encryption key available.
// (Production must provide a real key via INTEGRATIONS_TOKEN_ENCRYPTION_KEY.)
if (!process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY) {
  process.env.INTEGRATIONS_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
}

// Some modules create a Supabase client during tests; provide a harmless placeholder.
if (!process.env.SUPABASE_ANON_KEY) {
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
}

// Used by /api/findings/email-feedback (HMAC signing); tests should not depend on service-role secrets.
if (!process.env.FEEDBACK_HMAC_SECRET) {
  process.env.FEEDBACK_HMAC_SECRET = 'test-feedback-hmac-secret';
}

// Resend client is instantiated at module scope in api/_lib/email/resend.ts;
// provide a placeholder so tests that transitively import it don't crash in CI.
if (!process.env.RESEND_API_KEY) {
  process.env.RESEND_API_KEY = 're_test_placeholder';
}
