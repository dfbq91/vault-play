import type {
  NativeMediaStoreEntry,
  NativeParsedMetadata,
  NativeSafTreeScanResult,
} from "../src/native/vaultPlayMedia";
import {
  runIncrementalLibraryScan,
  type ScannerMediaBridge,
} from "../src/scanner/libraryScanner";
import {
  deduplicateInventory,
  deriveSafTreeDisplayInfo,
  normalizeMediaStoreEntry,
  normalizeSafEntry,
  normalizeSongRecord,
  shouldIncludeMediaStoreEntry,
} from "../src/scanner/normalizer";
import { getFolders, getSongs } from "../src/storage/libraryRepo";
import { upsertSafTree } from "../src/storage/safTreeRepo";
import { searchLibrary } from "../src/storage/searchRepo";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

function makeMsEntry(
  overrides: Partial<NativeMediaStoreEntry> & {
    mediaStoreId: string;
    displayName: string;
  }
): NativeMediaStoreEntry {
  return {
    mediaStoreId: overrides.mediaStoreId,
    uri:
      overrides.uri ??
      `content://media/external/audio/media/${overrides.mediaStoreId}`,
    displayName: overrides.displayName,
    relativePath: overrides.relativePath ?? "Music/Salsa/",
    volumeName: overrides.volumeName ?? "external_primary",
    fileSizeBytes: overrides.fileSizeBytes ?? 10_000_000,
    dateModifiedSec: overrides.dateModifiedSec ?? 1_700_000_100,
    dateAddedSec: overrides.dateAddedSec ?? 1_700_000_050,
    durationMs: overrides.durationMs ?? 200_000,
    mimeType: overrides.mimeType ?? "audio/flac",
    isMusic: overrides.isMusic ?? true,
    isRingtone: overrides.isRingtone ?? false,
    isAlarm: overrides.isAlarm ?? false,
    isNotification: overrides.isNotification ?? false,
    fallbackTitle: overrides.fallbackTitle ?? null,
    fallbackArtist: overrides.fallbackArtist ?? null,
    fallbackAlbum: overrides.fallbackAlbum ?? null,
    fallbackGenre: overrides.fallbackGenre ?? null,
    fallbackTrackNumber: overrides.fallbackTrackNumber ?? null,
  };
}

