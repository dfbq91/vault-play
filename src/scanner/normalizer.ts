import type {
  NativeMediaStoreEntry,
  NativeParsedMetadata,
  NativeSafEntry,
} from "../native/vaultPlayMedia";
import type { PersistableSong } from "../storage/libraryRepo";
import type { SongSourceType } from "../types/domain";
import { makeFolderId } from "./folderTree";

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".flac",
  ".m4a",
  ".aac",
  ".wav",
  ".ogg",
  ".opus",
]);

const SUPPORTED_MIME_PREFIXES_OR_VALUES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/flac",
  "audio/x-flac",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/aac-adts",
  "audio/alac",
  "audio/x-wav",
  "audio/wav",
  "audio/vnd.wave",
  "audio/ogg",
  "audio/opus",
  "audio/vorbis",
  "application/ogg",
]);

/**
 * Lowercased path segments / prefixes excluded by the smart MediaStore music
 * filter so system sounds and messenger voice notes do not clutter the library.
 */
const EXCLUDED_DIRECTORY_PREFIXES = [
  "/android/media",
  "/android/data",
  "/whatsapp",
  "/telegram",
  "/recordings",
  "/callrecordings",
  "/soundrecorder",
  "/voicerecorder",
  "/miui/sound_recorder",
  "/ringtones",
  "/notifications",
  "/alarms",
];

const EXCLUDED_SEGMENT_NAMES = new Set([
  "whatsapp voice notes",
  "whatsapp audio",
  "telegram audio",
  "ringtones",
  "notifications",
  "alarms",
  "callrecordings",
  "call_rec",
]);

export interface NormalizedInventoryItem {
  id: string;
  uri: string;
  sourceType: SongSourceType;
  safTreeUri?: string;
  fileName: string;
  displayDir: string;
  displayPath: string;
  canonicalPath: string;
  fileSizeBytes: number;
  modifiedAt: number;
  dateAdded: number;
  durationMs: number;
  mimeType: string;
  fallbackTitle?: string | null;
  fallbackArtist?: string | null;
  fallbackAlbum?: string | null;
  fallbackGenre?: string | null;
  fallbackTrackNumber?: number | null;
}

export function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : "";
}

export function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  return idx > 0 ? fileName.slice(0, idx) : fileName;
}

export function isSupportedAudioFile(
  fileName: string,
  mimeType?: string | null
): boolean {
  const ext = getExtension(fileName);
  if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
    return true;
  }
  const normMime = (mimeType ?? "").trim().toLowerCase();
  if (ext === "" && SUPPORTED_MIME_PREFIXES_OR_VALUES.has(normMime)) {
    return true;
  }
  return false;
}

export function normalizeDisplayDir(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, "/")
    .replace(/^\/storage\/emulated\/0/i, "")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "");

  if (!cleaned || cleaned === "/") {
    return "/";
  }
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

export function buildMediaStoreDisplayDir(
  relativePath: string,
  volumeName: string
): string {
  const trimmedRel = relativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const isPrimary =
    !volumeName ||
    volumeName.toLowerCase() === "external_primary" ||
    volumeName.toLowerCase() === "external";

  if (isPrimary) {
    return trimmedRel ? `/${trimmedRel}` : "/";
  }
  return trimmedRel ? `/${volumeName}/${trimmedRel}` : `/${volumeName}`;
}

export function joinDisplayPath(displayDir: string, fileName: string): string {
  const cleanDir = normalizeDisplayDir(displayDir);
  return cleanDir === "/" ? `/${fileName}` : `${cleanDir}/${fileName}`;
}

export function canonicalizeDisplayPath(displayPath: string): string {
  return displayPath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .trim()
    .toLowerCase();
}

export function deriveSafTreeDisplayInfo(
  treeUri: string,
  fallbackName?: string
): { name: string; displayPath: string } {
  const treeMarker = "/tree/";
  const idx = treeUri.indexOf(treeMarker);
  if (idx >= 0) {
    let rawTreeId = treeUri.slice(idx + treeMarker.length);
    const docIdx = rawTreeId.indexOf("/document/");
    if (docIdx >= 0) {
      rawTreeId = rawTreeId.slice(0, docIdx);
    }
    let decoded = rawTreeId;
    try {
      decoded = decodeURIComponent(rawTreeId);
    } catch {
      // Keep raw if malformed encoding
    }

    const colonIdx = decoded.indexOf(":");
    if (colonIdx >= 0) {
      const volume = decoded.slice(0, colonIdx);
      const subPath = decoded.slice(colonIdx + 1).replace(/^\/+|\/+$/g, "");
      const displayPath =
        volume.toLowerCase() === "primary"
          ? subPath
            ? `/${subPath}`
            : "/"
          : subPath
            ? `/${volume}/${subPath}`
            : `/${volume}`;
      const segments = displayPath.split("/").filter(Boolean);
      const name =
        segments[segments.length - 1] ?? fallbackName ?? "Picked Folder";
      return { name, displayPath };
    }
  }

  const safeName = (fallbackName ?? "Picked Folder").trim() || "Picked Folder";
  return { name: safeName, displayPath: `/${safeName}` };
}

