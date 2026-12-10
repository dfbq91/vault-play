import { getVaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { PlaybackService } from "../playback/PlaybackService";
import type { SqlExecutor } from "../storage/schema";
import type { Song } from "../types/domain";
import {
  deleteSongAfterUserConfirmation,
  inferAudioMimeType,
  shareSongWithBridge,
  type SongDeleteOutcome,
} from "./songActions";

export {
  deleteSongAfterUserConfirmation,
  inferAudioMimeType,
  shareSongWithBridge,
  type SongDeleteOutcome,
};

export function shareSong(song: Song): Promise<void> {
  return shareSongWithBridge(song, getVaultPlayMediaBridge());
}

export function deleteConfirmedSong(
  db: SqlExecutor,
  playbackService: Pick<
    PlaybackService,
    "handleSongDeleted" | "refreshBrowseTree"
  >,
  song: Song
): Promise<SongDeleteOutcome> {
  return deleteSongAfterUserConfirmation({
    db,
    playbackService,
    song,
    bridge: getVaultPlayMediaBridge(),
    userConfirmed: true,
  });
}

export function openAppPermissionSettings(): Promise<void> {
  return getVaultPlayMediaBridge().openAppSettings();
}
