import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'crypto';

type Bucket = { count: number; resetAtMs: number };

const buckets = new Map<string, Bucket>();

function nowMs(): number {
  return Date.now();
}

function maybeCleanup(now: number) {
  // Simple bound to avoid unbounded growth in long-lived serverless instances.
  if (buckets.size < 5000) return;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAtMs <= now) buckets.delete(key);
  }
}

export function getClientIp(req: VercelRequest): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim() !== '') {
    return xff.split(',')[0].trim();
  }
  if (Array.isArray(xff) && xff.length > 0) {
    return String(xff[0] || '')
      .split(',')[0]
      .trim();
  }

  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim() !== '') return realIp.trim();

  return req.socket?.remoteAddress || 'unknown';
}

export function hashIdentifier(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);
}

export function consumeRateLimit(
  key: string,
  opts: { max: number; windowMs: number; now?: number }
) {
  const now = opts.now ?? nowMs();
  const windowKey = `${opts.max}:${opts.windowMs}:${key}`;
  const existing = buckets.get(windowKey);

  if (!existing || existing.resetAtMs <= now) {
    const resetAtMs = now + opts.windowMs;
    buckets.set(windowKey, { count: 1, resetAtMs });
    maybeCleanup(now);
    return { allowed: true, remaining: Math.max(0, opts.max - 1), resetAtMs };
  }

  if (existing.count >= opts.max) {
    return { allowed: false, remaining: 0, resetAtMs: existing.resetAtMs };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, opts.max - existing.count),
    resetAtMs: existing.resetAtMs,
  };
}

type RateLimitResponse =
  | { mode: 'block'; status?: number; body?: unknown }
  | { mode: 'success'; status?: number; body: unknown };

/**
 * Best-effort rate limiting for public endpoints.
 *
 * NOTE: In-memory limits are per serverless instance and are not a substitute for
 * edge/WAF or a centralized store. Still useful to dampen bursts and mistakes.
 */
export function enforcePublicRateLimit(
  req: VercelRequest,
  res: VercelResponse,
  params: {
    action: string;
    max: number;
    windowMs: number;
    identifiers?: Array<{ type: 'email' | 'invite_code' | 'token' | 'generic'; value: string }>;
    response: RateLimitResponse;
  }
): boolean {
  const disabled =
    String(process.env.RATE_LIMIT_DISABLED || '')
      .toLowerCase()
      .trim() === 'true';
  if (disabled) return false;

  const ip = getClientIp(req);
  const keys: string[] = [`${params.action}:ip:${hashIdentifier(ip)}`];

  for (const ident of params.identifiers || []) {
    const v = ident.value.trim();
    if (!v) continue;
    keys.push(`${params.action}:${ident.type}:${hashIdentifier(v.toLowerCase())}`);
  }

  let worst: { resetAtMs: number } | null = null;
  for (const key of keys) {
    const decision = consumeRateLimit(key, { max: params.max, windowMs: params.windowMs });
    if (!decision.allowed) {
      if (!worst || decision.resetAtMs > worst.resetAtMs) worst = { resetAtMs: decision.resetAtMs };
    }
  }

  if (!worst) return false;

  const retryAfterSeconds = Math.max(1, Math.ceil((worst.resetAtMs - nowMs()) / 1000));
  res.setHeader('Retry-After', String(retryAfterSeconds));

  if (params.response.mode === 'success') {
    res.status(params.response.status ?? 200).json(params.response.body);
    return true;
  }

  res
    .status(params.response.status ?? 429)
    .json(params.response.body ?? { error: 'Too many requests' });
  return true;
}
