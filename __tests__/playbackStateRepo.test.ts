import type { SqlExecutor, SqlParam } from "../src/storage/database";
import {
  loadPlaybackState,
  savePlaybackState,
  updatePlaybackPosition,
} from "../src/storage/playbackStateRepo";
import type { PlaybackState } from "../src/types/domain";

/**
 * Lightweight in-memory SqlExecutor test double focused on playback_state & queue_items
 * so Jest tests run cleanly in Node without native Android SQLite binaries.
 */
function createInMemoryPlaybackDb(): SqlExecutor {
  let stateRow: Record<string, unknown> | null = null;
  let queueRows: Array<{
    position: number;
    queue_item_id: string;
    song_id: string;
  }> = [];

  return {
    execSync() {
      // Schema creation no-op for in-memory fake
    },
    runSync(source: string, params: SqlParam[] = []) {
      const sql = source.trim().replace(/\s+/g, " ");
      if (sql.startsWith("INSERT INTO playback_state")) {
        stateRow = {
          current_song_id: params[0] ?? null,
          is_playing: params[1] ?? 0,
          position_ms: params[2] ?? 0,
          shuffle_enabled: params[3] ?? 0,
          repeat_mode: params[4] ?? "off",
          source_type: params[5] ?? "library",
          source_label: params[6] ?? "Library",
          history_json: params[7] ?? "[]",
        };
      } else if (sql.startsWith("UPDATE playback_state SET position_ms")) {
        if (stateRow) {
          stateRow.position_ms = params[0] ?? 0;
        }
      } else if (sql.startsWith("DELETE FROM queue_items")) {
        queueRows = [];
      } else if (sql.startsWith("INSERT INTO queue_items")) {
        queueRows.push({
          position: Number(params[0] ?? 0),
          queue_item_id: String(params[1] ?? ""),
          song_id: String(params[2] ?? ""),
        });
      }
    },
    getFirstSync<T>(source: string): T | null {
      if (source.includes("FROM playback_state")) {
        return (stateRow as T | null) ?? null;
      }
      return null;
    },
    getAllSync<T>(source: string): T[] {
      if (source.includes("FROM queue_items")) {
        return [...queueRows]
          .sort((a, b) => a.position - b.position)
          .map(({ queue_item_id, song_id }) => ({
            queue_item_id,
            song_id,
          })) as unknown as T[];
      }
      return [];
    },
    withTransactionSync(task: () => void) {
      task();
    },
  };
}

describe("playbackStateRepo", () => {
  it("returns null before any state has been persisted", () => {
    const db = createInMemoryPlaybackDb();
    expect(loadPlaybackState(db)).toBeNull();
  });

  it("persists and restores queue (including duplicates), position, modes, and sourceContext", () => {
    const db = createInMemoryPlaybackDb();
    const state: PlaybackState = {
      currentSongId: "song-mp3",
      upNext: [
        { queueItemId: "q-1", songId: "song-flac" },
        { queueItemId: "q-2", songId: "song-alac" },
        { queueItemId: "q-3", songId: "song-flac" },
      ],
      historySongIds: ["song-wav"],
      isPlaying: true,
      positionMs: 65_432,
      shuffleEnabled: true,
      repeatMode: "one",
      sourceContext: { type: "folder", label: "/Music/VaultPlaySpike" },
    };

    savePlaybackState(db, state);
    expect(loadPlaybackState(db)).toEqual(state);

    // Updating position updates only positionMs without clobbering Up next
    updatePlaybackPosition(db, 91_200);
    const afterSeek = loadPlaybackState(db);
    expect(afterSeek?.positionMs).toBe(91_200);
    expect(afterSeek?.upNext).toEqual(state.upNext);

    // Clearing Up next persists empty upNext while preserving currentSongId
    savePlaybackState(db, { ...state, upNext: [], positionMs: 91_200 });
    const afterClear = loadPlaybackState(db);
    expect(afterClear?.currentSongId).toBe("song-mp3");
    expect(afterClear?.upNext).toEqual([]);
  });
});
