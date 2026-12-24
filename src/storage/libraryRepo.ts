import type {
  Album,
  Artist,
  Folder,
  Genre,
  Song,
  SongSourceType,
} from "../types/domain";
import {
  dbGetAllAsync,
  dbGetFirstAsync,
  dbRunAsync,
  dbWithTransactionAsync,
  type AsyncSqlExecutor,
  type SqlExecutor,
  type SqlParam,
} from "./schema";

export type SongSortOrder = "az" | "recent" | "duration";

export interface PersistableSong extends Song {
  modifiedAt?: number;
  canonicalPath?: string;
}

export interface IndexedSongSnapshot {
  id: string;
  uri: string;
  sourceType: SongSourceType;
  canonicalPath: string;
  fileSizeBytes: number;
  modifiedAt: number;
  artworkUri?: string;
}

export interface IncrementalScanCommit {
  upsertedSongs: PersistableSong[];
  removedSongIds: string[];
  folders: Array<Omit<Folder, "songCount">>;
}

interface SongRow {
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

interface AlbumRow {
  id: string;
  title: string;
  artist: string;
  genre: string;
  song_count: number;
  total_duration_ms: number;
  artwork_uri: string | null;
}

interface ArtistRow {
  id: string;
  name: string;
  primary_genre: string;
  album_count: number;
  song_count: number;
  artwork_uri: string | null;
}

interface GenreRow {
  name: string;
  song_count: number;
}

interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  display_path: string;
  song_count: number;
}

export function mapSongRow(row: SongRow): Song {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    album: row.album,
    albumId: row.album_id,
    artistId: row.artist_id,
    genre: row.genre,
    trackNumber: row.track_number ?? undefined,
    durationMs: row.duration_ms,
    codec: row.codec,
    fileSizeBytes: row.file_size_bytes,
    dateAdded: row.date_added,
    filePath: row.file_path,
    uri: row.uri,
    sourceType: (row.source_type === "saf" ? "saf" : "mediastore") as SongSourceType,
    artworkUri: row.artwork_uri ?? undefined,
    folderId: row.folder_id,
  };
}

function mapAlbumRow(row: AlbumRow): Album {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    genre: row.genre,
    songCount: row.song_count,
    totalDurationMs: row.total_duration_ms,
    artworkUri: row.artwork_uri ?? undefined,
  };
}

function mapArtistRow(row: ArtistRow): Artist {
  return {
    id: row.id,
    name: row.name,
    primaryGenre: row.primary_genre,
    albumCount: row.album_count,
    songCount: row.song_count,
    artworkUri: row.artwork_uri ?? undefined,
  };
}

function mapGenreRow(row: GenreRow): Genre {
  return {
    id: encodeURIComponent(row.name),
    name: row.name,
    songCount: row.song_count,
  };
}

function mapFolderRow(row: FolderRow): Folder {
  return {
    id: row.id,
    parentId: row.parent_id ?? undefined,
    name: row.name,
    displayPath: row.display_path,
    songCount: row.song_count,
  };
}

const SQLITE_IN_CHUNK_SIZE = 400;

function buildAlbumsQuery(options?: {
  cteWhere?: string;
  outerWhere?: string;
  orderBy?: string;
}): string {
  const cteWhere = options?.cteWhere ? `WHERE ${options.cteWhere}` : "";
  const outerWhere = options?.outerWhere ? `WHERE ${options.outerWhere}` : "";
  const orderBy = options?.orderBy ? `ORDER BY ${options.orderBy}` : "";

  return `
WITH album_genres AS (
  SELECT
    album_id,
    genre,
    ROW_NUMBER() OVER (
      PARTITION BY album_id
      ORDER BY
        CASE WHEN genre = 'Unknown Genre' THEN 1 ELSE 0 END ASC,
        COUNT(*) DESC,
        genre COLLATE NOCASE ASC
    ) AS rn
  FROM songs
  ${cteWhere}
  GROUP BY album_id, genre
)
SELECT
  s.album_id AS id,
  s.album AS title,
  s.artist AS artist,
  COALESCE(ag.genre, 'Unknown Genre') AS genre,
  COUNT(*) AS song_count,
  SUM(s.duration_ms) AS total_duration_ms,
  MAX(s.artwork_uri) AS artwork_uri
FROM songs s
LEFT JOIN album_genres ag ON ag.album_id = s.album_id AND ag.rn = 1
${outerWhere}
GROUP BY s.album_id, s.album, s.artist
${orderBy}
`;
}

