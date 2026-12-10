import { CURRENT_SCHEMA_VERSION, initSchema } from "../src/storage/schema";
import {
  applyIncrementalScan,
  deleteSongFromLibrary,
  getAlbumById,
  getAlbums,
  getAlbumsByArtist,
  getAllStoredFolders,
  getArtistById,
  getArtists,
  getFolderById,
  getFolders,
  getGenres,
  getSongById,
  getSongs,
  getSongsByAlbum,
  getSongsByArtist,
  getSongsByFolder,
  getSongsByGenre,
  getSongsByIds,
  type PersistableSong,
} from "../src/storage/libraryRepo";
import { searchLibrary } from "../src/storage/searchRepo";
import {
  listSafTrees,
  removeSafTree,
  upsertSafTree,
} from "../src/storage/safTreeRepo";
import { buildFolderHierarchy, makeFolderId } from "../src/scanner/folderTree";
import { makeAlbumId, makeArtistId } from "../src/scanner/normalizer";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

function makeSong(
  overrides: Partial<PersistableSong> & { id: string; title: string }
): PersistableSong {
  const artist = overrides.artist ?? "Willie Colón";
  const album = overrides.album ?? "Siembra";
  const dir = overrides.filePath
    ? overrides.filePath.slice(0, overrides.filePath.lastIndexOf("/")) || "/"
    : "/Music/Salsa";

  return {
    id: overrides.id,
    title: overrides.title,
    artist,
    album,
    albumId: overrides.albumId ?? makeAlbumId(album, artist),
    artistId: overrides.artistId ?? makeArtistId(artist),
    genre: overrides.genre ?? "Salsa",
    trackNumber: overrides.trackNumber,
    durationMs: overrides.durationMs ?? 240_000,
    codec: overrides.codec ?? "FLAC",
    fileSizeBytes: overrides.fileSizeBytes ?? 20_000_000,
    dateAdded: overrides.dateAdded ?? 1_700_000_000_000,
    modifiedAt: overrides.modifiedAt ?? 1_700_000_000_000,
    filePath: overrides.filePath ?? `${dir}/${overrides.title}.flac`,
    canonicalPath:
      overrides.canonicalPath ??
      (overrides.filePath ?? `${dir}/${overrides.title}.flac`).toLowerCase(),
    uri: overrides.uri ?? `content://media/external/audio/media/${overrides.id}`,
    sourceType: overrides.sourceType ?? "mediastore",
    artworkUri: overrides.artworkUri,
    folderId: overrides.folderId ?? makeFolderId(dir),
  };
}