describe("scanner normalizer & smart filter (FR-1)", () => {
  it("applies strict FR-1 missing-value defaults and ignores Android <unknown> sentinels", () => {
    const item = normalizeMediaStoreEntry(
      makeMsEntry({
        mediaStoreId: "99",
        displayName: "01 - Untitled Jam.flac",
        relativePath: "Music/Salsa/",
        fallbackArtist: "<unknown>",
        fallbackAlbum: "<unknown>",
        fallbackGenre: "",
      })
    );

    const parsed: NativeParsedMetadata = {
      uri: item.uri,
      ok: true,
      title: null,
      artist: null,
      album: null,
      genre: null,
      trackNumber: null,
      durationMs: 185_000,
      codec: "FLAC",
    };

    const song = normalizeSongRecord(item, parsed);
    expect(song.title).toBe("01 - Untitled Jam");
    expect(song.artist).toBe("Unknown Artist");
    expect(song.album).toBe("Salsa");
    expect(song.genre).toBe("Unknown Genre");
    expect(song.codec).toBe("FLAC");
    expect(song.durationMs).toBe(185_000);
  });

  it("filters out ringtones, alarms, notifications, and messenger voice notes while preserving user folders", () => {
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "1", displayName: "a.flac", relativePath: "Music/Salsa/" })
      )
    ).toBe(true);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "2", displayName: "b.mp3", relativePath: "Downloads/" })
      )
    ).toBe(true);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "3", displayName: "c.m4a", relativePath: "MySalsaCollection/" })
      )
    ).toBe(true);

    // Excluded by MediaStore flags
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "4", displayName: "ring.mp3", isRingtone: true })
      )
    ).toBe(false);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "5", displayName: "alarm.ogg", isAlarm: true })
      )
    ).toBe(false);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({ mediaStoreId: "6", displayName: "ping.ogg", isNotification: true })
      )
    ).toBe(false);

    // Excluded by clutter paths
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({
          mediaStoreId: "7",
          displayName: "PTT-20260101.opus",
          relativePath: "Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/",
        })
      )
    ).toBe(false);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({
          mediaStoreId: "8",
          displayName: "memo.m4a",
          relativePath: "Recordings/Standard Recordings/",
        })
      )
    ).toBe(false);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({
          mediaStoreId: "9",
          displayName: "hidden.mp3",
          relativePath: "Music/.Trash/",
        })
      )
    ).toBe(false);
    expect(
      shouldIncludeMediaStoreEntry(
        makeMsEntry({
          mediaStoreId: "10",
          displayName: "notes.txt",
          mimeType: "text/plain",
        })
      )
    ).toBe(false);
  });

  it("derives clean SAF display paths and deduplicates overlapping MediaStore + SAF files", () => {
    const info = deriveSafTreeDisplayInfo(
      "content://com.android.externalstorage.documents/tree/primary%3AMusic%2FSalsa"
    );
    expect(info).toEqual({ name: "Salsa", displayPath: "/Music/Salsa" });

    const sdInfo = deriveSafTreeDisplayInfo(
      "content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AJazz"
    );
    expect(sdInfo).toEqual({ name: "Jazz", displayPath: "/1A2B-3C4D/Jazz" });

    const msItem = normalizeMediaStoreEntry(
      makeMsEntry({
        mediaStoreId: "10",
        displayName: "Idilio.flac",
        relativePath: "Music/Salsa/",
      })
    );
    const safDuplicate = normalizeSafEntry(
      {
        documentId: "primary:Music/Salsa/Idilio.flac",
        uri: "content://com.android.externalstorage.documents/tree/primary%3AMusic%2FSalsa/document/primary%3AMusic%2FSalsa%2FIdilio.flac",
        displayName: "Idilio.flac",
        displayPath: "/Music/Salsa/Idilio.flac",
        parentDisplayPath: "/Music/Salsa",
        fileSizeBytes: 10_000_000,
        lastModifiedMs: 1_700_000_100_000,
        mimeType: "audio/flac",
      },
      "content://com.android.externalstorage.documents/tree/primary%3AMusic%2FSalsa"
    )!;
    const safUnique = normalizeSafEntry(
      {
        documentId: "1A2B-3C4D:Jazz/So What.m4a",
        uri: "content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AJazz/document/1A2B-3C4D%3AJazz%2FSo%20What.m4a",
        displayName: "So What.m4a",
        displayPath: "/1A2B-3C4D/Jazz/So What.m4a",
        parentDisplayPath: "/1A2B-3C4D/Jazz",
        fileSizeBytes: 8_000_000,
        lastModifiedMs: 1_700_000_200_000,
        mimeType: "audio/mp4",
      },
      "content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AJazz"
    )!;

    const merged = deduplicateInventory([msItem], [safDuplicate, safUnique]);
    expect(merged.map((m) => m.id)).toEqual([msItem.id, safUnique.id]);
  });
});