export function isExcludedClutterDirectory(displayDir: string): boolean {
  const normalized = normalizeDisplayDir(displayDir).toLowerCase();
  const segments = normalized.split("/").filter(Boolean);

  // Skip hidden dot-prefixed directories (e.g. /.Trash, /Music/.thumbnails)
  if (segments.some((seg) => seg.startsWith("."))) {
    return true;
  }

  if (segments.some((seg) => EXCLUDED_SEGMENT_NAMES.has(seg))) {
    return true;
  }

  // Match against both root-relative (/whatsapp) and volume-prefixed (/1A2B-3C4D/whatsapp)
  const pathsToCheck = [normalized];
  if (segments.length >= 2) {
    pathsToCheck.push(`/${segments.slice(1).join("/")}`);
  }

  for (const candidate of pathsToCheck) {
    for (const prefix of EXCLUDED_DIRECTORY_PREFIXES) {
      if (candidate === prefix || candidate.startsWith(`${prefix}/`)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Smart MediaStore music filter: keeps all user folders (/Music, /Downloads,
 * custom folders) while filtering out ringtones, alarms, notifications,
 * messenger voice notes, and unsupported formats.
 */
export function shouldIncludeMediaStoreEntry(
  entry: NativeMediaStoreEntry
): boolean {
  if (entry.fileSizeBytes <= 0) {
    return false;
  }
  if (entry.isRingtone || entry.isAlarm || entry.isNotification) {
    return false;
  }
  if (!isSupportedAudioFile(entry.displayName, entry.mimeType)) {
    return false;
  }
  const displayDir = buildMediaStoreDisplayDir(
    entry.relativePath,
    entry.volumeName
  );
  if (isExcludedClutterDirectory(displayDir)) {
    return false;
  }
  return true;
}

export function normalizeMediaStoreEntry(
  entry: NativeMediaStoreEntry
): NormalizedInventoryItem {
  const displayDir = buildMediaStoreDisplayDir(
    entry.relativePath,
    entry.volumeName
  );
  const displayPath = joinDisplayPath(displayDir, entry.displayName);
  return {
    id: `ms:${entry.mediaStoreId}`,
    uri: entry.uri,
    sourceType: "mediastore",
    fileName: entry.displayName,
    displayDir,
    displayPath,
    canonicalPath: canonicalizeDisplayPath(displayPath),
    fileSizeBytes: Math.max(0, Math.round(entry.fileSizeBytes)),
    modifiedAt: Math.max(0, Math.round(entry.dateModifiedSec * 1000)),
    dateAdded:
      entry.dateAddedSec > 0
        ? Math.round(entry.dateAddedSec * 1000)
        : Math.max(0, Math.round(entry.dateModifiedSec * 1000)),
    durationMs: Math.max(0, Math.round(entry.durationMs || 0)),
    mimeType: entry.mimeType || "",
    fallbackTitle: entry.fallbackTitle,
    fallbackArtist: entry.fallbackArtist,
    fallbackAlbum: entry.fallbackAlbum,
    fallbackGenre: entry.fallbackGenre,
    fallbackTrackNumber: entry.fallbackTrackNumber,
  };
}

export function normalizeSafEntry(
  entry: NativeSafEntry,
  safTreeUri: string
): NormalizedInventoryItem | null {
  if (entry.fileSizeBytes <= 0) {
    return null;
  }
  if (!isSupportedAudioFile(entry.displayName, entry.mimeType)) {
    return null;
  }
  const displayDir = normalizeDisplayDir(entry.parentDisplayPath);
  const displayPath = joinDisplayPath(displayDir, entry.displayName);
  const modifiedMs = Math.max(0, Math.round(entry.lastModifiedMs || 0));

  return {
    id: `saf:${entry.uri}`,
    uri: entry.uri,
    sourceType: "saf",
    safTreeUri,
    fileName: entry.displayName,
    displayDir,
    displayPath,
    canonicalPath: canonicalizeDisplayPath(displayPath),
    fileSizeBytes: Math.max(0, Math.round(entry.fileSizeBytes)),
    modifiedAt: modifiedMs,
    dateAdded: modifiedMs > 0 ? modifiedMs : Date.now(),
    durationMs: 0,
    mimeType: entry.mimeType || "",
  };
}

/**
 * Combines MediaStore and SAF inventories, deduplicating overlapping physical
 * files by canonical storage path with MediaStore preferred deterministically.
 */
export function deduplicateInventory(
  mediaStoreItems: NormalizedInventoryItem[],
  safItems: NormalizedInventoryItem[]
): NormalizedInventoryItem[] {
  const byCanonicalPath = new Map<string, NormalizedInventoryItem>();

  for (const item of mediaStoreItems) {
    if (!byCanonicalPath.has(item.canonicalPath)) {
      byCanonicalPath.set(item.canonicalPath, item);
    }
  }

  for (const item of safItems) {
    if (!byCanonicalPath.has(item.canonicalPath)) {
      byCanonicalPath.set(item.canonicalPath, item);
    }
  }

  return Array.from(byCanonicalPath.values());
}

function cleanTagString(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.toLowerCase() === "<unknown>") {
    return null;
  }
  return trimmed;
}

function normalizeIdKey(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function makeArtistId(artist: string): string {
  return `artist:${normalizeIdKey(artist)}`;
}

export function makeAlbumId(album: string, artist: string): string {
  return `album:${normalizeIdKey(album)}::${normalizeIdKey(artist)}`;
}

export function parseTrackNumber(
  nativeTrack: number | null | undefined,
  fallbackTrack: number | null | undefined
): number | undefined {
  if (
    typeof nativeTrack === "number" &&
    Number.isFinite(nativeTrack) &&
    nativeTrack >= 1
  ) {
    return Math.floor(nativeTrack);
  }
  if (
    typeof fallbackTrack === "number" &&
    Number.isFinite(fallbackTrack) &&
    fallbackTrack >= 1
  ) {
    // Android MediaStore encodes disc+track as (disc * 1000 + track), e.g. 1003 -> 3
    const normalized =
      fallbackTrack >= 1000 ? fallbackTrack % 1000 : fallbackTrack;
    if (normalized >= 1) {
      return Math.floor(normalized);
    }
  }
  return undefined;
}

export function normalizeCodecLabel(
  parsedCodec: string | null | undefined,
  fileName: string,
  mimeType?: string
): string {
  const direct = (parsedCodec ?? "").trim();
  if (direct) {
    const upper = direct.toUpperCase();
    if (upper === "OPUS") return "Opus";
    if (upper === "VORBIS") return "OGG";
    return upper;
  }

  const mime = (mimeType ?? "").toLowerCase();
  if (mime.includes("alac")) return "ALAC";
  if (mime.includes("flac")) return "FLAC";
  if (mime.includes("opus")) return "Opus";
  if (mime.includes("mpeg") || mime.includes("mp3")) return "MP3";
  if (mime.includes("wav") || mime.includes("wave")) return "WAV";
  if (mime.includes("aac") || mime.includes("mp4")) return "AAC";
  if (mime.includes("ogg") || mime.includes("vorbis")) return "OGG";

  const ext = getExtension(fileName);
  switch (ext) {
    case ".mp3":
      return "MP3";
    case ".flac":
      return "FLAC";
    case ".m4a":
    case ".aac":
      return "AAC";
    case ".wav":
      return "WAV";
    case ".opus":
      return "Opus";
    case ".ogg":
      return "OGG";
    default:
      return "AUDIO";
  }
}

function parentFolderNameFromDir(displayDir: string): string {
  const segments = normalizeDisplayDir(displayDir).split("/").filter(Boolean);
  return segments[segments.length - 1] ?? "Unknown Album";
}

/**
 * Builds a production PersistableSong applying strict FR-1 missing-value rules:
 * - title -> file name without extension
 * - artist -> "Unknown Artist"
 * - album -> parent folder name
 * - genre -> "Unknown Genre"
 * - no year or albumArtist stored
 */
export function normalizeSongRecord(
  item: NormalizedInventoryItem,
  parsed: NativeParsedMetadata
): PersistableSong {
  const fallbackFileTitle = stripExtension(item.fileName).trim() || "Unknown Song";
  const parentFolderName = parentFolderNameFromDir(item.displayDir);

  const title =
    cleanTagString(parsed.title) ??
    cleanTagString(item.fallbackTitle) ??
    fallbackFileTitle;

  const artist =
    cleanTagString(parsed.artist) ??
    cleanTagString(item.fallbackArtist) ??
    "Unknown Artist";

  const album =
    cleanTagString(parsed.album) ??
    cleanTagString(item.fallbackAlbum) ??
    parentFolderName;

  const genre =
    cleanTagString(parsed.genre) ??
    cleanTagString(item.fallbackGenre) ??
    "Unknown Genre";

  const trackNumber = parseTrackNumber(
    parsed.trackNumber,
    item.fallbackTrackNumber
  );

  const durationMs =
    typeof parsed.durationMs === "number" && parsed.durationMs > 0
      ? Math.round(parsed.durationMs)
      : item.durationMs;

  const codec = normalizeCodecLabel(parsed.codec, item.fileName, item.mimeType);
  const folderId = makeFolderId(item.displayDir);

  return {
    id: item.id,
    title,
    artist,
    album,
    albumId: makeAlbumId(album, artist),
    artistId: makeArtistId(artist),
    genre,
    trackNumber,
    durationMs: Math.max(0, durationMs),
    codec,
    fileSizeBytes: item.fileSizeBytes,
    dateAdded: item.dateAdded,
    modifiedAt: item.modifiedAt,
    filePath: item.displayPath,
    canonicalPath: item.canonicalPath,
    uri: item.uri,
    sourceType: item.sourceType,
    artworkUri: parsed.artworkUri || undefined,
    folderId,
  };
}
