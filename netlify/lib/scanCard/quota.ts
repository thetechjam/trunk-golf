export const DEFAULT_DAILY_SCAN_LIMIT = 50;
export const QUOTA_BUDGET_MS = 3_000;

export interface QuotaStore {
  getWithMetadata(key: string, options: { consistency: 'strong' }): Promise<{ data: unknown; etag?: string } | null>;
  setJSON(key: string, data: { count: number; updatedAt: number },
    options: { onlyIfNew: true } | { onlyIfMatch: string }): Promise<{ modified: boolean }>;
}

export interface QuotaOptions {
  limit: number;
  now: () => number;
  deadlineMs: number;
  maxAttempts?: number;
}

export type QuotaResult = { status: 'allowed' } | { status: 'exceeded'; retryAfterSec: number } | { status: 'error' };

export async function consumeDailyScanQuota(
  store: QuotaStore, { limit, now, deadlineMs, maxAttempts = 12 }: QuotaOptions
): Promise<QuotaResult> {
  const error = { status: 'error' } as const;
  const budget = deadlineMs - now();
  if (budget <= 0 || !Number.isSafeInteger(limit) || limit < 1) return error;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<QuotaResult>((resolve) => {
    timer = setTimeout(() => { timedOut = true; resolve(error); }, budget);
  });
  async function attempt(): Promise<QuotaResult> {
    for (let i = 0; i < maxAttempts; i++) {
      const ts = now();
      if (timedOut || ts >= deadlineMs) break;
      const key = new Date(ts).toISOString().slice(0, 10);
      const midnight = Date.parse(key) + 86_400_000;
      const entry = await store.getWithMetadata(key, { consistency: 'strong' });
      const readAt = now();
      if (timedOut || readAt >= deadlineMs) break;
      if (readAt >= midnight) continue;
      let count = 0;
      let condition: { onlyIfNew: true } | { onlyIfMatch: string } = { onlyIfNew: true };
      if (entry !== null) {
        const { etag, data } = entry;
        if (typeof etag !== 'string' || !etag.trim() || !data || typeof data !== 'object'
          || Array.isArray(data) || !('count' in data) || !Object.hasOwn(data, 'count') || typeof data.count !== 'number'
          || !Number.isSafeInteger(data.count) || data.count < 0) return error;
        count = data.count;
        if (count >= limit) return { status: 'exceeded', retryAfterSec: Math.ceil((midnight - ts) / 1000) };
        condition = { onlyIfMatch: etag };
      }
      try {
        const res = await store.setJSON(key, { count: count + 1, updatedAt: ts }, condition);
        if (timedOut || now() >= deadlineMs) break;
        if (res?.modified === true) return { status: 'allowed' };
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 409 && status !== 412) return error;
      }
      const delay = 5 + Math.floor(Math.random() * 21);
      if (i + 1 >= maxAttempts || timedOut || now() + delay >= deadlineMs) break;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return error;
  }
  try {
    return await Promise.race([attempt(), timeout]);
  } catch {
    return error;
  } finally {
    clearTimeout(timer!);
  }
}
