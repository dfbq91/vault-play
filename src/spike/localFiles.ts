import { PermissionsAndroid, Platform } from "react-native";
import { Directory, File } from "expo-file-system";
import * as MediaLibrary from "expo-media-library/legacy";
import type { SqlExecutor } from "../storage/database";
import { upsertFolders, upsertSongs } from "../storage/spikeLibraryRepo";
import type { Folder, Song, SongSourceType } from "../types/domain";

const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".flac",
  ".m4a",
  ".aac",
  ".wav",
  ".ogg",
  ".opus",
]);

function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.slice(0, idx) : filename;
}

function inferCodecFromName(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.includes("alac")) return "ALAC";
  const ext = getExtension(filename);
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

/**
 * Deterministic spike metadata assigned by filename so all 4 Android Auto
 * root tabs (Artists, Albums, Genres, Folders) have rich distinct groups
 * without requiring Milestone 2's full native tag parser yet.
 */
function inferSpikeMetadata(
  filename: string,
  folderName: string
): {
  title: string;
  artist: string;
  album: string;
  genre: string;
  trackNumber?: number;
} {
  const base = stripExtension(filename);
  const lower = base.toLowerCase();
  if (lower.includes("mp3")) {
    return {
      title: "Spike MP3 Tone",
      artist: "Willie Colon",
      album: "Spike Salsa",
      genre: "Salsa",
      trackNumber: 1,
    };
  }
  if (lower.includes("flac")) {
    return {
      title: "Spike FLAC Tone",
      artist: "Willie Colon",
      album: "Spike Salsa",
      genre: "Salsa",
      trackNumber: 2,
    };
  }
  if (lower.includes("aac")) {
    return {
      title: "Spike AAC Tone",
      artist: "Miles Davis",
      album: "Spike Jazz",
      genre: "Jazz",
      trackNumber: 1,
    };
  }
  if (lower.includes("wav")) {
    return {
      title: "Spike WAV Tone",
      artist: "Miles Davis",
      album: "Spike Jazz",
      genre: "Jazz",
      trackNumber: 2,
    };
  }
  if (lower.includes("opus") || lower.includes("ogg")) {
    return {
      title: "Spike Opus Tone",
      artist: "Clara Solis",
      album: "Spike Acoustic",
      genre: "Acoustic",
      trackNumber: 1,
    };
  }
  if (lower.includes("alac")) {
    return {
      title: "Spike ALAC Tone",
      artist: "Clara Solis",
      album: "Spike Acoustic",
      genre: "Acoustic",
      trackNumber: 2,
    };
  }
  return {
    title: base || "Unknown Song",
    artist: "Unknown Artist",
    album: folderName || "Unknown Album",
    genre: "Unknown Genre",
  };
}

function makeSlugId(prefix: string, value: string): string {
  return `${prefix}:${value.trim().toLowerCase()}`;
}

export async function requestAudioReadPermission(): Promise<boolean> {
  if (Platform.OS !== "android") {
    return true;
  }
  const apiLevel = typeof Platform.Version === "number" ? Platform.Version : 30;
  const permission =
    apiLevel >= 33
      ? PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
      : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

  if (!permission) {
    return false;
  }

  const already = await PermissionsAndroid.check(permission);
  if (already) {
    return true;
  }

  const result = await PermissionsAndroid.request(permission);
  return result === PermissionsAndroid.RESULTS.GRANTED;
}

