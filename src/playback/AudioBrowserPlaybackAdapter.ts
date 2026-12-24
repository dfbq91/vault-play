import {
  add,
  configureBrowser,
  getActiveTrack,
  getActiveTrackIndex,
  getPlayback,
  getPlayingState,
  getProgress,
  getQueue,
  getRepeatMode,
  invalidateAllContent,
  isCarConnected,
  move,
  onActiveTrackChanged,
  onCarConnectedChanged,
  onPlaybackChanged,
  onPlayingState,
  onProgressUpdated,
  onQueueChanged,
  onRepeatModeChanged,
  onShuffleChanged,
  pause,
  play,
  remove,
  removeUpcomingTracks,
  reset,
  seekTo,
  setQueue,
  setRepeatMode,
  setShuffle,
  setupPlayer,
  skip,
  skipToNext,
  skipToPrevious,
  togglePlayback,
  updateNowPlaying,
  type Track,
} from "react-native-audio-browser";
import type { SqlExecutor } from "../storage/database";
import { getSongById, getSongsByIds } from "../storage/libraryRepo";
import {
  appendQueueItemAsync,
  clearQueueItemsAsync,
  loadPlaybackStateAsync,
  removeQueueItemAsync,
  savePlaybackStateAsync,
  updatePlaybackPositionAsync,
} from "../storage/playbackStateRepo";
import type {
  PlaybackState,
  QueueItem,
  RepeatMode,
  Song,
  SourceContext,
} from "../types/domain";
import type { PlaybackService, PlaybackSnapshot } from "./PlaybackService";
import { buildAndroidAutoBrowserConfig } from "./browseTree";
import {
  buildContextQueuePlan,
  buildShuffledContextPlan,
  classifyNativeQueue,
  computeAbsoluteMoveIndices,
  createManualQueueItemId,
  extractQueueItemFromTrack,
  extractSongIdFromTrack,
  findAbsoluteUpNextIndex,
  fromAudioBrowserRepeatMode,
  isManualQueueItemId,
  MANUAL_QUEUE_ITEM_PREFIX,
  msToSeconds,
  planQueueAfterSongDeleted,
  reconcileRestoredState,
  restoreUnshuffledUpNext,
  secondsToMs,
  shouldAdvanceToUpNextFromEnded,
  shuffleArray,
  songToQueueTrack,
  toAudioBrowserRepeatMode,
} from "./queueLogic";

const POSITION_PERSIST_INTERVAL_MS = 3000;
const PERSIST_COALESCE_MS = 250;
const INITIAL_NATIVE_UPCOMING_WINDOW = 100;
const MAX_PREVIOUS_WINDOW_WHEN_CHUNKING = 20;
const CHUNK_APPEND_SIZE = 150;

export class AudioBrowserPlaybackAdapter implements PlaybackService {
  private readonly db: SqlExecutor;
  private initialized = false;
  private isRestoring = false;
  private isMutatingQueue = false;
  private queueGeneration = 0;
  private shuffleEnabled = false;
  private playingManualQueue = false;
  private contextUpNext: QueueItem[] = [];
  private unshuffledContextUpNext: QueueItem[] = [];
  private isChunkingContext = false;
  private listeners = new Set<(snapshot: PlaybackSnapshot) => void>();
  private unsubscribers: Array<() => void> = [];
  private sourceContext: SourceContext = { type: "library", label: "Library" };
  private historySongIds: string[] = [];
  private lastPersistedPositionAt = 0;
  private songCache = new Map<string, Song>();

  // Coalesced async persistence state (prevents overlapping sync SQLite writes on JS thread)
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPersistQueue = false;
  private pendingPersistState: PlaybackState | null = null;
  private persistChain: Promise<void> = Promise.resolve();

  private snapshot: PlaybackSnapshot = {
    currentSong: null,
    currentIndex: null,
    upNext: [],
    isPlaying: false,
    isBuffering: false,
    isEnded: false,
    positionMs: 0,
    durationMs: 0,
    shuffleEnabled: false,
    repeatMode: "off",
    sourceContext: { type: "library", label: "Library" },
    carConnected: false,
    lastError: null,
  };

  constructor(db: SqlExecutor) {
    this.db = db;
  }

  async setup(): Promise<void> {
    if (this.initialized) {
      return;
    }

    await setupPlayer({
      progressUpdateEventInterval: 1,
      capabilities: {
        play: true,
        pause: true,
        stop: true,
        seekTo: true,
        skipToNext: true,
        skipToPrevious: true,
        shuffleMode: true,
        repeatMode: true,
        favorite: false,
        jumpForward: false,
        jumpBackward: false,
      },
      android: {
        audioContentType: "music",
        handleAudioBecomingNoisy: true,
        appKilledPlaybackBehavior: "continue-playback",
      },
    });

    // VaultPlay manages deterministic shuffle order directly on the queue so
    // Up next, drag-reorder, swipe-to-queue, and Android Auto stay 100% 1:1.
    setShuffle(false);
    configureBrowser(buildAndroidAutoBrowserConfig(this.db));
    this.attachNativeListeners();
    this.initialized = true;
    this.syncFromNative(false);
  }

  refreshBrowseTree(): void {
    if (!this.initialized) {
      return;
    }
    invalidateAllContent();
  }

