import { validateRemoteEvent } from './roundValidate';
import { deleteEventAdminToken, getEventAdminToken, refreshEventAdminTokenExpiry, saveEventAdminToken } from './storage';
import type { EventFormat, EventPots, Hole, Round, RoundEvent } from './types';
import type { EventInfo } from './event';
import { groupLabel } from './event';
import { createLiveRoom, initialScoreTimestamps } from './liveSync';
import { isNative } from './native';
import { NEW_ORIGIN } from './oldHost';

const EVENT_TIMEOUT_MS = 9000;

const apiUrl = (path: string) => (isNative() ? `${NEW_ORIGIN}${path}` : path);
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

function parseRetryAfterMs(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs > 0) return Math.min(60_000, secs * 1000);
  return undefined;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = EVENT_TIMEOUT_MS,
  outerSignal?: AbortSignal
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onOuter = () => ctrl.abort();
  if (outerSignal?.aborted) ctrl.abort();
  else outerSignal?.addEventListener('abort', onOuter, { once: true });
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener('abort', onOuter);
  }
}

const EVENT_CODE_RE = /^[A-Z0-9]{6,12}$/;

/**
 * Parses `#event=CODE` from a URL hash. The key in any case, as the code
 * already is: a link read off a QR code, or retyped, can arrive in capitals.
 */
export function eventFromHash(hash: string): string | null {
  const clean = hash.trim().replace(/^#/, '');
  if (!clean) return null;
  const raw = [...new URLSearchParams(clean)].find(([k]) => k.toLowerCase() === 'event')?.[1];
  const code = raw?.trim().toUpperCase();
  return code && EVENT_CODE_RE.test(code) ? code : null;
}

/**
 * Extracts a valid event code from either a bare code (tolerating spaces or
 * hyphens, e.g. `ABCD-2345`) or a pasted invite URL (`https://trunk.golf/#event=ABCD2345`).
 */
export function parseEventCode(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    const fromHash = eventFromHash(trimmed.slice(hashIdx));
    if (fromHash) return fromHash;
  }
  if (trimmed.toLowerCase().includes('event=')) {
    const fromParam = eventFromHash(trimmed.slice(trimmed.toLowerCase().indexOf('event=')));
    if (fromParam) return fromParam;
  }
  const compact = trimmed.replace(/[\s-]+/g, '').toUpperCase();
  return EVENT_CODE_RE.test(compact) ? compact : null;
}

/** The link that opens an event's board, and from there a group's own card. */
export function eventShareUrl(base: string, code: string): string {
  return `${base.split('#')[0]}#event=${code.trim().toUpperCase()}`;
}

export type FetchEventResult =
  | { status: 'ok'; event: EventInfo }
  | { status: 'unchanged' }
  | { status: 'expired' }
  | { status: 'offline'; rateLimited?: boolean; retryAfterMs?: number };

export async function fetchEvent(
  code: string,
  since?: string,
  signal?: AbortSignal
): Promise<FetchEventResult> {
  if (isOffline()) return { status: 'offline' };
  try {
    const qs = since ? `?since=${encodeURIComponent(since)}` : '';
    const res = await fetchWithTimeout(
      apiUrl(`/api/live-event/${encodeURIComponent(code)}${qs}`),
      { cache: 'no-store' },
      EVENT_TIMEOUT_MS,
      signal
    );
    if (res.status === 204) return { status: 'unchanged' };
    if (res.status === 404 || res.status === 400) return { status: 'expired' };
    if (res.status === 429) {
      return { status: 'offline', rateLimited: true, retryAfterMs: parseRetryAfterMs(res) };
    }
    if (!res.ok) return { status: 'offline' };
    const event = validateRemoteEvent(await res.json());
    if (!event || event.code !== code) return { status: 'offline' };
    if (!signal?.aborted) refreshEventAdminTokenExpiry(code, event.expiresAt);
    return { status: 'ok', event };
  } catch {
    return { status: 'offline' };
  }
}

export type EventChange = { locked: boolean } | { remove: string };

export async function changeEvent(code: string, change: EventChange): Promise<
  { ok: true; event: EventInfo } | { ok: false; error: string }
> {
  const token = getEventAdminToken(code);
  const unauthorized = { ok: false, error: 'Organizer access is no longer available.' } as const;
  if (!token) return unauthorized;
  const failed = { ok: false, error: 'Could not update the event. Try again.' } as const;
  if (isOffline()) return failed;
  const removing = 'remove' in change;
  const query = removing ? `?room=${encodeURIComponent(change.remove)}` : '';
  try {
    const res = await fetchWithTimeout(apiUrl(`/api/live-event/${encodeURIComponent(code)}${query}`), {
      method: removing ? 'DELETE' : 'PATCH',
      headers: { 'content-type': 'application/json', 'x-event-admin-token': token },
      body: removing ? undefined : JSON.stringify(change),
    });
    const body = await res.json();
    if (res.status === 403 && body?.code === 'unauthorized') {
      if (getEventAdminToken(code) === token) deleteEventAdminToken(code);
      return unauthorized;
    }
    if (!res.ok) return failed;
    const event = validateRemoteEvent(body);
    if (!event || event.code !== code) return failed;
    refreshEventAdminTokenExpiry(code, event.expiresAt);
    return { ok: true, event };
  } catch {
    return failed;
  }
}

