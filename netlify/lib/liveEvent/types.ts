import type { LiveRoomRecord } from '../liveRoom/types';

/** One foursome in an event: its live room, and what the board calls it. */
export interface EventGroupRef {
  /** The code of the group's own live room (`/api/live-room/:code`). */
  room: string;
  label: string;
}

/** Buy-ins per player, in dollars. Mirrors `EventPots` in `src/types.ts`. */
export interface EventPotsRecord {
  skins?: number;
  low?: number;
  net?: boolean;
}

export interface EventHoleRecord {
  number: number;
  par: number;
  strokeIndex?: number;
}

/**
 * An event: a name, the card everybody plays, what the field plays for, and
 * the live rooms of the groups in it. It holds no scores of its own — those
 * stay in each group's room, and the board reads them from there.
 */
export interface LiveEventRecord {
  adminTokenHash?: string;
  locked?: boolean;
  code: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  name: string;
  /** Absent = 'individual'. */
  format?: 'individual' | 'scramble';
  /** Scramble events only: minimum tee shots per player shared across teams. */
  minDrives?: number;
  course?: string;
  holes: EventHoleRecord[];
  slope?: number;
  rating?: number;
  ratingHoles?: number;
  pots: EventPotsRecord;
  groups: EventGroupRef[];
}

/** What a board is sent: the event, with each group's round read in beside it. */
export interface PublicLiveEvent extends Omit<LiveEventRecord, 'groups' | 'adminTokenHash'> {
  /** Composite version tag across the event and all active group rooms for `?since=` 204 polling. */
  syncTag?: string;
  groups: (EventGroupRef & {
    /** The group's trimmed round as its room holds it, or null once that room is gone. */
    round: Record<string, unknown> | null;
  })[];
}

export interface StoredEventEntry<T> {
  data: T;
  etag?: string;
}

export interface LiveEventEntry {
  record: LiveEventRecord;
  etag?: string;
}

export interface LiveEventStore {
  get(code: string): Promise<LiveEventRecord | null>;
  getWithMetadata?(code: string): Promise<StoredEventEntry<LiveEventRecord> | null>;
  /** Optional read returning an ETag so concurrent group joins can use compare-and-swap. */
  getWithEtag?(code: string): Promise<LiveEventEntry | null>;
  set(
    code: string,
    record: LiveEventRecord,
    options?: { onlyIfMatch?: string; onlyIfNew?: boolean }
  ): Promise<{ modified: boolean } | boolean | void>;
  delete(code: string): Promise<void>;
}

/** The one thing the event handler needs of the live-room store: reading a room (or its metadata). */
export interface RoomReader {
  get(code: string): Promise<LiveRoomRecord | null>;
  getMetadata?(code: string): Promise<{ expiresAt?: number; version?: number } | null>;
}