function buildArtistsQuery(options?: {
  cteWhere?: string;
  outerWhere?: string;
  orderBy?: string;
}): string {
  const cteWhere = options?.cteWhere ? `WHERE ${options.cteWhere}` : "";
  const outerWhere = options?.outerWhere ? `WHERE ${options.outerWhere}` : "";
  const orderBy = options?.orderBy ? `ORDER BY ${options.orderBy}` : "";

  return `
WITH artist_genres AS (
  SELECT
    artist_id,
    genre,
    ROW_NUMBER() OVER (
      PARTITION BY artist_id
      ORDER BY
        CASE WHEN genre = 'Unknown Genre' THEN 1 ELSE 0 END ASC,
        COUNT(*) DESC,
        genre COLLATE NOCASE ASC
    ) AS rn
  FROM songs
  ${cteWhere}
  GROUP BY artist_id, genre
)
SELECT
  s.artist_id AS id,
  s.artist AS name,
  COALESCE(ag.genre, 'Unknown Genre') AS primary_genre,
  COUNT(DISTINCT s.album_id) AS album_count,
  COUNT(*) AS song_count,
  MAX(s.artwork_uri) AS artwork_uri
FROM songs s
LEFT JOIN artist_genres ag ON ag.artist_id = s.artist_id AND ag.rn = 1
${outerWhere}
GROUP BY s.artist_id, s.artist
${orderBy}
`;
}

const UPSERT_FOLDER_SQL = `INSERT INTO folders (id, parent_id, name, display_path)
 VALUES (?, ?, ?, ?)
 ON CONFLICT(id) DO UPDATE SET
   parent_id = excluded.parent_id,
   name = excluded.name,
   display_path = excluded.display_path`;

const UPSERT_SONG_SQL = `INSERT INTO songs (
  id, title, artist, album, album_id, artist_id, genre,
  track_number, duration_ms, codec, file_size_bytes, date_added,
  modified_at, file_path, canonical_path, uri, source_type,
  artwork_uri, folder_id
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  artist = excluded.artist,
  album = excluded.album,
  album_id = excluded.album_id,
  artist_id = excluded.artist_id,
  genre = excluded.genre,
  track_number = excluded.track_number,
  duration_ms = excluded.duration_ms,
  codec = excluded.codec,
  file_size_bytes = excluded.file_size_bytes,
  date_added = excluded.date_added,
  modified_at = excluded.modified_at,
  file_path = excluded.file_path,
  canonical_path = excluded.canonical_path,
  uri = excluded.uri,
  source_type = excluded.source_type,
  artwork_uri = excluded.artwork_uri,
  folder_id = excluded.folder_id`;

const PRUNE_ORPHAN_FOLDERS_SQL = `
  WITH RECURSIVE active_folders(id) AS (
    SELECT DISTINCT folder_id FROM songs
    UNION
    SELECT f.parent_id
    FROM folders f
    INNER JOIN active_folders af ON f.id = af.id
    WHERE f.parent_id IS NOT NULL
  )
  DELETE FROM folders WHERE id NOT IN (SELECT id FROM active_folders)
`;

