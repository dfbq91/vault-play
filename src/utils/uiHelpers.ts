import type { Artist, Genre, SourceContextType } from "../types/domain";

const YEAR_LIKE_PATTERN = /^(19|20)\d{2}s?$/;

/**
 * Builds up to [limit] suggested / recent non-year filter chips for Search
 * from recent queries and the user's top local genres & artists.
 */
export function buildSuggestedSearchChips(
  genres: readonly Genre[],
  artists: readonly Artist[],
  recentQueries: readonly string[] = [],
  limit = 6
): string[] {
  const chips: string[] = [];
  const seen = new Set<string>();

  const tryAdd = (raw: string) => {
    if (chips.length >= limit) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (lower === "unknown genre" || lower === "unknown artist") return;
    if (YEAR_LIKE_PATTERN.test(lower)) return;
    if (seen.has(lower)) return;
    seen.add(lower);
    chips.push(trimmed);
  };

  for (const q of recentQueries) {
    tryAdd(q);
  }
  for (const g of genres) {
    tryAdd(g.name);
  }
  for (const a of artists) {
    tryAdd(a.name);
  }

  return chips;
}

export function formatSourceContextHeading(type: SourceContextType): string {
  switch (type) {
    case "album":
      return "Playing from album";
    case "artist":
      return "Playing from artist";
    case "genre":
      return "Playing from genre";
    case "folder":
      return "Playing from folder";
    case "search":
      return "Playing from search";
    case "library":
    default:
      return "Playing from library";
  }
}

export function computeSeekPositionMs(
  touchX: number,
  trackWidth: number,
  durationMs: number
): number {
  if (
    !Number.isFinite(touchX) ||
    !Number.isFinite(trackWidth) ||
    trackWidth <= 0 ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0
  ) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, touchX / trackWidth));
  return Math.round(ratio * durationMs);
}

export function computeQueueDropIndex(
  fromIndex: number,
  translationY: number,
  rowHeight: number,
  itemCount: number
): number {
  if (itemCount <= 1 || rowHeight <= 0) {
    return 0;
  }
  const deltaSlots = Math.round(translationY / rowHeight);
  return Math.max(0, Math.min(itemCount - 1, fromIndex + deltaSlots));
}

/**
 * Computes the vertical preview offset for a non-dragged sibling row while
 * [draggingIndex] is being hovered over [targetIndex].
 */
export function computeSiblingShiftY(
  index: number,
  draggingIndex: number,
  targetIndex: number,
  rowHeight: number
): number {
  if (draggingIndex < 0 || index === draggingIndex) {
    return 0;
  }
  if (draggingIndex < targetIndex && index > draggingIndex && index <= targetIndex) {
    return -rowHeight;
  }
  if (draggingIndex > targetIndex && index >= targetIndex && index < draggingIndex) {
    return rowHeight;
  }
  return 0;
}

export interface AlphabetSection {
  letter: string;
  index: number;
}

/**
 * Computes unique A–Z (plus `#`) jump buckets for any alphabetically sorted
 * array (diacritic-insensitive, e.g. "Ángel" -> "A").
 */
export function buildAlphabetSections<T>(
  items: readonly T[],
  getLabel: (item: T) => string
): AlphabetSection[] {
  const sections: AlphabetSection[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < items.length; i += 1) {
    const raw = getLabel(items[i]!).trim();
    const firstChar = raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .charAt(0)
      .toUpperCase();
    const bucket = firstChar >= "A" && firstChar <= "Z" ? firstChar : "#";
    if (!seen.has(bucket)) {
      seen.add(bucket);
      sections.push({ letter: bucket, index: i });
    }
  }
  return sections;
}
