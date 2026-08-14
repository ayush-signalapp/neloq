const DEFAULT_APP_BASE_URL = 'https://app.neloq.com';

function normalizeUrl(value?: string): string | null {
  if (typeof value !== 'string') return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  return trimmed.replace(/\/+$/, '');
}

function normalizeVercelProductionUrl(value?: string): string | null {
  const normalized = normalizeUrl(value);
  if (!normalized) return null;

  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }

  return `https://${normalized}`;
}

export function getAppBaseUrl(): string {
  const frontendUrl = normalizeUrl(process.env.FRONTEND_URL);
  if (frontendUrl) return frontendUrl;

  const appUrl = normalizeUrl(process.env.APP_URL);
  if (appUrl) return appUrl;

  const viteAppUrl = normalizeUrl(process.env.VITE_APP_URL);
  if (viteAppUrl) return viteAppUrl;

  const vercelUrl = normalizeVercelProductionUrl(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelUrl) return vercelUrl;

  return DEFAULT_APP_BASE_URL;
}