function buildSongParams(song: PersistableSong): SqlParam[] {
  const modifiedAt = Math.round(song.modifiedAt ?? 0);
  const canonicalPath = (song.canonicalPath ?? song.filePath).toLowerCase();
  return [
    song.id,
    song.title,
    song.artist,
    song.album,
    song.albumId,
    song.artistId,
    song.genre,
    song.trackNumber ?? null,
    Math.max(0, Math.round(song.durationMs)),
    song.codec,
    Math.max(0, Math.round(song.fileSizeBytes)),
    Math.round(song.dateAdded),
    modifiedAt,
    song.filePath,
    canonicalPath,
    song.uri,
    song.sourceType,
    song.artworkUri ?? null,
    song.folderId,
  ];
}

function upsertFolderRow(
  db: SqlExecutor,
  folder: Omit<Folder, "songCount">
): void {
  db.runSync(UPSERT_FOLDER_SQL, [
    folder.id,
    folder.parentId ?? null,
    folder.name,
    folder.displayPath,
  ]);
}

function upsertSongRowAndFts(db: SqlExecutor, song: PersistableSong): void {
  db.runSync(UPSERT_SONG_SQL, buildSongParams(song));
  // External-content songs_fts is kept in sync automatically via SQLite triggers (songs_ai / songs_au).
}

export function pruneOrphanFolders(db: SqlExecutor): void {
  db.runSync(PRUNE_ORPHAN_FOLDERS_SQL);
}

export function upsertFolders(
  db: SqlExecutor,
  folders: Array<Omit<Folder, "songCount">>
): void {
  if (folders.length === 0) {
    return;
  }
  db.withTransactionSync(() => {
    for (const folder of folders) {
      upsertFolderRow(db, folder);
    }
  });
}

export function upsertSongs(db: SqlExecutor, songs: PersistableSong[]): void {
  if (songs.length === 0) {
    return;
  }
  db.withTransactionSync(() => {
    for (const song of songs) {
      upsertSongRowAndFts(db, song);
    }
  });
}

export function applyIncrementalScan(
  db: SqlExecutor,
  commit: IncrementalScanCommit
): void {
  db.withTransactionSync(() => {
    for (const folder of commit.folders) {
      upsertFolderRow(db, folder);
    }
    for (let i = 0; i < commit.removedSongIds.length; i += SQLITE_IN_CHUNK_SIZE) {
      const chunk = commit.removedSongIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      db.runSync(`DELETE FROM songs WHERE id IN (${placeholders})`, chunk);
    }
    for (const song of commit.upsertedSongs) {
      upsertSongRowAndFts(db, song);
    }
    pruneOrphanFolders(db);
  });
}

export async function applyIncrementalScanAsync(
  db: SqlExecutor,
  commit: IncrementalScanCommit,
  options?: { pruneOrphans?: boolean }
): Promise<void> {
  const shouldPrune = options?.pruneOrphans ?? true;
  await dbWithTransactionAsync(db, async (txn: AsyncSqlExecutor) => {
    for (const folder of commit.folders) {
      await txn.runAsync(UPSERT_FOLDER_SQL, [
        folder.id,
        folder.parentId ?? null,
        folder.name,
        folder.displayPath,
      ]);
    }
    for (let i = 0; i < commit.removedSongIds.length; i += SQLITE_IN_CHUNK_SIZE) {
      const chunk = commit.removedSongIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
      const placeholders = chunk.map(() => "?").join(", ");
      await txn.runAsync(`DELETE FROM songs WHERE id IN (${placeholders})`, chunk);
    }
    for (const song of commit.upsertedSongs) {
      await txn.runAsync(UPSERT_SONG_SQL, buildSongParams(song));
    }
    if (shouldPrune) {
      await txn.runAsync(PRUNE_ORPHAN_FOLDERS_SQL);
    }
  });
}

export function deleteSongFromLibrary(db: SqlExecutor, songId: string): void {
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM songs WHERE id = ?", [songId]);
    pruneOrphanFolders(db);
  });
}

export function clearLibrary(db: SqlExecutor): void {
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM songs");
    db.runSync("DELETE FROM folders");
  });
}

export function getSongs(
  db: SqlExecutor,
  sort: SongSortOrder = "az"
): Song[] {
  const orderBy = songOrderByClause(sort);
  return db
    .getAllSync<SongRow>(`SELECT * FROM songs ORDER BY ${orderBy}`)
    .map(mapSongRow);
}

