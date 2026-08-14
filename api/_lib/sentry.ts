import * as Sentry from '@sentry/node';

let initialized = false;

/**
 * Initialize Sentry for the backend (Vercel serverless functions / Inngest workers).
 *
 * Guarded by a `initialized` flag so multiple entry points (e.g. two API
 * endpoints hitting the same warm instance) don't double-init.
 */
export function initSentry() {
  if (initialized) return;

  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,
    release: process.env.VERCEL_GIT_COMMIT_SHA || 'local',
    environment: process.env.VERCEL_ENV || 'development',

    // Performance: sample 10% of serverless invocations
    tracesSampleRate: 0.1,

    beforeSend(event) {
      const message = event.exception?.values?.[0]?.value || '';

      // HubSpot 429s are expected operational behavior — retried automatically.
      // Drop them to avoid noise and quota burn.
      if (message.includes('429') && message.toLowerCase().includes('hubspot')) {
        return null;
      }

      return event;
    },

    beforeBreadcrumb(breadcrumb) {
      // Scrub tokens from HTTP breadcrumbs so they don't leak to Sentry
      if (breadcrumb.category === 'http' && breadcrumb.data?.url) {
        const url: string = breadcrumb.data.url;
        if (url.includes('access_token') || url.includes('refresh_token')) {
          breadcrumb.data.url = url.replace(/token=[^&]+/g, 'token=[REDACTED]');
        }
      }
      return breadcrumb;
    },
  });

  initialized = true;
}

export { Sentry };
