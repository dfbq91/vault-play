import type { Album, Artist, Genre, Song } from "../types/domain";
import { dbGetAllAsync, type SqlExecutor } from "./schema";
import { compareNoCase } from "./libraryIndices";
import {
  getAlbumsByIds,
  getArtistsByIds,
  getGenresByNames,
  mapSongRow,
} from "./libraryRepo";

export interface SearchResults {
  songs: Song[];
  albums: Album[];
  artists: Artist[];
  genres: Genre[];
}

export const EMPTY_SEARCH_RESULTS: SearchResults = {
  songs: [],
  albums: [],
  artists: [],
  genres: [],
};

/**
 * Strips Unicode combining diacritics (NFD) and lowercases text for
 * accent-insensitive matching (e.g. "Canción" -> "cancion").
 */
export function stripDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function tokenizeSearchQuery(rawQuery: string): string[] {
  const stripped = stripDiacritics(rawQuery);
  const matches = stripped.match(/[\p{L}\p{N}]+/gu);
  return matches ? matches.filter((t) => t.length > 0) : [];
}

/**
 * Builds a syntax-safe SQLite FTS5 prefix MATCH expression for live typing.
 * Optionally scopes every token to a specific FTS5 column expression
 * (e.g. "artist", "genre", or "{album artist}").
 */