export async function getSongsAsync(
  db: SqlExecutor,
  sort: SongSortOrder = "az"
): Promise<Song[]> {
  const orderBy = songOrderByClause(sort);
  const rows = await dbGetAllAsync<SongRow>(
    db,
    `SELECT * FROM songs ORDER BY ${orderBy}`
  );
  return rows.map(mapSongRow);
}

function songOrderByClause(sort: SongSortOrder): string {
  if (sort === "recent") {
    return "date_added DESC, title COLLATE NOCASE ASC";
  }
  if (sort === "duration") {
    return "duration_ms ASC, title COLLATE NOCASE ASC";
  }
  return "title COLLATE NOCASE ASC, artist COLLATE NOCASE ASC";
}

export function getAllSongs(db: SqlExecutor): Song[] {
  return getSongs(db, "az");
}

export function getSongById(db: SqlExecutor, id: string): Song | null {
  const row = db.getFirstSync<SongRow>("SELECT * FROM songs WHERE id = ?", [id]);
  return row ? mapSongRow(row) : null;
}

export function getSongCount(db: SqlExecutor): number {
  const row = db.getFirstSync<{ count: number }>(
    "SELECT COUNT(*) AS count FROM songs"
  );
  return row?.count ?? 0;
}

export async function getSongCountAsync(db: SqlExecutor): Promise<number> {
  const row = await dbGetFirstAsync<{ count: number }>(
    db,
    "SELECT COUNT(*) AS count FROM songs"
  );
  return row?.count ?? 0;
}

export function getSongsByIds(db: SqlExecutor, ids: string[]): Map<string, Song> {
  const map = new Map<string, Song>();
  if (ids.length === 0) {
    return map;
  }
  const uniqueIds = Array.from(new Set(ids));
  for (let i = 0; i < uniqueIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = db.getAllSync<SongRow>(
      `SELECT * FROM songs WHERE id IN (${placeholders})`,
      chunk
    );
    for (const row of rows) {
      const song = mapSongRow(row);
      map.set(song.id, song);
    }
  }
  return map;
}

export function getSongsMap(db: SqlExecutor): Map<string, Song> {
  const map = new Map<string, Song>();
  for (const song of getAllSongs(db)) {
    map.set(song.id, song);
  }
  return map;
}

export function getIndexedSongSnapshots(db: SqlExecutor): IndexedSongSnapshot[] {
  const rows = db.getAllSync<{
    id: string;
    uri: string;
    source_type: string;
    canonical_path: string;
    file_size_bytes: number;
    modified_at: number;
    artwork_uri: string | null;
  }>(
    `SELECT id, uri, source_type, canonical_path, file_size_bytes, modified_at, artwork_uri
     FROM songs`
  );
  return rows.map((r) => ({
    id: r.id,
    uri: r.uri,
    sourceType: (r.source_type === "saf" ? "saf" : "mediastore") as SongSourceType,
    canonicalPath: r.canonical_path,
    fileSizeBytes: r.file_size_bytes,
    modifiedAt: r.modified_at,
    artworkUri: r.artwork_uri ?? undefined,
  }));
}

export async function getIndexedSongSnapshotsAsync(
  db: SqlExecutor
): Promise<IndexedSongSnapshot[]> {
  const rows = await dbGetAllAsync<{
    id: string;
    uri: string;
    source_type: string;
    canonical_path: string;
    file_size_bytes: number;
    modified_at: number;
    artwork_uri: string | null;
  }>(
    db,
    `SELECT id, uri, source_type, canonical_path, file_size_bytes, modified_at, artwork_uri
     FROM songs`
  );
  return rows.map((r) => ({
    id: r.id,
    uri: r.uri,
    sourceType: (r.source_type === "saf" ? "saf" : "mediastore") as SongSourceType,
    canonicalPath: r.canonical_path,
    fileSizeBytes: r.file_size_bytes,
    modifiedAt: r.modified_at,
    artworkUri: r.artwork_uri ?? undefined,
  }));
}

