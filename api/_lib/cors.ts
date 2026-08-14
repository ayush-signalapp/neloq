import { VercelRequest, VercelResponse } from '@vercel/node';

// Allowed origins for CORS (exact matches)
const STATIC_ALLOWED_ORIGINS = [
  'http://localhost:8080',
  'http://localhost:5173',
  'https://app.neloq.com',
];

function getEnvAllowedOrigins(): string[] {
  const rawOrigins = process.env.CORS_ALLOWED_ORIGINS;
  if (!rawOrigins) return [];

  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

const ENV_ALLOWED_ORIGINS = getEnvAllowedOrigins();

/**
 * Check if origin is allowed
 */
export function isAllowedOrigin(origin: string): boolean {
  // Exact match for static/env allowlists
  if (STATIC_ALLOWED_ORIGINS.includes(origin) || ENV_ALLOWED_ORIGINS.includes(origin)) {
    return true;
  }

  return false;
}

/**
 * Handle CORS preflight and set headers
 * Returns true if the request was a preflight (OPTIONS) and has been handled
 */
export function handleCors(req: VercelRequest, res: VercelResponse): boolean {
  const origin = req.headers.origin;

  const originAllowed = typeof origin === 'string' && isAllowedOrigin(origin);

  // Check if origin is allowed
  if (originAllowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }

  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');

  // Handle preflight request
  if (req.method === 'OPTIONS') {
    if (origin && !originAllowed) {
      res.status(403).json({ error: 'CORS origin not allowed' });
      return true;
    }
    res.status(200).end();
    return true;
  }

  return false;
}
