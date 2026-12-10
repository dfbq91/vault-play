import type {
  NativeParsedMetadata,
  VaultPlayMediaBridge,
} from "../native/vaultPlayMedia";
import type { PlaybackService } from "../playback/PlaybackService";
import type { SqlExecutor } from "../storage/schema";
import {
  applyIncrementalScanAsync,
  getActiveArtworkUrisAsync,
  getIndexedSongSnapshotsAsync,
  getSongCountAsync,
  type PersistableSong,
} from "../storage/libraryRepo";
import { listSafTreesAsync } from "../storage/safTreeRepo";
import { buildFolderHierarchy } from "./folderTree";
import { computeIncrementalDiff } from "./incrementalDiff";
import {
  deduplicateInventory,
  normalizeMediaStoreEntry,
  normalizeSafEntry,
  normalizeSongRecord,
  shouldIncludeMediaStoreEntry,
  type NormalizedInventoryItem,
} from "./normalizer";

// Fast initial batch so first-run users see and play songs within <1s,
// followed by 100-file batches for peak throughput.
const FIRST_METADATA_BATCH_SIZE = 30;
const METADATA_BATCH_SIZE = 100;

export interface CorruptFileLog {
  filePath: string;
  uri: string;
  reason: string;
}

export interface ScanProgressInfo {
  parsed: number;
  total: number;
  added: number;
  updated: number;
}

export interface LibraryScanResult {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  skippedCorrupt: CorruptFileLog[];
  errors: string[];
  totalSongs: number;
  checkedFolders: string[];
  mediaStoreScanned: boolean;
}

export type ScannerMediaBridge = Pick<
  VaultPlayMediaBridge,
  | "scanMediaStoreInventory"
  | "scanSafTreeInventory"
  | "readAudioMetadataBatch"
  | "pruneArtworkCache"
>;

export interface ScanDependencies {
  bridge: ScannerMediaBridge;
  hasMediaStorePermission: () => Promise<boolean>;
  onBrowseTreeChanged?: () => void;
  onBatchCommitted?: (progress: ScanProgressInfo) => void;
}

let inFlightScan: Promise<LibraryScanResult> | null = null;
let pendingRescanRequested = false;

