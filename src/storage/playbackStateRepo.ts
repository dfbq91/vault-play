import type {
  PlaybackState,
  QueueItem,
  RepeatMode,
  SourceContextType,
} from "../types/domain";
import {
  dbGetAllAsync,
  dbGetFirstAsync,
  dbRunAsync,
  dbWithTransactionAsync,
  type SqlExecutor,
  type SqlParam,
} from "./schema";

interface PlaybackStateRow {
  current_song_id: string | null;
  is_playing: number;
  position_ms: number;
  shuffle_enabled: number;
  repeat_mode: string;
  source_type: string;
  source_label: string;
  history_json: string;
}

interface QueueItemRow {
  queue_item_id: string;
  song_id: string;
}

const VALID_REPEAT_MODES = new Set<RepeatMode>(["off", "all", "one"]);
const VALID_SOURCE_TYPES = new Set<SourceContextType>([
  "library",
  "album",
  "artist",
  "genre",
  "folder",
  "search",
]);

// 200 rows * 3 bind params = 600 params (safely under SQLite's 999 parameter limit)
const QUEUE_INSERT_BATCH_SIZE = 200;

const UPSERT_PLAYBACK_STATE_SQL = `INSERT INTO playback_state (
  id, current_song_id, is_playing, position_ms, shuffle_enabled,
  repeat_mode, source_type, source_label, history_json
) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  current_song_id = excluded.current_song_id,
  is_playing = excluded.is_playing,
  position_ms = excluded.position_ms,
  shuffle_enabled = excluded.shuffle_enabled,
  repeat_mode = excluded.repeat_mode,
  source_type = excluded.source_type,
  source_label = excluded.source_label,
  history_json = excluded.history_json`;

function buildPlaybackStateParams(state: PlaybackState): SqlParam[] {
  return [
    state.currentSongId,
    state.isPlaying ? 1 : 0,
    Math.max(0, Math.round(state.positionMs)),
    state.shuffleEnabled ? 1 : 0,
    state.repeatMode,
    state.sourceContext.type,
    state.sourceContext.label,
    JSON.stringify(state.historySongIds),
  ];
}

function buildQueueBatchInsert(
  items: readonly QueueItem[],
  startOffset: number
): { sql: string; params: SqlParam[] } {
  const placeholders: string[] = [];
  const params: SqlParam[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    placeholders.push("(?, ?, ?)");
    params.push(startOffset + i, item.queueItemId, item.songId);
  }
  return {
    sql: `INSERT INTO queue_items (position, queue_item_id, song_id) VALUES ${placeholders.join(", ")}`,
    params,
  };
}

function parseRepeatMode(raw: string): RepeatMode {
  return VALID_REPEAT_MODES.has(raw as RepeatMode)
    ? (raw as RepeatMode)
    : "off";
}

function parseSourceType(raw: string): SourceContextType {
  return VALID_SOURCE_TYPES.has(raw as SourceContextType)
    ? (raw as SourceContextType)
    : "library";
}

