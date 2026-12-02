import type {
  Album,
  Artist,
  Folder,
  Genre,
  Song,
  SongSourceType,
} from "../types/domain";
import type { SqlExecutor } from "./database";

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
  file_path: string;
  uri: string;
  source_type: string;
  artwork_uri: string | null;
  folder_id: string;
}

interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  display_path: string;
  song_count: number;
}

function mapSongRow(row: SongRow): Song {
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

export function upsertFolders(
  db: SqlExecutor,
  folders: Array<Omit<Folder, "songCount">>
): void {
  db.withTransactionSync(() => {
    for (const folder of folders) {
      db.runSync(
        `INSERT INTO folders (id, parent_id, name, display_path)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           parent_id = excluded.parent_id,
           name = excluded.name,
           display_path = excluded.display_path`,
        [folder.id, folder.parentId ?? null, folder.name, folder.displayPath]
      );
    }
  });
}

export function upsertSongs(db: SqlExecutor, songs: Song[]): void {
  db.withTransactionSync(() => {
    for (const song of songs) {
      db.runSync(
        `INSERT INTO songs (
          id, title, artist, album, album_id, artist_id, genre,
          track_number, duration_ms, codec, file_size_bytes, date_added,
          file_path, uri, source_type, artwork_uri, folder_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
          file_path = excluded.file_path,
          uri = excluded.uri,
          source_type = excluded.source_type,
          artwork_uri = excluded.artwork_uri,
          folder_id = excluded.folder_id`,
        [
          song.id,
          song.title,
          song.artist,
          song.album,
          song.albumId,
          song.artistId,
          song.genre,
          song.trackNumber ?? null,
          song.durationMs,
          song.codec,
          song.fileSizeBytes,
          song.dateAdded,
          song.filePath,
          song.uri,
          song.sourceType,
          song.artworkUri ?? null,
          song.folderId,
        ]
      );
    }
  });
}

export function getAllSongs(db: SqlExecutor): Song[] {
  return db
    .getAllSync<SongRow>("SELECT * FROM songs ORDER BY title COLLATE NOCASE ASC")
    .map(mapSongRow);
}

export function getSongsMap(db: SqlExecutor): Map<string, Song> {
  const map = new Map<string, Song>();
  for (const song of getAllSongs(db)) {
    map.set(song.id, song);
  }
  return map;
}

export function getArtists(db: SqlExecutor): Artist[] {
  const rows = db.getAllSync<{
    id: string;
    name: string;
    primary_genre: string;
    album_count: number;
    song_count: number;
    artwork_uri: string | null;
  }>(
    `SELECT
       artist_id AS id,
       artist AS name,
       COALESCE(MIN(genre), 'Unknown Genre') AS primary_genre,
       COUNT(DISTINCT album_id) AS album_count,
       COUNT(*) AS song_count,
       MAX(artwork_uri) AS artwork_uri
     FROM songs
     GROUP BY artist_id, artist
     ORDER BY artist COLLATE NOCASE ASC`
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    primaryGenre: r.primary_genre,
    albumCount: r.album_count,
    songCount: r.song_count,
    artworkUri: r.artwork_uri ?? undefined,
  }));
}

export function getSongsByArtist(db: SqlExecutor, artistId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      "SELECT * FROM songs WHERE artist_id = ? ORDER BY album COLLATE NOCASE ASC, CASE WHEN track_number IS NULL THEN 1 ELSE 0 END, track_number ASC, title COLLATE NOCASE ASC",
      [artistId]
    )
    .map(mapSongRow);
}

export function getAlbums(db: SqlExecutor): Album[] {
  const rows = db.getAllSync<{
    id: string;
    title: string;
    artist: string;
    genre: string;
    song_count: number;
    total_duration_ms: number;
    artwork_uri: string | null;
  }>(
    `SELECT
       album_id AS id,
       album AS title,
       artist AS artist,
       COALESCE(MIN(genre), 'Unknown Genre') AS genre,
       COUNT(*) AS song_count,
       SUM(duration_ms) AS total_duration_ms,
       MAX(artwork_uri) AS artwork_uri
     FROM songs
     GROUP BY album_id, album, artist
     ORDER BY album COLLATE NOCASE ASC`
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    artist: r.artist,
    genre: r.genre,
    songCount: r.song_count,
    totalDurationMs: r.total_duration_ms,
    artworkUri: r.artwork_uri ?? undefined,
  }));
}

export function getSongsByAlbum(db: SqlExecutor, albumId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      "SELECT * FROM songs WHERE album_id = ? ORDER BY CASE WHEN track_number IS NULL THEN 1 ELSE 0 END, track_number ASC, title COLLATE NOCASE ASC",
      [albumId]
    )
    .map(mapSongRow);
}

export function getGenres(db: SqlExecutor): Genre[] {
  const rows = db.getAllSync<{ name: string; song_count: number }>(
    `SELECT genre AS name, COUNT(*) AS song_count
     FROM songs
     GROUP BY genre
     ORDER BY song_count DESC, genre COLLATE NOCASE ASC`
  );
  return rows.map((r) => ({
    id: encodeURIComponent(r.name),
    name: r.name,
    songCount: r.song_count,
  }));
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
  const rows = db.getAllSync<FolderRow>(
    `SELECT f.id, f.parent_id, f.name, f.display_path, COUNT(s.id) AS song_count
     FROM folders f
     INNER JOIN songs s ON s.folder_id = f.id
     GROUP BY f.id, f.parent_id, f.name, f.display_path
     HAVING COUNT(s.id) > 0
     ORDER BY f.display_path COLLATE NOCASE ASC`
  );
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_id ?? undefined,
    name: r.name,
    displayPath: r.display_path,
    songCount: r.song_count,
  }));
}

export function clearLibrary(db: SqlExecutor): void {
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM songs");
    db.runSync("DELETE FROM folders");
  });
}

export function getSongsByFolder(db: SqlExecutor, folderId: string): Song[] {
  return db
    .getAllSync<SongRow>(
      "SELECT * FROM songs WHERE folder_id = ? ORDER BY title COLLATE NOCASE ASC",
      [folderId]
    )
    .map(mapSongRow);
}
