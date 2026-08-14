import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireAuth, type AuthResult } from './auth/middleware.js';
import { handleCors } from './cors.js';
import { initSentry, Sentry } from './sentry.js';

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';

type ApiHandlerContext = {
  auth: AuthResult | null;
};

type ApiHandler = (
  req: VercelRequest,
  res: VercelResponse,
  context: ApiHandlerContext
) => unknown | Promise<unknown>;

interface WithApiHandlerOptions {
  method?: ApiMethod;
  methods?: ApiMethod[];
  auth?: 'required' | 'none';
}

type AuthenticatedRequest = VercelRequest & { auth?: AuthResult };

export function getRequestAuth(req: VercelRequest): AuthResult {
  const auth = (req as AuthenticatedRequest).auth;
  if (!auth) {
    throw new Error(
      '[api-handler] Missing auth context on request. Use withApiHandler({ auth: "required" }).'
    );
  }
  return auth;
}

export function withApiHandler(options: WithApiHandlerOptions, handler: ApiHandler) {
  // Initialize Sentry once per cold start
  initSentry();

  const allowedMethods = options.method
    ? [options.method]
    : options.methods && options.methods.length > 0
      ? options.methods
      : null;

  const normalizedAllowedMethods = allowedMethods?.map((method) => method.toUpperCase());
  const requiresAuth = options.auth === 'required';

  return async function wrappedHandler(req: VercelRequest, res: VercelResponse) {
    if (handleCors(req, res)) return;

    if (normalizedAllowedMethods) {
      const method = String(req.method || '').toUpperCase();
      if (!normalizedAllowedMethods.includes(method)) {
        return res.status(405).json({ error: 'Method not allowed' });
      }
    }

    try {
      if (requiresAuth) {
        const auth = await requireAuth(req, res);
        if (!auth) return;

        // Set Sentry user context for this request
        Sentry.setUser({
          id: auth.user.id,
          email: auth.user.email,
          workspace_id: auth.workspaceId,
        });
        // Set workspace_id as a top-level tag for Sentry dashboard filtering
        Sentry.setTag('workspace_id', auth.workspaceId);

        (req as AuthenticatedRequest).auth = auth;
        return await handler(req, res, { auth });
      }

      return await handler(req, res, { auth: null });
    } catch (error) {
      // Capture unhandled exceptions with request context
      Sentry.captureException(error, {
        extra: {
          method: req.method,
          url: req.url,
          query: req.query,
        },
      });

      // Flush before Vercel kills the function — 2s safety timeout
      await Sentry.flush(2000);

      // Don't send a response if one was already started (e.g. streaming)
      if (!res.headersSent) {
        return res.status(500).json({
          error: 'Internal server error',
          message: 'An unexpected error occurred',
        });
      }
    }
  };
}
