import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, InteractionManager, type AppStateStatus } from "react-native";
import { Image as ExpoImage } from "expo-image";
import {
  resolveAccessGateState,
  type AccessGateState,
} from "../navigation/startupRouting";
import {
  checkAudioReadPermission,
  pickAndRegisterSafFolder,
  requestAudioReadPermission,
  scanDeviceLibrary,
  type ScanProgressInfo,
} from "../scanner";
import { getDatabase } from "../storage/database";
import {
  buildLibraryIndices,
  EMPTY_LIBRARY_INDICES,
  sortSongsInMemory,
  type LibraryIndices,
} from "../storage/libraryIndices";
import {
  getAllStoredFoldersAsync,
  getSongsAsync,
  type SongSortOrder,
} from "../storage/libraryRepo";
import { listSafTreesAsync } from "../storage/safTreeRepo";
import type { Album, Artist, Folder, Genre, Song } from "../types/domain";
import { usePlaybackActions, usePlaybackSnapshot } from "./PlaybackContext";
import { useToastActions } from "./ToastContext";

export interface LibraryCatalogValue extends LibraryIndices {
  songs: Song[];
  sortOrder: SongSortOrder;
  /** Monotonic version incremented ONLY when library contents change (not on sort changes). */
  libraryVersion: number;
}

export interface LibraryScanValue {
  isScanning: boolean;
  scanProgress: ScanProgressInfo | null;
  checkedFolders: string[];
}

export interface LibraryActionsValue {
  setSortOrder: (sort: SongSortOrder) => void;
  cycleSortOrder: () => void;
  refreshFromDb: (sortOverride?: SongSortOrder) => Promise<void>;
  rescanLibrary: (options?: { withToast?: boolean }) => Promise<void>;
  requestMusicAccess: () => Promise<boolean>;
  recheckPermission: () => Promise<boolean>;
  chooseFolderManually: () => Promise<boolean>;
}

interface LibraryContextValue
  extends LibraryCatalogValue,
    LibraryScanValue,
    LibraryActionsValue {
  accessState: AccessGateState;
}

const FOREGROUND_RESCAN_COOLDOWN_MS = 15_000;

const LibraryAccessContext = createContext<AccessGateState | null>(null);
const LibraryCatalogContext = createContext<LibraryCatalogValue | null>(null);
const LibraryScanContext = createContext<LibraryScanValue | null>(null);
const LibraryActionsContext = createContext<LibraryActionsValue | null>(null);

function nextSortOrder(current: SongSortOrder): SongSortOrder {
  if (current === "az") return "recent";
  if (current === "recent") return "duration";
  return "az";
}

function buildCheckedFolderPaths(
  safTrees: ReadonlyArray<{ displayPath: string }>
): string[] {
  const paths = ["/Music", "/Downloads"];
  for (const tree of safTrees) {
    if (!paths.includes(tree.displayPath)) {
      paths.push(tree.displayPath);
    }
  }
  return paths;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, idx) => v === b[idx]);
}

/**
 * Prefetches artwork for the next 3 upcoming queue items in the background
 * without coupling LibraryProvider to frequent PlaybackSnapshot updates.
 */
function UpcomingArtworkPrefetcher({
  songsById,
}: {
  songsById: Map<string, Song>;
}): null {
  const snapshot = usePlaybackSnapshot();

  useEffect(() => {
    if (snapshot.upNext.length === 0 || songsById.size === 0) {
      return;
    }
    const uris: string[] = [];
    const limit = Math.min(3, snapshot.upNext.length);
    for (let i = 0; i < limit; i += 1) {
      const uri = songsById.get(snapshot.upNext[i]!.songId)?.artworkUri;
      if (uri && !uris.includes(uri)) {
        uris.push(uri);
      }
    }
    if (uris.length > 0) {
      void ExpoImage.prefetch(uris, "memory-disk").catch(() => {});
    }
  }, [snapshot.upNext, songsById]);

  return null;
}

