import { getDeployStore, getStore } from '@netlify/blobs';
import type { Config, Context } from '@netlify/functions';
import { sweepStore } from '../lib/sweepLive/sweep';

export default async (_req: Request, context: Context) => {
  const open = context.deploy?.context && context.deploy.context !== 'production' ? getDeployStore : getStore;
  const [rooms, events] = await Promise.all(['trunk-live-rooms', 'trunk-live-events'].map((name) =>
    sweepStore(() => open({ name, consistency: 'strong' }))
  ));
  console.log(JSON.stringify({ rooms, events }));
};

export const config: Config = { schedule: '@daily' };
