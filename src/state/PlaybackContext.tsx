import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AppState } from "react-native";
import * as Haptics from "expo-haptics";
import { Image as ExpoImage } from "expo-image";
import { bootstrapPlayback, getPlaybackService } from "../playback/bootstrap";
import type {
  PlaybackService,
  PlaybackSnapshot,
} from "../playback/PlaybackService";
import type { Song, SourceContext } from "../types/domain";
import { useToastActions } from "./ToastContext";

export interface PlaybackActionsValue {
  service: PlaybackService;
  playContext: (
    songs: Song[],
    startIndex: number,
    source: SourceContext
  ) => Promise<void>;
  playContextShuffled: (songs: Song[], source: SourceContext) => Promise<void>;
  queueSongWithFeedback: (song: Song) => Promise<void>;
}

interface PlaybackContextValue extends PlaybackActionsValue {
  snapshot: PlaybackSnapshot;
}

export interface PlaybackProgressValue {
  positionMs: number;
  durationMs: number;
}

const PlaybackActionsContext = createContext<PlaybackActionsValue | null>(null);
const ActiveSongIdContext = createContext<string | null | undefined>(undefined);
const PlaybackSnapshotContext = createContext<PlaybackSnapshot | null>(null);
const PlaybackProgressContext = createContext<PlaybackProgressValue | null>(
  null
);

function hasNonProgressChange(
  prev: PlaybackSnapshot,
  next: PlaybackSnapshot
): boolean {
  return (
    prev.currentSong?.id !== next.currentSong?.id ||
    prev.currentSong?.title !== next.currentSong?.title ||
    prev.currentSong?.artist !== next.currentSong?.artist ||
    prev.currentSong?.album !== next.currentSong?.album ||
    prev.currentSong?.uri !== next.currentSong?.uri ||
    prev.currentSong?.artworkUri !== next.currentSong?.artworkUri ||
    prev.currentIndex !== next.currentIndex ||
    prev.upNext !== next.upNext ||
    prev.isPlaying !== next.isPlaying ||
    prev.isBuffering !== next.isBuffering ||
    prev.isEnded !== next.isEnded ||
    prev.durationMs !== next.durationMs ||
    prev.shuffleEnabled !== next.shuffleEnabled ||
    prev.repeatMode !== next.repeatMode ||
    prev.sourceContext.type !== next.sourceContext.type ||
    prev.sourceContext.label !== next.sourceContext.label ||
    prev.carConnected !== next.carConnected ||
    prev.lastError !== next.lastError
  );
}

export function PlaybackProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const service = useMemo(() => getPlaybackService(), []);
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(() =>
    service.getSnapshot()
  );
  const [activeSongId, setActiveSongId] = useState<string | null>(
    () => service.getSnapshot().currentSong?.id ?? null
  );
  const [progress, setProgress] = useState<PlaybackProgressValue>(() => {
    const initial = service.getSnapshot();
    return {
      positionMs: initial.positionMs,
      durationMs: initial.durationMs,
    };
  });
  const { showToast, dismissToast } = useToastActions();

  useEffect(() => {
    let unsub: (() => void) | null = null;
    let active = true;

    void (async () => {
      try {
        const readyService = await bootstrapPlayback();
        if (!active) return;
        unsub = readyService.subscribe((next) => {
          const nextSongId = next.currentSong?.id ?? null;
          setActiveSongId((prev) => (prev === nextSongId ? prev : nextSongId));
          setProgress((prev) =>
            prev.positionMs === next.positionMs &&
            prev.durationMs === next.durationMs
              ? prev
              : { positionMs: next.positionMs, durationMs: next.durationMs }
          );
          setSnapshot((prev) => (hasNonProgressChange(prev, next) ? next : prev));
        });
      } catch (err) {
        console.error("[VaultPlay] Playback bootstrap failed:", err);
      }
    })();

    return () => {
      active = false;
      unsub?.();
    };
  }, [service]);

  // Flush any coalesced async persistence cleanly when app goes to background
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        void service.flushPendingPersistence();
      }
    });
    return () => {
      sub.remove();
    };
  }, [service]);

  // Pre-warm current artwork in Glide memory cache when current song changes
  useEffect(() => {
    const uri = snapshot.currentSong?.artworkUri;
    if (uri) {
      void ExpoImage.prefetch(uri, "memory-disk").catch(() => {});
    }
  }, [snapshot.currentSong?.artworkUri]);

  const playContext = useCallback(
    async (songs: Song[], startIndex: number, source: SourceContext) => {
      await service.playContext(songs, startIndex, source);
    },
    [service]
  );

  const playContextShuffled = useCallback(
    async (songs: Song[], source: SourceContext) => {
      await service.playContextShuffled(songs, source);
    },
    [service]
  );

  const queueSongWithFeedback = useCallback(
    async (song: Song) => {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
        () => {}
      );
      const queued = await service.appendToQueue(song);
      showToast("Added to queue", {
        actionLabel: "Undo",
        onAction: () => {
          dismissToast();
          void service.undoAppendToQueue(queued.queueItemId);
        },
      });
    },
    [service, showToast, dismissToast]
  );

  const actions = useMemo<PlaybackActionsValue>(
    () => ({
      service,
      playContext,
      playContextShuffled,
      queueSongWithFeedback,
    }),
    [service, playContext, playContextShuffled, queueSongWithFeedback]
  );

  return (
    <PlaybackActionsContext.Provider value={actions}>
      <ActiveSongIdContext.Provider value={activeSongId}>
        <PlaybackSnapshotContext.Provider value={snapshot}>
          <PlaybackProgressContext.Provider value={progress}>
            {children}
          </PlaybackProgressContext.Provider>
        </PlaybackSnapshotContext.Provider>
      </ActiveSongIdContext.Provider>
    </PlaybackActionsContext.Provider>
  );
}

/**
 * Subscribe ONLY to immutable playback actions & service reference.
 * Consumers never re-render when playback state or progress changes.
 */
export function usePlaybackActions(): PlaybackActionsValue {
  const ctx = useContext(PlaybackActionsContext);
  if (!ctx) {
    throw new Error("usePlaybackActions must be used within PlaybackProvider");
  }
  return ctx;
}

/**
 * Subscribe ONLY to the active song ID (`string | null`).
 * Ideal for Library, Detail, and Search screens that only highlight the active row.
 */
export function useActiveSongId(): string | null {
  const ctx = useContext(ActiveSongIdContext);
  if (ctx === undefined) {
    throw new Error("useActiveSongId must be used within PlaybackProvider");
  }
  return ctx;
}

export function usePlaybackSnapshot(): PlaybackSnapshot {
  const ctx = useContext(PlaybackSnapshotContext);
  if (!ctx) {
    throw new Error("usePlaybackSnapshot must be used within PlaybackProvider");
  }
  return ctx;
}

export function usePlayback(): PlaybackContextValue {
  const snapshot = usePlaybackSnapshot();
  const actions = usePlaybackActions();
  return useMemo(() => ({ snapshot, ...actions }), [snapshot, actions]);
}

export function usePlaybackProgress(): PlaybackProgressValue {
  const ctx = useContext(PlaybackProgressContext);
  if (!ctx) {
    throw new Error(
      "usePlaybackProgress must be used within PlaybackProvider"
    );
  }
  return ctx;
}
