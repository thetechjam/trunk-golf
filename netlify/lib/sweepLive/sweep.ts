// Writers refuse expired records on every attempt. Wait out any writer
// that could have read an unexpired version before deleting unconditionally.
export const SWEEP_GRACE_MS = 5 * 60 * 1000;

interface SweepStore {
  list(options: { paginate: true }): AsyncIterable<{ blobs: { key: string }[] }>;
  getMetadata(key: string, options: { consistency: 'strong' }): Promise<{ metadata?: { expiresAt?: unknown } } | null>;
  get(key: string, options: { consistency: 'strong'; type: 'json' }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

export async function sweepStore(open: () => SweepStore, now = Date.now, budgetMs = 10_000) {
  const counts = { checked: 0, deleted: 0, skippedActive: 0, errors: 0, incomplete: false };
  const deadline = now() + budgetMs;
  const outOfTime = () => counts.incomplete || now() >= deadline;
  async function run() {
    try {
      const store = open();
      for await (const page of store.list({ paginate: true })) {
        for (const { key } of page.blobs) {
          if (outOfTime()) { counts.incomplete = true; return; }
          counts.checked++;
          try {
            const meta = await store.getMetadata(key, { consistency: 'strong' });
            const expiry = meta?.metadata?.expiresAt;
            if (typeof expiry === 'number' && expiry >= now() - SWEEP_GRACE_MS) {
              counts.skippedActive++;
              continue;
            }
            if (outOfTime()) { counts.incomplete = true; return; }
            const record = await store.get(key, { type: 'json', consistency: 'strong' }) as { expiresAt?: unknown } | null;
            if (outOfTime()) { counts.incomplete = true; return; }
            if (record === null) continue;
            const expiresAt = record.expiresAt;
            if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) counts.errors++;
            else if (expiresAt < now() - SWEEP_GRACE_MS) {
              await store.delete(key);
              counts.deleted++;
            } else counts.skippedActive++;
          } catch {
            counts.errors++;
          }
        }
        if (outOfTime()) { counts.incomplete = true; return; }
      }
    } catch {
      counts.errors++;
      counts.incomplete = true;
    }
  }
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => { counts.incomplete = true; resolve(); }, budgetMs);
  });
  await Promise.race([run(), timeout]);
  clearTimeout(timer!);
  return { ...counts };
}