describe("runIncrementalLibraryScan — end-to-end incremental sync (FR-1)", () => {
  it("parses only new/modified files, preserves stable Song.ids, skips corrupt files, and cleans up deletions", async () => {
    const db = createRealSqliteDb();
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});

    const safTreeUri =
      "content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AJazz";
    upsertSafTree(db, {
      treeUri: safTreeUri,
      name: "Jazz",
      displayPath: "/1A2B-3C4D/Jazz",
      addedAt: 1_700_000_000_000,
    });

    let msEntries: NativeMediaStoreEntry[] = [
      makeMsEntry({
        mediaStoreId: "1",
        displayName: "Pedro Navaja.flac",
        relativePath: "Music/Salsa/",
        dateModifiedSec: 1_700_000_100,
      }),
      makeMsEntry({
        mediaStoreId: "2",
        displayName: "Corrupt.mp3",
        relativePath: "Music/Salsa/",
        mimeType: "audio/mpeg",
      }),
    ];

    let safResult: NativeSafTreeScanResult = {
      accessible: true,
      treeUri: safTreeUri,
      treeName: "Jazz",
      treeDisplayPath: "/1A2B-3C4D/Jazz",
      entries: [
        {
          documentId: "1A2B-3C4D:Jazz/BlueInGreen.m4a",
          uri: `${safTreeUri}/document/1A2B-3C4D%3AJazz%2FBlueInGreen.m4a`,
          displayName: "BlueInGreen.m4a",
          displayPath: "/1A2B-3C4D/Jazz/BlueInGreen.m4a",
          parentDisplayPath: "/1A2B-3C4D/Jazz",
          fileSizeBytes: 22_000_000,
          lastModifiedMs: 1_700_000_200_000,
          mimeType: "audio/mp4",
        },
      ],
      errors: [],
    };

    const metadataByUri = new Map<string, NativeParsedMetadata>([
      [
        "content://media/external/audio/media/1",
        {
          uri: "content://media/external/audio/media/1",
          ok: true,
          title: "Pedro Navaja",
          artist: "Rubén Blades",
          album: "Siembra",
          genre: "Salsa",
          trackNumber: 2,
          durationMs: 441_000,
          codec: "FLAC",
          artworkUri: "file:///no_backup/artwork/siembra.jpg",
        },
      ],
      [
        "content://media/external/audio/media/2",
        {
          uri: "content://media/external/audio/media/2",
          ok: false,
          error: "Unrecognized or corrupt audio header",
        },
      ],
      [
        `${safTreeUri}/document/1A2B-3C4D%3AJazz%2FBlueInGreen.m4a`,
        {
          uri: `${safTreeUri}/document/1A2B-3C4D%3AJazz%2FBlueInGreen.m4a`,
          ok: true,
          title: "Blue in Green",
          artist: "Miles Davis",
          album: "Kind of Blue",
          genre: "Jazz",
          trackNumber: 3,
          durationMs: 337_000,
          codec: "ALAC",
          artworkUri: "file:///no_backup/artwork/kob.jpg",
        },
      ],
    ]);

    const parsedBatches: string[][] = [];
    const prunedWith: string[][] = [];
    let browseRefreshes = 0;

    const bridge: ScannerMediaBridge = {
      async scanMediaStoreInventory() {
        return msEntries;
      },
      async scanSafTreeInventory() {
        return safResult;
      },
      async readAudioMetadataBatch(requests) {
        parsedBatches.push(requests.map((r) => r.uri));
        return requests.map(
          (r) =>
            metadataByUri.get(r.uri) ?? {
              uri: r.uri,
              ok: false,
              error: "Missing mock metadata",
            }
        );
      },
      async pruneArtworkCache(active) {
        prunedWith.push(active);
        return 0;
      },
    };

    // Pass 1: Initial scan
    const res1 = await runIncrementalLibraryScan(
      db,
      { refreshBrowseTree: () => { browseRefreshes += 1; } },
      { bridge, hasMediaStorePermission: async () => true }
    );
    expect(res1.added).toBe(2);
    expect(res1.updated).toBe(0);
    expect(res1.unchanged).toBe(0);
    expect(res1.removed).toBe(0);
    expect(res1.skippedCorrupt).toHaveLength(1);
    expect(res1.skippedCorrupt[0]?.filePath).toBe("/Music/Salsa/Corrupt.mp3");
    expect(res1.totalSongs).toBe(2);
    expect(browseRefreshes).toBe(1);

    const songsAfterPass1 = getSongs(db, "az");
    expect(songsAfterPass1.map((s) => [s.id, s.codec])).toEqual([
      [`saf:${safTreeUri}/document/1A2B-3C4D%3AJazz%2FBlueInGreen.m4a`, "ALAC"],
      ["ms:1", "FLAC"],
    ]);

    // Pass 2: Nothing changed (corrupt file removed from disk) -> 0 files re-parsed, IDs stable
    msEntries = [msEntries[0]!];
    parsedBatches.length = 0;
    const res2 = await runIncrementalLibraryScan(
      db,
      { refreshBrowseTree: () => { browseRefreshes += 1; } },
      { bridge, hasMediaStorePermission: async () => true }
    );
    expect(res2.added).toBe(0);
    expect(res2.updated).toBe(0);
    expect(res2.unchanged).toBe(2);
    expect(res2.removed).toBe(0);
    expect(parsedBatches).toEqual([]);
    expect(browseRefreshes).toBe(1); // No unnecessary Android Auto refresh

    // Pass 3: Modify ms:1, add ms:3, delete SAF song -> only ms:1 and ms:3 parsed!
    msEntries = [
      { ...msEntries[0]!, dateModifiedSec: 1_700_000_999 },
      makeMsEntry({
        mediaStoreId: "3",
        displayName: "Canción.mp3",
        relativePath: "Music/Bolero/",
        mimeType: "audio/mpeg",
      }),
    ];
    metadataByUri.set("content://media/external/audio/media/1", {
      uri: "content://media/external/audio/media/1",
      ok: true,
      title: "Pedro Navaja (Remastered)",
      artist: "Rubén Blades",
      album: "Siembra",
      genre: "Salsa",
      trackNumber: 2,
      durationMs: 441_000,
      codec: "FLAC",
      artworkUri: "file:///no_backup/artwork/siembra.jpg",
    });
    metadataByUri.set("content://media/external/audio/media/3", {
      uri: "content://media/external/audio/media/3",
      ok: true,
      title: "Canción Nueva",
      artist: "Clara Solís",
      album: "Noche",
      genre: "Bolero",
      trackNumber: 1,
      durationMs: 180_000,
      codec: "MP3",
    });
    safResult = { ...safResult, entries: [] };

    parsedBatches.length = 0;
    const res3 = await runIncrementalLibraryScan(
      db,
      { refreshBrowseTree: () => { browseRefreshes += 1; } },
      { bridge, hasMediaStorePermission: async () => true }
    );

    expect(res3.added).toBe(1);
    expect(res3.updated).toBe(1);
    expect(res3.removed).toBe(1);
    expect(res3.totalSongs).toBe(2);
    expect(parsedBatches.flat().sort()).toEqual([
      "content://media/external/audio/media/1",
      "content://media/external/audio/media/3",
    ]);
    expect(browseRefreshes).toBe(2);
    expect(searchLibrary(db, "remastered").songs.map((s) => s.id)).toEqual(["ms:1"]);
    expect(searchLibrary(db, "cancion").songs.map((s) => s.id)).toEqual(["ms:3"]);
    expect(searchLibrary(db, "blue in green").songs).toEqual([]);
    expect(getFolders(db).map((f) => f.displayPath)).toEqual([
      "/Music/Bolero",
      "/Music/Salsa",
    ]);
    expect(prunedWith[prunedWith.length - 1]).toEqual([
      "file:///no_backup/artwork/siembra.jpg",
    ]);

    warnSpy.mockRestore();
    db.close();
  });

  it("preserves existing SAF songs when a SAF tree is temporarily inaccessible", async () => {
    const db = createRealSqliteDb();
    const safTreeUri =
      "content://com.android.externalstorage.documents/tree/SDCARD%3AJazz";
    upsertSafTree(db, {
      treeUri: safTreeUri,
      name: "Jazz",
      displayPath: "/SDCARD/Jazz",
      addedAt: 1_700_000_000_000,
    });

    let accessible = true;
    const bridge: ScannerMediaBridge = {
      async scanMediaStoreInventory() {
        return [];
      },
      async scanSafTreeInventory() {
        return {
          accessible,
          treeUri: safTreeUri,
          treeName: "Jazz",
          treeDisplayPath: "/SDCARD/Jazz",
          entries: accessible
            ? [
                {
                  documentId: "SDCARD:Jazz/TakeFive.wav",
                  uri: `${safTreeUri}/document/SDCARD%3AJazz%2FTakeFive.wav`,
                  displayName: "TakeFive.wav",
                  displayPath: "/SDCARD/Jazz/TakeFive.wav",
                  parentDisplayPath: "/SDCARD/Jazz",
                  fileSizeBytes: 12_000_000,
                  lastModifiedMs: 1_700_000_000_000,
                  mimeType: "audio/wav",
                },
              ]
            : [],
          errors: [],
        };
      },
      async readAudioMetadataBatch(requests) {
        return requests.map((r) => ({
          uri: r.uri,
          ok: true,
          title: "Take Five",
          artist: "Dave Brubeck",
          album: "Time Out",
          genre: "Jazz",
          durationMs: 324_000,
          codec: "WAV",
        }));
      },
      async pruneArtworkCache() {
        return 0;
      },
    };

    const pass1 = await runIncrementalLibraryScan(db, undefined, {
      bridge,
      hasMediaStorePermission: async () => false,
    });
    expect(pass1.totalSongs).toBe(1);

    // SD card unmounted -> tree inaccessible -> song MUST NOT be deleted
    accessible = false;
    const pass2 = await runIncrementalLibraryScan(db, undefined, {
      bridge,
      hasMediaStorePermission: async () => false,
    });
    expect(pass2.removed).toBe(0);
    expect(pass2.totalSongs).toBe(1);
    expect(pass2.errors.some((e) => e.includes("unavailable"))).toBe(true);

    db.close();
  });

  it("commits first 30 files progressively via onBatchCommitted and passes knownDurationMs", async () => {
    const db = createRealSqliteDb();
    const entries = Array.from({ length: 45 }, (_, i) =>
      makeMsEntry({
        mediaStoreId: String(i + 1),
        displayName: `Song ${String(i + 1).padStart(2, "0")}.mp3`,
        relativePath: "Music/Progressive/",
        durationMs: 180_000 + i * 1000,
        mimeType: "audio/mpeg",
      })
    );

    const seenBatchSizes: number[] = [];
    const seenKnownDurations: Array<number | undefined> = [];
    const committedSnapshots: Array<{ parsed: number; total: number; dbCount: number }> = [];

    const bridge: ScannerMediaBridge = {
      async scanMediaStoreInventory() {
        return entries;
      },
      async scanSafTreeInventory() {
        throw new Error("Unused");
      },
      async readAudioMetadataBatch(requests) {
        seenBatchSizes.push(requests.length);
        seenKnownDurations.push(...requests.map((r) => r.knownDurationMs));
        return requests.map((r) => ({
          uri: r.uri,
          ok: true,
          title: r.fileName.replace(".mp3", ""),
          artist: "Progressive Artist",
          album: "Live Batch",
          genre: "Salsa",
          durationMs: r.knownDurationMs ?? 180_000,
          codec: "MP3",
        }));
      },
      async pruneArtworkCache() {
        return 0;
      },
    };

    const result = await runIncrementalLibraryScan(db, undefined, {
      bridge,
      hasMediaStorePermission: async () => true,
      onBatchCommitted: (progress) => {
        committedSnapshots.push({
          parsed: progress.parsed,
          total: progress.total,
          dbCount: getSongs(db, "az").length,
        });
      },
    });

    expect(seenBatchSizes).toEqual([30, 15]);
    expect(seenKnownDurations[0]).toBe(180_000);
    expect(committedSnapshots).toEqual([{ parsed: 30, total: 45, dbCount: 30 }]);
    expect(result.added).toBe(45);
    expect(result.totalSongs).toBe(45);

    db.close();
  });
});