  async playContext(
    songs: Song[],
    startIndex: number,
    source: SourceContext
  ): Promise<void> {
    await this.setup();
    if (songs.length === 0) {
      return;
    }
    this.cacheSongs(songs);
    const plan = buildContextQueuePlan(songs, startIndex, this.shuffleEnabled);
    const clampedStart = Math.max(0, Math.min(startIndex, songs.length - 1));
    const currentSong = songs[clampedStart]!;
    this.applyContextPlan(plan.tracks, plan.startIndex, plan.unshuffledUpNext, currentSong, source);
  }

  async playContextShuffled(
    songs: Song[],
    source: SourceContext
  ): Promise<void> {
    await this.setup();
    if (songs.length === 0) {
      return;
    }
    this.cacheSongs(songs);
    this.shuffleEnabled = true;
    const plan = buildShuffledContextPlan(songs);
    const firstSongId = extractSongIdFromTrack(plan.tracks[plan.startIndex]);
    const currentSong =
      (firstSongId ? this.songCache.get(firstSongId) : undefined) ?? songs[0]!;
    this.applyContextPlan(plan.tracks, plan.startIndex, plan.unshuffledUpNext, currentSong, source);
  }

  private applyContextPlan(
    tracks: Track[],
    startIndex: number,
    unshuffledUpNext: QueueItem[],
    currentSong: Song,
    source: SourceContext
  ): void {
    const generation = ++this.queueGeneration;
    this.sourceContext = source;
    this.playingManualQueue = false;
    this.isChunkingContext = false;
    this.unshuffledContextUpNext = unshuffledUpNext;

    const fullContextUpNext: QueueItem[] = [];
    for (let i = startIndex + 1; i < tracks.length; i += 1) {
      const item = extractQueueItemFromTrack(tracks[i]!, i);
      if (item) {
        fullContextUpNext.push(item);
      }
    }
    this.contextUpNext = fullContextUpNext;

    const totalUpcoming = tracks.length - 1 - startIndex;
    const shouldChunk = totalUpcoming > INITIAL_NATIVE_UPCOMING_WINDOW;

    if (!shouldChunk) {
      this.withQueueMutation(() => {
        setShuffle(false);
        setQueue(tracks, startIndex, 0);
        play();
      });
    } else {
      // Load active track + small previous history + first 100 upcoming immediately so audio
      // starts in <15ms even in 2,000+ song libraries, then append the rest in background chunks.
      const windowStart = Math.max(0, startIndex - MAX_PREVIOUS_WINDOW_WHEN_CHUNKING);
      const windowEnd = Math.min(
        tracks.length,
        startIndex + 1 + INITIAL_NATIVE_UPCOMING_WINDOW
      );
      const initialTracks = tracks.slice(windowStart, windowEnd);
      const relativeStartIndex = startIndex - windowStart;

      this.withQueueMutation(() => {
        setShuffle(false);
        setQueue(initialTracks, relativeStartIndex, 0);
        play();
      });

      const remaining = tracks.slice(windowEnd);
      if (remaining.length > 0) {
        this.isChunkingContext = true;
        this.appendRemainingChunks(remaining, generation);
      }
    }

    // Separate manual queue starts empty when playing from a tab/context;
    // native playback still advances through the tab's songs automatically.
    this.snapshot = {
      ...this.snapshot,
      currentSong,
      currentIndex: shouldChunk
        ? startIndex - Math.max(0, startIndex - MAX_PREVIOUS_WINDOW_WHEN_CHUNKING)
        : startIndex,
      upNext: [],
      isPlaying: true,
      isBuffering: false,
      isEnded: false,
      positionMs: 0,
      durationMs: currentSong.durationMs,
      shuffleEnabled: this.shuffleEnabled,
      sourceContext: this.sourceContext,
      lastError: null,
    };
    this.emit();
    this.schedulePersist(true);
  }

  private appendRemainingChunks(remaining: Track[], generation: number): void {
    let offset = 0;
    const pump = () => {
      if (this.queueGeneration !== generation) {
        return;
      }
      const chunk = remaining.slice(offset, offset + CHUNK_APPEND_SIZE);
      if (chunk.length === 0) {
        this.isChunkingContext = false;
        return;
      }
      offset += chunk.length;
      this.withQueueMutation(() => {
        add(chunk);
      });
      if (offset < remaining.length) {
        setTimeout(pump, 16);
      } else {
        this.isChunkingContext = false;
      }
    };
    setTimeout(pump, 16);
  }

  async play(): Promise<void> {
    await this.setup();
    let advanced = false;
    if (
      shouldAdvanceToUpNextFromEnded(
        getPlayback().state,
        this.snapshot.upNext.length
      )
    ) {
      this.playingManualQueue = true;
      this.contextUpNext = [];
      this.unshuffledContextUpNext = [];
      this.isChunkingContext = false;
      skipToNext();
      advanced = true;
    }
    play();
    if (!advanced) {
      this.snapshot = { ...this.snapshot, isPlaying: true, isEnded: false };
      this.emit();
      this.schedulePersist(false);
    } else {
      this.syncFromNative(true, { syncQueue: true, persistQueue: true });
    }
  }

  async pause(): Promise<void> {
    await this.setup();
    pause();
    this.snapshot = { ...this.snapshot, isPlaying: false };
    this.emit();
    this.schedulePersist(false);
  }