export function getActiveArtworkUris(db: SqlExecutor): string[] {
  return db
    .getAllSync<{ artwork_uri: string }>(
      "SELECT DISTINCT artwork_uri FROM songs WHERE artwork_uri IS NOT NULL AND artwork_uri != ''"
    )
    .map((r) => r.artwork_uri);
}

export async function getActiveArtworkUrisAsync(
  db: SqlExecutor
): Promise<string[]> {
  const rows = await dbGetAllAsync<{ artwork_uri: string }>(
    db,
    "SELECT DISTINCT artwork_uri FROM songs WHERE artwork_uri IS NOT NULL AND artwork_uri != ''"
  );
  return rows.map((r) => r.artwork_uri);
}

export function getAlbums(db: SqlExecutor): Album[] {
  return db
    .getAllSync<AlbumRow>(
      buildAlbumsQuery({
        orderBy: "s.album COLLATE NOCASE ASC, s.artist COLLATE NOCASE ASC",
      })
    )
    .map(mapAlbumRow);
}

export function getAlbumById(db: SqlExecutor, albumId: string): Album | null {
  const row = db.getFirstSync<AlbumRow>(
    buildAlbumsQuery({
      cteWhere: "album_id = ?",
      outerWhere: "s.album_id = ?",
    }),
    [albumId, albumId]
  );
  return row ? mapAlbumRow(row) : null;
}

export function getAlbumsByIds(db: SqlExecutor, albumIds: string[]): Album[] {
  if (albumIds.length === 0) {
    return [];
  }
  const uniqueIds = Array.from(new Set(albumIds));
  const results: Album[] = [];
  for (let i = 0; i < uniqueIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = db.getAllSync<AlbumRow>(
      buildAlbumsQuery({
        cteWhere: `album_id IN (${placeholders})`,
        outerWhere: `s.album_id IN (${placeholders})`,
        orderBy: "s.album COLLATE NOCASE ASC, s.artist COLLATE NOCASE ASC",
      }),
      [...chunk, ...chunk]
    );
    for (const row of rows) {
      results.push(mapAlbumRow(row));
    }
  }
  if (uniqueIds.length > SQLITE_IN_CHUNK_SIZE) {
    results.sort(
      (a, b) =>
        a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) ||
        a.artist.localeCompare(b.artist, undefined, { sensitivity: "base" })
    );
  }
  return results;
}

export function getAlbumsByArtist(db: SqlExecutor, artistId: string): Album[] {
  return db
    .getAllSync<AlbumRow>(
      buildAlbumsQuery({
        cteWhere: "artist_id = ?",
        outerWhere: "s.artist_id = ?",
        orderBy: "s.album COLLATE NOCASE ASC",
      }),
      [artistId, artistId]
    )
    .map(mapAlbumRow);
}

export function getSongsByAlbum(db: SqlExecutor, albumId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      `SELECT * FROM songs
       WHERE album_id = ?
       ORDER BY CASE WHEN track_number IS NULL THEN 1 ELSE 0 END ASC,
                track_number ASC,
                title COLLATE NOCASE ASC`,
      [albumId]
    )
    .map(mapSongRow);
}

export function getArtists(db: SqlExecutor): Artist[] {
  return db
    .getAllSync<ArtistRow>(
      buildArtistsQuery({
        orderBy: "s.artist COLLATE NOCASE ASC",
      })
    )
    .map(mapArtistRow);
}

export function getArtistById(db: SqlExecutor, artistId: string): Artist | null {
  const row = db.getFirstSync<ArtistRow>(
    buildArtistsQuery({
      cteWhere: "artist_id = ?",
      outerWhere: "s.artist_id = ?",
    }),
    [artistId, artistId]
  );
  return row ? mapArtistRow(row) : null;
}

