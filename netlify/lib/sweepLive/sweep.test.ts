import { expect, it, vi } from 'vitest';
import { sweepStore, SWEEP_GRACE_MS } from './sweep';

it('skips metadata inside grace and strongly rechecks even expired metadata before deletion', async () => {
  const now = 1_000_000;
  const boundary = now - SWEEP_GRACE_MS;
  const del = vi.fn();
  const get = vi.fn(async (key: string) => ({
    expiresAt: key === 'renewed' ? now + 1 : key === 'boundary' ? boundary : key === 'invalid' ? NaN : 0,
  }));
  const stats = await sweepStore(() => ({
    async *list(options) {
      expect(options).toEqual({ paginate: true });
      yield { blobs: [{ key: 'active' }, { key: 'grace' }, { key: 'renewed' }] };
      yield { blobs: [{ key: 'boundary' }, { key: 'invalid' }, { key: 'expired' }] };
    },
    async getMetadata(key, options) {
      expect(options).toEqual({ consistency: 'strong' });
      return { metadata: { expiresAt: key === 'active' ? now + 1 : key === 'grace' ? boundary : 0 } };
    },
    get, delete: del,
  }), () => now);
  expect(get).toHaveBeenCalledTimes(4);
  expect(get).toHaveBeenCalledWith('renewed', { type: 'json', consistency: 'strong' });
  expect(del.mock.calls).toEqual([['expired']]);
  expect(stats).toEqual({ checked: 6, deleted: 1, skippedActive: 4, errors: 1, incomplete: false });
});

it('skips a blob that vanished between the metadata check and final read', async () => {
  const del = vi.fn();
  const stats = await sweepStore(() => ({
    async *list() { yield { blobs: [{ key: 'gone' }] }; },
    getMetadata: async () => ({ metadata: { expiresAt: 0 } }),
    get: async () => null,
    delete: del,
  }));
  expect(stats).toEqual({ checked: 1, deleted: 0, skippedActive: 0, errors: 0, incomplete: false });
  expect(del).not.toHaveBeenCalled();
});

it('isolates listing failures and abandons slow stores without a late delete', async () => {
  const del = vi.fn();
  let finish!: (v: unknown) => void;
  const store = {
    async *list() { yield { blobs: [{ key: 'old' }] }; },
    getMetadata: async () => null,
    get: () => new Promise((resolve) => { finish = resolve; }),
    delete: del,
  };
  const [broken, slow] = await Promise.all([
    sweepStore(() => ({ ...store, list() { throw Error('private'); } })),
    sweepStore(() => store, Date.now, 25),
  ]);
  expect(broken).toMatchObject({ errors: 1, incomplete: true });
  expect(slow).toMatchObject({ checked: 1, incomplete: true });
  finish({ expiresAt: 0 });
  await Promise.resolve();
  expect(del).not.toHaveBeenCalled();
});
