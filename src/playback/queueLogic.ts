import type {
  RepeatMode as AudioBrowserRepeatMode,
  Track,
} from "react-native-audio-browser";
import type {
  PlaybackState,
  QueueItem,
  RepeatMode,
  Song,
} from "../types/domain";

let queueItemCounter = 0;

export const MANUAL_QUEUE_ITEM_PREFIX = "mq::";

/**
 * Creates a collision-free queue item ID so duplicate songs in Up next
 * can be reordered or removed individually.
 */
export function createQueueItemId(songId: string): string {
  queueItemCounter += 1;
  return `${songId}::${Date.now()}::${queueItemCounter}`;
}

/**
 * Creates a queue item ID tagged as a user-added manual queue entry so native
 * queue sync can unambiguously distinguish manual queue tracks from tab/context tracks.
 */
export function createManualQueueItemId(songId: string): string {
  return `${MANUAL_QUEUE_ITEM_PREFIX}${createQueueItemId(songId)}`;
}

export function isManualQueueItemId(
  queueItemId: string | undefined
): boolean {
  return (
    typeof queueItemId === "string" &&
    queueItemId.startsWith(MANUAL_QUEUE_ITEM_PREFIX)
  );
}

export interface NativeQueueClassification {
  playingManualQueue: boolean;
  manualUpNext: QueueItem[];
  isContextPlayback: boolean;
}

/**
 * Classifies the native AudioBrowser queue into manual queue vs. context playback:
 * - If the active track is a manual queue item -> we are in manual queue mode;
 *   all upcoming native tracks belong to the manual queue (and playback stops after them).
 * - If the active track is a context track but upcoming native tracks include manual items ->
 *   the user queued manual items on top of context playback; expose only the manual items
 *   in Up next while preserving the underlying context in memory in case the user clears them.
 * - Otherwise (no manual items active or upcoming) -> pure context playback; Up next (manual
 *   queue) is empty.
 */
export function classifyNativeQueue(params: {
  activeItem: QueueItem | null;
  nativeUpcoming: readonly QueueItem[];
  wasPlayingManualQueue: boolean;
}): NativeQueueClassification {
  const { activeItem, nativeUpcoming, wasPlayingManualQueue } = params;
  const activeIsManual = isManualQueueItemId(activeItem?.queueItemId);
  const manualUpcoming = nativeUpcoming.filter((item) =>
    isManualQueueItemId(item.queueItemId)
  );

  if (activeIsManual) {
    return {
      playingManualQueue: true,
      manualUpNext: [...nativeUpcoming],
      isContextPlayback: false,
    };
  }

  if (manualUpcoming.length > 0) {
    return {
      playingManualQueue: false,
      manualUpNext: manualUpcoming,
      isContextPlayback: false,
    };
  }

  if (wasPlayingManualQueue && nativeUpcoming.length === 0) {
    return {
      playingManualQueue: true,
      manualUpNext: [],
      isContextPlayback: false,
    };
  }

  return {
    playingManualQueue: false,
    manualUpNext: [],
    isContextPlayback: true,
  };
}

export function msToSeconds(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) {
    return 0;
  }
  return ms / 1000;
}

export function secondsToMs(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 0;
  }
  return Math.round(seconds * 1000);
}

export function toAudioBrowserRepeatMode(
  mode: RepeatMode
): AudioBrowserRepeatMode {
  switch (mode) {
    case "all":
      return "queue";
    case "one":
      return "track";
    case "off":
      return "off";
  }
}

export function fromAudioBrowserRepeatMode(
  mode: AudioBrowserRepeatMode
): RepeatMode {
  switch (mode) {
    case "queue":
      return "all";
    case "track":
      return "one";
    case "off":
      return "off";
  }
}

/**
 * Encodes both queueItemId and songId into Track.id when placed in the active queue
 * so external track-change events identify both the exact queue slot and the underlying song.
 */
export function encodeQueueTrackId(queueItemId: string, songId: string): string {
  return `vpq|${encodeURIComponent(queueItemId)}|${encodeURIComponent(songId)}`;
}

export function decodeQueueTrackId(
  trackId: string | undefined
): { queueItemId: string; songId: string } | null {
  if (!trackId || !trackId.startsWith("vpq|")) {
    return null;
  }
  const parts = trackId.split("|");
  if (parts.length !== 3 || !parts[1] || !parts[2]) {
    return null;
  }
  return {
    queueItemId: decodeURIComponent(parts[1]),
    songId: decodeURIComponent(parts[2]),
  };
}

export function songToQueueTrack(song: Song, queueItemId: string): Track {
  return {
    id: encodeQueueTrackId(queueItemId, song.id),
    src: song.uri,
    title: song.title,
    subtitle: song.artist,
    artist: song.artist,
    album: song.album,
    genre: song.genre,
    duration: msToSeconds(song.durationMs),
    artwork: song.artworkUri,
  };
}

export function songToBrowseTrack(song: Song): Track {
  return {
    id: song.id,
    src: song.uri,
    title: song.title,
    subtitle: `${song.artist} · ${song.album}`,
    artist: song.artist,
    album: song.album,
    genre: song.genre,
    duration: msToSeconds(song.durationMs),
    artwork: song.artworkUri,
  };
}

