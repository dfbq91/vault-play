const ILLEGAL_FILENAME_CHARS_RE = /[\/\\:*?"<>|\u0000-\u001f\u007f]/g;
const MAX_SEGMENT_LENGTH = 100;

/**
 * Extracts the physical filename (basename) from a display path.
 * E.g. "/Music/Salsa/track_04_final.mp3" -> "track_04_final.mp3".
 */
export function extractFilename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const slashIdx = normalized.lastIndexOf("/");
  return slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
}

/**
 * Extracts the parent directory display path from a song's filePath.
 * E.g. "/Music/Salsa/track_04_final.mp3" -> "/Music/Salsa".
 */
export function extractParentDir(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const slashIdx = normalized.lastIndexOf("/");
  if (slashIdx <= 0) {
    return "/";
  }
  return normalized.slice(0, slashIdx);
}

/**
 * Splits a filename into base name and original extension (including leading dot).
 */
export function splitFilenameExtension(fileName: string): {
  baseName: string;
  extension: string;
} {
  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) {
    return { baseName: fileName, extension: "" };
  }
  return {
    baseName: fileName.slice(0, dotIdx),
    extension: fileName.slice(dotIdx),
  };
}

/**
 * Sanitizes a title or artist segment for Android storage filenames:
 * - Strips/replaces Android-illegal characters (/ \ : * ? " < > | and control chars)
 * - Collapses repeated whitespace
 * - Trims leading/trailing spaces and trailing dots
 */
export function sanitizeFilenameSegment(
  raw: string,
  fallback: string
): string {
  const cleaned = raw
    .replace(ILLEGAL_FILENAME_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/g, "")
    .trim()
    .slice(0, MAX_SEGMENT_LENGTH)
    .replace(/\.+$/g, "")
    .trim();

  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Formats a target filename in VaultPlay's canonical FR-8 rename format:
 * `{sanitizedTitle} - {sanitizedArtist}{ext}`, preserving the original extension.
 */
export function formatRenamedFilename(
  title: string,
  artist: string,
  originalFileName: string
): string {
  const { extension } = splitFilenameExtension(originalFileName);
  const safeTitle = sanitizeFilenameSegment(title, "Unknown Song");
  const safeArtist = sanitizeFilenameSegment(artist, "Unknown Artist");
  return `${safeTitle} - ${safeArtist}${extension}`;
}

/**
 * Ensures no existing file in the same folder is overwritten.
 * Uses case-insensitive matching for Android FAT32/exFAT/FUSE storage safety.
 * If a different file already uses `desiredFilename`, appends ` (2)`, ` (3)`, etc.
 */
export function resolveCollisionFreeFilename(
  desiredFilename: string,
  existingFilenamesInFolder: ReadonlySet<string>,
  currentFilename?: string
): string {
  const normalizedExisting = new Set<string>();
  const currentLower = currentFilename?.toLowerCase();

  for (const name of existingFilenamesInFolder) {
    const lower = name.toLowerCase();
    if (lower !== currentLower) {
      normalizedExisting.add(lower);
    }
  }

  if (!normalizedExisting.has(desiredFilename.toLowerCase())) {
    return desiredFilename;
  }

  const { baseName, extension } = splitFilenameExtension(desiredFilename);
  let suffix = 2;
  while (suffix < 10_000) {
    const candidate = `${baseName} (${suffix})${extension}`;
    if (!normalizedExisting.has(candidate.toLowerCase())) {
      return candidate;
    }
    suffix += 1;
  }

  return `${baseName} (${Date.now()})${extension}`;
}
