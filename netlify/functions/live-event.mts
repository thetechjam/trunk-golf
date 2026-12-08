import type { Config, Context } from '@netlify/functions';
import { getDeployStore, getStore } from '@netlify/blobs';
import { createLiveEventHandler } from '../lib/liveEvent/handler';
import type { LiveEventRecord, LiveEventStore, RoomReader, StoredEventEntry } from '../lib/liveEvent/types';
import type { LiveRoomRecord } from '../lib/liveRoom/types';

// Deploy Previews and branch deploys keep their own stores, as live rooms do.
const blobs = (context: Context, name: string) =>
  context.deploy?.context === 'production'
    ? getStore({ name, consistency: 'strong' })
    : getDeployStore({ name, consistency: 'strong' });

function makeEventStore(context: Context): LiveEventStore {
  const store = blobs(context, 'trunk-live-events');
  return {
    async get(code) {
      const entry = await store.get(code, { type: 'json', consistency: 'strong' });
      return (entry as LiveEventRecord | null) ?? null;
    },
    async getWithMetadata(code): Promise<StoredEventEntry<LiveEventRecord> | null> {
      const entry = await store.getWithMetadata(code, { type: 'json', consistency: 'strong' });
      if (!entry?.data) return null;
      return { data: entry.data as LiveEventRecord, etag: entry.etag };
    },
    async getWithEtag(code) {
      const entry = await store.getWithMetadata(code, { type: 'json', consistency: 'strong' });
      if (!entry?.data) return null;
      return { record: entry.data as LiveEventRecord, etag: entry.etag };
    },
    async set(code, record, optionsOrEtag) {
      const onlyIfMatch = typeof optionsOrEtag === 'string' ? optionsOrEtag : optionsOrEtag?.onlyIfMatch;
      const res = await store.setJSON(code, record, {
        metadata: { expiresAt: record.expiresAt, version: record.version },
        ...(onlyIfMatch ? { onlyIfMatch } : {}),
      });
      return { modified: res.modified };
    },
    async delete(code) {
      await store.delete(code);
    },
  };
}

/** The same store `live-room.mts` writes, read only here. */
function makeRoomReader(context: Context): RoomReader {
  const store = blobs(context, 'trunk-live-rooms');
  return {
    async get(code) {
      const entry = await store.get(code, { type: 'json', consistency: 'strong' });
      return (entry as LiveRoomRecord | null) ?? null;
    },
    async getMetadata(code) {
      const entry = await store.getMetadata(code, { consistency: 'strong' });
      if (!entry) return null;
      const expiresAt = Number(entry.metadata?.expiresAt);
      const version = Number(entry.metadata?.version);
      return {
        ...(Number.isFinite(expiresAt) ? { expiresAt } : {}),
        ...(Number.isFinite(version) ? { version } : {}),
      };
    },
  };
}

export default (req: Request, context: Context) => {
  const handler = createLiveEventHandler({
    getStore: () => makeEventStore(context),
    getRooms: () => makeRoomReader(context),
  });
  return handler(req, context.params?.code);
};

export const config: Config = {
  path: ['/api/live-event', '/api/live-event/:code'],
  rateLimit: { windowLimit: 180, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
