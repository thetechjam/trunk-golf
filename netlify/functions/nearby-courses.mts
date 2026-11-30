import type { Config } from '@netlify/functions';
import { createNearbyCoursesHandler } from '../lib/nearbyCourses/handler';

const handler = createNearbyCoursesHandler();

export default (req: Request) => handler(req);

export const config: Config = {
  path: '/api/nearby-courses',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
