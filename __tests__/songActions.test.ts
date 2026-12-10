import {
  deleteSongAfterUserConfirmation,
  inferAudioMimeType,
  shareSongWithBridge,
  type SongActionBridge,
} from "../src/actions/songActions";
import { buildFolderHierarchy, makeFolderId } from "../src/scanner/folderTree";
import { makeAlbumId, makeArtistId } from "../src/scanner/normalizer";
import {
  applyIncrementalScan,
  getFolders,
  getSongById,
  type PersistableSong,
} from "../src/storage/libraryRepo";
import { searchLibrary } from "../src/storage/searchRepo";
import {
  extractFileName,
  formatDuration,
  formatFileSize,
} from "../src/utils/format";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

function makeSong(
  overrides: Partial<PersistableSong> & { id: string; title: string }
): PersistableSong {
  const artist = overrides.artist ?? "Rubén Blades";
  const album = overrides.album ?? "Siembra";
  const filePath = overrides.filePath ?? `/Music/Salsa/${overrides.title}.flac`;
  const dir = filePath.slice(0, filePath.lastIndexOf("/")) || "/";

  return {
    id: overrides.id,
    title: overrides.title,
    artist,
    album,
    albumId: makeAlbumId(album, artist),
    artistId: makeArtistId(artist),
    genre: overrides.genre ?? "Salsa",
    durationMs: overrides.durationMs ?? 441_000,
    codec: overrides.codec ?? "FLAC",
    fileSizeBytes: overrides.fileSizeBytes ?? 28_500_000,
    dateAdded: 1_700_000_000_000,
    modifiedAt: 1_700_000_000_000,
    filePath,
    canonicalPath: filePath.toLowerCase(),
    uri:
      overrides.uri ??
      `content://media/external/audio/media/${overrides.id}`,
    sourceType: overrides.sourceType ?? "mediastore",
    artworkUri: overrides.artworkUri,
    folderId: makeFolderId(dir),
  };
}

function createBridgeMock(
  overrides: Partial<SongActionBridge> = {}
): SongActionBridge {
  return {
    shareAudioFile: jest.fn(async () => {}),
    deleteMediaStoreAudio: jest.fn(async () => ({
      deleted: true,
      cancelled: false,
      error: null,
    })),
    deleteSafAudio: jest.fn(async () => ({
      deleted: true,
      cancelled: false,
      error: null,
    })),
    pruneArtworkCache: jest.fn(async () => 0),
    ...overrides,
  };
}