  async togglePlayback(): Promise<void> {
    await this.setup();
    if (
      !this.snapshot.isPlaying &&
      shouldAdvanceToUpNextFromEnded(
        getPlayback().state,
        this.snapshot.upNext.length
      )
    ) {
      this.playingManualQueue = true;
      this.contextUpNext = [];
      this.unshuffledContextUpNext = [];
      this.isChunkingContext = false;
      skipToNext();
      play();
      this.syncFromNative(true, { syncQueue: true, persistQueue: true });
      return;
    }
    const nextPlaying = !this.snapshot.isPlaying;
    togglePlayback();
    this.snapshot = {
      ...this.snapshot,
      isPlaying: nextPlaying,
      isEnded: nextPlaying ? false : this.snapshot.isEnded,
    };
    this.emit();
    this.schedulePersist(false);
  }

  async seekToMs(positionMs: number): Promise<void> {
    await this.setup();
    const clamped = Math.max(0, Math.round(positionMs));
    seekTo(msToSeconds(clamped));
    this.snapshot = {
      ...this.snapshot,
      positionMs: clamped,
    };
    this.emit();
    this.lastPersistedPositionAt = Date.now();
    this.enqueueDbOp(() => updatePlaybackPositionAsync(this.db, clamped));
  }

  async skipToNext(): Promise<void> {
    await this.setup();

    // 1. Manual queue has songs -> jump straight into the manual queue
    if (this.snapshot.upNext.length > 0) {
      const shouldResumeAfterEnded = shouldAdvanceToUpNextFromEnded(
        getPlayback().state,
        this.snapshot.upNext.length
      );
      this.playingManualQueue = true;
      this.contextUpNext = [];
      this.unshuffledContextUpNext = [];
      this.isChunkingContext = false;
      skipToNext();
      if (shouldResumeAfterEnded) {
        play();
      }
      const nextItem = this.snapshot.upNext[0];
      if (nextItem) {
        const nextSong = this.resolveSong(nextItem.songId);
        if (nextSong) {
          this.snapshot = {
            ...this.snapshot,
            currentSong: nextSong,
            currentIndex:
              this.snapshot.currentIndex !== null
                ? this.snapshot.currentIndex + 1
                : null,
            upNext: this.snapshot.upNext.slice(1),
            positionMs: 0,
            durationMs: nextSong.durationMs,
            isEnded: false,
            isPlaying: shouldResumeAfterEnded ? true : this.snapshot.isPlaying,
          };
          this.emit();
          this.schedulePersist(true);
          return;
        }
      }
      this.syncFromNative(true);
      return;
    }

    // 2. Playing the last song in the manual queue -> Next does nothing
    if (this.playingManualQueue) {
      return;
    }

    // 3. Context playback (no manual queue) -> advance to next song in the tab
    const shouldResumeAfterEnded = shouldAdvanceToUpNextFromEnded(
      getPlayback().state,
      this.contextUpNext.length
    );
    skipToNext();
    if (shouldResumeAfterEnded) {
      play();
    }
    const nextContextItem = this.contextUpNext[0];
    if (nextContextItem) {
      const nextSong = this.resolveSong(nextContextItem.songId);
      if (nextSong) {
        this.contextUpNext = this.contextUpNext.slice(1);
        this.snapshot = {
          ...this.snapshot,
          currentSong: nextSong,
          currentIndex:
            this.snapshot.currentIndex !== null
              ? this.snapshot.currentIndex + 1
              : null,
          positionMs: 0,
          durationMs: nextSong.durationMs,
          isEnded: false,
          isPlaying: shouldResumeAfterEnded ? true : this.snapshot.isPlaying,
        };
        this.emit();
        this.schedulePersist(false);
        return;
      }
    }
    this.syncFromNative(true);
  }

  async skipToPrevious(): Promise<void> {
    await this.setup();
    skipToPrevious();
    this.syncFromNative(true);
  }

  async skipToUpNextIndex(upNextIndex: number): Promise<void> {
    await this.setup();
    if (upNextIndex < 0 || upNextIndex >= this.snapshot.upNext.length) {
      return;
    }
    const activeIndex = getActiveTrackIndex();
    if (activeIndex === undefined || activeIndex < 0) {
      return;
    }
    const targetItem = this.snapshot.upNext[upNextIndex]!;
    const absIndex = activeIndex + 1 + upNextIndex;
    const prevSongId = this.snapshot.currentSong?.id;
    if (prevSongId) {
      this.historySongIds = [...this.historySongIds.slice(-49), prevSongId];
    }

    this.playingManualQueue = true;
    this.contextUpNext = [];
    this.unshuffledContextUpNext = [];
    this.isChunkingContext = false;

    this.withQueueMutation(() => {
      skip(absIndex, 0);
      play();
    });

    const targetSong = this.resolveSong(targetItem.songId);
    const nextUpNext = this.snapshot.upNext.slice(upNextIndex + 1);
    this.snapshot = {
      ...this.snapshot,
      currentSong: targetSong ?? this.snapshot.currentSong,
      currentIndex: absIndex,
      upNext: nextUpNext,
      isPlaying: true,
      isEnded: false,
      positionMs: 0,
      durationMs: targetSong?.durationMs ?? this.snapshot.durationMs,
    };
    this.emit();
    this.schedulePersist(true);
  }

