import * as Sentry from '@sentry/react';
// NOTE: These React hooks are imported as VALUES to pass as config to the Sentry integration.
// They are NOT called here — Sentry's integration calls them internally inside React components.
// This is a documented Sentry pattern, not a hooks-rules violation.
// See: https://docs.sentry.io/platforms/javascript/guides/react/features/react-router/#react-router-v6
import { useEffect } from 'react';
import {
  useLocation,
  useNavigationType,
  createRoutesFromChildren,
  matchRoutes,
} from 'react-router-dom';

export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return; // Skip in local dev if DSN not set

  Sentry.init({
    dsn,
    release: import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA || 'local',
    environment: import.meta.env.VITE_VERCEL_ENV || 'development',

    // Performance: sample 10% of page-load / navigation transactions
    tracesSampleRate: 0.1,

    // Only send errors in production builds, not local dev
    enabled: import.meta.env.PROD,

    integrations: [
      Sentry.reactRouterV6BrowserTracingIntegration({
        useEffect,
        useLocation,
        useNavigationType,
        createRoutesFromChildren,
        matchRoutes,
      }),
    ],

    // Filter out known browser noise that isn't actionable
    ignoreErrors: [
      // Browser layout observer — fires constantly, not a real error
      'ResizeObserver loop',
      'ResizeObserver loop completed with undelivered notifications',
      // Chrome extensions injecting errors into the page
      /^chrome-extension:\/\//,
      // Network errors caused by user connectivity — not our bug
      'Failed to fetch',
      'NetworkError',
      'Load failed',
    ],

    beforeSend(event) {
      // Safety net: don't send events from localhost even if enabled flag is wrong
      if (typeof window !== 'undefined' && window.location.hostname === 'localhost') {
        return null;
      }
      return event;
    },
  });
}

export { Sentry };
