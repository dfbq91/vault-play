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

/**
 * Creates a collision-free queue item ID so duplicate songs in Up next
 * can be reordered or removed individually.
 */
export function createQueueItemId(songId: string): string {
  queueItemCounter += 1;
  return `${songId}::${Date.now()}::${queueItemCounter}`;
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
