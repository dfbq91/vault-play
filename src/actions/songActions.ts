import type { VaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { PlaybackService } from "../playback/PlaybackService";
import {
  deleteSongFromLibrary,
  getActiveArtworkUris,
} from "../storage/libraryRepo";
import type { SqlExecutor } from "../storage/schema";
import type { Song } from "../types/domain";
import { extractFileName } from "../utils/format";

export type SongActionBridge = Pick<
  VaultPlayMediaBridge,
  | "shareAudioFile"
  | "deleteMediaStoreAudio"
  | "deleteSafAudio"
  | "pruneArtworkCache"
>;

export type SongDeleteOutcome =
  | { status: "deleted"; filename: string; toastMessage: string }
  | { status: "cancelled" }
  | { status: "failed"; error: string };

export function inferAudioMimeType(
  song: Pick<Song, "codec" | "filePath">
): string {
  const codec = song.codec.trim().toUpperCase();
  switch (codec) {
    case "MP3":
      return "audio/mpeg";
    case "FLAC":
      return "audio/flac";
    case "ALAC":
    case "AAC":
      return "audio/mp4";
    case "WAV":
      return "audio/wav";
    case "OPUS":
    case "OGG":
      return "audio/ogg";
    default: {
      const lowerPath = song.filePath.toLowerCase();
      if (lowerPath.endsWith(".mp3")) return "audio/mpeg";
      if (lowerPath.endsWith(".flac")) return "audio/flac";
      if (lowerPath.endsWith(".m4a") || lowerPath.endsWith(".aac")) {
        return "audio/mp4";
      }
      if (lowerPath.endsWith(".wav")) return "audio/wav";
      if (lowerPath.endsWith(".opus") || lowerPath.endsWith(".ogg")) {
        return "audio/ogg";
      }
      return "audio/*";
    }
  }
}

export async function shareSongWithBridge(
  song: Song,
  bridge: Pick<VaultPlayMediaBridge, "shareAudioFile">
): Promise<void> {
  await bridge.shareAudioFile(song.uri, inferAudioMimeType(song), song.title);
}

/**
 * Executes FR-6 physical deletion ONLY after VaultPlay's Delete confirmation
 * dialog has been confirmed by the user (`userConfirmed: true`):
 * 1. Physically deletes via MediaStore.createDeleteRequest (OS second confirmation)
 *    or DocumentsContract.deleteDocument (SAF).
 * 2. Leaves DB, FTS5, and playback untouched if OS prompt is cancelled or fails.
 * 3. Only after physical deletion succeeds: advances/stops playback, deletes from
 *    SQLite + FTS5 + orphan folders, prunes orphan artwork, refreshes Android Auto,
 *    and returns exact toast copy `"Deleted {filename} from device"`.
 */
export async function deleteSongAfterUserConfirmation(params: {
  db: SqlExecutor;
  playbackService: Pick<
    PlaybackService,
    "handleSongDeleted" | "refreshBrowseTree"
  >;
  song: Song;
  bridge: SongActionBridge;
  userConfirmed: boolean;
}): Promise<SongDeleteOutcome> {
  const { db, playbackService, song, bridge, userConfirmed } = params;

  if (!userConfirmed) {
    return {
      status: "failed",
      error: "Deletion requires explicit confirmation in VaultPlay's Delete dialog",
    };
  }

  const nativeResult =
    song.sourceType === "saf"
      ? await bridge.deleteSafAudio(song.uri)
      : await bridge.deleteMediaStoreAudio(song.uri);

  if (nativeResult.cancelled) {
    return { status: "cancelled" };
  }

  if (!nativeResult.deleted) {
    return {
      status: "failed",
      error: nativeResult.error ?? "Failed to delete audio file from device",
    };
  }

  // Physical deletion succeeded -> remove from playback/queue, SQLite, FTS5, artwork cache & Auto
  await playbackService.handleSongDeleted(song.id);
  deleteSongFromLibrary(db, song.id);

  try {
    await bridge.pruneArtworkCache(getActiveArtworkUris(db));
  } catch {
    // Non-fatal: artwork cache cleanup will also run on the next incremental scan
  }

  playbackService.refreshBrowseTree();

  const filename = extractFileName(song.filePath, song.title);
  return {
    status: "deleted",
    filename,
    toastMessage: `Deleted ${filename} from device`,
  };
}