describe("libraryRepo & SQLite v2 schema (FR-2)", () => {
  it("migrates a legacy Milestone 1 v0 database to v2 and backfills songs_fts", () => {
    const db = createRealSqliteDb({ skipInitSchema: true });
    // Simulate Milestone 1 schema (without modified_at, canonical_path, saf_trees, or songs_fts)
    db.execSync(`
      CREATE TABLE folders (
        id TEXT PRIMARY KEY NOT NULL,
        parent_id TEXT,
        name TEXT NOT NULL,
        display_path TEXT NOT NULL
      );
      CREATE TABLE songs (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL,
        album_id TEXT NOT NULL,
        artist_id TEXT NOT NULL,
        genre TEXT NOT NULL,
        track_number INTEGER,
        duration_ms INTEGER NOT NULL,
        codec TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL,
        date_added INTEGER NOT NULL,
        file_path TEXT NOT NULL,
        uri TEXT NOT NULL,
        source_type TEXT NOT NULL,
        artwork_uri TEXT,
        folder_id TEXT NOT NULL
      );
      INSERT INTO folders (id, parent_id, name, display_path)
      VALUES ('folder:/music/salsa', NULL, 'Salsa', '/Music/Salsa');
      INSERT INTO songs VALUES (
        'ms:1', 'Canción Clásica', 'Willie Colón', 'Siembra',
        'album:siembra::willie colón', 'artist:willie colón', 'Salsa',
        1, 300000, 'FLAC', 12000000, 1700000000,
        '/Music/Salsa/Cancion.flac', 'content://media/external/audio/media/1',
        'mediastore', NULL, 'folder:/music/salsa'
      );
    `);

    initSchema(db);

    const version = db.getFirstSync<{ user_version: number }>(
      "PRAGMA user_version"
    );
    expect(version?.user_version).toBe(CURRENT_SCHEMA_VERSION);

    const results = searchLibrary(db, "cancion");
    expect(results.songs.map((s) => s.id)).toEqual(["ms:1"]);

    // Verify saf_trees table was created cleanly
    upsertSafTree(db, {
      treeUri: "content://com.android.externalstorage.documents/tree/primary%3AMusic",
      name: "Music",
      displayPath: "/Music",
      addedAt: 1_700_000_000_000,
    });
    expect(listSafTrees(db)).toHaveLength(1);
    removeSafTree(
      db,
      "content://com.android.externalstorage.documents/tree/primary%3AMusic"
    );
    expect(listSafTrees(db)).toHaveLength(0);

    db.close();
  });

  it("groups albums strictly by (album, artist), orders by trackNumber ASC NULLS LAST then title ASC, and derives true most-frequent genre", () => {
    const db = createRealSqliteDb();

    const songs = [
      // Artist A's "Greatest Hits": 2 Salsa, 1 Ambient -> most frequent genre MUST be "Salsa" (not alphabetical "Ambient"!)
      makeSong({
        id: "s1",
        title: "Zeta",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Ambient",
        trackNumber: 2,
        durationMs: 180_000,
      }),
      makeSong({
        id: "s2",
        title: "Alpha",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Salsa",
        trackNumber: 1,
        durationMs: 200_000,
      }),
      makeSong({
        id: "s3",
        title: "Beta Untagged Track",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Salsa",
        trackNumber: undefined,
        durationMs: 120_000,
      }),
      makeSong({
        id: "s4",
        title: "Aardvark Untagged Track",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Unknown Genre",
        trackNumber: undefined,
        durationMs: 100_000,
      }),
      // Artist B ALSO has an album named "Greatest Hits" with all Unknown Genre
      makeSong({
        id: "s5",
        title: "Solo",
        artist: "Artist B",
        album: "Greatest Hits",
        genre: "Unknown Genre",
        trackNumber: 1,
        durationMs: 150_000,
      }),
    ];

    applyIncrementalScan(db, {
      upsertedSongs: songs,
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    const albums = getAlbums(db);
    expect(albums).toHaveLength(2);

    const artistAAlbum = albums.find((a) => a.artist === "Artist A");
    const artistBAlbum = albums.find((a) => a.artist === "Artist B");

    expect(artistAAlbum?.genre).toBe("Salsa");
    expect(artistAAlbum?.songCount).toBe(4);
    expect(artistAAlbum?.totalDurationMs).toBe(600_000);

    expect(artistBAlbum?.genre).toBe("Unknown Genre");
    expect(artistBAlbum?.songCount).toBe(1);

    // Album track order: trackNumber ASC NULLS LAST, then title ASC
    const orderedAlbumSongs = getSongsByAlbum(db, artistAAlbum!.id);
    expect(orderedAlbumSongs.map((s) => s.id)).toEqual([
      "s2", // track 1
      "s1", // track 2
      "s4", // null track, "Aardvark..."
      "s3", // null track, "Beta..."
    ]);

    // Artist primaryGenre derives true most-frequent genre too
    const artists = getArtists(db);
    const artistA = artists.find((a) => a.name === "Artist A");
    expect(artistA?.primaryGenre).toBe("Salsa");
    expect(artistA?.albumCount).toBe(1);
    expect(artistA?.songCount).toBe(4);

    expect(getAlbumById(db, artistAAlbum!.id)?.title).toBe("Greatest Hits");
    expect(getArtistById(db, artistA!.id)?.name).toBe("Artist A");
    expect(getAlbumsByArtist(db, artistA!.id)).toHaveLength(1);
    expect(getSongsByArtist(db, artistA!.id)).toHaveLength(4);

    // Genres ordered by song count DESC
    const genres = getGenres(db);
    expect(genres.map((g) => [g.name, g.songCount])).toEqual([
      ["Salsa", 2],
      ["Unknown Genre", 2],
      ["Ambient", 1],
    ]);
    expect(getSongsByGenre(db, encodeURIComponent("Salsa"))).toHaveLength(2);

    db.close();
  });

  it("supports A-Z, Recently Added, and Duration sorting on Songs", () => {
    const db = createRealSqliteDb();
    applyIncrementalScan(db, {
      upsertedSongs: [
        makeSong({ id: "s1", title: "Charlie", dateAdded: 100, durationMs: 300_000 }),
        makeSong({ id: "s2", title: "Alpha", dateAdded: 300, durationMs: 200_000 }),
        makeSong({ id: "s3", title: "Bravo", dateAdded: 200, durationMs: 100_000 }),
      ],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    expect(getSongs(db, "az").map((s) => s.id)).toEqual(["s2", "s3", "s1"]);
    expect(getSongs(db, "recent").map((s) => s.id)).toEqual(["s2", "s3", "s1"]);
    expect(getSongs(db, "duration").map((s) => s.id)).toEqual(["s3", "s2", "s1"]);

    db.close();
  });

  it("stores full nested folder parentId ancestry while hiding empty folders, and prunes orphan folders on delete", () => {
    const db = createRealSqliteDb();

    const songDeep = makeSong({
      id: "deep-1",
      title: "Idilio",
      filePath: "/Music/Salsa/Classic/Idilio.flac",
    });
    const songJazz = makeSong({
      id: "jazz-1",
      title: "So What",
      artist: "Miles Davis",
      album: "Kind of Blue",
      genre: "Jazz",
      filePath: "/Music/Jazz/So What.flac",
    });

    applyIncrementalScan(db, {
      upsertedSongs: [songDeep, songJazz],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa/Classic", "/Music/Jazz"]),
    });

    // Stored ancestry contains /Music, /Music/Jazz, /Music/Salsa, /Music/Salsa/Classic
    const stored = getAllStoredFolders(db);
    expect(stored.map((f) => [f.displayPath, f.parentId ?? null])).toEqual([
      ["/Music", null],
      ["/Music/Jazz", "folder:/music"],
      ["/Music/Salsa", "folder:/music"],
      ["/Music/Salsa/Classic", "folder:/music/salsa"],
    ]);

    // Visible Folders tab hides /Music and /Music/Salsa (no direct audio files)
    const visible = getFolders(db);
    expect(visible.map((f) => [f.displayPath, f.parentId, f.songCount])).toEqual([
      ["/Music/Jazz", "folder:/music", 1],
      ["/Music/Salsa/Classic", "folder:/music/salsa", 1],
    ]);

    expect(getFolderById(db, "folder:/music/salsa/classic")?.name).toBe("Classic");
    expect(getSongsByFolder(db, "folder:/music/salsa/classic")).toHaveLength(1);

    // Deleting the only song in /Music/Salsa/Classic prunes both Classic and Salsa, keeping /Music & /Music/Jazz
    deleteSongFromLibrary(db, "deep-1");
    expect(getSongById(db, "deep-1")).toBeNull();
    expect(getAllStoredFolders(db).map((f) => f.displayPath)).toEqual([
      "/Music",
      "/Music/Jazz",
    ]);
    expect(getFolders(db).map((f) => f.displayPath)).toEqual(["/Music/Jazz"]);

    db.close();
  });

  it("migrates a v2 database with standalone songs_fts to v3 external-content FTS5 triggers and supports getSongsByIds", () => {
    const db = createRealSqliteDb({ skipInitSchema: true });
    // Simulate existing user device on schema v2
    db.execSync(`
      CREATE TABLE folders (id TEXT PRIMARY KEY NOT NULL, parent_id TEXT, name TEXT NOT NULL, display_path TEXT NOT NULL);
      CREATE TABLE songs (
        id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL,
        album TEXT NOT NULL, album_id TEXT NOT NULL, artist_id TEXT NOT NULL,
        genre TEXT NOT NULL, track_number INTEGER, duration_ms INTEGER NOT NULL,
        codec TEXT NOT NULL, file_size_bytes INTEGER NOT NULL, date_added INTEGER NOT NULL,
        modified_at INTEGER NOT NULL DEFAULT 0, file_path TEXT NOT NULL,
        canonical_path TEXT NOT NULL DEFAULT '', uri TEXT NOT NULL,
        source_type TEXT NOT NULL, artwork_uri TEXT, folder_id TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE songs_fts USING fts5(song_id UNINDEXED, title, artist, album, genre, tokenize = 'unicode61 remove_diacritics 2');
      INSERT INTO folders VALUES ('folder:/music', NULL, 'Music', '/Music');
      INSERT INTO songs VALUES (
        'ms:10', 'El Cantante', 'Héctor Lavoe', 'Comedia',
        'album:comedia::héctor lavoe', 'artist:héctor lavoe', 'Salsa',
        1, 615000, 'FLAC', 35000000, 1700000000, 1700000000,
        '/Music/El Cantante.flac', '/music/el cantante.flac',
        'content://media/external/audio/media/10', 'mediastore', NULL, 'folder:/music'
      );
      INSERT INTO songs_fts VALUES ('ms:10', 'El Cantante', 'Héctor Lavoe', 'Comedia', 'Salsa');
      PRAGMA user_version = 2;
    `);

    initSchema(db);

    const version = db.getFirstSync<{ user_version: number }>("PRAGMA user_version");
    expect(version?.user_version).toBe(CURRENT_SCHEMA_VERSION);
    expect(searchLibrary(db, "hector").songs.map((s) => s.id)).toEqual(["ms:10"]);

    // Updating the song fires the songs_au trigger so FTS reflects the new title immediately
    applyIncrementalScan(db, {
      upsertedSongs: [
        makeSong({
          id: "ms:10",
          title: "Periódico de Ayer",
          artist: "Héctor Lavoe",
          album: "De Ti Depende",
          genre: "Salsa",
          filePath: "/Music/El Cantante.flac",
        }),
      ],
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music"]),
    });

    expect(searchLibrary(db, "cantante").songs).toEqual([]);
    expect(searchLibrary(db, "periodico").songs.map((s) => s.id)).toEqual(["ms:10"]);

    // O(k) batch ID lookup
    const lookup = getSongsByIds(db, ["ms:10", "missing-id", "ms:10"]);
    expect(lookup.size).toBe(1);
    expect(lookup.get("ms:10")?.title).toBe("Periódico de Ayer");

    db.close();
  });
});
