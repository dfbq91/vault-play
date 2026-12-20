import {
  buildContextQueuePlan,
  buildShuffledContextPlan,
  classifyNativeQueue,
  computeAbsoluteMoveIndices,
  createManualQueueItemId,
  createQueueItemId,
  decodeQueueTrackId,
  encodeQueueTrackId,
  extractQueueItemFromTrack,
  extractSongIdFromTrack,
  findAbsoluteUpNextIndex,
  fromAudioBrowserRepeatMode,
  isManualQueueItemId,
  msToSeconds,
  planQueueAfterSongDeleted,
  reconcileRestoredState,
  restoreUnshuffledUpNext,
  secondsToMs,
  shouldAdvanceToUpNextFromEnded,
  shuffleArray,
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

function createDeterministicRng(seedValues: number[]): () => number {
  let idx = 0;
  return () => {
    const v = seedValues[idx % seedValues.length] ?? 0.5;
    idx += 1;
    return v;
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
    expect(computeAbsoluteMoveIndices(2, 3, 0, 2)).toEqual({
      fromAbsolute: 3,
      toAbsolute: 5,
    });
    expect(computeAbsoluteMoveIndices(2, 3, 1, 1)).toBeNull();
    expect(computeAbsoluteMoveIndices(2, 3, -1, 1)).toBeNull();
    expect(computeAbsoluteMoveIndices(2, 3, 0, 3)).toBeNull();
    expect(computeAbsoluteMoveIndices(-1, 3, 0, 1)).toBeNull();
  });

  it("manages deterministic Shuffle queue plans and restores linear order when Shuffle turns OFF", () => {
    const songs = [
      makeSong("s1", "One"),
      makeSong("s2", "Two"),
      makeSong("s3", "Three"),
      makeSong("s4", "Four"),
    ];

    // Linear context preserves tracks before startIndex so Previous works
    const linear = buildContextQueuePlan(songs, 1, false);
    expect(linear.startIndex).toBe(1);
    expect(linear.tracks.map(extractSongIdFromTrack)).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
    ]);
    expect(linear.unshuffledUpNext.map((i) => i.songId)).toEqual(["s3", "s4"]);

    // Shuffled context puts tapped song (s2) first at index 0 and shuffles remaining 3 into Up next
    const rng = createDeterministicRng([0.1, 0.8, 0.2]);
    const shuffled = buildContextQueuePlan(songs, 1, true, rng);
    expect(shuffled.startIndex).toBe(0);
    expect(extractSongIdFromTrack(shuffled.tracks[0])).toBe("s2");
    expect(shuffled.tracks).toHaveLength(4);
    expect(shuffled.unshuffledUpNext.map((i) => i.songId)).toEqual([
      "s3",
      "s4",
      "s1",
    ]);

    // Toggling Shuffle OFF restores original linear order for remaining items and keeps manually queued items at the end
    const origOrder: QueueItem[] = [
      { queueItemId: "q-1", songId: "s1" },
      { queueItemId: "q-2", songId: "s2" },
      { queueItemId: "q-3", songId: "s3" },
      { queueItemId: "q-4", songId: "s4" },
    ];
    // Suppose q-2 was already played/removed, remaining were shuffled as [q-4, q-1, q-3], and user manually queued q-manual
    const currentShuffledUpNext: QueueItem[] = [
      { queueItemId: "q-4", songId: "s4" },
      { queueItemId: "q-1", songId: "s1" },
      { queueItemId: "q-manual", songId: "s9" },
      { queueItemId: "q-3", songId: "s3" },
    ];

    const restored = restoreUnshuffledUpNext(currentShuffledUpNext, origOrder);
    expect(restored.map((i) => i.queueItemId)).toEqual([
      "q-1",
      "q-3",
      "q-4",
      "q-manual",
    ]);

    // buildShuffledContextPlan picks a song and shuffles the rest without mutating input
    const origCopy = [...songs];
    const shuffledAll = buildShuffledContextPlan(
      songs,
      createDeterministicRng([0.5, 0.0, 0.9])
    );
    expect(songs).toEqual(origCopy);
    expect(shuffledAll.startIndex).toBe(0);
    expect(shuffledAll.tracks).toHaveLength(4);
    expect(shuffleArray([1, 2, 3], createDeterministicRng([0.0, 0.0]))).toEqual([
      2, 3, 1,
    ]);
  });

  it("advances to Up next from ENDED state only when upcoming items exist", () => {
    expect(shouldAdvanceToUpNextFromEnded("ended", 1)).toBe(true);
    expect(shouldAdvanceToUpNextFromEnded("ended", 3)).toBe(true);
    expect(shouldAdvanceToUpNextFromEnded("ended", 0)).toBe(false);
    expect(shouldAdvanceToUpNextFromEnded("paused", 2)).toBe(false);
    expect(shouldAdvanceToUpNextFromEnded("playing", 2)).toBe(false);
  });

  it("plans FR-6 song deletion accurately across queued duplicates, active with Up next, and active with empty Up next", () => {
    const s1 = makeSong("s1", "One");
    const s2 = makeSong("s2", "Two");
    const s3 = makeSong("s3", "Three");
    const songsById = new Map<string, Song>([
      [s1.id, s1],
      [s2.id, s2],
      [s3.id, s3],
    ]);

    const tHist = songToQueueTrack(s1, "q-hist");
    const tCur = songToQueueTrack(s2, "q-cur");
    const tDup2 = songToQueueTrack(s2, "q-dup2");
    const tNext3 = songToQueueTrack(s3, "q-next3");
    const tDup3 = songToQueueTrack(s3, "q-dup3");

    // 1. Song not in queue -> none
    expect(
      planQueueAfterSongDeleted({
        queueTracks: [tCur],
        activeIndex: 0,
        deletedSongId: "s-other",
        wasPlaying: true,
        songsById,
      })
    ).toEqual({ action: "none" });

    // 2. Non-active song with duplicate Up next entries -> removeIndices without interrupting active song
    expect(
      planQueueAfterSongDeleted({
        queueTracks: [tCur, tNext3, tDup2, tDup3],
        activeIndex: 0,
        deletedSongId: "s3",
        wasPlaying: true,
        songsById,
      })
    ).toEqual({ action: "removeIndices", indices: [1, 3] });

    // 3. Active song deleted while Up next has remaining non-deleted songs (skipping duplicate of deleted song) -> advanceToUpNext
    const advancePlan = planQueueAfterSongDeleted({
      queueTracks: [tHist, tCur, tDup2, tNext3],
      activeIndex: 1,
      deletedSongId: "s2",
      wasPlaying: true,
      songsById,
    });
    expect(advancePlan.action).toBe("advanceToUpNext");
    if (advancePlan.action === "advanceToUpNext") {
      expect(advancePlan.shouldPlay).toBe(true);
      expect(advancePlan.tracks.map(extractSongIdFromTrack)).toEqual(["s3"]);
    }

    // 4. Active song deleted with NO remaining non-deleted Up next (even when earlier history exists) -> stopAndClear (hides Mini-player)
    expect(
      planQueueAfterSongDeleted({
        queueTracks: [tHist, tCur, tDup2],
        activeIndex: 1,
        deletedSongId: "s2",
        wasPlaying: true,
        songsById,
      })
    ).toEqual({ action: "stopAndClear" });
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

  it("classifies native queue tracks cleanly between context playback and manual queue", () => {
    const ctx1: QueueItem = { queueItemId: createQueueItemId("s1"), songId: "s1" };
    const ctx2: QueueItem = { queueItemId: createQueueItemId("s2"), songId: "s2" };
    const man1: QueueItem = {
      queueItemId: createManualQueueItemId("s9"),
      songId: "s9",
    };
    const man2: QueueItem = {
      queueItemId: createManualQueueItemId("s10"),
      songId: "s10",
    };

    expect(isManualQueueItemId(ctx1.queueItemId)).toBe(false);
    expect(isManualQueueItemId(man1.queueItemId)).toBe(true);

    // Pure context playback -> Up next (manual queue) is empty
    expect(
      classifyNativeQueue({
        activeItem: ctx1,
        nativeUpcoming: [ctx2],
        wasPlayingManualQueue: false,
      })
    ).toEqual({
      playingManualQueue: false,
      manualUpNext: [],
      isContextPlayback: true,
    });

    // Context track active with manually queued tracks next -> expose manual items, keep playingManualQueue false
    expect(
      classifyNativeQueue({
        activeItem: ctx1,
        nativeUpcoming: [man1, man2],
        wasPlayingManualQueue: false,
      })
    ).toEqual({
      playingManualQueue: false,
      manualUpNext: [man1, man2],
      isContextPlayback: false,
    });

    // Transitioned onto a manual queue track -> playingManualQueue true, remaining manual items in Up next
    expect(
      classifyNativeQueue({
        activeItem: man1,
        nativeUpcoming: [man2],
        wasPlayingManualQueue: false,
      })
    ).toEqual({
      playingManualQueue: true,
      manualUpNext: [man2],
      isContextPlayback: false,
    });

    // Last manual queue track active -> playingManualQueue true, manualUpNext empty
    expect(
      classifyNativeQueue({
        activeItem: man2,
        nativeUpcoming: [],
        wasPlayingManualQueue: true,
      })
    ).toEqual({
      playingManualQueue: true,
      manualUpNext: [],
      isContextPlayback: false,
    });
  });
});
