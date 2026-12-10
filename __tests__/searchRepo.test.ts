import {
  applyIncrementalScan,
  deleteSongFromLibrary,
  type PersistableSong,
} from "../src/storage/libraryRepo";
import {
  buildFtsPrefixQuery,
  searchLibrary,
  stripDiacritics,
} from "../src/storage/searchRepo";
import { buildFolderHierarchy, makeFolderId } from "../src/scanner/folderTree";
import { makeAlbumId, makeArtistId } from "../src/scanner/normalizer";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

function makeSong(
  id: string,
  title: string,
  artist: string,
  album: string,
  genre: string
): PersistableSong {
  return {
    id,
    title,
    artist,
    album,
    albumId: makeAlbumId(album, artist),
    artistId: makeArtistId(artist),
    genre,
    durationMs: 210_000,
    codec: "FLAC",
    fileSizeBytes: 15_000_000,
    dateAdded: 1_700_000_000_000,
    modifiedAt: 1_700_000_000_000,
    filePath: `/Music/${genre}/${title}.flac`,
    canonicalPath: `/music/${genre}/${title}.flac`.toLowerCase(),
    uri: `content://media/external/audio/media/${id}`,
    sourceType: "mediastore",
    folderId: makeFolderId(`/Music/${genre}`),
  };
}

describe("searchRepo — FR-5 accent-insensitive FTS5 search", () => {
  it("normalizes diacritics and builds safe FTS5 prefix queries from arbitrary user input", () => {
    expect(stripDiacritics("Canción de Colón")).toBe("cancion de colon");
    expect(buildFtsPrefixQuery("  ")).toBeNull();
    expect(buildFtsPrefixQuery('"""---***')).toBeNull();
    expect(buildFtsPrefixQuery("pedr nav")).toBe('"pedr"* AND "nav"*');
    expect(buildFtsPrefixQuery("Rock & Roll (Live)")).toBe(
      '"rock"* AND "roll"* AND "live"*'
    );
  });

  it("matches accented titles, artists, albums, and genres case- and diacritic-insensitively while typing", () => {
    const db = createRealSqliteDb();
    const songs = [
      makeSong("s1", "Canción de Amor", "Willie Colón", "Siembra Clásica", "Salsa"),
      makeSong("s2", "Pedro Navaja", "Rubén Blades", "Siembra", "Salsa"),
      makeSong("s3", "Bésame Mucho", "Clara Solís", "Música Acústica", "Bolero"),
      makeSong("s4", "Blue in Green", "Miles Davis", "Kind of Blue", "Jazz"),
    ];

    applyIncrementalScan(db, {
      upsertedSongs: songs,
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Salsa", "/Music/Bolero", "/Music/Jazz"]),
    });

    // "cancion" finds "Canción de Amor"
    const rCancion = searchLibrary(db, "cancion");
    expect(rCancion.songs.map((s) => s.id)).toEqual(["s1"]);

    // "colon" finds Willie Colón in both songs and artists (and his album)
    const rColon = searchLibrary(db, "colon");
    expect(rColon.songs.map((s) => s.id)).toEqual(["s1"]);
    expect(rColon.artists.map((a) => a.name)).toEqual(["Willie Colón"]);
    expect(rColon.albums.map((a) => a.title)).toEqual(["Siembra Clásica"]);

    // Live prefix typing across accented album + artist
    const rMusica = searchLibrary(db, "music acust");
    expect(rMusica.songs.map((s) => s.id)).toEqual(["s3"]);
    expect(rMusica.albums.map((a) => a.title)).toEqual(["Música Acústica"]);

    // Genre matching returns matching songs and matching Genre entry
    const rSalsa = searchLibrary(db, "sals");
    expect(rSalsa.songs.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    expect(rSalsa.genres.map((g) => [g.name, g.songCount])).toEqual([["Salsa", 2]]);

    // Punctuation / FTS5 operator characters never throw
    expect(() => searchLibrary(db, 'OR NOT "test"* (foo-bar)')).not.toThrow();

    // Never matches years (no year metadata indexed)
    const rYear = searchLibrary(db, "1978");
    expect(rYear.songs).toEqual([]);
    expect(rYear.albums).toEqual([]);
    expect(rYear.artists).toEqual([]);
    expect(rYear.genres).toEqual([]);

    // Updating & deleting keeps songs_fts in sync immediately
    deleteSongFromLibrary(db, "s1");
    expect(searchLibrary(db, "cancion").songs).toEqual([]);

    db.close();
  });

  it("caps broad 1-letter search results cleanly and searches 1,000+ songs rapidly", () => {
    const db = createRealSqliteDb();
    const bulkSongs: PersistableSong[] = [];
    for (let i = 0; i < 1000; i += 1) {
      bulkSongs.push(
        makeSong(
          `bulk-${i}`,
          `Ambient Track ${i}`,
          `Artist ${i % 80}`,
          `Album ${i % 120}`,
          i % 2 === 0 ? "Ambient" : "Electronic"
        )
      );
    }

    applyIncrementalScan(db, {
      upsertedSongs: bulkSongs,
      removedSongIds: [],
      folders: buildFolderHierarchy(["/Music/Ambient", "/Music/Electronic"]),
    });

    const start = Date.now();
    const broad = searchLibrary(db, "a");
    const elapsedMs = Date.now() - start;

    expect(broad.songs.length).toBe(200);
    expect(broad.albums.length).toBe(50);
    expect(broad.artists.length).toBe(50);
    expect(broad.genres.length).toBe(1);
    expect(elapsedMs).toBeLessThan(250);

    const specific = searchLibrary(db, "ambient track 999");
    expect(specific.songs.map((s) => s.id)).toEqual(["bulk-999"]);

    db.close();
  });
});
