import type { VaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { PlaybackService } from "../playback/PlaybackService";
import {
  canonicalizeDisplayPath,
  joinDisplayPath,
  makeAlbumId,
  makeArtistId,
} from "../scanner/normalizer";
import {
  getActiveArtworkUrisAsync,
  getSongsByFolder,
  updateSongMetadataAsync,
  type PersistableSong,
} from "../storage/libraryRepo";
import type { SqlExecutor } from "../storage/schema";
import type {
  BatchMetadataProgress,
  BatchMetadataResult,
  ManualMetadataOverride,
  MetadataCandidate,
  Song,
} from "../types/domain";
import {
  extractFilename,
  extractParentDir,
  formatRenamedFilename,
  resolveCollisionFreeFilename,
} from "./filenameSanitizer";
import { CompositeMetadataLookupClient } from "./itunesClient";
import {
  isAbortError,
  type FetchedCoverArt,
  type MetadataLookupClient,
} from "./musicBrainzClient";

export type BatchMetadataMode = "fetch" | "manual";

export interface BatchMetadataOptions {
  songs: Song[];
  mode: BatchMetadataMode;
  manualOverride?: ManualMetadataOverride;
  signal?: AbortSignal;
  onProgress?: (progress: BatchMetadataProgress) => void;
  bridge?: Pick<
    VaultPlayMediaBridge,
    | "isNetworkConnected"
    | "requestMediaStoreWriteAccess"
    | "writeAudioMetadataAndRename"
    | "pruneArtworkCache"
  >;
  lookupClient?: MetadataLookupClient;
  playbackService?: Pick<
    PlaybackService,
    "handleSongsMetadataUpdated" | "refreshBrowseTree"
  >;
}

/**
 * Returns true if the user provided at least one non-empty manual override
 * field that applies to the current selection size.
 */
export function hasManualOverrides(
  override: ManualMetadataOverride | undefined,
  isSingleSelection: boolean
): boolean {
  if (!override) return false;
  if (isSingleSelection && Boolean(override.title?.trim())) return true;
  if (Boolean(override.artist?.trim())) return true;
  if (Boolean(override.album?.trim())) return true;
  if (Boolean(override.genre?.trim())) return true;
  if (Boolean(override.coverArtLocalUri?.trim())) return true;
  return false;
}

/**
 * Formats the FR-8 completion summary toast matching SPEC.md lines 118 & 286.
 */
export function formatBatchMetadataToast(
  result: BatchMetadataResult,
  totalSelected: number
): string {
  if (result.offline) {
    return "No internet connection. Connect to fetch metadata.";
  }
  if (result.permissionDenied) {
    return "Write permission cancelled. No files were changed.";
  }

  const updated = result.updatedSongIds.length;
  const unmatched = result.unmatchedSongIds.length;
  const failed = result.failedItems.length;

  if (result.cancelled) {
    if (updated > 0) {
      return `Cancelled · Updated ${updated} of ${totalSelected} ${
        totalSelected === 1 ? "song" : "songs"
      }`;
    }
    return "Metadata update cancelled";
  }

  if (updated > 0 && unmatched > 0) {
    return `Updated ${updated} of ${totalSelected} ${
      totalSelected === 1 ? "song" : "songs"
    } · ${unmatched} unmatched`;
  }
  if (updated > 0 && failed > 0) {
    return `Updated ${updated} of ${totalSelected} ${
      totalSelected === 1 ? "song" : "songs"
    } · ${failed} failed`;
  }
  if (updated > 0) {
    return `Updated ${updated} ${updated === 1 ? "song" : "songs"}`;
  }
  if (unmatched > 0 && failed === 0) {
    return "No matching songs found";
  }
  return "Could not update selected songs";
}

function resolveMergedTags(
  song: Song,
  candidate: MetadataCandidate | null,
  override: ManualMetadataOverride | undefined,
  isSingleSelection: boolean
): {
  title: string;
  artist: string;
  album: string;
  genre: string;
  trackNumber?: number;
} {
  const overrideTitle = isSingleSelection ? override?.title?.trim() : "";
  const overrideArtist = override?.artist?.trim() ?? "";
  const overrideAlbum = override?.album?.trim() ?? "";
  const overrideGenre = override?.genre?.trim() ?? "";

  const title = overrideTitle || candidate?.title?.trim() || song.title;
  const artist = overrideArtist || candidate?.artist?.trim() || song.artist;
  const album = overrideAlbum || candidate?.album?.trim() || song.album;
  const genre = overrideGenre || candidate?.genre?.trim() || song.genre;
  const trackNumber = candidate?.trackNumber ?? song.trackNumber;

  return { title, artist, album, genre, trackNumber };
}

/**
 * Executes an FR-8 batch metadata update + file rename job:
 * - Enforces offline guard before any fetch or file mutation
 * - Requests single-prompt Android MediaStore.createWriteRequest for MediaStore files
 * - Looks up MusicBrainz + Cover Art Archive sequentially in fetch mode (skips unmatched unchanged)
 * - Supports offline manual-only updates in manual mode
 * - Sanitizes & collision-proofs `Song Name - Artist.ext` filenames per folder
 * - Atomically writes tags + embedded artwork, updates SQLite preserving Song.id,
 *   refreshes active playback metadata and Android Auto browse tree, and prunes stale artwork
 */
export async function runBatchMetadataUpdate(
  db: SqlExecutor,
  options: BatchMetadataOptions
): Promise<BatchMetadataResult> {
  const {
    songs,
    mode,
    manualOverride,
    signal,
    onProgress,
    playbackService,
  } = options;
  const bridge =
    options.bridge ??
    (
      require("../native/vaultPlayMedia") as typeof import("../native/vaultPlayMedia")
    ).getVaultPlayMediaBridge();
  const lookupClient =
    options.lookupClient ?? new CompositeMetadataLookupClient();
  const total = songs.length;
  const isSingleSelection = total === 1;

  const result: BatchMetadataResult = {
    updatedSongIds: [],
    unmatchedSongIds: [],
    failedItems: [],
    cancelled: false,
  };

  if (total === 0) {
    return result;
  }

  // 1. Offline guard for MusicBrainz fetch mode (never touches files if offline)
  if (mode === "fetch") {
    const online = await bridge.isNetworkConnected();
    if (!online) {
      result.offline = true;
      return result;
    }
  }

  if (signal?.aborted) {
    result.cancelled = true;
    return result;
  }

  // 2. Request batch write permission for MediaStore files in a single OS prompt
  const mediaStoreUris = Array.from(
    new Set(
      songs.filter((s) => s.sourceType === "mediastore").map((s) => s.uri)
    )
  );
  if (mediaStoreUris.length > 0) {
    const access = await bridge.requestMediaStoreWriteAccess(mediaStoreUris);
    if (!access.granted) {
      result.permissionDenied = true;
      result.cancelled = access.cancelled;
      return result;
    }
  }

  // Track sibling filenames per folder to guarantee collision-free renames across the batch
  const folderFilenamesCache = new Map<string, Set<string>>();
  const getFolderFilenames = (folderId: string): Set<string> => {
    let existing = folderFilenamesCache.get(folderId);
    if (!existing) {
      existing = new Set<string>();
      for (const sibling of getSongsByFolder(db, folderId)) {
        existing.add(extractFilename(sibling.filePath));
      }
      folderFilenamesCache.set(folderId, existing);
    }
    return existing;
  };

  const updatedSongs: Song[] = [];
  let processed = 0;

  const emitProgress = (currentSongTitle?: string) => {
    onProgress?.({
      total,
      processed,
      updated: result.updatedSongIds.length,
      unmatched: result.unmatchedSongIds.length,
      failed: result.failedItems.length,
      currentSongTitle,
      cancelled: result.cancelled,
    });
  };

  emitProgress(songs[0]?.title);

  for (const song of songs) {
    if (signal?.aborted) {
      result.cancelled = true;
      break;
    }

    emitProgress(song.title);

    try {
      let candidate: MetadataCandidate | null = null;
      let fetchedCover: FetchedCoverArt | null = null;

      if (mode === "fetch") {
        candidate = await lookupClient.lookupRecording(song, manualOverride, {
          allowTitleOverride: isSingleSelection,
          signal,
        });

        if (signal?.aborted) {
          result.cancelled = true;
          break;
        }

        // Unmatched songs are skipped unchanged (SPEC.md line 116)
        if (!candidate) {
          result.unmatchedSongIds.push(song.id);
          processed += 1;
          emitProgress(song.title);
          continue;
        }

        if (!manualOverride?.coverArtLocalUri?.trim() && candidate.coverArtUrl) {
          fetchedCover = await lookupClient.fetchCoverArt(candidate, { signal });
        }
      }

      if (signal?.aborted) {
        result.cancelled = true;
        break;
      }

      const merged = resolveMergedTags(
        song,
        candidate,
        manualOverride,
        isSingleSelection
      );
      const currentFileName = extractFilename(song.filePath);
      const desiredFileName = formatRenamedFilename(
        merged.title,
        merged.artist,
        currentFileName
      );
      const folderNames = getFolderFilenames(song.folderId);
      const targetFileName = resolveCollisionFreeFilename(
        desiredFileName,
        folderNames,
        currentFileName
      );

      // Once native write starts, let the single in-flight file finish atomically
      // even if Cancel is pressed mid-write, then stop before the next song.
      const writeRes = await bridge.writeAudioMetadataAndRename({
        uri: song.uri,
        sourceType: song.sourceType,
        currentFileName,
        targetFileName,
        title: merged.title,
        artist: merged.artist,
        album: merged.album,
        genre: merged.genre,
        trackNumber: merged.trackNumber ?? null,
        coverArtLocalUri: manualOverride?.coverArtLocalUri?.trim() || null,
        coverArtBase64: fetchedCover?.base64 ?? null,
        coverArtMimeType: fetchedCover?.mimeType ?? null,
      });

      if (typeof process === "undefined" || process.env?.NODE_ENV !== "test") {
        console.log(
          "[VaultPlay][Metadata] Native write result",
          JSON.stringify({
            songId: song.id,
            title: merged.title,
            artist: merged.artist,
            album: merged.album,
            genre: merged.genre,
            hasFetchedCover: Boolean(fetchedCover),
            ok: writeRes.ok,
            displayName: writeRes.displayName,
            uri: writeRes.uri,
            artworkUri: writeRes.artworkUri ?? null,
            error: writeRes.error ?? null,
          })
        );
      }

      if (!writeRes.ok) {
        result.failedItems.push({
          songId: song.id,
          reason: writeRes.error || "Failed to write metadata",
        });
        processed += 1;
        emitProgress(song.title);
        continue;
      }

      const finalDisplayName = writeRes.displayName || targetFileName;
      const parentDir = extractParentDir(song.filePath);
      const nextFilePath = joinDisplayPath(parentDir, finalDisplayName);
      const nextCanonicalPath = canonicalizeDisplayPath(nextFilePath);
      const nextArtworkUri =
        writeRes.artworkUri !== undefined
          ? writeRes.artworkUri || undefined
          : song.artworkUri;

      const updatedPersistable: PersistableSong = {
        ...song,
        title: merged.title,
        artist: merged.artist,
        album: merged.album,
        albumId: makeAlbumId(merged.album, merged.artist),
        artistId: makeArtistId(merged.artist),
        genre: merged.genre,
        trackNumber: merged.trackNumber,
        fileSizeBytes:
          writeRes.fileSizeBytes > 0
            ? Math.round(writeRes.fileSizeBytes)
            : song.fileSizeBytes,
        modifiedAt:
          writeRes.modifiedAtMs > 0
            ? Math.round(writeRes.modifiedAtMs)
            : Date.now(),
        filePath: nextFilePath,
        canonicalPath: nextCanonicalPath,
        uri: writeRes.uri || song.uri,
        artworkUri: nextArtworkUri,
      };

      await updateSongMetadataAsync(db, updatedPersistable);

      // Update tracked folder filenames for subsequent songs in the same batch
      folderNames.delete(currentFileName);
      folderNames.add(finalDisplayName);

      const updatedDomainSong: Song = {
        id: updatedPersistable.id,
        title: updatedPersistable.title,
        artist: updatedPersistable.artist,
        album: updatedPersistable.album,
        albumId: updatedPersistable.albumId,
        artistId: updatedPersistable.artistId,
        genre: updatedPersistable.genre,
        trackNumber: updatedPersistable.trackNumber,
        durationMs: updatedPersistable.durationMs,
        codec: updatedPersistable.codec,
        fileSizeBytes: updatedPersistable.fileSizeBytes,
        dateAdded: updatedPersistable.dateAdded,
        filePath: updatedPersistable.filePath,
        uri: updatedPersistable.uri,
        sourceType: updatedPersistable.sourceType,
        artworkUri: updatedPersistable.artworkUri,
        folderId: updatedPersistable.folderId,
      };

      updatedSongs.push(updatedDomainSong);
      result.updatedSongIds.push(song.id);
      processed += 1;
      emitProgress(song.title);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        result.cancelled = true;
        break;
      }
      result.failedItems.push({
        songId: song.id,
        reason: err instanceof Error ? err.message : "Metadata update failed",
      });
      processed += 1;
      emitProgress(song.title);
    }
  }

  // 3. Sync playback metadata, Android Auto browse tree, and prune stale artwork cache
  if (updatedSongs.length > 0) {
    if (playbackService) {
      await playbackService.handleSongsMetadataUpdated(updatedSongs);
      playbackService.refreshBrowseTree();
    }
    try {
      const activeArt = await getActiveArtworkUrisAsync(db);
      await bridge.pruneArtworkCache(activeArt);
    } catch {
      // Non-fatal cache cleanup error
    }
  }

  emitProgress(undefined);
  return result;
}