  async setShuffle(enabled: boolean): Promise<void> {
    await this.setup();
    setShuffle(false);
    if (enabled === this.shuffleEnabled) {
      return;
    }

    this.shuffleEnabled = enabled;

    if (!this.playingManualQueue) {
      if (this.contextUpNext.length > 1) {
        if (enabled) {
          this.unshuffledContextUpNext = [...this.contextUpNext];
          this.contextUpNext = shuffleArray(this.contextUpNext);
        } else {
          this.contextUpNext = restoreUnshuffledUpNext(
            this.contextUpNext,
            this.unshuffledContextUpNext
          );
          this.unshuffledContextUpNext = [];
        }
        // Only update native upcoming tracks when no manual queue overrides them
        if (this.snapshot.upNext.length === 0) {
          this.replaceNativeUpcomingTracks(this.contextUpNext, true);
        }
      } else if (!enabled) {
        this.unshuffledContextUpNext = [];
      }
    }

    this.snapshot = {
      ...this.snapshot,
      shuffleEnabled: this.shuffleEnabled,
    };
    this.emit();
    this.schedulePersist(false);
  }

  async setRepeatMode(mode: RepeatMode): Promise<void> {
    await this.setup();
    setRepeatMode(toAudioBrowserRepeatMode(mode));
    this.snapshot = {
      ...this.snapshot,
      repeatMode: mode,
    };
    this.emit();
    this.schedulePersist(false);
  }

  async appendToQueue(song: Song): Promise<QueueItem> {
    await this.setup();
    this.songCache.set(song.id, song);
    const queueItemId = createManualQueueItemId(song.id);
    const track = songToQueueTrack(song, queueItemId);
    const newItem: QueueItem = { queueItemId, songId: song.id };

    if (this.snapshot.currentSong !== null) {
      const wasManualQueueEmpty = this.snapshot.upNext.length === 0;
      if (wasManualQueueEmpty && !this.playingManualQueue) {
        // First manual queue addition while in context playback:
        // replace native upcoming context tracks with the manual song (keeping contextUpNext in memory
        // in case the user clears or removes it before the current track finishes).
        this.queueGeneration += 1;
        this.isChunkingContext = false;
        this.withQueueMutation(() => {
          removeUpcomingTracks();
          add(track);
        });
      } else {
        this.withQueueMutation(() => {
          add(track);
        });
      }
      this.snapshot = {
        ...this.snapshot,
        upNext: [...this.snapshot.upNext, newItem],
      };
      this.emit();

      // Fast incremental 1-row SQLite append when no full queue rewrite is queued
      if (!this.pendingPersistQueue) {
        this.enqueueDbOp(() => appendQueueItemAsync(this.db, newItem));
      } else {
        this.schedulePersist(true);
      }
      return newItem;
    }

    // Queue was empty -> let native load it as active manual queue track
    this.playingManualQueue = true;
    this.contextUpNext = [];
    this.unshuffledContextUpNext = [];
    this.isChunkingContext = false;
    add(track);
    this.syncFromNative(true);
    return newItem;
  }

  async undoAppendToQueue(queueItemId: string): Promise<void> {
    await this.setup();
    const activeIndex = getActiveTrackIndex();
    if (activeIndex !== undefined) {
      const absUpNext = findAbsoluteUpNextIndex(
        activeIndex,
        this.snapshot.upNext,
        queueItemId
      );
      if (absUpNext !== -1) {
        const nextUpNext = this.snapshot.upNext.filter(
          (item) => item.queueItemId !== queueItemId
        );
        if (
          nextUpNext.length === 0 &&
          !this.playingManualQueue &&
          this.contextUpNext.length > 0
        ) {
          this.replaceNativeUpcomingTracks(this.contextUpNext, true);
        } else {
          this.withQueueMutation(() => {
            remove(absUpNext);
          });
        }
        this.snapshot = {
          ...this.snapshot,
          upNext: nextUpNext,
        };
        this.emit();
        if (!this.pendingPersistQueue) {
          this.enqueueDbOp(() => removeQueueItemAsync(this.db, queueItemId));
        } else {
          this.schedulePersist(true);
        }
        return;
      }
    }

    // Handle undoing an append that loaded the sole track into an empty queue
    const queue = getQueue();
    if (queue.length === 1 && queue[0]) {
      const onlyItem = extractQueueItemFromTrack(queue[0], 0);
      if (onlyItem?.queueItemId === queueItemId) {
        this.withQueueMutation(() => {
          reset();
        });
        this.playingManualQueue = false;
        this.contextUpNext = [];
        this.unshuffledContextUpNext = [];
        this.isChunkingContext = false;
        this.syncFromNative(true);
      }
    }
  }

  async moveUpNextItem(
    fromUpNextIndex: number,
    toUpNextIndex: number
  ): Promise<void> {
    await this.setup();
    const activeIndex = getActiveTrackIndex();
    if (activeIndex === undefined) {
      return;
    }
    const indices = computeAbsoluteMoveIndices(
      activeIndex,
      this.snapshot.upNext.length,
      fromUpNextIndex,
      toUpNextIndex
    );
    if (!indices) {
      return;
    }
    this.withQueueMutation(() => {
      move(indices.fromAbsolute, indices.toAbsolute);
    });
    const nextUpNext = [...this.snapshot.upNext];
    const [moved] = nextUpNext.splice(fromUpNextIndex, 1);
    if (moved) {
      nextUpNext.splice(toUpNextIndex, 0, moved);
    }
    this.snapshot = {
      ...this.snapshot,
      upNext: nextUpNext,
    };
    this.emit();
    this.schedulePersist(true);
  }

