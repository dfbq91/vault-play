export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = String(totalSec % 60).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`;
  }
  return `${minutes}:${seconds}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function extractFileName(filePath: string, fallback: string): string {
  const cleaned = filePath.replace(/\\/g, "/").trim();
  const base = cleaned.split("/").filter(Boolean).pop();
  return base || fallback;
}

export function extractFileNameWithoutExtension(
  filePath: string,
  fallback: string
): string {
  const fileName = extractFileName(filePath, "");
  if (!fileName) {
    return fallback;
  }
  const dotIdx = fileName.lastIndexOf(".");
  const withoutExt =
    dotIdx > 0 && dotIdx < fileName.length - 1
      ? fileName.slice(0, dotIdx).trim()
      : fileName.trim();
  return withoutExt || fallback;
}

export function pluralize(
  count: number,
  singular: string,
  plural: string
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function formatSongsOnDevice(count: number): string {
  return `${pluralize(count, "song", "songs")} on device`;
}

export function formatAlbumsOnDevice(count: number): string {
  return `${pluralize(count, "album", "albums")} on device`;
}

export function formatArtistsOnDevice(count: number): string {
  return `${pluralize(count, "artist", "artists")} on device`;
}

export function formatGenresCount(count: number): string {
  return pluralize(count, "genre", "genres");
}

export function formatFoldersOnDevice(count: number): string {
  return `${pluralize(count, "folder", "folders")} on device`;
}

export function formatArtistSummary(
  albumCount: number,
  songCount: number
): string {
  return `${pluralize(albumCount, "album", "albums")} · ${pluralize(songCount, "song", "songs")}`;
}

export function formatFolderSubtitle(
  songCount: number,
  displayPath: string
): string {
  return `${pluralize(songCount, "song", "songs")} · ${displayPath}`;
}

export function formatCheckedFolders(paths: readonly string[]): string {
  const unique: string[] = [];
  for (const p of paths) {
    const trimmed = p.trim();
    if (trimmed && !unique.includes(trimmed)) {
      unique.push(trimmed);
    }
  }
  return unique.length > 0 ? unique.join(" · ") : "/Music · /Downloads";
}