export async function scanMediaStoreAudioForSpike(
  db: SqlExecutor,
  options?: { spikeOnly?: boolean }
): Promise<{ imported: number; totalFound: number }> {
  const granted = await requestAudioReadPermission();
  if (!granted) {
    throw new Error("Audio read permission denied");
  }

  const assets: MediaLibrary.Asset[] = [];
  let after: string | undefined;
  let totalFound = 0;
  let hasNextPage = true;
  const maxPages = options?.spikeOnly ? 20 : 1;

  for (let pageIndex = 0; pageIndex < maxPages && hasNextPage; pageIndex += 1) {
    const page = await MediaLibrary.getAssetsAsync({
      mediaType: [MediaLibrary.MediaType.audio],
      first: 200,
      after,
      sortBy: [[MediaLibrary.SortBy.modificationTime, false]],
    });
    totalFound = page.totalCount;
    assets.push(...page.assets);
    hasNextPage = page.hasNextPage;
    after = page.endCursor;
  }

  const folderMap = new Map<string, Omit<Folder, "songCount">>();
  const songs: Song[] = [];

  for (const asset of assets) {
    const ext = getExtension(asset.filename);
    if (!AUDIO_EXTENSIONS.has(ext)) {
      continue;
    }

    if (options?.spikeOnly) {
      const lowerUri = asset.uri.toLowerCase();
      const lowerName = asset.filename.toLowerCase();
      if (!lowerUri.includes("vaultplayspike") && !lowerName.includes("_spike_")) {
        continue;
      }
    }

    let contentUri = asset.uri;
    try {
      contentUri = await MediaLibrary.getAssetContentUriAsync(asset.id);
    } catch {
      // Fallback to asset.uri if content URI lookup fails
    }

    // Derive clean display path from file:// URI when available
    const rawPath = asset.uri.replace(/^file:\/\//, "");
    const normalizedPath = rawPath.replace(/^\/storage\/emulated\/0/, "");
    const lastSlash = normalizedPath.lastIndexOf("/");
    const displayDir = lastSlash > 0 ? normalizedPath.slice(0, lastSlash) : "/Music";
    const folderName =
      displayDir.split("/").filter(Boolean).pop() ?? "Music";
    const folderId = `ms:${displayDir}`;

    if (!folderMap.has(folderId)) {
      folderMap.set(folderId, {
        id: folderId,
        name: folderName,
        displayPath: displayDir,
      });
    }

    const meta = inferSpikeMetadata(asset.filename, folderName);
    const artistId = makeSlugId("artist", meta.artist);
    const albumId = makeSlugId("album", `${meta.album}::${meta.artist}`);

    songs.push({
      id: `ms:${asset.id}`,
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      albumId,
      artistId,
      genre: meta.genre,
      trackNumber: meta.trackNumber,
      durationMs: Math.max(0, Math.round((asset.duration || 0) * 1000)),
      codec: inferCodecFromName(asset.filename),
      fileSizeBytes: 0,
      dateAdded: Math.round(asset.creationTime || Date.now()),
      filePath: normalizedPath || `${displayDir}/${asset.filename}`,
      uri: contentUri,
      sourceType: "mediastore" as SongSourceType,
      folderId,
    });
  }

  if (folderMap.size > 0) {
    upsertFolders(db, Array.from(folderMap.values()));
  }
  if (songs.length > 0) {
    upsertSongs(db, songs);
  }

  return { imported: songs.length, totalFound };
}

export async function pickSafFolderForSpike(
  db: SqlExecutor
): Promise<{ imported: number; folderName: string; folderUri: string }> {
  const dir = await Directory.pickDirectoryAsync();
  const folderName = decodeURIComponent(dir.name || "Picked Folder");
  const displayPath = `/SAF/${folderName}`;
  const folderId = `saf:${dir.uri}`;

  const entries = dir.list();
  const songs: Song[] = [];

  for (const entry of entries) {
    if (!(entry instanceof File)) {
      continue;
    }
    const filename = decodeURIComponent(entry.name || "");
    const ext = getExtension(filename);
    if (!AUDIO_EXTENSIONS.has(ext)) {
      continue;
    }

    const meta = inferSpikeMetadata(filename, folderName);
    const artistId = makeSlugId("artist", meta.artist);
    const albumId = makeSlugId("album", `${meta.album}::${meta.artist}`);

    songs.push({
      id: `saf:${entry.uri}`,
      title: `${meta.title} (SAF)`,
      artist: meta.artist,
      album: `${meta.album} (SAF)`,
      albumId: makeSlugId("album", `${meta.album} (SAF)::${meta.artist}`),
      artistId,
      genre: meta.genre,
      trackNumber: meta.trackNumber,
      durationMs: 12_000,
      codec: inferCodecFromName(filename),
      fileSizeBytes: entry.size ?? 0,
      dateAdded: Date.now(),
      filePath: `${displayPath}/${filename}`,
      uri: entry.uri,
      sourceType: "saf" as SongSourceType,
      folderId,
    });
  }

  if (songs.length > 0) {
    upsertFolders(db, [{ id: folderId, name: folderName, displayPath }]);
    upsertSongs(db, songs);
  }

  return { imported: songs.length, folderName, folderUri: dir.uri };
}
