/** Per-cell last-write-wins timestamps: holeNumber -> playerId -> ms epoch. */
export type ScoreTimestamps = Record<number, Record<string, number>>;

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
}

/** Public view returned to spectators and sync clients (never carries writeToken). */
export interface PublicLiveRoom {
  code: string;
  version: number;
  updatedAt: number;
  expiresAt: number;
  round: Record<string, unknown>;
  scoreTs: ScoreTimestamps;
}

export interface LiveRoomStore {
  get(code: string): Promise<LiveRoomRecord | null>;
  set(code: string, record: LiveRoomRecord): Promise<void>;
  delete(code: string): Promise<void>;
}
