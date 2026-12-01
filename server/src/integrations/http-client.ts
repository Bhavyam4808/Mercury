export interface RetryFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  init?: RequestInit;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Fetches JSON with AbortController timeout and exponential backoff + jitter.
 */
export async function fetchJsonWithRetry<T = unknown>(
  url: string,
  options: RetryFetchOptions = {}
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 150;
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;

  let lastError: Error = new Error("Fetch failed");

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { ...options.init, signal: controller.signal });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        if (attempt < maxRetries && isRetryableStatus(res.status)) {
          lastError = err;
          const jitter = Math.floor(Math.random() * 50);
          await sleepFn(baseDelayMs * Math.pow(2, attempt) + jitter);
          continue;
        }
        throw err;
      }
      return (await res.json()) as T;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const jitter = Math.floor(Math.random() * 50);
        await sleepFn(baseDelayMs * Math.pow(2, attempt) + jitter);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}
