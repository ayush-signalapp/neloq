type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

function getLogLevel(): LogLevel {
  const raw = (process.env.LOG_LEVEL || '').toLowerCase().trim();
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error' || raw === 'silent')
    return raw;
  return 'info';
}

export function isDebugEnabled(): boolean {
  return getLogLevel() === 'debug';
}

/**
 * Debug logging helper.
 * Production should not emit request bodies, tokens, or environment presence by default.
 */
export function debugLog(message: string, meta?: unknown): void {
  if (!isDebugEnabled()) return;
  if (meta === undefined) {
    // eslint-disable-next-line no-console
    console.log(message);
    return;
  }
  // eslint-disable-next-line no-console
  console.log(message, meta);
}