export function LibraryProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const { service } = usePlaybackActions();
  const { showToast } = useToastActions();

  const [accessState, setAccessState] = useState<AccessGateState>("loading");
  const [sortOrder, setSortOrderState] = useState<SongSortOrder>("az");
  const [songs, setSongs] = useState<Song[]>([]);
  const [indices, setIndices] = useState<LibraryIndices>(EMPTY_LIBRARY_INDICES);
  const [libraryVersion, setLibraryVersion] = useState(0);

  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgressInfo | null>(
    null
  );
  const [checkedFolders, setCheckedFolders] = useState<string[]>([
    "/Music",
    "/Downloads",
  ]);

  const sortOrderRef = useRef<SongSortOrder>("az");
  const accessStateRef = useRef<AccessGateState>("loading");
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const songsRef = useRef<Song[]>([]);
  const lastScanFinishedAtRef = useRef<number>(0);

  useEffect(() => {
    sortOrderRef.current = sortOrder;
  }, [sortOrder]);

  useEffect(() => {
    accessStateRef.current = accessState;
  }, [accessState]);

  useEffect(() => {
    songsRef.current = songs;
  }, [songs]);

  const hydrateFromArrays = useCallback(
    (
      nextSongs: Song[],
      storedFolders: Array<Omit<Folder, "songCount">>,
      safTrees?: ReadonlyArray<{ displayPath: string }>
    ) => {
      songsRef.current = nextSongs;
      const nextIndices = buildLibraryIndices(nextSongs, storedFolders);
      setSongs(nextSongs);
      setIndices(nextIndices);
      setLibraryVersion((v) => v + 1);
      if (safTrees) {
        const paths = buildCheckedFolderPaths(safTrees);
        setCheckedFolders((prev) => (sameStringArray(prev, paths) ? prev : paths));
      }
    },
    []
  );

  const refreshFromDb = useCallback(
    async (sortOverride?: SongSortOrder) => {
      const db = getDatabase();
      const activeSort = sortOverride ?? sortOrderRef.current;
      const [nextSongs, storedFolders, safTrees] = await Promise.all([
        getSongsAsync(db, activeSort),
        getAllStoredFoldersAsync(db),
        listSafTreesAsync(db),
      ]);
      hydrateFromArrays(nextSongs, storedFolders, safTrees);
    },
    [hydrateFromArrays]
  );

  const rescanLibrary = useCallback(
    async (options?: { withToast?: boolean }) => {
      if (options?.withToast) {
        showToast("Scanning device folders for audio...");
      }
      setIsScanning(true);
      setScanProgress(null);
      let hadProgressiveBatch = false;
      try {
        const db = getDatabase();
        const result = await scanDeviceLibrary(db, service, {
          onBatchCommitted: (progress) => {
            hadProgressiveBatch = true;
            setScanProgress(progress);
            void refreshFromDb();
          },
        });
        lastScanFinishedAtRef.current = Date.now();
        setCheckedFolders((prev) =>
          sameStringArray(prev, result.checkedFolders)
            ? prev
            : result.checkedFolders
        );
        const libraryChanged =
          hadProgressiveBatch ||
          result.added > 0 ||
          result.updated > 0 ||
          result.removed > 0 ||
          songsRef.current.length !== result.totalSongs;
        if (libraryChanged) {
          await refreshFromDb();
        }
      } catch (err) {
        console.error("[VaultPlay] Incremental library scan failed:", err);
      } finally {
        setIsScanning(false);
        setScanProgress(null);
      }
    },
    [service, showToast, refreshFromDb]
  );

  // Initial startup: run permission check + single-pass async DB hydration in parallel,
  // then defer background incremental scan until initial UI interactions settle.
  useEffect(() => {
    let active = true;
    let deferredTask: ReturnType<typeof InteractionManager.runAfterInteractions> | null =
      null;

    void (async () => {
      try {
        const db = getDatabase();
        const [granted, safTrees, initialSongs, storedFolders] =
          await Promise.all([
            checkAudioReadPermission(),
            listSafTreesAsync(db),
            getSongsAsync(db, sortOrderRef.current),
            getAllStoredFoldersAsync(db),
          ]);
        if (!active) return;

        const nextAccess = resolveAccessGateState({
          permissionGranted: granted,
          safFolderCount: safTrees.length,
          permissionExplicitlyDenied: false,
        });
        hydrateFromArrays(initialSongs, storedFolders, safTrees);
        setAccessState(nextAccess);

        if (nextAccess === "ready") {
          deferredTask = InteractionManager.runAfterInteractions(() => {
            if (active) {
              void rescanLibrary();
            }
          });
        }
      } catch (err) {
        console.error("[VaultPlay] Initial permission check failed:", err);
        if (active) {
          setAccessState("needs_permission");
        }
      }
    })();

    return () => {
      active = false;
      deferredTask?.cancel();
    };
  }, [hydrateFromArrays, rescanLibrary]);

  // Foreground resume: recheck permission (Permission Denied recovery) & run incremental diff scan (FR-1)
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      const wasBackground =
        appStateRef.current === "background" ||
        appStateRef.current === "inactive";
      appStateRef.current = nextState;

      if (wasBackground && nextState === "active") {
        void (async () => {
          const db = getDatabase();
          const [granted, safTrees] = await Promise.all([
            checkAudioReadPermission(),
            listSafTreesAsync(db),
          ]);

          if (granted || safTrees.length > 0) {
            const wasNotReady = accessStateRef.current !== "ready";
            if (wasNotReady) {
              setAccessState("ready");
            }
            const elapsed = Date.now() - lastScanFinishedAtRef.current;
            if (wasNotReady || elapsed >= FOREGROUND_RESCAN_COOLDOWN_MS) {
              await rescanLibrary();
            }
          }
        })();
      }
    });

    return () => {
      sub.remove();
    };
  }, [rescanLibrary]);

  const requestMusicAccess = useCallback(async (): Promise<boolean> => {
    const granted = await requestAudioReadPermission();
    const safTrees = await listSafTreesAsync(getDatabase());
    const nextAccess = resolveAccessGateState({
      permissionGranted: granted,
      safFolderCount: safTrees.length,
      permissionExplicitlyDenied: !granted,
    });
    setAccessState(nextAccess);
    if (nextAccess === "ready") {
      await rescanLibrary();
      return true;
    }
    return false;
  }, [rescanLibrary]);

  const recheckPermission = useCallback(async (): Promise<boolean> => {
    const granted = await checkAudioReadPermission();
    const safTrees = await listSafTreesAsync(getDatabase());
    if (granted || safTrees.length > 0) {
      setAccessState("ready");
      await rescanLibrary({ withToast: true });
      return true;
    }
    setAccessState("denied");
    return false;
  }, [rescanLibrary]);

  const chooseFolderManually = useCallback(async (): Promise<boolean> => {
    try {
      const db = getDatabase();
      await pickAndRegisterSafFolder(db);
      setAccessState("ready");
      await rescanLibrary({ withToast: true });
      return true;
    } catch {
      // User cancelled system SAF folder picker
      return false;
    }
  }, [rescanLibrary]);

  // Instant O(N log N) in-memory sort without SQLite roundtrip or rebuilding entity indices
  const setSortOrder = useCallback((next: SongSortOrder) => {
    setSortOrderState(next);
    sortOrderRef.current = next;
    const sorted = sortSongsInMemory(songsRef.current, next);
    songsRef.current = sorted;
    setSongs(sorted);
  }, []);

  const cycleSortOrder = useCallback(() => {
    setSortOrder(nextSortOrder(sortOrderRef.current));
  }, [setSortOrder]);

  const catalogValue = useMemo<LibraryCatalogValue>(
    () => ({
      songs,
      sortOrder,
      libraryVersion,
      ...indices,
    }),
    [songs, sortOrder, libraryVersion, indices]
  );

  const scanValue = useMemo<LibraryScanValue>(
    () => ({
      isScanning,
      scanProgress,
      checkedFolders,
    }),
    [isScanning, scanProgress, checkedFolders]
  );

  const actionsValue = useMemo<LibraryActionsValue>(
    () => ({
      setSortOrder,
      cycleSortOrder,
      refreshFromDb,
      rescanLibrary,
      requestMusicAccess,
      recheckPermission,
      chooseFolderManually,
    }),
    [
      setSortOrder,
      cycleSortOrder,
      refreshFromDb,
      rescanLibrary,
      requestMusicAccess,
      recheckPermission,
      chooseFolderManually,
    ]
  );

  return (
    <LibraryActionsContext.Provider value={actionsValue}>
      <LibraryAccessContext.Provider value={accessState}>
        <LibraryCatalogContext.Provider value={catalogValue}>
          <LibraryScanContext.Provider value={scanValue}>
            <UpcomingArtworkPrefetcher songsById={indices.songsById} />
            {children}
          </LibraryScanContext.Provider>
        </LibraryCatalogContext.Provider>
      </LibraryAccessContext.Provider>
    </LibraryActionsContext.Provider>
  );
}

export function useLibraryAccess(): AccessGateState {
  const ctx = useContext(LibraryAccessContext);
  if (!ctx) {
    throw new Error("useLibraryAccess must be used within LibraryProvider");
  }
  return ctx;
}

export function useLibraryCatalog(): LibraryCatalogValue {
  const ctx = useContext(LibraryCatalogContext);
  if (!ctx) {
    throw new Error("useLibraryCatalog must be used within LibraryProvider");
  }
  return ctx;
}

export function useLibraryScan(): LibraryScanValue {
  const ctx = useContext(LibraryScanContext);
  if (!ctx) {
    throw new Error("useLibraryScan must be used within LibraryProvider");
  }
  return ctx;
}

export function useLibraryActions(): LibraryActionsValue {
  const ctx = useContext(LibraryActionsContext);
  if (!ctx) {
    throw new Error("useLibraryActions must be used within LibraryProvider");
  }
  return ctx;
}

export function useLibrary(): LibraryContextValue {
  const accessState = useLibraryAccess();
  const catalog = useLibraryCatalog();
  const scan = useLibraryScan();
  const actions = useLibraryActions();
  return useMemo(
    () => ({ accessState, ...catalog, ...scan, ...actions }),
    [accessState, catalog, scan, actions]
  );
}