export function extractSongIdFromTrack(track: Track | undefined): string | null {
  if (!track) {
    return null;
  }
  const decoded = decodeQueueTrackId(track.id);
  if (decoded) {
    return decoded.songId;
  }
  return track.id ?? null;
}

export function extractQueueItemFromTrack(
  track: Track,
  fallbackIndex: number
): QueueItem | null {
  const decoded = decodeQueueTrackId(track.id);
  if (decoded) {
    return decoded;
  }
  if (!track.id) {
    return null;
  }
  return {
    queueItemId: `ext::${track.id}::${fallbackIndex}`,
    songId: track.id,
  };
}

/**
 * Pure Fisher-Yates shuffle returning a new array without mutating input.
 */
export function shuffleArray<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.max(0, Math.min(0.999999999, rng())) * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

export interface ContextQueuePlan {
  tracks: Track[];
  startIndex: number;
  unshuffledUpNext: QueueItem[];
}

/**
 * Builds the native queue for `playContext(songs, startIndex)`.
 * When VaultPlay Shuffle is ON, places the tapped song first (index 0),
 * shuffles all remaining context songs directly into the native queue so
 * `Up next` and Android Auto match playback order 1:1, and retains the
 * original unshuffled order so toggling Shuffle OFF restores it cleanly.
 */
export function buildContextQueuePlan(
  songs: readonly Song[],
  startIndex: number,
  shuffleEnabled: boolean,
  rng: () => number = Math.random
): ContextQueuePlan {
  if (songs.length === 0) {
    return { tracks: [], startIndex: 0, unshuffledUpNext: [] };
  }

  const clamped = Math.max(0, Math.min(startIndex, songs.length - 1));
  const entries = songs.map((song) => {
    const queueItemId = createQueueItemId(song.id);
    return {
      song,
      item: { queueItemId, songId: song.id } as QueueItem,
      track: songToQueueTrack(song, queueItemId),
    };
  });

  if (!shuffleEnabled) {
    return {
      tracks: entries.map((e) => e.track),
      startIndex: clamped,
      unshuffledUpNext: entries.slice(clamped + 1).map((e) => e.item),
    };
  }

  const chosen = entries[clamped]!;
  const linearRemaining = [
    ...entries.slice(clamped + 1),
    ...entries.slice(0, clamped),
  ];
  const shuffledRemaining = shuffleArray(linearRemaining, rng);

  return {
    tracks: [chosen.track, ...shuffledRemaining.map((e) => e.track)],
    startIndex: 0,
    unshuffledUpNext: linearRemaining.map((e) => e.item),
  };
}

/**
 * Builds a shuffled queue when the user taps a "Shuffle" action button.
 */
export function buildShuffledContextPlan(
  songs: readonly Song[],
  rng: () => number = Math.random
): ContextQueuePlan {
  if (songs.length === 0) {
    return { tracks: [], startIndex: 0, unshuffledUpNext: [] };
  }
  const pickIndex = Math.floor(
    Math.max(0, Math.min(0.999999999, rng())) * songs.length
  );
  return buildContextQueuePlan(songs, pickIndex, true, rng);
}

/**
 * Restores linear order when toggling Shuffle OFF:
 * - Preserves only items still present in `currentUpNext` (excluding played or removed slots).
 * - Places items from `originalUnshuffled` back in their original order.
 * - Keeps any manually queued items added while Shuffle was ON at the end in their current order.
 */
export function restoreUnshuffledUpNext(
  currentUpNext: readonly QueueItem[],
  originalUnshuffled: readonly QueueItem[]
): QueueItem[] {
  if (currentUpNext.length <= 1) {
    return [...currentUpNext];
  }

  const activeById = new Map<string, QueueItem>();
  for (const item of currentUpNext) {
    activeById.set(item.queueItemId, item);
  }

  const restored: QueueItem[] = [];
  const placed = new Set<string>();

  for (const orig of originalUnshuffled) {
    const stillActive = activeById.get(orig.queueItemId);
    if (stillActive && !placed.has(stillActive.queueItemId)) {
      restored.push(stillActive);
      placed.add(stillActive.queueItemId);
    }
  }

  for (const item of currentUpNext) {
    if (!placed.has(item.queueItemId)) {
      restored.push(item);
      placed.add(item.queueItemId);
    }
  }

  return restored;
}

/**
 * Converts Up next indices (0-based relative to items AFTER the active song)
 * to absolute queue indices for AudioBrowser.move(from, to).
 */
export function computeAbsoluteMoveIndices(
  activeIndex: number,
  upNextLength: number,
  fromUpNextIndex: number,
  toUpNextIndex: number
): { fromAbsolute: number; toAbsolute: number } | null {
  if (
    activeIndex < 0 ||
    fromUpNextIndex < 0 ||
    toUpNextIndex < 0 ||
    fromUpNextIndex >= upNextLength ||
    toUpNextIndex >= upNextLength ||
    fromUpNextIndex === toUpNextIndex
  ) {
    return null;
  }
  return {
    fromAbsolute: activeIndex + 1 + fromUpNextIndex,
    toAbsolute: activeIndex + 1 + toUpNextIndex,
  };
}