export function getArtistsByIds(db: SqlExecutor, artistIds: string[]): Artist[] {
  if (artistIds.length === 0) {
    return [];
  }
  const uniqueIds = Array.from(new Set(artistIds));
  const results: Artist[] = [];
  for (let i = 0; i < uniqueIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = db.getAllSync<ArtistRow>(
      buildArtistsQuery({
        cteWhere: `artist_id IN (${placeholders})`,
        outerWhere: `s.artist_id IN (${placeholders})`,
        orderBy: "s.artist COLLATE NOCASE ASC",
      }),
      [...chunk, ...chunk]
    );
    for (const row of rows) {
      results.push(mapArtistRow(row));
    }
  }
  if (uniqueIds.length > SQLITE_IN_CHUNK_SIZE) {
    results.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
  }
  return results;
}

export function getSongsByArtist(db: SqlExecutor, artistId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      `SELECT * FROM songs
       WHERE artist_id = ?
       ORDER BY album COLLATE NOCASE ASC,
                CASE WHEN track_number IS NULL THEN 1 ELSE 0 END ASC,
                track_number ASC,
                title COLLATE NOCASE ASC`,
      [artistId]
    )
    .map(mapSongRow);
}

export function getGenres(db: SqlExecutor): Genre[] {
  return db
    .getAllSync<GenreRow>(
      `SELECT genre AS name, COUNT(*) AS song_count
       FROM songs
       GROUP BY genre
       ORDER BY song_count DESC, genre COLLATE NOCASE ASC`
    )
    .map(mapGenreRow);
}

export function getGenreById(db: SqlExecutor, genreId: string): Genre | null {
  const genreName = decodeURIComponent(genreId);
  const row = db.getFirstSync<GenreRow>(
    `SELECT genre AS name, COUNT(*) AS song_count
     FROM songs
     WHERE genre = ?
     GROUP BY genre`,
    [genreName]
  );
  return row ? mapGenreRow(row) : null;
}

export function getGenresByNames(db: SqlExecutor, names: string[]): Genre[] {
  if (names.length === 0) {
    return [];
  }
  const placeholders = names.map(() => "?").join(", ");
  return db
    .getAllSync<GenreRow>(
      `SELECT genre AS name, COUNT(*) AS song_count
       FROM songs
       WHERE genre IN (${placeholders})
       GROUP BY genre
       ORDER BY song_count DESC, genre COLLATE NOCASE ASC`,
      names
    )
    .map(mapGenreRow);
}

export function getSongsByGenre(db: SqlExecutor, genreId: string): Song[] {
  const genreName = decodeURIComponent(genreId);
  return db
    .getAllSync<SongRow>(
      "SELECT * FROM songs WHERE genre = ? ORDER BY title COLLATE NOCASE ASC",
      [genreName]
    )
    .map(mapSongRow);
}

export function getFolders(db: SqlExecutor): Folder[] {
  return db
    .getAllSync<FolderRow>(
      `SELECT f.id, f.parent_id, f.name, f.display_path, COUNT(s.id) AS song_count
       FROM folders f
       INNER JOIN songs s ON s.folder_id = f.id
       GROUP BY f.id, f.parent_id, f.name, f.display_path
       HAVING COUNT(s.id) > 0
       ORDER BY f.display_path COLLATE NOCASE ASC`
    )
    .map(mapFolderRow);
}

export function getAllStoredFolders(
  db: SqlExecutor
): Array<Omit<Folder, "songCount">> {
  return db
    .getAllSync<{
      id: string;
      parent_id: string | null;
      name: string;
      display_path: string;
    }>("SELECT id, parent_id, name, display_path FROM folders ORDER BY display_path COLLATE NOCASE ASC")
    .map((r) => ({
      id: r.id,
      parentId: r.parent_id ?? undefined,
      name: r.name,
      displayPath: r.display_path,
    }));
}

