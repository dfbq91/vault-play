import { getVaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { PlaybackService } from "../playback/PlaybackService";
import type { SqlExecutor } from "../storage/schema";
import {
  runIncrementalLibraryScan,
  type LibraryScanResult,
  type ScanProgressInfo,
} from "./libraryScanner";
import {
  checkAudioReadPermission,
  pickAndRegisterSafFolder,
  requestAudioReadPermission,
} from "./permissions";

export {
  checkAudioReadPermission,
  pickAndRegisterSafFolder,
  requestAudioReadPermission,
  runIncrementalLibraryScan,
  type LibraryScanResult,
  type ScanProgressInfo,
};

/**
 * Runtime entry point wiring the native VaultPlayMedia Expo module and Android
 * audio read permission checker into the incremental library scanner.
 */
export function scanDeviceLibrary(
  db: SqlExecutor,
  playbackService?: Pick<PlaybackService, "refreshBrowseTree">,
  options?: {
    onBatchCommitted?: (progress: ScanProgressInfo) => void;
  }
): Promise<LibraryScanResult> {
  return runIncrementalLibraryScan(db, playbackService, {
    bridge: getVaultPlayMediaBridge(),
    hasMediaStorePermission: checkAudioReadPermission,
    onBatchCommitted: options?.onBatchCommitted,
  });
}
