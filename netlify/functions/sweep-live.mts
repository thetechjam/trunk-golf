import { getDeployStore, getStore } from '@netlify/blobs';
import type { Config, Context } from '@netlify/functions';
import { sweepStore } from '../lib/sweepLive/sweep';

export default async (_req: Request, context: Context) => {
  const open = context.deploy?.context === 'production' ? getStore : getDeployStore;
  const results = await Promise.all(['trunk-live-rooms', 'trunk-live-events'].map((name) =>
    sweepStore(() => open({ name, consistency: 'strong' }))
  ));
  console.log(JSON.stringify(results));
};

export const config: Config = { schedule: '@daily' };
