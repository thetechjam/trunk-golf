/**
 * CORS allowlist for native Capacitor shells (iOS `capacitor://localhost`,
 * Android `https://localhost`, dev `http://localhost`) and the production web
 * origin (`https://trunk.golf`).
 */
const ALLOWED_ORIGINS = new Set<string>([
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
  'https://trunk.golf',
]);

const ALLOW_HEADERS = 'content-type, x-live-token';
const PREFLIGHT_MAX_AGE = '86400';

/** Checks whether a raw `Origin` header value is in the allowed origin set. */
export function isAllowedCorsOrigin(origin: string | null | undefined): boolean {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin.trim());
}

/** Returns the allowed `Origin` to echo, or `null` if absent or disallowed. */
export function allowedCorsOrigin(req: Request): string | null {
  const origin = req.headers.get('origin')?.trim();
  if (!origin) return null;
  return ALLOWED_ORIGINS.has(origin) ? origin : null;
}

/** Builds a 204 preflight response for `OPTIONS` requests. */
export function corsPreflightResponse(req: Request, allowMethods: string, allowHeaders = ALLOW_HEADERS): Response {
  const headers = new Headers({
    vary: 'Origin',
    'access-control-allow-methods': allowMethods,
    'access-control-allow-headers': allowHeaders,
    'access-control-max-age': PREFLIGHT_MAX_AGE,
  });
  const origin = allowedCorsOrigin(req);
  if (origin) {
    headers.set('access-control-allow-origin', origin);
  }
  return new Response(null, { status: 204, headers });
}

/** Attaches `Access-Control-Allow-Origin` and `Vary: Origin` when an allowed Origin is present. */
export function withCorsHeaders(req: Request, res: Response): Response {
  const origin = allowedCorsOrigin(req);
  if (!origin) return res;
  const headers = new Headers(res.headers);
  headers.set('access-control-allow-origin', origin);
  const existingVary = headers.get('vary');
  if (!existingVary) {
    headers.set('vary', 'Origin');
  } else if (!existingVary.split(',').some((v) => v.trim().toLowerCase() === 'origin')) {
    headers.set('vary', `${existingVary}, Origin`);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export const EVENT_ALLOW_HEADERS = 'content-type, x-live-token, x-event-admin-token';

export function isAllowedWriteOrigin(req: Request): boolean {
  const raw = req.headers.get('origin');
  if (raw === null) return true;
  const origin = raw.trim();
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const target = new URL(req.url);
    return (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && target.protocol === 'http:'))
      && !parsed.username && !parsed.password && !parsed.search && !parsed.hash
      && parsed.pathname === '/' && parsed.origin === origin && parsed.host === target.host;
  } catch {
    return false;
  }
}
