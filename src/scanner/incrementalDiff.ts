import type { IndexedSongSnapshot } from "../storage/libraryRepo";
import type { NormalizedInventoryItem } from "./normalizer";

export interface ScannedSourceScope {
  mediaStoreScanned: boolean;
  /**
   * SAF tree URIs that were actually accessible and scanned in this run.
   * Songs belonging to inaccessible/unmounted SAF trees are preserved rather
   * than mistakenly deleted.
   */
  accessibleSafTreeUris: Set<string>;
}

export interface IncrementalDiffResult {
  toParse: NormalizedInventoryItem[];
  unchanged: IndexedSongSnapshot[];
  removedSongIds: string[];
  addedCount: number;
  updatedCount: number;
}

function isOwnedByAccessibleSafTree(
  songId: string,
  uri: string,
  accessibleSafTreeUris: Set<string>
): boolean {
  for (const treeUri of accessibleSafTreeUris) {
    if (uri.startsWith(treeUri) || songId.startsWith(`saf:${treeUri}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Computes an incremental diff between the current filesystem inventory and
 * previously indexed SQLite song snapshots:
 * - Unchanged files keep their stable Song.id and skip native tag parsing.
 * - Added or modified files (size/modifiedAt/path/uri changed) are queued for parsing.
 * - Removed files are marked for deletion only if their source was scanned in this run.
 */
export function computeIncrementalDiff(
  inventory: NormalizedInventoryItem[],
  existingSnapshots: IndexedSongSnapshot[],
  scope: ScannedSourceScope
): IncrementalDiffResult {
  const existingById = new Map<string, IndexedSongSnapshot>();
  const existingByUri = new Map<string, IndexedSongSnapshot>();
  for (const snap of existingSnapshots) {
    existingById.set(snap.id, snap);
    if (!existingByUri.has(snap.uri)) {
      existingByUri.set(snap.uri, snap);
    }
  }

  const seenIds = new Set<string>();
  const toParse: NormalizedInventoryItem[] = [];
  const unchanged: IndexedSongSnapshot[] = [];
  let addedCount = 0;
  let updatedCount = 0;

  for (const rawItem of inventory) {
    const existing =
      existingById.get(rawItem.id) ?? existingByUri.get(rawItem.uri);
    const item =
      existing && existing.id !== rawItem.id
        ? { ...rawItem, id: existing.id }
        : rawItem;
    seenIds.add(item.id);

    if (
      existing &&
      existing.fileSizeBytes === item.fileSizeBytes &&
      existing.modifiedAt === item.modifiedAt &&
      existing.canonicalPath === item.canonicalPath &&
      existing.uri === item.uri
    ) {
      unchanged.push(existing);
    } else {
      toParse.push(item);
      if (existing) {
        updatedCount += 1;
      } else {
        addedCount += 1;
      }
    }
  }

  const removedSongIds: string[] = [];
  for (const existing of existingSnapshots) {
    if (seenIds.has(existing.id)) {
      continue;
    }

    if (existing.sourceType === "mediastore") {
      if (scope.mediaStoreScanned) {
        removedSongIds.push(existing.id);
      }
    } else if (
      isOwnedByAccessibleSafTree(
        existing.id,
        existing.uri,
        scope.accessibleSafTreeUris
      )
    ) {
      removedSongIds.push(existing.id);
    }
  }

  return {
    toParse,
    unchanged,
    removedSongIds,
    addedCount,
    updatedCount,
  };
}
