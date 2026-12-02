import type {
  PlaybackState,
  QueueItem,
  RepeatMode,
  SourceContextType,
} from "../types/domain";
import type { SqlExecutor } from "./database";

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

export function savePlaybackState(db: SqlExecutor, state: PlaybackState): void {
  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO playback_state (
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
        history_json = excluded.history_json`,
      [
        state.currentSongId,
        state.isPlaying ? 1 : 0,
        Math.max(0, Math.round(state.positionMs)),
        state.shuffleEnabled ? 1 : 0,
        state.repeatMode,
        state.sourceContext.type,
        state.sourceContext.label,
        JSON.stringify(state.historySongIds),
      ]
    );

    db.runSync("DELETE FROM queue_items");
    state.upNext.forEach((item, index) => {
      db.runSync(
        "INSERT INTO queue_items (position, queue_item_id, song_id) VALUES (?, ?, ?)",
        [index, item.queueItemId, item.songId]
      );
    });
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
