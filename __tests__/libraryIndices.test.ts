import { buildFolderHierarchy, makeFolderId } from "../src/scanner/folderTree";
import { makeAlbumId, makeArtistId } from "../src/scanner/normalizer";
import {
  buildLibraryIndices,
  sortSongsInMemory,
} from "../src/storage/libraryIndices";
import {
  applyIncrementalScan,
  clearRecentSearchesAsync,
  getAlbums,
  getAlbumsByArtist,
  getAllStoredFolders,
  getArtists,
  getFolders,
  getGenres,
  getSongs,
  getSongsByAlbum,
  getSongsByArtist,
  getSongsByFolder,
  getSongsByGenre,
  listRecentSearchesAsync,
  recordRecentSearchAsync,
  type PersistableSong,
} from "../src/storage/libraryRepo";
import { searchLibrary, searchLibraryAsync } from "../src/storage/searchRepo";
import { buildAlphabetSections } from "../src/utils/uiHelpers";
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

describe("libraryIndices — O(1) in-memory parity with SQLite & Search/FastScroller helpers", () => {
  it("matches SQLite getAlbums, getArtists, getGenres, getFolders, and all detail queries identically", () => {
    const db = createRealSqliteDb();
    const songs: PersistableSong[] = [
      makeSong({
        id: "s1",
        title: "Zeta",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Ambient",
        trackNumber: 2,
        durationMs: 180_000,
        dateAdded: 500,
        artworkUri: "file:///art/a.webp",
        filePath: "/Music/Salsa/Classic/Zeta.flac",
      }),
      makeSong({
        id: "s2",
        title: "Alpha",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Salsa",
        trackNumber: 1,
        durationMs: 200_000,
        dateAdded: 700,
        artworkUri: "file:///art/z.webp",
        filePath: "/Music/Salsa/Classic/Alpha.flac",
      }),
      makeSong({
        id: "s3",
        title: "Beta Untagged",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Salsa",
        trackNumber: undefined,
        durationMs: 120_000,
        dateAdded: 600,
        filePath: "/Music/Salsa/Classic/Beta.flac",
      }),
      makeSong({
        id: "s4",
        title: "Aardvark Untagged",
        artist: "Artist A",
        album: "Greatest Hits",
        genre: "Unknown Genre",
        trackNumber: undefined,
        durationMs: 100_000,
        dateAdded: 400,
        filePath: "/Music/Salsa/Classic/Aardvark.flac",
      }),
      makeSong({
        id: "s5",
        title: "Solo",
        artist: "Artist B",
        album: "Greatest Hits",
        genre: "Unknown Genre",
        trackNumber: 1,
        durationMs: 150_000,
        dateAdded: 800,
        filePath: "/Music/Jazz/Solo.flac",
      }),
      makeSong({
        id: "s6",
        title: "Canción de Amor",
        artist: "Artist A",
        album: "Acoustic Nights",
        genre: "Bolero",
        trackNumber: 1,
        durationMs: 260_000,
        dateAdded: 900,
        filePath: "/Music/Bolero/Cancion.flac",
      }),
    ];

    applyIncrementalScan(db, {
      upsertedSongs: songs,
      removedSongIds: [],
      folders: buildFolderHierarchy([
        "/Music/Salsa/Classic",
        "/Music/Jazz",
        "/Music/Bolero",
      ]),
    });

    const loadedSongs = getSongs(db, "az");
    const storedFolders = getAllStoredFolders(db);
    const idx = buildLibraryIndices(loadedSongs, storedFolders);

    // Top-level collections match SQLite 1:1
    expect(idx.albums).toEqual(getAlbums(db));
    expect(idx.artists).toEqual(getArtists(db));
    expect(idx.genres).toEqual(getGenres(db));
    expect(idx.folders).toEqual(getFolders(db));

    // Detail lookups match SQLite 1:1
    for (const album of idx.albums) {
      expect(idx.albumsById.get(album.id)).toEqual(album);
      expect(idx.songsByAlbumId.get(album.id)).toEqual(
        getSongsByAlbum(db, album.id)
      );
    }
    for (const artist of idx.artists) {
      expect(idx.artistsById.get(artist.id)).toEqual(artist);
      expect(idx.albumsByArtistId.get(artist.id)).toEqual(
        getAlbumsByArtist(db, artist.id)
      );
      expect(idx.songsByArtistId.get(artist.id)).toEqual(
        getSongsByArtist(db, artist.id)
      );
    }
    for (const genre of idx.genres) {
      expect(idx.genresById.get(genre.id)).toEqual(genre);
      expect(idx.songsByGenreId.get(genre.id)).toEqual(
        getSongsByGenre(db, genre.id)
      );
    }
    for (const folder of idx.folders) {
      expect(idx.foldersById.get(folder.id)).toEqual(folder);
      expect(idx.songsByFolderId.get(folder.id)).toEqual(
        getSongsByFolder(db, folder.id)
      );
    }

    // In-memory sorting matches SQLite sorting across all 3 sort orders
    expect(sortSongsInMemory(loadedSongs, "az")).toEqual(getSongs(db, "az"));
    expect(sortSongsInMemory(loadedSongs, "recent")).toEqual(
      getSongs(db, "recent")
    );
    expect(sortSongsInMemory(loadedSongs, "duration")).toEqual(
      getSongs(db, "duration")
    );

    db.close();
  });

  it("executes searchLibraryAsync with in-memory entityMaps with 100% parity to SQLite searchLibrary", async () => {
    const db = createRealSqliteDb();
    const songs = [
      makeSong({
        id: "s1",
        title: "Canción Clásica",
        artist: "Willie Colón",
        album: "Siembra",
        genre: "Salsa",
      }),
      makeSong({
        id: "s2",
        title: "Blue in Green",
        artist: "Miles Davis",
        album: "Kind of Blue",
        genre: "Jazz",
      }),
    ];
    applyIncrementalScan(db, {
      upsertedSongs: songs,
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa"]),
    });

    const idx = buildLibraryIndices(getSongs(db, "az"), getAllStoredFolders(db));
    const syncRes = searchLibrary(db, "colon");
    const asyncRes = await searchLibraryAsync(db, "colon", {
      entityMaps: {
        albumsById: idx.albumsById,
        artistsById: idx.artistsById,
        genresByName: idx.genresByName,
      },
    });
    expect(asyncRes).toEqual(syncRes);

    // Persisted recent searches deduplicate case-insensitively and order by most recent
    await recordRecentSearchAsync(db, "Salsa");
    await recordRecentSearchAsync(db, "Jazz");
    await recordRecentSearchAsync(db, "salsa");
    const recents = await listRecentSearchesAsync(db, 4);
    expect(recents).toEqual(["salsa", "Jazz"]);
    await clearRecentSearchesAsync(db);
    expect(await listRecentSearchesAsync(db, 4)).toEqual([]);

    db.close();
  });

  it("computes diacritic-insensitive A-Z fast-scroll buckets accurately", () => {
    const items = [
      { title: "100 Years" },
      { title: "99 Balloons" },
      { title: "Alpha" },
      { title: "Ángel" },
      { title: "Bolero" },
      { title: "Éxodo" },
      { title: "Zeta" },
    ];
    expect(buildAlphabetSections(items, (i) => i.title)).toEqual([
      { letter: "#", index: 0 },
      { letter: "A", index: 2 },
      { letter: "B", index: 4 },
      { letter: "E", index: 5 },
      { letter: "Z", index: 6 },
    ]);
  });
});
