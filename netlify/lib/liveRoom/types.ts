/** Per-cell last-write-wins timestamps: holeNumber -> playerId -> ms epoch. */
export type ScoreTimestamps = Record<number, Record<string, number>>;

/** Per-section / per-cell timestamps for non-score round fields. */
export interface SectionTimestamps {
  wolf?: Record<number, number>;
  junk?: Record<number, Record<string, number>>;
  bbb?: Record<number, Record<string, number>>;
  shots?: Record<number, Record<string, number>>;
  presses?: number;
  status?: number;
  meta?: number;
}

export interface LiveRoomRecord {
  code: string;
  writeToken: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  /** Round payload stored without private live credentials. */
  round: Record<string, unknown>;
  scoreTs: ScoreTimestamps;
  metaTs?: SectionTimestamps;
}

/** Public view returned to spectators and sync clients (never carries writeToken). */
export interface PublicLiveRoom {
  code: string;
  version: number;
  updatedAt: number;
  expiresAt: number;
  round: Record<string, unknown>;
  scoreTs: ScoreTimestamps;
  metaTs?: SectionTimestamps;
}

export interface StoredEntry<T> {
  data: T;
  etag?: string;
}

export interface LiveRoomStore {
  get(code: string): Promise<LiveRoomRecord | null>;
  getWithMetadata?(code: string): Promise<StoredEntry<LiveRoomRecord> | null>;
  set(
    code: string,
    record: LiveRoomRecord,
    options?: { onlyIfMatch?: string; onlyIfNew?: boolean }
  ): Promise<{ modified: boolean } | void>;
  delete(code: string): Promise<void>;
}