async function executeScanPass(
  db: SqlExecutor,
  deps: ScanDependencies
): Promise<LibraryScanResult> {
  const { bridge, hasMediaStorePermission } = deps;

  const errors: string[] = [];
  const skippedCorrupt: CorruptFileLog[] = [];
  const checkedFolders: string[] = [];

  // 1 & 2. Run MediaStore inventory and all persisted SAF tree walks in parallel
  const [granted, safTrees, existingSnapshots] = await Promise.all([
    hasMediaStorePermission(),
    listSafTreesAsync(db),
    getIndexedSongSnapshotsAsync(db),
  ]);

  if (granted) {
    checkedFolders.push("/Music", "/Downloads");
  }
  for (const tree of safTrees) {
    if (!checkedFolders.includes(tree.displayPath)) {
      checkedFolders.push(tree.displayPath);
    }
  }

  const mediaStorePromise: Promise<{
    scanned: boolean;
    items: NormalizedInventoryItem[];
  }> = granted
    ? bridge
        .scanMediaStoreInventory()
        .then((rawEntries) => {
          const items: NormalizedInventoryItem[] = [];
          for (const entry of rawEntries) {
            if (shouldIncludeMediaStoreEntry(entry)) {
              items.push(normalizeMediaStoreEntry(entry));
            }
          }
          return { scanned: true, items };
        })
        .catch((err) => {
          errors.push(`MediaStore scan failed: ${String(err)}`);
          return { scanned: false, items: [] };
        })
    : Promise.resolve({ scanned: false, items: [] });

  const safPromises = safTrees.map((tree) =>
    bridge
      .scanSafTreeInventory(tree.treeUri)
      .then((scanResult) => ({ tree, scanResult, error: null as unknown }))
      .catch((error) => ({ tree, scanResult: null, error }))
  );

  const [msOutcome, safOutcomes] = await Promise.all([
    mediaStorePromise,
    Promise.all(safPromises),
  ]);

  const mediaStoreScanned = msOutcome.scanned;
  const mediaStoreItems = msOutcome.items;
  const safItems: NormalizedInventoryItem[] = [];
  const accessibleSafTreeUris = new Set<string>();

  for (const { tree, scanResult, error } of safOutcomes) {
    if (error) {
      errors.push(`SAF scan failed for ${tree.displayPath}: ${String(error)}`);
      continue;
    }
    if (!scanResult) continue;
    if (scanResult.errors.length > 0) {
      errors.push(...scanResult.errors);
    }
    if (!scanResult.accessible) {
      errors.push(`SAF folder unavailable: ${tree.displayPath}`);
      continue;
    }
    accessibleSafTreeUris.add(tree.treeUri);
    for (const entry of scanResult.entries) {
      const normalized = normalizeSafEntry(entry, tree.treeUri);
      if (normalized) {
        safItems.push(normalized);
      }
    }
  }

  // 3. Deduplicate overlapping physical files (MediaStore preferred over SAF)
  const inventory = deduplicateInventory(mediaStoreItems, safItems);

  // 4. Incremental diff against existing SQLite song snapshots
  const diff = computeIncrementalDiff(inventory, existingSnapshots, {
    mediaStoreScanned,
    accessibleSafTreeUris,
  });

  // 5 & 6. Parse tags & commit progressively in batches (30 first, then 100)
  const existingIdSet = new Set(existingSnapshots.map((s) => s.id));
  const corruptExistingIds: string[] = [];
  const corruptUriSet = new Set<string>();
  let added = 0;
  let updated = 0;
  let parsedSoFar = 0;
  let anyLibraryChanged = false;

  const totalToParse = diff.toParse.length;
  let cursor = 0;
  let isFirstBatch = true;

  while (cursor < totalToParse) {
    const batchSize = isFirstBatch
      ? FIRST_METADATA_BATCH_SIZE
      : METADATA_BATCH_SIZE;
    isFirstBatch = false;
    const batch = diff.toParse.slice(cursor, cursor + batchSize);
    cursor += batch.length;
    const isFinalBatch = cursor >= totalToParse;

    const batchResults = await bridge.readAudioMetadataBatch(
      batch.map((item) => ({
        uri: item.uri,
        fileName: item.fileName,
        mimeType: item.mimeType,
        knownDurationMs: item.durationMs > 0 ? item.durationMs : undefined,
      }))
    );

    const parsedByUri = new Map<string, NativeParsedMetadata>();
    for (const res of batchResults) {
      parsedByUri.set(res.uri, res);
    }

    const batchUpserts: PersistableSong[] = [];
    const batchCorruptExisting: string[] = [];
    const batchDirs = new Set<string>();

    for (const item of batch) {
      const parsed = parsedByUri.get(item.uri);
      if (!parsed || !parsed.ok) {
        const reason = parsed?.error ?? "Unreadable or corrupt audio file";
        corruptUriSet.add(item.uri);
        skippedCorrupt.push({
          filePath: item.displayPath,
          uri: item.uri,
          reason,
        });
        console.warn(
          `[VaultPlay] Skipped corrupt audio file ${item.displayPath}: ${reason}`
        );
        if (existingIdSet.has(item.id)) {
          corruptExistingIds.push(item.id);
          batchCorruptExisting.push(item.id);
        }
        continue;
      }

      const song = normalizeSongRecord(item, parsed);
      batchUpserts.push(song);
      batchDirs.add(item.displayDir);
      if (existingIdSet.has(item.id)) {
        updated += 1;
      } else {
        added += 1;
      }
    }

    parsedSoFar += batch.length;

    if (isFinalBatch) {
      // Final batch: commit remaining upserts, remove deleted/corrupt songs, and prune orphan folders atomically
      const activeDirs = new Set<string>();
      for (const item of inventory) {
        if (!corruptUriSet.has(item.uri)) {
          activeDirs.add(item.displayDir);
        }
      }
      const allFolders = buildFolderHierarchy(activeDirs);
      const finalRemoved = [...diff.removedSongIds, ...batchCorruptExisting];

      if (batchUpserts.length > 0 || finalRemoved.length > 0 || anyLibraryChanged) {
        await applyIncrementalScanAsync(
          db,
          {
            upsertedSongs: batchUpserts,
            removedSongIds: finalRemoved,
            folders: allFolders,
          },
          { pruneOrphans: true }
        );
        if (batchUpserts.length > 0 || finalRemoved.length > 0) {
          anyLibraryChanged = true;
        }
      }
    } else if (batchUpserts.length > 0 || batchCorruptExisting.length > 0) {
      // Intermediate batch: commit progressively so the UI populates live during large scans
      await applyIncrementalScanAsync(
        db,
        {
          upsertedSongs: batchUpserts,
          removedSongIds: batchCorruptExisting,
          folders: buildFolderHierarchy(batchDirs),
        },
        { pruneOrphans: false }
      );
      anyLibraryChanged = true;
      deps.onBatchCommitted?.({
        parsed: parsedSoFar,
        total: totalToParse,
        added,
        updated,
      });
    }
  }

  // Handle pure-deletion scans (0 files parsed, >= 1 file removed)
  if (totalToParse === 0 && diff.removedSongIds.length > 0) {
    const activeDirs = new Set<string>();
    for (const item of inventory) {
      activeDirs.add(item.displayDir);
    }
    await applyIncrementalScanAsync(
      db,
      {
        upsertedSongs: [],
        removedSongIds: diff.removedSongIds,
        folders: buildFolderHierarchy(activeDirs),
      },
      { pruneOrphans: true }
    );
    anyLibraryChanged = true;
  }

  const allRemovedIds = [...diff.removedSongIds, ...corruptExistingIds];

  // 7. Prune unreferenced cached artwork files
  if (anyLibraryChanged) {
    try {
      const activeArtworkUris = await getActiveArtworkUrisAsync(db);
      await bridge.pruneArtworkCache(activeArtworkUris);
    } catch (err) {
      errors.push(`Artwork cache cleanup failed: ${String(err)}`);
    }
  }

  // 8. Refresh Android Auto browse tree when library changed
  if (anyLibraryChanged) {
    deps.onBrowseTreeChanged?.();
  }

  return {
    added,
    updated,
    unchanged: diff.unchanged.length,
    removed: allRemovedIds.length,
    skippedCorrupt,
    errors,
    totalSongs: await getSongCountAsync(db),
    checkedFolders:
      checkedFolders.length > 0 ? checkedFolders : ["/Music", "/Downloads"],
    mediaStoreScanned,
  };
}

/**
 * Pure, testable FR-1 incremental scan orchestrator with serialized single-flight
 * coalescing and progressive batch commits (no direct react-native / expo imports).
 */
export async function runIncrementalLibraryScan(
  db: SqlExecutor,
  playbackService: Pick<PlaybackService, "refreshBrowseTree"> | undefined,
  deps: ScanDependencies
): Promise<LibraryScanResult> {
  const mergedDeps: ScanDependencies = {
    ...deps,
    onBrowseTreeChanged:
      deps.onBrowseTreeChanged ??
      (playbackService ? () => playbackService.refreshBrowseTree() : undefined),
  };

  if (inFlightScan) {
    pendingRescanRequested = true;
    return inFlightScan;
  }

  const runLoop = async (): Promise<LibraryScanResult> => {
    let lastResult = await executeScanPass(db, mergedDeps);
    while (pendingRescanRequested) {
      pendingRescanRequested = false;
      lastResult = await executeScanPass(db, mergedDeps);
    }
    return lastResult;
  };

  inFlightScan = runLoop().finally(() => {
    inFlightScan = null;
  });

  return inFlightScan;
}