describe("FR-6 songActions (Share & two-step Delete) and formatters", () => {
  it("formats durations, file sizes, filenames, and audio MIME types accurately", () => {
    expect(formatDuration(309_000)).toBe("5:09");
    expect(formatDuration(3_661_000)).toBe("1:01:01");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(24 * 1024 * 1024)).toBe("24.0 MB");
    expect(extractFileName("/Music/Salsa/Pedro Navaja.flac", "Fallback")).toBe(
      "Pedro Navaja.flac"
    );

    expect(inferAudioMimeType({ codec: "MP3", filePath: "/a.mp3" })).toBe(
      "audio/mpeg"
    );
    expect(inferAudioMimeType({ codec: "FLAC", filePath: "/a.flac" })).toBe(
      "audio/flac"
    );
    expect(inferAudioMimeType({ codec: "ALAC", filePath: "/a.m4a" })).toBe(
      "audio/mp4"
    );
    expect(inferAudioMimeType({ codec: "AAC", filePath: "/a.m4a" })).toBe(
      "audio/mp4"
    );
    expect(inferAudioMimeType({ codec: "WAV", filePath: "/a.wav" })).toBe(
      "audio/wav"
    );
    expect(inferAudioMimeType({ codec: "Opus", filePath: "/a.opus" })).toBe(
      "audio/ogg"
    );
  });

  it("shares audio files with content:// URI, inferred MIME type, and title", async () => {
    const song = makeSong({
      id: "ms:10",
      title: "Pedro Navaja",
      filePath: "/Music/Salsa/Pedro Navaja.flac",
      codec: "FLAC",
    });
    const bridge = createBridgeMock();

    await shareSongWithBridge(song, bridge);
    expect(bridge.shareAudioFile).toHaveBeenCalledWith(
      song.uri,
      "audio/flac",
      "Pedro Navaja"
    );
  });

  it("refuses physical deletion if VaultPlay confirmation dialog was not confirmed", async () => {
    const db = createRealSqliteDb();
    const song = makeSong({ id: "ms:1", title: "Pedro Navaja" });
    applyIncrementalScan(db, {
      upsertedSongs: [song],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    const bridge = createBridgeMock();
    const playback = {
      handleSongDeleted: jest.fn(async () => {}),
      refreshBrowseTree: jest.fn(),
    };

    const outcome = await deleteSongAfterUserConfirmation({
      db,
      playbackService: playback,
      song,
      bridge,
      userConfirmed: false,
    });

    expect(outcome.status).toBe("failed");
    expect(bridge.deleteMediaStoreAudio).not.toHaveBeenCalled();
    expect(bridge.deleteSafAudio).not.toHaveBeenCalled();
    expect(playback.handleSongDeleted).not.toHaveBeenCalled();
    expect(getSongById(db, "ms:1")).not.toBeNull();
    db.close();
  });

  it("preserves DB, FTS5, and playback state when Android OS delete dialog is cancelled", async () => {
    const db = createRealSqliteDb();
    const song = makeSong({ id: "ms:2", title: "Canción Salvada" });
    applyIncrementalScan(db, {
      upsertedSongs: [song],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    const bridge = createBridgeMock({
      deleteMediaStoreAudio: jest.fn(async () => ({
        deleted: false,
        cancelled: true,
        error: null,
      })),
    });
    const playback = {
      handleSongDeleted: jest.fn(async () => {}),
      refreshBrowseTree: jest.fn(),
    };

    const outcome = await deleteSongAfterUserConfirmation({
      db,
      playbackService: playback,
      song,
      bridge,
      userConfirmed: true,
    });

    expect(outcome).toEqual({ status: "cancelled" });
    expect(bridge.deleteMediaStoreAudio).toHaveBeenCalledWith(song.uri);
    expect(playback.handleSongDeleted).not.toHaveBeenCalled();
    expect(playback.refreshBrowseTree).not.toHaveBeenCalled();
    expect(getSongById(db, "ms:2")).not.toBeNull();
    expect(searchLibrary(db, "cancion").songs).toHaveLength(1);
    db.close();
  });

  it("deletes MediaStore file, updates playback, removes SQLite/FTS5/empty folder, prunes artwork, refreshes Auto, and returns spec toast", async () => {
    const db = createRealSqliteDb();
    const song = makeSong({
      id: "ms:3",
      title: "Pedro Navaja",
      filePath: "/Music/Salsa/Pedro Navaja.flac",
      artworkUri: "file:///no_backup/artwork/art1.jpg",
    });
    applyIncrementalScan(db, {
      upsertedSongs: [song],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    const bridge = createBridgeMock();
    const playback = {
      handleSongDeleted: jest.fn(async () => {}),
      refreshBrowseTree: jest.fn(),
    };

    const outcome = await deleteSongAfterUserConfirmation({
      db,
      playbackService: playback,
      song,
      bridge,
      userConfirmed: true,
    });

    expect(outcome).toEqual({
      status: "deleted",
      filename: "Pedro Navaja.flac",
      toastMessage: "Deleted Pedro Navaja.flac from device",
    });
    expect(bridge.deleteMediaStoreAudio).toHaveBeenCalledWith(song.uri);
    expect(bridge.deleteSafAudio).not.toHaveBeenCalled();
    expect(playback.handleSongDeleted).toHaveBeenCalledWith("ms:3");
    expect(getSongById(db, "ms:3")).toBeNull();
    expect(searchLibrary(db, "pedro").songs).toEqual([]);
    expect(getFolders(db)).toEqual([]);
    expect(bridge.pruneArtworkCache).toHaveBeenCalledWith([]);
    expect(playback.refreshBrowseTree).toHaveBeenCalledTimes(1);
    db.close();
  });

  it("routes SAF deletions through DocumentsContract (deleteSafAudio) and returns exact toast", async () => {
    const db = createRealSqliteDb();
    const song = makeSong({
      id: "saf:doc-1",
      title: "Blue in Green",
      artist: "Miles Davis",
      album: "Kind of Blue",
      genre: "Jazz",
      codec: "ALAC",
      sourceType: "saf",
      filePath: "/1A2B-3C4D/Jazz/BlueInGreen.m4a",
      uri: "content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AJazz/document/1A2B-3C4D%3AJazz%2FBlueInGreen.m4a",
    });
    applyIncrementalScan(db, {
      upsertedSongs: [song],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/1A2B-3C4D/Jazz"]),
    });

    const bridge = createBridgeMock();
    const playback = {
      handleSongDeleted: jest.fn(async () => {}),
      refreshBrowseTree: jest.fn(),
    };

    const outcome = await deleteSongAfterUserConfirmation({
      db,
      playbackService: playback,
      song,
      bridge,
      userConfirmed: true,
    });

    expect(outcome).toEqual({
      status: "deleted",
      filename: "BlueInGreen.m4a",
      toastMessage: "Deleted BlueInGreen.m4a from device",
    });
    expect(bridge.deleteSafAudio).toHaveBeenCalledWith(song.uri);
    expect(bridge.deleteMediaStoreAudio).not.toHaveBeenCalled();
    expect(getSongById(db, "saf:doc-1")).toBeNull();
    expect(playback.handleSongDeleted).toHaveBeenCalledWith("saf:doc-1");
    expect(playback.refreshBrowseTree).toHaveBeenCalledTimes(1);
    db.close();
  });
});