interface NewEvent {
  name: string;
  format?: EventFormat;
  minDrives?: number;
  course?: string;
  holes: Hole[];
  slope?: number;
  rating?: number;
  ratingHoles?: number;
  pots: EventPots;
}

export async function createEvent(
  event: NewEvent
): Promise<{ ok: true; code: string; adminTokenSaved: boolean } | { ok: false; error: string }> {
  if (isOffline()) {
    return { ok: false, error: 'Could not create the event. Check your signal and try again.' };
  }
  try {
    const res = await fetchWithTimeout(apiUrl('/api/live-event'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });
    if (!res.ok) {
      const msg = (await res.json().catch(() => null))?.error;
      return {
        ok: false,
        error: typeof msg === 'string' ? msg : 'Could not create the event. Check your signal and try again.',
      };
    }
    const data = await res.json();
    return typeof data.code === 'string' && EVENT_CODE_RE.test(data.code)
      ? { ok: true, code: data.code, adminTokenSaved: saveEventAdminToken(data.code, data.adminToken, data.expiresAt) }
      : { ok: false, error: 'Could not create the event. Check your signal and try again.' };
  } catch {
    return { ok: false, error: 'Could not create the event. Check your signal and try again.' };
  }
}

async function joinEvent(code: string, room: string, token: string, label: string): Promise<'ok' | 'expired' | 'offline' | 'locked' | 'unauthorized'> {
  if (isOffline()) return 'offline';
  try {
    const res = await fetchWithTimeout(apiUrl(`/api/live-event/${encodeURIComponent(code)}`), {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-live-token': token },
      body: JSON.stringify({ room, label }),
    });
    if (res.ok) return 'ok';
    const reason = (await res.json().catch(() => null))?.code;
    if (reason === 'event_locked') return 'locked';
    if (reason === 'unauthorized') return 'unauthorized';
    return res.status === 404 || reason === 'event_full' ? 'expired' : 'offline';
  } catch {
    return 'offline';
  }
}

/** The parts of a round that linking it to an event sets. */
export type EventLink = Pick<Round, 'live' | 'event'>;

export type LinkResult =
  | { ok: true; link: EventLink; adminTokenSaved?: boolean }
  /** `link` holds whatever was made before it failed, so a retry does not redo it. */
  | { ok: false; error: string; link: EventLink; adminTokenSaved?: boolean };

/**
 * Puts a round on its event's board.
 *
 * Three things have to exist, each needing signal: the round's own live room
 * (the board reads scores from it), the event (made by the first group, joined
 * by the rest), and the round's entry in the event. Each is made only if it is
 * missing, and what was made is handed back even on failure, so a group that
 * tees off in a dead spot can tap again by the second green and carry on from
 * where it stopped rather than making a second event.
 */
export async function linkRoundToEvent(round: Round): Promise<LinkResult> {
  const event = round.event;
  if (!event) return { ok: false, error: 'This round is not part of an event.', link: {} };

  let live = round.live;
  if (!live?.code || !live.token) {
    const made = await createLiveRoom(round);
    if (!made.ok) return { ok: false, error: made.error, link: { live, event } };
    live = { code: made.code, token: made.writeToken, scoreTs: initialScoreTimestamps(round) };
  }

  let adminTokenSaved: boolean | undefined;
  let linked: RoundEvent = event;
  if (!linked.code) {
    // Store holes in canonical hole-number order so a shotgun-rotated starting
    // group does not rotate the event card or skins carry order for other groups.
    const orderedHoles = [...round.holes].sort((a, b) => a.number - b.number);
    const minDrives =
      event.format === 'scramble' ? (round.options.scramble?.minDrives ?? event.minDrives) : undefined;
    const created = await createEvent({
      name: event.name,
      ...(event.format === 'scramble' ? { format: 'scramble' } : {}),
      ...(minDrives ? { minDrives } : {}),
      course: round.course,
      holes: orderedHoles,
      slope: round.slope,
      rating: round.rating,
      ratingHoles: round.ratingHoles,
      pots: event.pots,
    });
    if (!created.ok) {
      return {
        ok: false,
        error: created.error,
        link: { live, event },
      };
    }
    adminTokenSaved = created.adminTokenSaved;
    linked = { ...event, ...(minDrives ? { minDrives } : {}), code: created.code };
  }

  const joined = await joinEvent(linked.code as string, live.code, live.token!, groupLabel(round));
  if (joined !== 'ok') {
    return {
      ok: false,
      error:
        joined === 'locked' ? 'This event is locked to new groups.'
          : joined === 'unauthorized' ? 'This phone cannot add that live room.'
          : joined === 'expired'
          ? 'This event has ended or is full.'
          : 'Could not reach the event. Check your signal and try again.',
      link: { live, event: linked }, adminTokenSaved,
    };
  }
  return { ok: true, link: { live, event: linked }, adminTokenSaved };
}

/**
 * A round to open New Round on when joining an event: the event's course and
 * card, and nobody on it. Never saved — it only seeds the course fields.
 */
export function eventTemplate(info: EventInfo): Round {
  return {
    id: `event-template-${info.code}`,
    course: info.course,
    date: '',
    createdAt: 0,
    updatedAt: 0,
    players: [],
    holes: info.holes,
    games: [],
    options: { useNet: false, stablefordMode: 'standard', loneWolfMultiplier: 2, blindWolfMultiplier: 3, stakes: {} },
    slope: info.slope,
    rating: info.rating,
    ratingHoles: info.ratingHoles,
    scores: {},
    wolf: {},
    status: 'finished',
  };
}
