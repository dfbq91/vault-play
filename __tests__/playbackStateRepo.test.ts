import {
  appendQueueItemAsync,
  clearQueueItemsAsync,
  loadPlaybackState,
  loadPlaybackStateAsync,
  removeQueueItemAsync,
  savePlaybackState,
  savePlaybackStateAsync,
  updatePlaybackPosition,
  updatePlaybackPositionAsync,
} from "../src/storage/playbackStateRepo";
import type { PlaybackState } from "../src/types/domain";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

describe("playbackStateRepo", () => {
  it("returns null before any state has been persisted", () => {
    const db = createRealSqliteDb();
    expect(loadPlaybackState(db)).toBeNull();
    db.close();
  });

  it("persists and restores queue (including duplicates), position, modes, and sourceContext", () => {
    const db = createRealSqliteDb();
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

    // Updating metadata with persistQueue: false preserves existing queue_items
    savePlaybackState(
      db,
      { ...state, isPlaying: false, upNext: [], positionMs: 95_000 },
      { persistQueue: false }
    );
    const afterMetaOnly = loadPlaybackState(db);
    expect(afterMetaOnly?.isPlaying).toBe(false);
    expect(afterMetaOnly?.positionMs).toBe(95_000);
    expect(afterMetaOnly?.upNext).toEqual(state.upNext);

    // Clearing Up next persists empty upNext while preserving currentSongId
    savePlaybackState(db, { ...state, upNext: [], positionMs: 91_200 });
    const afterClear = loadPlaybackState(db);
    expect(afterClear?.currentSongId).toBe("song-mp3");
    expect(afterClear?.upNext).toEqual([]);

    db.close();
  });

  it("handles batched multi-row inserts for 550+ queue items and incremental async queue mutations", async () => {
    const db = createRealSqliteDb();
    const bigQueue = Array.from({ length: 550 }, (_, i) => ({
      queueItemId: `q-${i}`,
      songId: `song-${i % 100}`,
    }));

    const state: PlaybackState = {
      currentSongId: "song-0",
      upNext: bigQueue,
      historySongIds: [],
      isPlaying: true,
      positionMs: 12_000,
      shuffleEnabled: false,
      repeatMode: "all",
      sourceContext: { type: "library", label: "Library" },
    };

    await savePlaybackStateAsync(db, state);
    const loaded = await loadPlaybackStateAsync(db);
    expect(loaded?.upNext).toHaveLength(550);
    expect(loaded?.upNext[0]).toEqual({ queueItemId: "q-0", songId: "song-0" });
    expect(loaded?.upNext[549]).toEqual({
      queueItemId: "q-549",
      songId: "song-49",
    });

    // Incremental append, remove, position update, and clear without rewriting the whole queue
    await appendQueueItemAsync(db, { queueItemId: "q-extra", songId: "song-x" });
    expect((await loadPlaybackStateAsync(db))?.upNext[550]).toEqual({
      queueItemId: "q-extra",
      songId: "song-x",
    });

    await removeQueueItemAsync(db, "q-200");
    const afterRemove = await loadPlaybackStateAsync(db);
    expect(afterRemove?.upNext).toHaveLength(550);
    expect(afterRemove?.upNext.some((i) => i.queueItemId === "q-200")).toBe(
      false
    );

    await updatePlaybackPositionAsync(db, 45_678);
    expect((await loadPlaybackStateAsync(db))?.positionMs).toBe(45_678);

    await clearQueueItemsAsync(db);
    expect((await loadPlaybackStateAsync(db))?.upNext).toEqual([]);

    db.close();
  });
});