export function getFolderById(db: SqlExecutor, folderId: string): Folder | null {
  const row = db.getFirstSync<FolderRow>(
    `SELECT f.id, f.parent_id, f.name, f.display_path, COUNT(s.id) AS song_count
     FROM folders f
     INNER JOIN songs s ON s.folder_id = f.id
     WHERE f.id = ?
     GROUP BY f.id, f.parent_id, f.name, f.display_path
     HAVING COUNT(s.id) > 0`,
    [folderId]
  );
  return row ? mapFolderRow(row) : null;
}

export function getSongsByFolder(db: SqlExecutor, folderId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      "SELECT * FROM songs WHERE folder_id = ? ORDER BY title COLLATE NOCASE ASC",
      [folderId]
    )
    .map(mapSongRow);
}

export async function getAllStoredFoldersAsync(
  db: SqlExecutor
): Promise<Array<Omit<Folder, "songCount">>> {
  const rows = await dbGetAllAsync<{
    id: string;
    parent_id: string | null;
    name: string;
    display_path: string;
  }>(
    db,
    "SELECT id, parent_id, name, display_path FROM folders ORDER BY display_path COLLATE NOCASE ASC"
  );
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id ?? undefined,
    name: r.name,
    displayPath: r.display_path,
  }));
}

let lastRecentSearchTs = 0;

export async function listRecentSearchesAsync(
  db: SqlExecutor,
  limit = 6
): Promise<string[]> {
  const rows = await dbGetAllAsync<{ query: string }>(
    db,
    "SELECT query FROM recent_searches ORDER BY updated_at DESC, rowid DESC LIMIT ?",
    [limit]
  );
  return rows.map((r) => r.query);
}

export async function recordRecentSearchAsync(
  db: SqlExecutor,
  rawQuery: string,
  maxStored = 8
): Promise<void> {
  const cleaned = rawQuery.trim();
  if (cleaned.length < 2) {
    return;
  }
  const now = Math.max(Date.now(), lastRecentSearchTs + 1);
  lastRecentSearchTs = now;
  await dbWithTransactionAsync(db, async (txn) => {
    await txn.runAsync(
      "DELETE FROM recent_searches WHERE LOWER(query) = LOWER(?)",
      [cleaned]
    );
    await txn.runAsync(
      "INSERT INTO recent_searches (query, updated_at) VALUES (?, ?)",
      [cleaned, now]
    );
    await txn.runAsync(
      `DELETE FROM recent_searches
       WHERE query NOT IN (
         SELECT query FROM recent_searches ORDER BY updated_at DESC, rowid DESC LIMIT ?
       )`,
      [maxStored]
    );
  });
}

export async function clearRecentSearchesAsync(db: SqlExecutor): Promise<void> {
  await dbRunAsync(db, "DELETE FROM recent_searches");
}

const UPDATE_SONG_METADATA_SQL = `
UPDATE songs SET
  title = ?,
  artist = ?,
  album = ?,
  album_id = ?,
  artist_id = ?,
  genre = ?,
  track_number = ?,
  file_size_bytes = ?,
  modified_at = ?,
  file_path = ?,
  canonical_path = ?,
  uri = ?,
  artwork_uri = ?
WHERE id = ?
`;

/**
 * Updates a song's metadata, physical file path/URI, and cached artwork in place,
 * preserving its stable Song.id and rowid so FTS5 triggers (`songs_au`) and
 * playback/queue references stay 100% consistent.
 */
export async function updateSongMetadataAsync(
  db: SqlExecutor,
  song: PersistableSong
): Promise<void> {
  const modifiedAt = Math.round(song.modifiedAt ?? Date.now());
  const canonicalPath = (song.canonicalPath ?? song.filePath).toLowerCase();
  await dbRunAsync(db, UPDATE_SONG_METADATA_SQL, [
    song.title,
    song.artist,
    song.album,
    song.albumId,
    song.artistId,
    song.genre,
    song.trackNumber ?? null,
    Math.max(0, Math.round(song.fileSizeBytes)),
    modifiedAt,
    song.filePath,
    canonicalPath,
    song.uri,
    song.artworkUri ?? null,
    song.id,
  ]);
}
