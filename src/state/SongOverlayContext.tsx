import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { deleteConfirmedSong, shareSong } from "../actions";
import { getDatabase } from "../storage/database";
import type { Song } from "../types/domain";
import { useLibraryActions } from "./LibraryContext";
import { usePlaybackActions } from "./PlaybackContext";
import { useToastActions } from "./ToastContext";

export interface SongOverlayStateValue {
  menuSong: Song | null;
  deleteSong: Song | null;
  isDeleting: boolean;
}

export interface SongOverlayActionsValue {
  openSongMenu: (song: Song) => void;
  closeSongMenu: () => void;
  openDeleteConfirm: (song: Song) => void;
  closeDeleteConfirm: () => void;
  handleAddToQueueFromMenu: (song: Song) => Promise<void>;
  handleShareFromMenu: (song: Song) => Promise<void>;
  handleConfirmDelete: () => Promise<void>;
}

interface SongOverlayContextValue
  extends SongOverlayStateValue,
    SongOverlayActionsValue {}

const SongOverlayStateContext = createContext<SongOverlayStateValue | null>(
  null
);
const SongOverlayActionsContext = createContext<SongOverlayActionsValue | null>(
  null
);

export function SongOverlayProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [menuSong, setMenuSong] = useState<Song | null>(null);
  const [deleteSong, setDeleteSong] = useState<Song | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const deleteSongRef = useRef<Song | null>(null);
  deleteSongRef.current = deleteSong;
  const isDeletingRef = useRef(false);
  isDeletingRef.current = isDeleting;

  const { service, queueSongWithFeedback } = usePlaybackActions();
  const { refreshFromDb } = useLibraryActions();
  const { showToast } = useToastActions();

  const openSongMenu = useCallback((song: Song) => {
    setMenuSong(song);
  }, []);

  const closeSongMenu = useCallback(() => {
    setMenuSong(null);
  }, []);

  const openDeleteConfirm = useCallback((song: Song) => {
    setMenuSong(null);
    setDeleteSong(song);
  }, []);

  const closeDeleteConfirm = useCallback(() => {
    if (!isDeletingRef.current) {
      setDeleteSong(null);
    }
  }, []);

  const handleAddToQueueFromMenu = useCallback(
    async (song: Song) => {
      setMenuSong(null);
      await queueSongWithFeedback(song);
    },
    [queueSongWithFeedback]
  );

  const handleShareFromMenu = useCallback(
    async (song: Song) => {
      setMenuSong(null);
      try {
        await shareSong(song);
      } catch (err) {
        console.error("[VaultPlay] Share failed:", err);
        showToast("Unable to open share sheet");
      }
    },
    [showToast]
  );

  const handleConfirmDelete = useCallback(async () => {
    const target = deleteSongRef.current;
    if (!target || isDeletingRef.current) {
      return;
    }
    setIsDeleting(true);
    try {
      const outcome = await deleteConfirmedSong(getDatabase(), service, target);
      setDeleteSong(null);
      if (outcome.status === "deleted") {
        await refreshFromDb();
        showToast(outcome.toastMessage);
      } else if (outcome.status === "failed") {
        showToast(outcome.error);
      }
    } catch (err) {
      console.error("[VaultPlay] Delete song failed:", err);
      setDeleteSong(null);
      showToast("Could not delete audio file");
    } finally {
      setIsDeleting(false);
    }
  }, [service, refreshFromDb, showToast]);

  const stateValue = useMemo<SongOverlayStateValue>(
    () => ({ menuSong, deleteSong, isDeleting }),
    [menuSong, deleteSong, isDeleting]
  );

  const actionsValue = useMemo<SongOverlayActionsValue>(
    () => ({
      openSongMenu,
      closeSongMenu,
      openDeleteConfirm,
      closeDeleteConfirm,
      handleAddToQueueFromMenu,
      handleShareFromMenu,
      handleConfirmDelete,
    }),
    [
      openSongMenu,
      closeSongMenu,
      openDeleteConfirm,
      closeDeleteConfirm,
      handleAddToQueueFromMenu,
      handleShareFromMenu,
      handleConfirmDelete,
    ]
  );

  return (
    <SongOverlayActionsContext.Provider value={actionsValue}>
      <SongOverlayStateContext.Provider value={stateValue}>
        {children}
      </SongOverlayStateContext.Provider>
    </SongOverlayActionsContext.Provider>
  );
}

/**
 * Subscribe ONLY to immutable overlay actions (`openSongMenu`, etc.).
 * Screens never re-render when SongMenuSheet or DeleteConfirmDialog opens/closes.
 */
export function useSongOverlayActions(): SongOverlayActionsValue {
  const ctx = useContext(SongOverlayActionsContext);
  if (!ctx) {
    throw new Error(
      "useSongOverlayActions must be used within SongOverlayProvider"
    );
  }
  return ctx;
}

export function useSongOverlayState(): SongOverlayStateValue {
  const ctx = useContext(SongOverlayStateContext);
  if (!ctx) {
    throw new Error(
      "useSongOverlayState must be used within SongOverlayProvider"
    );
  }
  return ctx;
}

export function useSongOverlay(): SongOverlayContextValue {
  const state = useSongOverlayState();
  const actions = useSongOverlayActions();
  return useMemo(() => ({ ...state, ...actions }), [state, actions]);
}