export function findAbsoluteUpNextIndex(
  activeIndex: number,
  upNext: QueueItem[],
  queueItemId: string
): number {
  const rel = upNext.findIndex((item) => item.queueItemId === queueItemId);
  if (rel === -1 || activeIndex < 0) {
    return -1;
  }
  return activeIndex + 1 + rel;
}

/**
 * When a queue finished naturally (PlaybackState.ENDED) and the user subsequently
 * appended songs to Up next, tapping Play or Next should advance to the appended
 * song and start playback rather than leaving it stalled at the end.
 */
export function shouldAdvanceToUpNextFromEnded(
  playbackState: string,
  upNextLength: number
): boolean {
  return playbackState === "ended" && upNextLength > 0;
}

export type SongDeletionQueuePlan =
  | { action: "none" }
  | { action: "removeIndices"; indices: number[] }
  | { action: "advanceToUpNext"; tracks: Track[]; shouldPlay: boolean }
  | { action: "stopAndClear" };

/**
 * Plans exact native queue mutations when a song file is physically deleted (FR-6):
 * - If not currently playing: removes all duplicate occurrences from queue without interrupting playback.
 * - If currently playing and non-deleted Up next songs remain: advances to the first remaining Up next song.
 * - If currently playing and Up next has no remaining songs: clears & stops cleanly so the Mini-player hides.
 */
export function planQueueAfterSongDeleted(params: {
  queueTracks: readonly Track[];
  activeIndex: number | null;
  deletedSongId: string;
  wasPlaying: boolean;
  songsById: Map<string, Song>;
}): SongDeletionQueuePlan {
  const { queueTracks, activeIndex, deletedSongId, wasPlaying, songsById } =
    params;

  if (queueTracks.length === 0) {
    return { action: "none" };
  }

  const activeTrack =
    activeIndex !== null && activeIndex >= 0 && activeIndex < queueTracks.length
      ? queueTracks[activeIndex]
      : undefined;
  const activeSongId = extractSongIdFromTrack(activeTrack);

  if (activeSongId !== deletedSongId) {
    const indices: number[] = [];
    for (let i = 0; i < queueTracks.length; i += 1) {
      if (extractSongIdFromTrack(queueTracks[i]) === deletedSongId) {
        indices.push(i);
      }
    }
    return indices.length > 0
      ? { action: "removeIndices", indices }
      : { action: "none" };
  }

  // Currently playing song was deleted: inspect remaining Up next items
  const remainingUpNextTracks: Track[] = [];
  const startUpcoming = activeIndex !== null && activeIndex >= 0 ? activeIndex + 1 : 0;
  for (let i = startUpcoming; i < queueTracks.length; i += 1) {
    const track = queueTracks[i];
    if (!track) continue;
    const item = extractQueueItemFromTrack(track, i);
    if (!item || item.songId === deletedSongId) {
      continue;
    }
    const song = songsById.get(item.songId);
    if (song) {
      remainingUpNextTracks.push(songToQueueTrack(song, item.queueItemId));
    } else {
      remainingUpNextTracks.push(track);
    }
  }

  if (remainingUpNextTracks.length === 0) {
    return { action: "stopAndClear" };
  }

  return {
    action: "advanceToUpNext",
    tracks: remainingUpNextTracks,
    shouldPlay: wasPlaying,
  };
}

export interface ReconciledRestorePlan {
  tracks: Track[];
  startIndex: number;
  startPositionSec: number;
  currentSong: Song;
  upNext: QueueItem[];
}

/**
 * Rebuilds a clean restoration queue from persisted PlaybackState + current SQLite songs,
 * skipping any songs that were removed from device storage while preserving queueItemIds.
 */
export function reconcileRestoredState(
  saved: PlaybackState,
  songsById: Map<string, Song>
): ReconciledRestorePlan | null {
  const tracks: Track[] = [];
  let currentSong: Song | null = null;
  let startPositionSec = 0;

  if (saved.currentSongId) {
    const found = songsById.get(saved.currentSongId);
    if (found) {
      currentSong = found;
      const currentItemId = createQueueItemId(found.id);
      tracks.push(songToQueueTrack(found, currentItemId));
      startPositionSec = msToSeconds(saved.positionMs);
    }
  }

  const validUpNext: QueueItem[] = [];
  for (const item of saved.upNext) {
    const song = songsById.get(item.songId);
    if (!song) {
      continue;
    }
    if (!currentSong) {
      currentSong = song;
      tracks.push(songToQueueTrack(song, item.queueItemId));
      startPositionSec = 0;
    } else {
      validUpNext.push(item);
      tracks.push(songToQueueTrack(song, item.queueItemId));
    }
  }

  if (!currentSong || tracks.length === 0) {
    return null;
  }

  return {
    tracks,
    startIndex: 0,
    startPositionSec,
    currentSong,
    upNext: validUpNext,
  };
}
