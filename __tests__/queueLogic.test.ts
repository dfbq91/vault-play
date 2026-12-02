import {
  computeAbsoluteMoveIndices,
  createQueueItemId,
  decodeQueueTrackId,
  encodeQueueTrackId,
  extractQueueItemFromTrack,
  extractSongIdFromTrack,
  findAbsoluteUpNextIndex,
  fromAudioBrowserRepeatMode,
  msToSeconds,
  reconcileRestoredState,
  secondsToMs,
  songToQueueTrack,
  toAudioBrowserRepeatMode,
} from "../src/playback/queueLogic";
import type { PlaybackState, QueueItem, Song } from "../src/types/domain";

function makeSong(id: string, title: string): Song {
  return {
    id,
    title,
    artist: "Willie Colon",
    album: "Siembra",
    albumId: "album-siembra",
    artistId: "artist-willie",
    genre: "Salsa",
    trackNumber: 1,
    durationMs: 309000,
    codec: "FLAC",
    fileSizeBytes: 24_000_000,
    dateAdded: 1700000000,
    filePath: `/Music/Salsa/${title}.flac`,
    uri: `content://media/external/audio/media/${id}`,
    sourceType: "mediastore",
    folderId: "folder-salsa",
  };
}

describe("queueLogic", () => {
  it("generates unique queueItemIds when appending duplicate songs", () => {
    const id1 = createQueueItemId("song-1");
    const id2 = createQueueItemId("song-1");
    expect(id1).not.toBe(id2);

    const upNext: QueueItem[] = [
      { queueItemId: id1, songId: "song-1" },
      { queueItemId: createQueueItemId("song-2"), songId: "song-2" },
      { queueItemId: id2, songId: "song-1" },
    ];

    // Active track is at index 0; removing the second duplicate targets absolute index 3
    expect(findAbsoluteUpNextIndex(0, upNext, id1)).toBe(1);
    expect(findAbsoluteUpNextIndex(0, upNext, id2)).toBe(3);
  });

  it("round-trips encoded queue Track ids carrying queueItemId and songId", () => {
    const song = makeSong("song-42", "Pedro Navaja");
    const qid = createQueueItemId(song.id);
    const track = songToQueueTrack(song, qid);

    expect(track.src).toBe(song.uri);
    expect(track.duration).toBe(309);
    expect(decodeQueueTrackId(track.id)).toEqual({
      queueItemId: qid,
      songId: "song-42",
    });
    expect(extractSongIdFromTrack(track)).toBe("song-42");
    expect(extractQueueItemFromTrack(track, 0)).toEqual({
      queueItemId: qid,
      songId: "song-42",
    });
    expect(encodeQueueTrackId("a|b", "c|d")).not.toContain("a|b");
  });

  it("maps RepeatMode accurately between VaultPlay and AudioBrowser", () => {
    expect(toAudioBrowserRepeatMode("off")).toBe("off");
    expect(toAudioBrowserRepeatMode("all")).toBe("queue");
    expect(toAudioBrowserRepeatMode("one")).toBe("track");

    expect(fromAudioBrowserRepeatMode("off")).toBe("off");
    expect(fromAudioBrowserRepeatMode("queue")).toBe("all");
    expect(fromAudioBrowserRepeatMode("track")).toBe("one");
  });

  it("converts milliseconds and seconds safely with non-negative bounds", () => {
    expect(msToSeconds(104500)).toBe(104.5);
    expect(msToSeconds(-500)).toBe(0);
    expect(msToSeconds(Number.NaN)).toBe(0);

    expect(secondsToMs(104.456)).toBe(104456);
    expect(secondsToMs(-1)).toBe(0);
    expect(secondsToMs(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("computes absolute move indices relative to activeIndex", () => {
    // Active track at index 2; Up next has 3 items at absolute indices 3, 4, 5
    expect(computeAbsoluteMoveIndices(2, 3, 0, 2)).toEqual({
      fromAbsolute: 3,
      toAbsolute: 5,
    });
    // Invalid / no-op moves return null
    expect(computeAbsoluteMoveIndices(2, 3, 1, 1)).toBeNull();
    expect(computeAbsoluteMoveIndices(2, 3, -1, 1)).toBeNull();
    expect(computeAbsoluteMoveIndices(2, 3, 0, 3)).toBeNull();
    expect(computeAbsoluteMoveIndices(-1, 3, 0, 1)).toBeNull();
  });

  it("reconciles persisted state by preserving duplicate queue items and dropping deleted songs", () => {
    const s1 = makeSong("s1", "Idilio");
    const s2 = makeSong("s2", "Pedro Navaja");
    const songsById = new Map<string, Song>([
      [s1.id, s1],
      [s2.id, s2],
    ]);

    const saved: PlaybackState = {
      currentSongId: "s1",
      upNext: [
        { queueItemId: "q-a", songId: "s2" },
        { queueItemId: "q-deleted", songId: "s-missing" },
        { queueItemId: "q-b", songId: "s2" },
      ],
      historySongIds: [],
      isPlaying: true,
      positionMs: 42_500,
      shuffleEnabled: true,
      repeatMode: "all",
      sourceContext: { type: "folder", label: "/Music/Salsa" },
    };

    const plan = reconcileRestoredState(saved, songsById);
    expect(plan).not.toBeNull();
    expect(plan?.currentSong.id).toBe("s1");
    expect(plan?.startPositionSec).toBe(42.5);
    expect(plan?.upNext).toEqual([
      { queueItemId: "q-a", songId: "s2" },
      { queueItemId: "q-b", songId: "s2" },
    ]);
    expect(plan?.tracks).toHaveLength(3);
  });

  it("promotes first valid upNext song at position 0 if currentSong was deleted", () => {
    const s2 = makeSong("s2", "Pedro Navaja");
    const songsById = new Map<string, Song>([[s2.id, s2]]);

    const saved: PlaybackState = {
      currentSongId: "s-deleted",
      upNext: [{ queueItemId: "q-1", songId: "s2" }],
      historySongIds: [],
      isPlaying: false,
      positionMs: 88_000,
      shuffleEnabled: false,
      repeatMode: "off",
      sourceContext: { type: "library", label: "Library" },
    };

    const plan = reconcileRestoredState(saved, songsById);
    expect(plan).not.toBeNull();
    expect(plan?.currentSong.id).toBe("s2");
    expect(plan?.startPositionSec).toBe(0);
    expect(plan?.upNext).toEqual([]);
    expect(plan?.tracks).toHaveLength(1);
  });
});
