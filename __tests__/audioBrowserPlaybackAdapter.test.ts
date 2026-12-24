import type { Track } from "react-native-audio-browser";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";
import { AudioBrowserPlaybackAdapter } from "../src/playback/AudioBrowserPlaybackAdapter";
import { extractSongIdFromTrack } from "../src/playback/queueLogic";
import type { Song } from "../src/types/domain";

// In-memory mock of react-native-audio-browser so we can test full queue transitions
const mockState = {
  queue: [] as Track[],
  activeIndex: -1,
  playing: false,
  playbackState: "none" as string,
  repeatMode: "off" as "off" | "queue" | "track",
  shuffle: false,
  position: 0,
  duration: 0,
  activeTrackListeners: [] as Array<(event: { lastTrack?: Track; track?: Track }) => void>,
  queueChangedListeners: [] as Array<() => void>,
  playbackChangedListeners: [] as Array<() => void>,
};

function resetMockAudioBrowser(): void {
  mockState.queue = [];
  mockState.activeIndex = -1;
  mockState.playing = false;
  mockState.playbackState = "none";
  mockState.repeatMode = "off";
  mockState.shuffle = false;
  mockState.position = 0;
  mockState.duration = 0;
  mockState.activeTrackListeners = [];
  mockState.queueChangedListeners = [];
  mockState.playbackChangedListeners = [];
}

jest.mock("react-native-audio-browser", () => ({
  setupPlayer: jest.fn(async () => {}),
  configureBrowser: jest.fn(),
  invalidateAllContent: jest.fn(),
  isCarConnected: jest.fn(() => false),
  getQueue: jest.fn(() => [...mockState.queue]),
  getActiveTrack: jest.fn(() =>
    mockState.activeIndex >= 0 && mockState.activeIndex < mockState.queue.length
      ? mockState.queue[mockState.activeIndex]
      : undefined
  ),
  getActiveTrackIndex: jest.fn(() =>
    mockState.activeIndex >= 0 ? mockState.activeIndex : undefined
  ),
  getPlayingState: jest.fn(() => ({
    playing: mockState.playing,
    buffering: false,
  })),
  getPlayback: jest.fn(() => ({ state: mockState.playbackState })),
  getProgress: jest.fn(() => ({
    position: mockState.position,
    duration: mockState.duration,
  })),
  getRepeatMode: jest.fn(() => mockState.repeatMode),
  setRepeatMode: jest.fn((mode: "off" | "queue" | "track") => {
    mockState.repeatMode = mode;
  }),
  setShuffle: jest.fn((enabled: boolean) => {
    mockState.shuffle = enabled;
  }),
  setQueue: jest.fn((tracks: Track[], startIndex = 0, startPosition = 0) => {
    mockState.queue = [...tracks];
    mockState.activeIndex = tracks.length > 0 ? startIndex : -1;
    mockState.position = startPosition;
    mockState.playbackState = tracks.length > 0 ? "ready" : "none";
  }),
  add: jest.fn((tracksOrTrack: Track | Track[]) => {
    const items = Array.isArray(tracksOrTrack) ? tracksOrTrack : [tracksOrTrack];
    const wasEmpty = mockState.queue.length === 0;
    mockState.queue.push(...items);
    if (wasEmpty && mockState.queue.length > 0) {
      mockState.activeIndex = 0;
    }
  }),
  remove: jest.fn((indicesOrIndex: number | number[]) => {
    const toRemove = new Set(
      Array.isArray(indicesOrIndex) ? indicesOrIndex : [indicesOrIndex]
    );
    mockState.queue = mockState.queue.filter((_, idx) => !toRemove.has(idx));
  }),
  removeUpcomingTracks: jest.fn(() => {
    if (mockState.activeIndex >= 0) {
      mockState.queue = mockState.queue.slice(0, mockState.activeIndex + 1);
    }
  }),
  move: jest.fn((from: number, to: number) => {
    const [moved] = mockState.queue.splice(from, 1);
    if (moved) {
      mockState.queue.splice(to, 0, moved);
    }
  }),
  skip: jest.fn((index: number, position = 0) => {
    if (index >= 0 && index < mockState.queue.length) {
      mockState.activeIndex = index;
      mockState.position = position;
    }
  }),
  skipToNext: jest.fn(() => {
    if (mockState.activeIndex + 1 < mockState.queue.length) {
      mockState.activeIndex += 1;
      mockState.position = 0;
    }
  }),
  skipToPrevious: jest.fn(() => {
    if (mockState.activeIndex > 0) {
      mockState.activeIndex -= 1;
      mockState.position = 0;
    }
  }),
  play: jest.fn(() => {
    mockState.playing = true;
    mockState.playbackState = "playing";
  }),
  pause: jest.fn(() => {
    mockState.playing = false;
    mockState.playbackState = "paused";
  }),
  togglePlayback: jest.fn(() => {
    mockState.playing = !mockState.playing;
    mockState.playbackState = mockState.playing ? "playing" : "paused";
  }),
  updateNowPlaying: jest.fn(),
  seekTo: jest.fn((sec: number) => {
    mockState.position = sec;
  }),
  reset: jest.fn(() => {
    mockState.queue = [];
    mockState.activeIndex = -1;
    mockState.playing = false;
    mockState.playbackState = "none";
  }),
  onActiveTrackChanged: {
    addListener: jest.fn(
      (cb: (event: { lastTrack?: Track; track?: Track }) => void) => {
        mockState.activeTrackListeners.push(cb);
        return () => {};
      }
    ),
  },
  onQueueChanged: {
    addListener: jest.fn((cb: () => void) => {
      mockState.queueChangedListeners.push(cb);
      return () => {};
    }),
  },
  onPlaybackChanged: {
    addListener: jest.fn((cb: () => void) => {
      mockState.playbackChangedListeners.push(cb);
      return () => {};
    }),
  },
  onPlayingState: { addListener: jest.fn(() => () => {}) },
  onRepeatModeChanged: { addListener: jest.fn(() => () => {}) },
  onShuffleChanged: { addListener: jest.fn(() => () => {}) },
  onCarConnectedChanged: { addListener: jest.fn(() => () => {}) },
  onProgressUpdated: { addListener: jest.fn(() => () => {}) },
}));