function parseHistory(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string");
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function mapLoadedPlaybackState(
  row: PlaybackStateRow,
  queueRows: QueueItemRow[]
): PlaybackState {
  const upNext: QueueItem[] = queueRows.map((q) => ({
    queueItemId: q.queue_item_id,
    songId: q.song_id,
  }));

  return {
    currentSongId: row.current_song_id,
    upNext,
    historySongIds: parseHistory(row.history_json),
    isPlaying: row.is_playing === 1,
    positionMs: Math.max(0, row.position_ms),
    shuffleEnabled: row.shuffle_enabled === 1,
    repeatMode: parseRepeatMode(row.repeat_mode),
    sourceContext: {
      type: parseSourceType(row.source_type),
      label: row.source_label,
    },
  };
}

export interface SavePlaybackStateOptions {
  /** Set false when only metadata (isPlaying, position, repeatMode, etc.) changed to skip rewriting all queue_items rows. */
  persistQueue?: boolean;
}

export function savePlaybackState(
  db: SqlExecutor,
  state: PlaybackState,
  options?: SavePlaybackStateOptions
): void {
  const shouldPersistQueue = options?.persistQueue ?? true;

  db.withTransactionSync(() => {
    db.runSync(UPSERT_PLAYBACK_STATE_SQL, buildPlaybackStateParams(state));

    if (shouldPersistQueue) {
      db.runSync("DELETE FROM queue_items");
      for (let i = 0; i < state.upNext.length; i += QUEUE_INSERT_BATCH_SIZE) {
        const chunk = state.upNext.slice(i, i + QUEUE_INSERT_BATCH_SIZE);
        const { sql, params } = buildQueueBatchInsert(chunk, i);
        db.runSync(sql, params);
      }
    }
  });
}

export async function savePlaybackStateAsync(
  db: SqlExecutor,
  state: PlaybackState,
  options?: SavePlaybackStateOptions
): Promise<void> {
  const shouldPersistQueue = options?.persistQueue ?? true;

  await dbWithTransactionAsync(db, async (txn) => {
    await txn.runAsync(UPSERT_PLAYBACK_STATE_SQL, buildPlaybackStateParams(state));

    if (shouldPersistQueue) {
      await txn.runAsync("DELETE FROM queue_items");
      for (let i = 0; i < state.upNext.length; i += QUEUE_INSERT_BATCH_SIZE) {
        const chunk = state.upNext.slice(i, i + QUEUE_INSERT_BATCH_SIZE);
        const { sql, params } = buildQueueBatchInsert(chunk, i);
        await txn.runAsync(sql, params);
      }
    }
  });
}

export function updatePlaybackPosition(
  db: SqlExecutor,
  positionMs: number
): void {
  db.runSync("UPDATE playback_state SET position_ms = ? WHERE id = 1", [
    Math.max(0, Math.round(positionMs)),
  ]);
}

export async function updatePlaybackPositionAsync(
  db: SqlExecutor,
  positionMs: number
): Promise<void> {
  await dbRunAsync(db, "UPDATE playback_state SET position_ms = ? WHERE id = 1", [
    Math.max(0, Math.round(positionMs)),
  ]);
}

export async function appendQueueItemAsync(
  db: SqlExecutor,
  item: QueueItem
): Promise<void> {
  await dbRunAsync(
    db,
    `INSERT INTO queue_items (position, queue_item_id, song_id)
     VALUES ((SELECT COALESCE(MAX(position), -1) + 1 FROM queue_items), ?, ?)`,
    [item.queueItemId, item.songId]
  );
}

export async function removeQueueItemAsync(
  db: SqlExecutor,
  queueItemId: string
): Promise<void> {
  await dbRunAsync(db, "DELETE FROM queue_items WHERE queue_item_id = ?", [
    queueItemId,
  ]);
}

export async function clearQueueItemsAsync(db: SqlExecutor): Promise<void> {
  await dbRunAsync(db, "DELETE FROM queue_items");
}

export function loadPlaybackState(db: SqlExecutor): PlaybackState | null {
  const row = db.getFirstSync<PlaybackStateRow>(
    "SELECT current_song_id, is_playing, position_ms, shuffle_enabled, repeat_mode, source_type, source_label, history_json FROM playback_state WHERE id = 1"
  );

  if (!row) {
    return null;
  }

  const queueRows = db.getAllSync<QueueItemRow>(
    "SELECT queue_item_id, song_id FROM queue_items ORDER BY position ASC"
  );

  return mapLoadedPlaybackState(row, queueRows);
}

export async function loadPlaybackStateAsync(
  db: SqlExecutor
): Promise<PlaybackState | null> {
  const row = await dbGetFirstAsync<PlaybackStateRow>(
    db,
    "SELECT current_song_id, is_playing, position_ms, shuffle_enabled, repeat_mode, source_type, source_label, history_json FROM playback_state WHERE id = 1"
  );

  if (!row) {
    return null;
  }

  const queueRows = await dbGetAllAsync<QueueItemRow>(
    db,
    "SELECT queue_item_id, song_id FROM queue_items ORDER BY position ASC"
  );

  return mapLoadedPlaybackState(row, queueRows);
}