  async removeUpNextItem(queueItemId: string): Promise<void> {
    await this.setup();
    const activeIndex = getActiveTrackIndex();
    if (activeIndex === undefined) {
      return;
    }
    const absIndex = findAbsoluteUpNextIndex(
      activeIndex,
      this.snapshot.upNext,
      queueItemId
    );
    if (absIndex === -1) {
      return;
    }
    const nextUpNext = this.snapshot.upNext.filter(
      (item) => item.queueItemId !== queueItemId
    );
    if (
      nextUpNext.length === 0 &&
      !this.playingManualQueue &&
      this.contextUpNext.length > 0
    ) {
      this.replaceNativeUpcomingTracks(this.contextUpNext, true);
    } else {
      this.withQueueMutation(() => {
        remove(absIndex);
      });
    }
    this.snapshot = {
      ...this.snapshot,
      upNext: nextUpNext,
    };
    this.emit();
    if (!this.pendingPersistQueue) {
      this.enqueueDbOp(() => removeQueueItemAsync(this.db, queueItemId));
    } else {
      this.schedulePersist(true);
    }
  }

  async clearUpNext(): Promise<void> {
    await this.setup();
    this.queueGeneration += 1;
    this.isChunkingContext = false;
    if (!this.playingManualQueue && this.contextUpNext.length > 0) {
      // Restoring tab/context playback because manual queue was cleared before entering it
      this.replaceNativeUpcomingTracks(this.contextUpNext, true);
    } else {
      this.withQueueMutation(() => {
        removeUpcomingTracks();
      });
    }
    this.snapshot = {
      ...this.snapshot,
      upNext: [],
    };
    this.emit();
    if (!this.pendingPersistQueue) {
      this.enqueueDbOp(() => clearQueueItemsAsync(this.db));
    } else {
      this.schedulePersist(true);
    }
  }

  async handleSongDeleted(songId: string): Promise<void> {
    await this.setup();
    this.queueGeneration += 1;
    this.isChunkingContext = false;
    this.songCache.delete(songId);
    this.historySongIds = this.historySongIds.filter((id) => id !== songId);
    this.contextUpNext = this.contextUpNext.filter(
      (item) => item.songId !== songId
    );
    this.unshuffledContextUpNext = this.unshuffledContextUpNext.filter(
      (item) => item.songId !== songId
    );

    const queueTracks = getQueue();
    const activeIndex = getActiveTrackIndex() ?? null;
    const wasPlaying = getPlayingState().playing;
    const queueSongIds: string[] = [];
    for (const track of queueTracks) {
      const id = extractSongIdFromTrack(track);
      if (id) {
        queueSongIds.push(id);
      }
    }
    const songsById = getSongsByIds(this.db, queueSongIds);

    const plan = planQueueAfterSongDeleted({
      queueTracks,
      activeIndex,
      deletedSongId: songId,
      wasPlaying,
      songsById,
    });

    if (plan.action === "none") {
      return;
    }

    this.withQueueMutation(() => {
      if (plan.action === "removeIndices") {
        remove(plan.indices);
      } else if (plan.action === "advanceToUpNext") {
        setShuffle(false);
        setQueue(plan.tracks, 0, 0);
        if (plan.shouldPlay) {
          play();
        } else {
          pause();
        }
      } else if (plan.action === "stopAndClear") {
        this.playingManualQueue = false;
        this.contextUpNext = [];
        this.unshuffledContextUpNext = [];
        reset();
      }
    });

    this.syncFromNative(true);
  }