function makeSong(id: string, title: string): Song {
  return {
    id,
    title,
    artist: "Artist",
    album: "Album",
    albumId: "album-1",
    artistId: "artist-1",
    genre: "Salsa",
    trackNumber: 1,
    durationMs: 200_000,
    codec: "FLAC",
    fileSizeBytes: 10_000_000,
    dateAdded: 1700000000,
    filePath: `/Music/${title}.flac`,
    uri: `content://media/external/audio/media/${id}`,
    sourceType: "mediastore",
    folderId: "folder-1",
  };
}

function simulateNaturalTrackAdvance(): void {
  const lastTrack = mockState.queue[mockState.activeIndex];
  if (mockState.activeIndex + 1 < mockState.queue.length) {
    mockState.activeIndex += 1;
    const track = mockState.queue[mockState.activeIndex];
    for (const cb of mockState.activeTrackListeners) {
      cb({ lastTrack, track });
    }
  } else {
    mockState.playing = false;
    mockState.playbackState = "ended";
    for (const cb of mockState.playbackChangedListeners) {
      cb();
    }
  }
}

describe("AudioBrowserPlaybackAdapter separate manual queue", () => {
  beforeEach(() => {
    resetMockAudioBrowser();
  });

  it("keeps Queue (upNext) empty when playing from a tab while continuing through the tab songs", async () => {
    const db = createRealSqliteDb();
    const adapter = new AudioBrowserPlaybackAdapter(db);

    const songs = [
      makeSong("s1", "One"),
      makeSong("s2", "Two"),
      makeSong("s3", "Three"),
    ];

    await adapter.playContext(songs, 0, { type: "library", label: "Library" });

    expect(adapter.getSnapshot().currentSong?.id).toBe("s1");
    expect(adapter.getSnapshot().upNext).toEqual([]);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "s2", "s3"]);

    // Skipping next advances to the next song in the Songs tab, keeping manual queue empty
    await adapter.skipToNext();
    expect(adapter.getSnapshot().currentSong?.id).toBe("s2");
    expect(adapter.getSnapshot().upNext).toEqual([]);

    // Natural advance to s3 keeps manual queue empty
    simulateNaturalTrackAdvance();
    expect(adapter.getSnapshot().currentSong?.id).toBe("s3");
    expect(adapter.getSnapshot().upNext).toEqual([]);

    await adapter.flushPendingPersistence();
    db.close();
  });

  it("plays manually swiped songs next in FIFO order and stops after the last queued song finishes", async () => {
    const db = createRealSqliteDb();
    const adapter = new AudioBrowserPlaybackAdapter(db);

    const tabSongs = [
      makeSong("s1", "One"),
      makeSong("s2", "Two"),
      makeSong("s3", "Three"),
    ];
    const songX = makeSong("sx", "Song X");
    const songY = makeSong("sy", "Song Y");

    await adapter.playContext(tabSongs, 0, { type: "library", label: "Library" });
    expect(adapter.getSnapshot().upNext).toEqual([]);

    // Swipe Song X, then Song Y
    await adapter.appendToQueue(songX);
    await adapter.appendToQueue(songY);

    expect(adapter.getSnapshot().upNext.map((i) => i.songId)).toEqual(["sx", "sy"]);
    // Native queue has ONLY [s1, sx, sy] — s2 and s3 are NOT after sy
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "sx", "sy"]);

    // Skip to Song X
    await adapter.skipToNext();
    expect(adapter.getSnapshot().currentSong?.id).toBe("sx");
    expect(adapter.getSnapshot().upNext.map((i) => i.songId)).toEqual(["sy"]);

    // Natural advance to Song Y
    simulateNaturalTrackAdvance();
    expect(adapter.getSnapshot().currentSong?.id).toBe("sy");
    expect(adapter.getSnapshot().upNext).toEqual([]);

    // Pressing Next on the last song in the manual queue does nothing
    await adapter.skipToNext();
    expect(adapter.getSnapshot().currentSong?.id).toBe("sy");
    expect(adapter.getSnapshot().upNext).toEqual([]);

    // When Song Y finishes, playback stops (does NOT resume s2)
    simulateNaturalTrackAdvance();
    expect(adapter.getSnapshot().isPlaying).toBe(false);
    expect(adapter.getSnapshot().isEnded).toBe(true);
    expect(adapter.getSnapshot().upNext).toEqual([]);

    // User selects a song from the tab again -> resumes normal tab playback
    await adapter.playContext(tabSongs, 1, { type: "library", label: "Library" });
    expect(adapter.getSnapshot().currentSong?.id).toBe("s2");
    expect(adapter.getSnapshot().upNext).toEqual([]);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "s2", "s3"]);

    await adapter.flushPendingPersistence();
    db.close();
  });

  it("restores tab playback if manual queue is cleared or removed before the current tab song ends", async () => {
    const db = createRealSqliteDb();
    const adapter = new AudioBrowserPlaybackAdapter(db);

    const tabSongs = [
      makeSong("s1", "One"),
      makeSong("s2", "Two"),
      makeSong("s3", "Three"),
    ];
    const songX = makeSong("sx", "Song X");

    await adapter.playContext(tabSongs, 0, { type: "library", label: "Library" });
    const queued = await adapter.appendToQueue(songX);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "sx"]);

    // Removing the only queued item before s1 ends restores [s2, s3]
    await adapter.removeUpNextItem(queued.queueItemId);
    expect(adapter.getSnapshot().upNext).toEqual([]);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "s2", "s3"]);

    // Queue again and tap Clear -> also restores [s2, s3]
    await adapter.appendToQueue(songX);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "sx"]);
    await adapter.clearUpNext();
    expect(adapter.getSnapshot().upNext).toEqual([]);
    expect(mockState.queue.map(extractSongIdFromTrack)).toEqual(["s1", "s2", "s3"]);

    // Next song is s2 from the tab
    await adapter.skipToNext();
    expect(adapter.getSnapshot().currentSong?.id).toBe("s2");

    await adapter.flushPendingPersistence();
    db.close();
  });

  it("refreshes active Now Playing metadata immediately when FR-8 updates the playing song", async () => {
    const db = createRealSqliteDb();
    const adapter = new AudioBrowserPlaybackAdapter(db);

    const original = makeSong("s1", "01_pedro_navaja");
    await adapter.playContext([original], 0, {
      type: "library",
      label: "Library",
    });
    expect(adapter.getSnapshot().currentSong?.title).toBe("01_pedro_navaja");

    const updated: Song = {
      ...original,
      title: "Pedro Navaja",
      artist: "Rubén Blades",
      album: "Siembra",
      artworkUri: "file:///cache/vaultplay-artwork/siembra.jpg",
    };

    await adapter.handleSongsMetadataUpdated([updated]);

    expect(adapter.getSnapshot().currentSong?.title).toBe("Pedro Navaja");
    expect(adapter.getSnapshot().currentSong?.artist).toBe("Rubén Blades");
    expect(adapter.getSnapshot().currentSong?.artworkUri).toBe(
      "file:///cache/vaultplay-artwork/siembra.jpg"
    );
    expect(mockState.queue[0]?.title).toBe("Pedro Navaja");
    expect(mockState.queue[0]?.artwork).toBe(
      "file:///cache/vaultplay-artwork/siembra.jpg"
    );

    await adapter.flushPendingPersistence();
    db.close();
  });
});
