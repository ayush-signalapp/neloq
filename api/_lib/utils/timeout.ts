/**
 * Shared timeout helpers for external requests.
 */

const DEFAULT_TIMEOUT_LABEL = 'Request';

export function getTimeoutMs(value: string | undefined, fallbackMs: number): number {
  if (!value) return fallbackMs;
  const parsed = parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return fallbackMs;
  return parsed;
}

export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string = DEFAULT_TIMEOUT_LABEL
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeoutId);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeoutId);
        reject(error);
      });
  });
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs: number,
  label: string = DEFAULT_TIMEOUT_LABEL
): Promise<Response> {
  const controller = new AbortController();
  const timeoutError = new Error(`${label} timed out after ${timeoutMs}ms`);
  const upstreamSignal = init.signal;

  const onUpstreamAbort = () => {
    controller.abort((upstreamSignal as AbortSignal).reason);
  };

  if (upstreamSignal) {
    if (upstreamSignal.aborted) {
      controller.abort((upstreamSignal as AbortSignal).reason);
    } else {
      upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    controller.abort(timeoutError);
  }, timeoutMs);

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason === timeoutError) {
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    if (upstreamSignal) {
      upstreamSignal.removeEventListener('abort', onUpstreamAbort);
    }
  }
}
