import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ConfigSchema = z.object({
  signingKey: z.string().min(1, 'Signing key is required'),
  eventKey: z.string().optional(),
  apiUrl: z.string().url().default('https://api.inngest.com'),
  eventUrl: z.string().url().default('https://inn.gs'),
  env: z.string().optional(),
  appId: z.literal('neloq-app').default('neloq-app'),
});

export type Config = z.infer<typeof ConfigSchema>;
export type InngestEnv = 'staging' | 'production';

let cachedConfig: Config | null = null;
let cachedEnv: InngestEnv | null = null;

/**
 * Parse a simple KEY=VALUE .env file into a record.
 * Handles comments, empty lines, and optional quoting.
 */
function parseEnvFile(filePath: string): Record<string, string> {
  let content: string;
  try {
    content = readFileSync(filePath, 'utf-8');
  } catch {
    return {};
  }

  const vars: Record<string, string> = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let value = trimmed.slice(eqIdx + 1).trim();
    // Strip surrounding quotes
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    vars[key] = value;
  }
  return vars;
}

/**
 * Resolve the .env.inngest file path.
 * Tries multiple strategies to find the project root.
 */
function findEnvFile(): string {
  // Strategy 1: Walk up from CLI tool directory
  if (typeof import.meta.dirname === 'string') {
    return resolve(import.meta.dirname, '..', '..', '..', '.env.inngest');
  }
  // Strategy 2: Use cwd (works when run from project root via npm scripts)
  return resolve(process.cwd(), '.env.inngest');
}

/**
 * Load configuration for the specified environment.
 *
 * Resolution order:
 * 1. --env flag (passed as targetEnv parameter)
 * 2. INNGEST_DEFAULT_ENV from .env.inngest
 * 3. Falls back to 'staging'
 *
 * Keys are read from .env.inngest as:
 *   INNGEST_{STAGING|PRODUCTION}_SIGNING_KEY
 *   INNGEST_{STAGING|PRODUCTION}_EVENT_KEY
 *
 * If .env.inngest doesn't exist, falls back to process.env:
 *   INNGEST_SIGNING_KEY, INNGEST_EVENT_KEY
 */
export function loadConfig(targetEnv?: string): Config {
  const envFile = parseEnvFile(findEnvFile());

  // Resolve which environment to use
  const envName = (
    targetEnv ||
    envFile.INNGEST_DEFAULT_ENV ||
    'staging'
  ).toLowerCase() as InngestEnv;

  if (envName !== 'staging' && envName !== 'production') {
    throw new Error(`Invalid environment: "${envName}". Must be "staging" or "production".`);
  }

  // If we already loaded this exact env, return cached
  if (cachedConfig && cachedEnv === envName) return cachedConfig;

  const prefix = envName.toUpperCase(); // STAGING or PRODUCTION

  // Try .env.inngest first, fall back to plain env vars
  const signingKey = envFile[`INNGEST_${prefix}_SIGNING_KEY`] || process.env.INNGEST_SIGNING_KEY;
  const eventKey = envFile[`INNGEST_${prefix}_EVENT_KEY`] || process.env.INNGEST_EVENT_KEY;

  cachedConfig = ConfigSchema.parse({
    signingKey,
    eventKey: eventKey || undefined,
    apiUrl: process.env.INNGEST_API_URL || 'https://api.inngest.com',
    eventUrl: process.env.INNGEST_EVENT_URL || 'https://inn.gs',
    env: envName,
    appId: 'neloq-app',
  });
  cachedEnv = envName;

  return cachedConfig;
}