  async handleSongsMetadataUpdated(updatedSongs: Song[]): Promise<void> {
    if (updatedSongs.length === 0) {
      return;
    }

    const updatedById = new Map<string, Song>();
    for (const song of updatedSongs) {
      this.songCache.set(song.id, song);
      updatedById.set(song.id, song);
    }

    const prevCurrent = this.snapshot.currentSong;
    const updatedCurrent = prevCurrent
      ? updatedById.get(prevCurrent.id) ?? null
      : null;

    if (this.initialized) {
      const queue = getQueue();
      const activeIndex = getActiveTrackIndex();

      if (
        updatedCurrent &&
        prevCurrent &&
        activeIndex !== undefined &&
        activeIndex >= 0 &&
        activeIndex < queue.length
      ) {
        const uriOrArtworkChanged =
          prevCurrent.uri !== updatedCurrent.uri ||
          prevCurrent.artworkUri !== updatedCurrent.artworkUri;

        if (uriOrArtworkChanged) {
          const progress = getProgress();
          const wasPlaying = getPlayingState().playing;
          const refreshedTracks = queue.map((track, idx) => {
            const id = extractSongIdFromTrack(track);
            const updated = id ? updatedById.get(id) : undefined;
            if (!updated) {
              return track;
            }
            const item = extractQueueItemFromTrack(track, idx);
            return songToQueueTrack(
              updated,
              item?.queueItemId ?? `ctx:${updated.id}:${idx}`
            );
          });

          this.withQueueMutation(() => {
            setShuffle(false);
            setQueue(refreshedTracks, activeIndex, Math.max(0, progress.position));
            if (wasPlaying) {
              play();
            } else {
              pause();
            }
          });
        } else {
          try {
            updateNowPlaying?.({
              title: updatedCurrent.title,
              artist: updatedCurrent.artist,
              album: updatedCurrent.album,
            });
          } catch {
            // Safe fallback if native notification update is unavailable
          }
          const hasUpcomingUpdate =
            this.snapshot.upNext.some((item) => updatedById.has(item.songId)) ||
            this.contextUpNext.some((item) => updatedById.has(item.songId));
          if (hasUpcomingUpdate) {
            if (this.snapshot.upNext.length > 0) {
              this.replaceNativeUpcomingTracks(this.snapshot.upNext, false);
            } else if (this.contextUpNext.length > 0) {
              this.replaceNativeUpcomingTracks(this.contextUpNext, true);
            }
          }
        }
      } else {
        const hasUpcomingUpdate =
          this.snapshot.upNext.some((item) => updatedById.has(item.songId)) ||
          this.contextUpNext.some((item) => updatedById.has(item.songId));
        if (hasUpcomingUpdate && activeIndex !== undefined && activeIndex >= 0) {
          if (this.snapshot.upNext.length > 0) {
            this.replaceNativeUpcomingTracks(this.snapshot.upNext, false);
          } else if (this.contextUpNext.length > 0) {
            this.replaceNativeUpcomingTracks(this.contextUpNext, true);
          }
        }
      }
    }

    if (updatedCurrent) {
      this.snapshot = {
        ...this.snapshot,
        currentSong: updatedCurrent,
      };
      this.emit();
    }
  }

  async restorePersistedState(options?: { force?: boolean }): Promise<boolean> {
    await this.setup();
    if (!options?.force && getQueue().length > 0) {
      // Preserve live native playback / queue (e.g. background or Android Auto session).
      this.syncFromNative(false);
      return true;
    }

    const saved = await loadPlaybackStateAsync(this.db);
    if (!saved) {
      return false;
    }

    const neededIds: string[] = [];
    if (saved.currentSongId) {
      neededIds.push(saved.currentSongId);
    }
    for (const item of saved.upNext) {
      neededIds.push(item.songId);
    }
    const songsById = getSongsByIds(this.db, neededIds);
    for (const song of songsById.values()) {
      this.songCache.set(song.id, song);
    }
    const plan = reconcileRestoredState(saved, songsById);
    if (!plan) {
      return false;
    }

    // Ensure restored manual queue items carry the manual prefix so native sync recognizes them
    const normalizedUpNext: QueueItem[] = plan.upNext.map((item) =>
      isManualQueueItemId(item.queueItemId)
        ? item
        : {
            ...item,
            queueItemId: `${MANUAL_QUEUE_ITEM_PREFIX}${item.queueItemId}`,
          }
    );
    const restoredTracks: Track[] = [
      plan.tracks[0]!,
      ...normalizedUpNext.map((item, idx) => {
        const song = songsById.get(item.songId);
        return song
          ? songToQueueTrack(song, item.queueItemId)
          : plan.tracks[idx + 1]!;
      }),
    ];

    this.isRestoring = true;
    try {
      this.sourceContext = saved.sourceContext;
      this.historySongIds = saved.historySongIds;
      this.shuffleEnabled = saved.shuffleEnabled;
      this.playingManualQueue = false;
      this.contextUpNext = [];
      this.unshuffledContextUpNext = [];
      this.isChunkingContext = false;
      setShuffle(false);
      setRepeatMode(toAudioBrowserRepeatMode(saved.repeatMode));
      setQueue(restoredTracks, plan.startIndex, plan.startPositionSec);
      // Always restore paused so reopening the app never blasts audio unexpectedly.
      pause();
    } finally {
      this.isRestoring = false;
    }

    this.snapshot = {
      currentSong: plan.currentSong,
      currentIndex: plan.startIndex,
      upNext: normalizedUpNext,
      isPlaying: false,
      isBuffering: false,
      isEnded: false,
      positionMs: secondsToMs(plan.startPositionSec),
      durationMs: plan.currentSong.durationMs,
      shuffleEnabled: this.shuffleEnabled,
      repeatMode: saved.repeatMode,
      sourceContext: this.sourceContext,
      carConnected: isCarConnected(),
      lastError: null,
    };
    this.emit();
    return true;
  }