export function buildFtsPrefixQuery(
  rawQuery: string,
  columnFilter?: string
): string | null {
  const tokens = tokenizeSearchQuery(rawQuery);
  if (tokens.length === 0) {
    return null;
  }

  return tokens
    .map((token) => {
      const escaped = token.replace(/"/g, '""');
      const term = `"${escaped}"*`;
      return columnFilter ? `${columnFilter} : ${term}` : term;
    })
    .join(" AND ");
}

interface SongSearchRow {
  id: string;
  title: string;
  artist: string;
  album: string;
  album_id: string;
  artist_id: string;
  genre: string;
  track_number: number | null;
  duration_ms: number;
  codec: string;
  file_size_bytes: number;
  date_added: number;
  modified_at: number;
  file_path: string;
  canonical_path: string;
  uri: string;
  source_type: string;
  artwork_uri: string | null;
  folder_id: string;
}

export interface SearchEntityMaps {
  albumsById?: Map<string, Album>;
  artistsById?: Map<string, Artist>;
  genresByName?: Map<string, Genre>;
}

export interface SearchOptions {
  songLimit?: number;
  albumLimit?: number;
  artistLimit?: number;
  genreLimit?: number;
  /** Optional in-memory lookup maps to skip secondary SQLite CTE aggregation queries. */
  entityMaps?: SearchEntityMaps;
}

const DEFAULT_SONG_LIMIT = 200;
const DEFAULT_ALBUM_LIMIT = 50;
const DEFAULT_ARTIST_LIMIT = 50;
const DEFAULT_GENRE_LIMIT = 30;

function resolveAlbums(
  db: SqlExecutor,
  albumIds: string[],
  albumsById?: Map<string, Album>
): Album[] {
  if (albumIds.length === 0) return [];
  if (albumsById) {
    const out: Album[] = [];
    for (const id of albumIds) {
      const found = albumsById.get(id);
      if (found) out.push(found);
    }
    out.sort(
      (a, b) =>
        compareNoCase(a.title, b.title) || compareNoCase(a.artist, b.artist)
    );
    return out;
  }
  return getAlbumsByIds(db, albumIds);
}

function resolveArtists(
  db: SqlExecutor,
  artistIds: string[],
  artistsById?: Map<string, Artist>
): Artist[] {
  if (artistIds.length === 0) return [];
  if (artistsById) {
    const out: Artist[] = [];
    for (const id of artistIds) {
      const found = artistsById.get(id);
      if (found) out.push(found);
    }
    out.sort((a, b) => compareNoCase(a.name, b.name));
    return out;
  }
  return getArtistsByIds(db, artistIds);
}

function resolveGenres(
  db: SqlExecutor,
  genreNames: string[],
  genresByName?: Map<string, Genre>
): Genre[] {
  if (genreNames.length === 0) return [];
  if (genresByName) {
    const out: Genre[] = [];
    for (const name of genreNames) {
      const found = genresByName.get(name);
      if (found) out.push(found);
    }
    out.sort(
      (a, b) => b.songCount - a.songCount || compareNoCase(a.name, b.name)
    );
    return out;
  }
  return getGenresByNames(db, genreNames);
}

/**
 * FR-5 accent/diacritic-insensitive live search across song title, artist,
 * album, and genre (never years), returning matching Songs, Albums, Artists,
 * and Genres.
 */
export function searchLibrary(
  db: SqlExecutor,
  rawQuery: string,
  options?: SearchOptions
): SearchResults {
  const allColumnsQuery = buildFtsPrefixQuery(rawQuery);
  if (!allColumnsQuery) {
    return EMPTY_SEARCH_RESULTS;
  }

  const songLimit = options?.songLimit ?? DEFAULT_SONG_LIMIT;
  const albumLimit = options?.albumLimit ?? DEFAULT_ALBUM_LIMIT;
  const artistLimit = options?.artistLimit ?? DEFAULT_ARTIST_LIMIT;
  const genreLimit = options?.genreLimit ?? DEFAULT_GENRE_LIMIT;

  const songRows = db.getAllSync<SongSearchRow>(
    `SELECT s.*
     FROM songs_fts
     INNER JOIN songs s ON s.rowid = songs_fts.rowid
     WHERE songs_fts MATCH ?
     ORDER BY bm25(songs_fts), s.title COLLATE NOCASE ASC
     LIMIT ?`,
    [allColumnsQuery, songLimit]
  );

  const albumQuery = buildFtsPrefixQuery(rawQuery, "{album artist}");
  const albumIds = albumQuery
    ? db
        .getAllSync<{ album_id: string }>(
          `SELECT DISTINCT s.album_id
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [albumQuery, albumLimit]
        )
        .map((r) => r.album_id)
    : [];

  const artistQuery = buildFtsPrefixQuery(rawQuery, "artist");
  const artistIds = artistQuery
    ? db
        .getAllSync<{ artist_id: string }>(
          `SELECT DISTINCT s.artist_id
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [artistQuery, artistLimit]
        )
        .map((r) => r.artist_id)
    : [];

  const genreQuery = buildFtsPrefixQuery(rawQuery, "genre");
  const genreNames = genreQuery
    ? db
        .getAllSync<{ genre: string }>(
          `SELECT DISTINCT s.genre
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [genreQuery, genreLimit]
        )
        .map((r) => r.genre)
    : [];

  return {
    songs: songRows.map(mapSongRow),
    albums: resolveAlbums(db, albumIds, options?.entityMaps?.albumsById),
    artists: resolveArtists(db, artistIds, options?.entityMaps?.artistsById),
    genres: resolveGenres(db, genreNames, options?.entityMaps?.genresByName),
  };
}

/**
 * Asynchronous off-JS-thread variant of `searchLibrary` for live typing in `SearchScreen`.
 * Executes FTS5 queries on SQLite's background thread and hydrates matching Albums,
 * Artists, and Genres directly from in-memory catalog maps when provided.
 */
export async function searchLibraryAsync(
  db: SqlExecutor,
  rawQuery: string,
  options?: SearchOptions
): Promise<SearchResults> {
  const allColumnsQuery = buildFtsPrefixQuery(rawQuery);
  if (!allColumnsQuery) {
    return EMPTY_SEARCH_RESULTS;
  }

  const songLimit = options?.songLimit ?? DEFAULT_SONG_LIMIT;
  const albumLimit = options?.albumLimit ?? DEFAULT_ALBUM_LIMIT;
  const artistLimit = options?.artistLimit ?? DEFAULT_ARTIST_LIMIT;
  const genreLimit = options?.genreLimit ?? DEFAULT_GENRE_LIMIT;

  const albumQuery = buildFtsPrefixQuery(rawQuery, "{album artist}");
  const artistQuery = buildFtsPrefixQuery(rawQuery, "artist");
  const genreQuery = buildFtsPrefixQuery(rawQuery, "genre");

  const [songRows, albumRows, artistRows, genreRows] = await Promise.all([
    dbGetAllAsync<SongSearchRow>(
      db,
      `SELECT s.*
       FROM songs_fts
       INNER JOIN songs s ON s.rowid = songs_fts.rowid
       WHERE songs_fts MATCH ?
       ORDER BY bm25(songs_fts), s.title COLLATE NOCASE ASC
       LIMIT ?`,
      [allColumnsQuery, songLimit]
    ),
    albumQuery
      ? dbGetAllAsync<{ album_id: string }>(
          db,
          `SELECT DISTINCT s.album_id
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [albumQuery, albumLimit]
        )
      : Promise.resolve([]),
    artistQuery
      ? dbGetAllAsync<{ artist_id: string }>(
          db,
          `SELECT DISTINCT s.artist_id
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [artistQuery, artistLimit]
        )
      : Promise.resolve([]),
    genreQuery
      ? dbGetAllAsync<{ genre: string }>(
          db,
          `SELECT DISTINCT s.genre
           FROM songs_fts
           INNER JOIN songs s ON s.rowid = songs_fts.rowid
           WHERE songs_fts MATCH ?
           LIMIT ?`,
          [genreQuery, genreLimit]
        )
      : Promise.resolve([]),
  ]);

  return {
    songs: songRows.map(mapSongRow),
    albums: resolveAlbums(
      db,
      albumRows.map((r) => r.album_id),
      options?.entityMaps?.albumsById
    ),
    artists: resolveArtists(
      db,
      artistRows.map((r) => r.artist_id),
      options?.entityMaps?.artistsById
    ),
    genres: resolveGenres(
      db,
      genreRows.map((r) => r.genre),
      options?.entityMaps?.genresByName
    ),
  };
}
