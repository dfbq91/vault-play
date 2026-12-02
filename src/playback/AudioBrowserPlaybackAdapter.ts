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
  getShuffle,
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
  seekTo,
  setQueue,
  setRepeatMode,
  setShuffle,
  setupPlayer,
  skipToNext,
  skipToPrevious,
  togglePlayback,
} from "react-native-audio-browser";
import type { SqlExecutor } from "../storage/database";
import {
  loadPlaybackState,
  savePlaybackState,
  updatePlaybackPosition,
} from "../storage/playbackStateRepo";
import { getSongsMap } from "../storage/spikeLibraryRepo";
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
  computeAbsoluteMoveIndices,
  createQueueItemId,
  extractQueueItemFromTrack,
  extractSongIdFromTrack,
  findAbsoluteUpNextIndex,
  fromAudioBrowserRepeatMode,
  msToSeconds,
  reconcileRestoredState,
  secondsToMs,
  songToQueueTrack,
  toAudioBrowserRepeatMode,
} from "./queueLogic";

const POSITION_PERSIST_INTERVAL_MS = 3000;

export class AudioBrowserPlaybackAdapter implements PlaybackService {
  private readonly db: SqlExecutor;
  private initialized = false;
  private isRestoring = false;
  private listeners = new Set<(snapshot: PlaybackSnapshot) => void>();
  private unsubscribers: Array<() => void> = [];
  private sourceContext: SourceContext = { type: "library", label: "Library" };
  private historySongIds: string[] = [];
  private lastPersistedPositionAt = 0;
  private snapshot: PlaybackSnapshot = {
    currentSong: null,
    currentIndex: null,
    upNext: [],
    isPlaying: false,
    isBuffering: false,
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
    const clampedIndex = Math.max(0, Math.min(startIndex, songs.length - 1));
    this.sourceContext = source;
    const tracks = songs.map((song) =>
      songToQueueTrack(song, createQueueItemId(song.id))
    );
    setQueue(tracks, clampedIndex, 0);
    play();
    this.syncFromNative(true);
  }

  async play(): Promise<void> {
    await this.setup();
    play();
    this.syncFromNative(true);
  }

  async pause(): Promise<void> {
    await this.setup();
    pause();
    this.syncFromNative(true);
  }

  async togglePlayback(): Promise<void> {
    await this.setup();
    togglePlayback();
    this.syncFromNative(true);
  }

  async seekToMs(positionMs: number): Promise<void> {
    await this.setup();
    seekTo(msToSeconds(positionMs));
    updatePlaybackPosition(this.db, positionMs);
    this.snapshot = {
      ...this.snapshot,
      positionMs: Math.max(0, Math.round(positionMs)),
    };
    this.emit();
  }

  async skipToNext(): Promise<void> {
    await this.setup();
    skipToNext();
    this.syncFromNative(true);
  }

  async skipToPrevious(): Promise<void> {
    await this.setup();
    skipToPrevious();
    this.syncFromNative(true);
  }

  async setShuffle(enabled: boolean): Promise<void> {
    await this.setup();
    setShuffle(enabled);
    this.syncFromNative(true);
  }

  async setRepeatMode(mode: RepeatMode): Promise<void> {
    await this.setup();
    setRepeatMode(toAudioBrowserRepeatMode(mode));
    this.syncFromNative(true);
  }

  async appendToQueue(song: Song): Promise<QueueItem> {
    await this.setup();
    const queueItemId = createQueueItemId(song.id);
    const track = songToQueueTrack(song, queueItemId);
    add(track);
    this.syncFromNative(true);
    return { queueItemId, songId: song.id };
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
    move(indices.fromAbsolute, indices.toAbsolute);
    this.syncFromNative(true);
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
    remove(absIndex);
    this.syncFromNative(true);
  }

  async clearUpNext(): Promise<void> {
    await this.setup();
    removeUpcomingTracks();
    this.syncFromNative(true);
  }