  async flushPendingPersistence(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.pendingPersistState) {
      const state = this.pendingPersistState;
      const persistQueue = this.pendingPersistQueue;
      this.pendingPersistState = null;
      this.pendingPersistQueue = false;
      this.enqueueDbOp(() =>
        savePlaybackStateAsync(this.db, state, { persistQueue })
      );
    } else if (this.snapshot.currentSong) {
      const pos = this.snapshot.positionMs;
      this.enqueueDbOp(() => updatePlaybackPositionAsync(this.db, pos));
    }
    await this.persistChain;
  }

  getSnapshot(): PlaybackSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private cacheSongs(songs: readonly Song[]): void {
    if (this.songCache.size > 5000) {
      this.songCache.clear();
    }
    for (let i = 0; i < songs.length; i += 1) {
      const s = songs[i]!;
      this.songCache.set(s.id, s);
    }
  }

  private resolveSong(songId: string): Song | null {
    if (this.snapshot.currentSong?.id === songId) {
      return this.snapshot.currentSong;
    }
    const cached = this.songCache.get(songId);
    if (cached) {
      return cached;
    }
    const fromDb = getSongById(this.db, songId);
    if (fromDb) {
      this.songCache.set(fromDb.id, fromDb);
    }
    return fromDb;
  }

  private withQueueMutation(fn: () => void): void {
    this.isMutatingQueue = true;
    try {
      fn();
    } finally {
      this.isMutatingQueue = false;
    }
  }

  private buildPersistedState(): PlaybackState {
    return {
      currentSongId: this.snapshot.currentSong?.id ?? null,
      upNext: this.snapshot.upNext,
      historySongIds: this.historySongIds,
      isPlaying: this.snapshot.isPlaying,
      positionMs: this.snapshot.positionMs,
      shuffleEnabled: this.shuffleEnabled,
      repeatMode: this.snapshot.repeatMode,
      sourceContext: this.sourceContext,
    };
  }

  private schedulePersist(persistQueue: boolean): void {
    if (this.isRestoring || this.isMutatingQueue) {
      return;
    }
    this.pendingPersistState = this.buildPersistedState();
    this.pendingPersistQueue = this.pendingPersistQueue || persistQueue;
    this.lastPersistedPositionAt = Date.now();

    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      const state = this.pendingPersistState;
      const shouldWriteQueue = this.pendingPersistQueue;
      this.pendingPersistState = null;
      this.pendingPersistQueue = false;
      if (!state) {
        return;
      }
      this.enqueueDbOp(() =>
        savePlaybackStateAsync(this.db, state, {
          persistQueue: shouldWriteQueue,
        })
      );
    }, PERSIST_COALESCE_MS);
  }

  private enqueueDbOp(op: () => Promise<void>): void {
    this.persistChain = this.persistChain
      .then(() => op())
      .catch((err) => {
        console.warn("[VaultPlay] Async playback persistence failed:", err);
      });
  }

  /**
   * Atomically replaces upcoming native tracks after the active track without
   * disturbing or glitching the currently playing item.
   */
  private replaceNativeUpcomingTracks(
    nextUpNext: QueueItem[],
    isContextTracks = false
  ): void {
    const missingIds: string[] = [];
    for (const item of nextUpNext) {
      if (!this.songCache.has(item.songId)) {
        missingIds.push(item.songId);
      }
    }
    if (missingIds.length > 0) {
      const fetched = getSongsByIds(this.db, missingIds);
      for (const song of fetched.values()) {
        this.songCache.set(song.id, song);
      }
    }

    const tracks = nextUpNext
      .map((item) => {
        const song = this.songCache.get(item.songId);
        return song ? songToQueueTrack(song, item.queueItemId) : null;
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    const generation = ++this.queueGeneration;
    this.isChunkingContext = false;
    this.withQueueMutation(() => {
      removeUpcomingTracks();
      if (tracks.length <= INITIAL_NATIVE_UPCOMING_WINDOW) {
        if (tracks.length > 0) {
          add(tracks);
        }
      } else {
        add(tracks.slice(0, INITIAL_NATIVE_UPCOMING_WINDOW));
        if (isContextTracks) {
          this.isChunkingContext = true;
        }
        this.appendRemainingChunks(
          tracks.slice(INITIAL_NATIVE_UPCOMING_WINDOW),
          generation
        );
      }
    });
  }

  private attachNativeListeners(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [
      onActiveTrackChanged.addListener((event) => {
        if (this.isMutatingQueue) return;
        const prevSongId = extractSongIdFromTrack(event.lastTrack);
        if (prevSongId) {
          this.historySongIds = [...this.historySongIds.slice(-49), prevSongId];
        }
        this.syncFromNative(true, { syncQueue: true, persistQueue: true });
      }),
      onQueueChanged.addListener(() => {
        if (this.isMutatingQueue) return;
        this.syncFromNative(true, { syncQueue: true, persistQueue: true });
      }),
      onPlaybackChanged.addListener(() => {
        if (this.isMutatingQueue) return;
        this.syncFromNative(true, { syncQueue: false, persistQueue: false });
      }),
      onPlayingState.addListener(() => {
        if (this.isMutatingQueue) return;
        this.syncFromNative(true, { syncQueue: false, persistQueue: false });
      }),
      onRepeatModeChanged.addListener(() => {
        if (this.isMutatingQueue) return;
        this.syncFromNative(true, { syncQueue: false, persistQueue: false });
      }),
      onShuffleChanged.addListener((nativeEnabled) => {
        // Keep ExoPlayer native shuffle off and route external shuffle requests through VaultPlay.
        if (nativeEnabled && !this.isRestoring && !this.isMutatingQueue) {
          setShuffle(false);
          void this.setShuffle(!this.shuffleEnabled);
        }
      }),
      onCarConnectedChanged.addListener(() => {
        this.syncFromNative(false, { syncQueue: false, persistQueue: false });
      }),
      onProgressUpdated.addListener((progress) => {
        const positionMs = secondsToMs(progress.position);
        const durationMs = secondsToMs(progress.duration);
        const nextDuration =
          durationMs > 0 ? durationMs : this.snapshot.durationMs;
        if (
          this.snapshot.positionMs === positionMs &&
          this.snapshot.durationMs === nextDuration
        ) {
          return;
        }
        this.snapshot = {
          ...this.snapshot,
          positionMs,
          durationMs: nextDuration,
        };
        const now = Date.now();
        if (now - this.lastPersistedPositionAt >= POSITION_PERSIST_INTERVAL_MS) {
          this.lastPersistedPositionAt = now;
          this.enqueueDbOp(() => updatePlaybackPositionAsync(this.db, positionMs));
        }
        this.emit();
      }),
    ];
  }

  private isSameQueue(a: QueueItem[], b: QueueItem[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i]?.queueItemId !== b[i]?.queueItemId || a[i]?.songId !== b[i]?.songId) {
        return false;
      }
    }
    return true;
  }

  private syncFromNative(
    persist: boolean,
    options?: { syncQueue?: boolean; persistQueue?: boolean }
  ): void {
    const syncQueue = options?.syncQueue ?? true;
    const activeTrack = getActiveTrack();
    const activeIndex = getActiveTrackIndex();
    const playingState = getPlayingState();
    const playback = getPlayback();
    const progress = getProgress();
    const repeatMode = fromAudioBrowserRepeatMode(getRepeatMode());
    const carConnected = isCarConnected();

    const activeSongId = extractSongIdFromTrack(activeTrack);
    const currentSong = activeSongId ? this.resolveSong(activeSongId) : null;

    let upNext = this.snapshot.upNext;
    let queueChanged = false;
    if (syncQueue) {
      const queue = getQueue();
      const activeItem = activeTrack
        ? extractQueueItemFromTrack(activeTrack, activeIndex ?? 0)
        : null;
      const nativeUpcoming: QueueItem[] = [];
      if (activeIndex !== undefined && activeIndex >= 0) {
        for (let i = activeIndex + 1; i < queue.length; i += 1) {
          const track = queue[i];
          if (!track) {
            continue;
          }
          const item = extractQueueItemFromTrack(track, i);
          if (item) {
            nativeUpcoming.push(item);
          }
        }
      }

      const classification = classifyNativeQueue({
        activeItem,
        nativeUpcoming,
        wasPlayingManualQueue: this.playingManualQueue,
      });

      this.playingManualQueue = classification.playingManualQueue;
      if (classification.playingManualQueue) {
        this.contextUpNext = [];
        this.unshuffledContextUpNext = [];
        this.isChunkingContext = false;
      } else if (classification.isContextPlayback) {
        if (!this.isChunkingContext) {
          this.contextUpNext = nativeUpcoming;
        } else if (activeItem) {
          const matchIdx = this.contextUpNext.findIndex(
            (item) => item.queueItemId === activeItem.queueItemId
          );
          if (matchIdx >= 0) {
            this.contextUpNext = this.contextUpNext.slice(matchIdx + 1);
          }
        }
      }

      if (!this.isSameQueue(this.snapshot.upNext, classification.manualUpNext)) {
        upNext = classification.manualUpNext;
        queueChanged = true;
      }
    }

    const lastError =
      playback.state === "error"
        ? (playback.error?.message ?? playback.error?.code ?? "Playback error")
        : null;

    const positionMs = secondsToMs(progress.position);
    const durationMs =
      secondsToMs(progress.duration) || currentSong?.durationMs || 0;

    const prev = this.snapshot;
    const changed =
      prev.currentSong?.id !== currentSong?.id ||
      prev.currentSong?.title !== currentSong?.title ||
      prev.currentSong?.artist !== currentSong?.artist ||
      prev.currentSong?.album !== currentSong?.album ||
      prev.currentSong?.artworkUri !== currentSong?.artworkUri ||
      prev.currentIndex !== (activeIndex ?? null) ||
      queueChanged ||
      prev.isPlaying !== playingState.playing ||
      prev.isBuffering !== playingState.buffering ||
      prev.isEnded !== (playback.state === "ended") ||
      prev.positionMs !== positionMs ||
      prev.durationMs !== durationMs ||
      prev.shuffleEnabled !== this.shuffleEnabled ||
      prev.repeatMode !== repeatMode ||
      prev.sourceContext.type !== this.sourceContext.type ||
      prev.sourceContext.label !== this.sourceContext.label ||
      prev.carConnected !== carConnected ||
      prev.lastError !== lastError;

    this.snapshot = {
      currentSong,
      currentIndex: activeIndex ?? null,
      upNext,
      isPlaying: playingState.playing,
      isBuffering: playingState.buffering,
      isEnded: playback.state === "ended",
      positionMs,
      durationMs,
      shuffleEnabled: this.shuffleEnabled,
      repeatMode,
      sourceContext: this.sourceContext,
      carConnected,
      lastError,
    };

    if (persist && !this.isRestoring && !this.isMutatingQueue) {
      const shouldPersistQueue = (options?.persistQueue ?? true) && queueChanged;
      this.schedulePersist(shouldPersistQueue);
    }

    if (changed) {
      this.emit();
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
