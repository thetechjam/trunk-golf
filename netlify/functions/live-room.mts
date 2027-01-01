import type { Config, Context } from '@netlify/functions';
import { getDeployStore, getStore } from '@netlify/blobs';
import { createLiveRoomHandler } from '../lib/liveRoom/handler';
import type { LiveRoomRecord, LiveRoomStore, StoredEntry } from '../lib/liveRoom/types';

function makeBlobStore(context: Context): LiveRoomStore {
  // Isolate Deploy Previews & branch deploys from production live rooms.
  const store =
    context.deploy?.context === 'production'
      ? getStore({ name: 'trunk-live-rooms', consistency: 'strong' })
      : getDeployStore({ name: 'trunk-live-rooms', consistency: 'strong' });

  return {
    async get(code: string): Promise<LiveRoomRecord | null> {
      const entry = await store.get(code, { type: 'json', consistency: 'strong' });
      return (entry as LiveRoomRecord | null) ?? null;
    },
    async getWithMetadata(code: string): Promise<StoredEntry<LiveRoomRecord> | null> {
      const entry = await store.getWithMetadata(code, { type: 'json', consistency: 'strong' });
      if (!entry?.data) return null;
      return { data: entry.data as LiveRoomRecord, etag: entry.etag };
    },
    async set(
      code: string,
      record: LiveRoomRecord,
      options?: { onlyIfMatch?: string; onlyIfNew?: boolean }
    ): Promise<{ modified: boolean }> {
      const res = await store.setJSON(code, record, {
        metadata: { expiresAt: record.expiresAt, version: record.version },
        ...(options?.onlyIfNew ? { onlyIfNew: true } : options?.onlyIfMatch ? { onlyIfMatch: options.onlyIfMatch } : {}),
      });
      return { modified: res.modified };
    },
    async delete(code: string): Promise<void> {
      await store.delete(code);
    },
  };
}

export default (req: Request, context: Context) => {
  const handler = createLiveRoomHandler({ getStore: () => makeBlobStore(context) });
  return handler(req, context.params?.code);
};

export const config: Config = {
  path: ['/api/live-room', '/api/live-room/:code'],
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