  async restorePersistedState(options?: { force?: boolean }): Promise<boolean> {
    await this.setup();
    if (!options?.force && getQueue().length > 0) {
      // Preserve live native playback / queue (e.g. background or Android Auto session).
      this.syncFromNative(false);
      return true;
    }

    const saved = loadPlaybackState(this.db);
    if (!saved) {
      return false;
    }

    const songsById = getSongsMap(this.db);
    const plan = reconcileRestoredState(saved, songsById);
    if (!plan) {
      return false;
    }

    this.isRestoring = true;
    try {
      this.sourceContext = saved.sourceContext;
      this.historySongIds = saved.historySongIds;
      setShuffle(saved.shuffleEnabled);
      setRepeatMode(toAudioBrowserRepeatMode(saved.repeatMode));
      setQueue(plan.tracks, plan.startIndex, plan.startPositionSec);
      // Always restore paused so reopening the app never blasts audio unexpectedly.
      pause();
    } finally {
      this.isRestoring = false;
    }

    this.syncFromNative(false);
    return true;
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

  private attachNativeListeners(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [
      onActiveTrackChanged.addListener((event) => {
        const prevSongId = extractSongIdFromTrack(event.lastTrack);
        if (prevSongId) {
          this.historySongIds = [...this.historySongIds.slice(-49), prevSongId];
        }
        this.syncFromNative(true);
      }),
      onQueueChanged.addListener(() => {
        this.syncFromNative(true);
      }),
      onPlaybackChanged.addListener(() => {
        this.syncFromNative(true);
      }),
      onPlayingState.addListener(() => {
        this.syncFromNative(true);
      }),
      onRepeatModeChanged.addListener(() => {
        this.syncFromNative(true);
      }),
      onShuffleChanged.addListener(() => {
        this.syncFromNative(true);
      }),
      onCarConnectedChanged.addListener(() => {
        this.syncFromNative(false);
      }),
      onProgressUpdated.addListener((progress) => {
        const positionMs = secondsToMs(progress.position);
        const durationMs = secondsToMs(progress.duration);
        this.snapshot = {
          ...this.snapshot,
          positionMs,
          durationMs: durationMs > 0 ? durationMs : this.snapshot.durationMs,
        };
        const now = Date.now();
        if (now - this.lastPersistedPositionAt >= POSITION_PERSIST_INTERVAL_MS) {
          this.lastPersistedPositionAt = now;
          updatePlaybackPosition(this.db, positionMs);
        }
        this.emit();
      }),
    ];
  }

  private syncFromNative(persist: boolean): void {
    const queue = getQueue();
    const activeTrack = getActiveTrack();
    const activeIndex = getActiveTrackIndex();
    const playingState = getPlayingState();
    const playback = getPlayback();
    const progress = getProgress();
    const shuffleEnabled = getShuffle();
    const repeatMode = fromAudioBrowserRepeatMode(getRepeatMode());
    const carConnected = isCarConnected();

    const songsById = getSongsMap(this.db);
    const activeSongId = extractSongIdFromTrack(activeTrack);
    const currentSong = activeSongId ? (songsById.get(activeSongId) ?? null) : null;

    const upNext: QueueItem[] = [];
    if (activeIndex !== undefined && activeIndex >= 0) {
      for (let i = activeIndex + 1; i < queue.length; i += 1) {
        const track = queue[i];
        if (!track) {
          continue;
        }
        const item = extractQueueItemFromTrack(track, i);
        if (item) {
          upNext.push(item);
        }
      }
    }

    const lastError =
      playback.state === "error"
        ? (playback.error?.message ?? playback.error?.code ?? "Playback error")
        : null;

    const positionMs = secondsToMs(progress.position);
    const durationMs =
      secondsToMs(progress.duration) || currentSong?.durationMs || 0;

    this.snapshot = {
      currentSong,
      currentIndex: activeIndex ?? null,
      upNext,
      isPlaying: playingState.playing,
      isBuffering: playingState.buffering,
      positionMs,
      durationMs,
      shuffleEnabled,
      repeatMode,
      sourceContext: this.sourceContext,
      carConnected,
      lastError,
    };

    if (persist && !this.isRestoring) {
      const persisted: PlaybackState = {
        currentSongId: currentSong?.id ?? activeSongId,
        upNext,
        historySongIds: this.historySongIds,
        isPlaying: playingState.playing,
        positionMs,
        shuffleEnabled,
        repeatMode,
        sourceContext: this.sourceContext,
      };
      savePlaybackState(this.db, persisted);
      this.lastPersistedPositionAt = Date.now();
    }

    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.snapshot);
    }
  }
}
