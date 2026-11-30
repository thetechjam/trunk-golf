import type { Config, Context } from '@netlify/functions';
import { getDeployStore, getStore } from '@netlify/blobs';
import { createLiveRoomHandler } from '../lib/liveRoom/handler';
import type { LiveRoomRecord, LiveRoomStore } from '../lib/liveRoom/types';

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
    async set(code: string, record: LiveRoomRecord): Promise<void> {
      await store.setJSON(code, record, {
        metadata: { expiresAt: record.expiresAt, version: record.version },
      });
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
