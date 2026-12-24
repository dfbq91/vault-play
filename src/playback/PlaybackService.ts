import type {
  QueueItem,
  RepeatMode,
  Song,
  SourceContext,
} from "../types/domain";

export interface PlaybackSnapshot {
  currentSong: Song | null;
  currentIndex: number | null;
  upNext: QueueItem[];
  isPlaying: boolean;
  isBuffering: boolean;
  isEnded: boolean;
  positionMs: number;
  durationMs: number;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
  sourceContext: SourceContext;
  carConnected: boolean;
  lastError: string | null;
}

/**
 * Single internal playback, queue, and Android Auto interface.
 * All UI and domain layers talk exclusively to this interface so the
 * underlying playback library (react-native-audio-browser vs @rntp/player)
 * can be replaced without touching screens or repositories.
 */
export interface PlaybackService {
  setup(): Promise<void>;
  refreshBrowseTree(): void;
  playContext(
    songs: Song[],
    startIndex: number,
    source: SourceContext
  ): Promise<void>;
  playContextShuffled(songs: Song[], source: SourceContext): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  togglePlayback(): Promise<void>;
  seekToMs(positionMs: number): Promise<void>;
  skipToNext(): Promise<void>;
  skipToPrevious(): Promise<void>;
  skipToUpNextIndex(upNextIndex: number): Promise<void>;
  setShuffle(enabled: boolean): Promise<void>;
  setRepeatMode(mode: RepeatMode): Promise<void>;
  appendToQueue(song: Song): Promise<QueueItem>;
  undoAppendToQueue(queueItemId: string): Promise<void>;
  moveUpNextItem(fromUpNextIndex: number, toUpNextIndex: number): Promise<void>;
  removeUpNextItem(queueItemId: string): Promise<void>;
  clearUpNext(): Promise<void>;
  handleSongDeleted(songId: string): Promise<void>;
  handleSongsMetadataUpdated(updatedSongs: Song[]): Promise<void>;
  restorePersistedState(options?: { force?: boolean }): Promise<boolean>;
  flushPendingPersistence(): Promise<void>;
  getSnapshot(): PlaybackSnapshot;
  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void;
}
