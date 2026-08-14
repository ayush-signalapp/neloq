import { Inngest, InngestMiddleware } from 'inngest';
import { initSentry, Sentry } from './sentry.js';

// For local development with vercel dev, we don't use event keys
// The Inngest Dev Server (npx inngest-cli@latest dev) handles local events
const isDev = process.env.NODE_ENV !== 'production';

// =============================================================================
// Sentry Middleware — captures errors from ALL Inngest functions automatically.
//
// - init():           runs once per cold start → initializes Sentry SDK
// - onFunctionRun():  runs per invocation → sets Sentry tags for the function
//   - transformOutput: captures step/function errors to Sentry
//   - beforeResponse:  flushes Sentry events before Vercel kills the process
// =============================================================================
const sentryMiddleware = new InngestMiddleware({
  name: 'Sentry Error Capture',
  init() {
    initSentry();

    return {
      onFunctionRun({ fn, ctx }) {
        // fn.id() is a method call (returns string), ctx uses camelCase runId
        const functionId = fn.id();
        Sentry.setTag('inngest_function', functionId);
        Sentry.setTag('inngest_run_id', ctx.runId);

        return {
          transformOutput({ result, step }) {
            if (result.error) {
              Sentry.captureException(result.error, {
                tags: {
                  inngest_function: functionId,
                  // step is Omit<OutgoingOp, "id"> — use displayName or name
                  inngest_step: step?.displayName ?? step?.name ?? 'function_level',
                },
                extra: {
                  run_id: ctx.runId,
                  event_name: ctx.event?.name,
                },
              });
            }
          },
          async beforeResponse() {
            // Vercel kills serverless functions immediately after the response.
            // Without flushing, buffered Sentry events from background functions
            // are silently dropped. 2s timeout matches the api-handler pattern.
            await Sentry.flush(2000);
          },
        };
      },
    };
  },
});

export const inngest = new Inngest({
  id: 'neloq-app',
  middleware: [sentryMiddleware],
  // Only use eventKey in production
  ...(isDev ? {} : { eventKey: process.env.INNGEST_EVENT_KEY }),
});
