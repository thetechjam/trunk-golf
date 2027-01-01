import { expect, it, vi } from 'vitest';
import { consumeDailyScanQuota, type QuotaStore } from './quota';

const start = Date.UTC(2026, 11, 31, 23, 59, 59);
const options = { limit: 50, now: () => start, deadlineMs: start + 3000 };
it('recomputes the UTC key and retry window after a lost create race', async () => {
  let time = start;
  const store = {
    getWithMetadata: vi.fn(async () => time === start ? null : { data: { count: 50 }, etag: 'v' }),
    setJSON: vi.fn(async () => { time += 1000; return { modified: false }; }),
  };
  expect(await consumeDailyScanQuota(store, { ...options, now: () => time })).toEqual({
    status: 'exceeded', retryAfterSec: 86400,
  });
  expect(store.setJSON).toHaveBeenCalledWith('2026-12-31', { count: 1, updatedAt: start }, { onlyIfNew: true });
  expect(store.getWithMetadata).toHaveBeenLastCalledWith('2027-01-01', { consistency: 'strong' });
});

it.each([false, undefined])('requires explicit modified:true and bounds attempts (%s)', async (modified) => {
  const store = {
    getWithMetadata: async () => ({ data: { count: 4 }, etag: 'v1' }),
    setJSON: vi.fn(async () => ({ modified })),
  };
  expect(await consumeDailyScanQuota(store as QuotaStore, { ...options, maxAttempts: 2 })).toEqual({ status: 'error' });
  expect(store.setJSON).toHaveBeenCalledTimes(2);
  expect(store.setJSON).toHaveBeenCalledWith('2026-12-31', { count: 5, updatedAt: start }, { onlyIfMatch: 'v1' });
});

it('bounds a hung read, including when the read later resolves', async () => {
  let finish!: (value: null) => void;
  const store = {
    getWithMetadata: () => new Promise<null>((resolve) => { finish = resolve; }),
    setJSON: vi.fn(),
  };
  expect(await consumeDailyScanQuota(store, { ...options, deadlineMs: start + 10 })).toEqual({ status: 'error' });
  finish(null);
  await Promise.resolve();
  expect(store.setJSON).not.toHaveBeenCalled();
});
