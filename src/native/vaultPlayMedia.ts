import { requireNativeModule } from "expo-modules-core";

export interface NativeMediaStoreEntry {
  mediaStoreId: string;
  uri: string;
  displayName: string;
  relativePath: string;
  volumeName: string;
  fileSizeBytes: number;
  dateModifiedSec: number;
  dateAddedSec: number;
  durationMs: number;
  mimeType: string;
  isMusic: boolean;
  isRingtone: boolean;
  isAlarm: boolean;
  isNotification: boolean;
  fallbackTitle?: string | null;
  fallbackArtist?: string | null;
  fallbackAlbum?: string | null;
  fallbackGenre?: string | null;
  fallbackTrackNumber?: number | null;
}

export interface NativeSafEntry {
  documentId: string;
  uri: string;
  displayName: string;
  displayPath: string;
  parentDisplayPath: string;
  fileSizeBytes: number;
  lastModifiedMs: number;
  mimeType: string;
}

export interface NativeSafTreeScanResult {
  accessible: boolean;
  treeUri: string;
  treeName: string;
  treeDisplayPath: string;
  entries: NativeSafEntry[];
  errors: string[];
}

export interface NativeMetadataRequest {
  uri: string;
  fileName: string;
  mimeType?: string;
  knownDurationMs?: number;
}

export interface NativeParsedMetadata {
  uri: string;
  ok: boolean;
  error?: string | null;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  genre?: string | null;
  trackNumber?: number | null;
  durationMs?: number | null;
  codec?: string | null;
  artworkUri?: string | null;
}

export interface NativeDeleteResult {
  deleted: boolean;
  cancelled: boolean;
  error?: string | null;
}

export interface NativeWriteAccessResult {
  granted: boolean;
  cancelled: boolean;
  error?: string | null;
}

export interface NativeWriteMetadataRequest {
  uri: string;
  sourceType: "mediastore" | "saf";
  currentFileName: string;
  targetFileName: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  trackNumber?: number | null;
  coverArtBase64?: string | null;
  coverArtMimeType?: string | null;
  coverArtLocalUri?: string | null;
}

export interface NativeWriteMetadataResult {
  ok: boolean;
  error?: string | null;
  uri: string;
  displayName: string;
  fileSizeBytes: number;
  modifiedAtMs: number;
  artworkUri?: string | null;
}

export interface VaultPlayMediaBridge {
  scanMediaStoreInventory(): Promise<NativeMediaStoreEntry[]>;
  scanSafTreeInventory(treeUri: string): Promise<NativeSafTreeScanResult>;
  readAudioMetadataBatch(
    requests: NativeMetadataRequest[]
  ): Promise<NativeParsedMetadata[]>;
  pruneArtworkCache(activeArtworkUris: string[]): Promise<number>;
  shareAudioFile(uri: string, mimeType: string, title: string): Promise<void>;
  deleteMediaStoreAudio(uri: string): Promise<NativeDeleteResult>;
  deleteSafAudio(uri: string): Promise<NativeDeleteResult>;
  openAppSettings(): Promise<void>;
  isNetworkConnected(): Promise<boolean>;
  pickCoverImage(): Promise<string | null>;
  requestMediaStoreWriteAccess(
    uris: string[]
  ): Promise<NativeWriteAccessResult>;
  writeAudioMetadataAndRename(
    request: NativeWriteMetadataRequest
  ): Promise<NativeWriteMetadataResult>;
}

let cachedNativeModule: VaultPlayMediaBridge | null = null;

export function getVaultPlayMediaBridge(): VaultPlayMediaBridge {
  if (!cachedNativeModule) {
    cachedNativeModule =
      requireNativeModule<VaultPlayMediaBridge>("VaultPlayMedia");
  }
  return cachedNativeModule;
}
