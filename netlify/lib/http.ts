import { createHash, timingSafeEqual } from 'node:crypto';

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

export const hasJsonContentType = (req: Request) =>
  req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json';

export async function readCappedBytes(req: Request, maxBytes: number): Promise<Uint8Array | 'too_large' | 'read_error'> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return 'too_large';
  if (!req.body) return new Uint8Array();
  try {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return 'too_large';
      }
      chunks.push(value);
    }
  } catch {
    return 'read_error';
  }
}

export async function readCappedJsonBody(
  req: Request, maxBytes: number, errorHeaders?: Record<string, string>
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; res: Response }> {
  const fail = (status: number, error: string) => ({
    ok: false as const,
    res: Response.json({ error }, { status, headers: {
      ...errorHeaders, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } }),
  });
  if (!hasJsonContentType(req)) return fail(415, 'Content-Type must be application/json.');
  const bytes = await readCappedBytes(req, maxBytes);
  if (bytes === 'too_large') return fail(413, 'Payload too large.');
  if (bytes === 'read_error') return fail(400, 'Could not read body.');
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (data && typeof data === 'object' && !Array.isArray(data)
      && !['__proto__', 'constructor', 'prototype'].some((key) => Object.hasOwn(data, key))) {
      return { ok: true, data };
    }
  } catch {
    // Invalid JSON and invalid UTF-8 share the same response.
  }
  return fail(400, 'Invalid JSON body.');
}
