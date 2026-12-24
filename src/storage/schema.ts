export type SqlParam = string | number | null;

export interface AsyncSqlExecutor {
  runAsync(source: string, params?: SqlParam[]): Promise<void>;
  getFirstAsync<T>(source: string, params?: SqlParam[]): Promise<T | null>;
  getAllAsync<T>(source: string, params?: SqlParam[]): Promise<T[]>;
}

export interface SqlExecutor {
  execSync(source: string): void;
  runSync(source: string, params?: SqlParam[]): void;
  getFirstSync<T>(source: string, params?: SqlParam[]): T | null;
  getAllSync<T>(source: string, params?: SqlParam[]): T[];
  withTransactionSync(task: () => void): void;
  runAsync?(source: string, params?: SqlParam[]): Promise<void>;
  getFirstAsync?<T>(source: string, params?: SqlParam[]): Promise<T | null>;
  getAllAsync?<T>(source: string, params?: SqlParam[]): Promise<T[]>;
  withExclusiveTransactionAsync?(
    task: (txn: AsyncSqlExecutor) => Promise<void>
  ): Promise<void>;
}

export function dbRunAsync(
  db: SqlExecutor,
  source: string,
  params: SqlParam[] = []
): Promise<void> {
  if (db.runAsync) {
    return db.runAsync(source, params);
  }
  db.runSync(source, params);
  return Promise.resolve();
}

export function dbGetFirstAsync<T>(
  db: SqlExecutor,
  source: string,
  params: SqlParam[] = []
): Promise<T | null> {
  if (db.getFirstAsync) {
    return db.getFirstAsync<T>(source, params);
  }
  return Promise.resolve(db.getFirstSync<T>(source, params));
}

export function dbGetAllAsync<T>(
  db: SqlExecutor,
  source: string,
  params: SqlParam[] = []
): Promise<T[]> {
  if (db.getAllAsync) {
    return db.getAllAsync<T>(source, params);
  }
  return Promise.resolve(db.getAllSync<T>(source, params));
}

export function dbWithTransactionAsync(
  db: SqlExecutor,
  task: (txn: AsyncSqlExecutor) => Promise<void>
): Promise<void> {
  if (db.withExclusiveTransactionAsync) {
    return db.withExclusiveTransactionAsync(task);
  }
  // Fallback for sync-only test executors (runs synchronously inside a transaction)
  let asyncErr: unknown = null;
  let completedSync = false;
  db.withTransactionSync(() => {
    const syncTxn: AsyncSqlExecutor = {
      runAsync(source, params = []) {
        db.runSync(source, params);
        return Promise.resolve();
      },
      getFirstAsync<T>(source: string, params: SqlParam[] = []) {
        return Promise.resolve(db.getFirstSync<T>(source, params));
      },
      getAllAsync<T>(source: string, params: SqlParam[] = []) {
        return Promise.resolve(db.getAllSync<T>(source, params));
      },
    };
    const promise = task(syncTxn);
    promise.then(
      () => {
        completedSync = true;
      },
      (err) => {
        asyncErr = err;
      }
    );
  });
  if (asyncErr) {
    return Promise.reject(asyncErr);
  }
  return completedSync ? Promise.resolve() : Promise.resolve();
}

export const CURRENT_SCHEMA_VERSION = 5;

const CONNECTION_PRAGMAS_SQL = `
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -8000;
PRAGMA foreign_keys = ON;
`;

const BASE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY NOT NULL,
  parent_id TEXT,
  name TEXT NOT NULL,
  display_path TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS songs (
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
  modified_at INTEGER NOT NULL DEFAULT 0,
  file_path TEXT NOT NULL,
  canonical_path TEXT NOT NULL DEFAULT '',
  uri TEXT NOT NULL,
  source_type TEXT NOT NULL,
  artwork_uri TEXT,
  folder_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS saf_trees (
  tree_uri TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  display_path TEXT NOT NULL,
  added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS playback_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  current_song_id TEXT,
  is_playing INTEGER NOT NULL DEFAULT 0,
  position_ms INTEGER NOT NULL DEFAULT 0,
  shuffle_enabled INTEGER NOT NULL DEFAULT 0,
  repeat_mode TEXT NOT NULL DEFAULT 'off',
  source_type TEXT NOT NULL DEFAULT 'library',
  source_label TEXT NOT NULL DEFAULT 'Library',
  history_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS queue_items (
  position INTEGER PRIMARY KEY NOT NULL,
  queue_item_id TEXT NOT NULL UNIQUE,
  song_id TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recent_searches (
  query TEXT PRIMARY KEY NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS app_preferences (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

const V4_INDEXES_AND_FTS_SQL = `
DROP INDEX IF EXISTS idx_songs_album;
DROP INDEX IF EXISTS idx_songs_artist;

CREATE INDEX IF NOT EXISTS idx_songs_genre ON songs(genre);
CREATE INDEX IF NOT EXISTS idx_songs_genre_title ON songs(genre, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_folder ON songs(folder_id);
CREATE INDEX IF NOT EXISTS idx_songs_folder_title ON songs(folder_id, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_date_added ON songs(date_added DESC, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_duration ON songs(duration_ms ASC, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_title_artist ON songs(title COLLATE NOCASE ASC, artist COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_album_genre ON songs(album_id, genre);
CREATE INDEX IF NOT EXISTS idx_songs_artist_genre ON songs(artist_id, genre);
CREATE INDEX IF NOT EXISTS idx_songs_album_track ON songs(album_id, track_number ASC, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_artist_album ON songs(artist_id, album COLLATE NOCASE ASC, track_number ASC, title COLLATE NOCASE ASC);
CREATE INDEX IF NOT EXISTS idx_songs_canonical_path ON songs(canonical_path);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);

CREATE VIRTUAL TABLE IF NOT EXISTS songs_fts USING fts5(
  title,
  artist,
  album,
  genre,
  content='songs',
  content_rowid='rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER IF NOT EXISTS songs_ai AFTER INSERT ON songs BEGIN
  INSERT INTO songs_fts(rowid, title, artist, album, genre)
  VALUES (new.rowid, new.title, new.artist, new.album, new.genre);
END;

CREATE TRIGGER IF NOT EXISTS songs_ad AFTER DELETE ON songs BEGIN
  INSERT INTO songs_fts(songs_fts, rowid, title, artist, album, genre)
  VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.genre);
END;

CREATE TRIGGER IF NOT EXISTS songs_au AFTER UPDATE OF title, artist, album, genre ON songs BEGIN
  INSERT INTO songs_fts(songs_fts, rowid, title, artist, album, genre)
  VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.genre);
  INSERT INTO songs_fts(rowid, title, artist, album, genre)
  VALUES (new.rowid, new.title, new.artist, new.album, new.genre);
END;
`;

interface TableInfoRow {
  name: string;
}

function getSchemaVersion(db: SqlExecutor): number {
  const row = db.getFirstSync<{ user_version: number }>("PRAGMA user_version");
  return row?.user_version ?? 0;
}

function migrateSongsTableColumnsIfNeeded(db: SqlExecutor): void {
  const cols = db.getAllSync<TableInfoRow>("PRAGMA table_info(songs)");
  const colNames = new Set(cols.map((c) => c.name));

  if (!colNames.has("modified_at")) {
    db.execSync(
      "ALTER TABLE songs ADD COLUMN modified_at INTEGER NOT NULL DEFAULT 0;"
    );
  }
  if (!colNames.has("canonical_path")) {
    db.execSync(
      "ALTER TABLE songs ADD COLUMN canonical_path TEXT NOT NULL DEFAULT '';"
    );
    db.execSync(
      "UPDATE songs SET canonical_path = LOWER(file_path) WHERE canonical_path = '';"
    );
  }
}

export function rebuildSongsFts(db: SqlExecutor): void {
  db.withTransactionSync(() => {
    db.runSync("INSERT INTO songs_fts(songs_fts) VALUES ('rebuild')");
  });
}

export function initSchema(db: SqlExecutor): void {
  db.execSync(CONNECTION_PRAGMAS_SQL);
  const version = getSchemaVersion(db);

  // Fast path: skip parsing 20+ DDL statements on warm/subsequent app launches
  if (version >= CURRENT_SCHEMA_VERSION) {
    return;
  }

  db.execSync(BASE_SCHEMA_SQL);

  if (version < 3) {
    migrateSongsTableColumnsIfNeeded(db);
    // Replace legacy v2 standalone songs_fts (song_id UNINDEXED) with external-content FTS5 + triggers
    db.execSync(`
      DROP TRIGGER IF EXISTS songs_ai;
      DROP TRIGGER IF EXISTS songs_ad;
      DROP TRIGGER IF EXISTS songs_au;
      DROP TABLE IF EXISTS songs_fts;
    `);
    db.execSync(V4_INDEXES_AND_FTS_SQL);
    rebuildSongsFts(db);
  } else if (version < 4) {
    // v3 -> v4: drop redundant prefix indexes, add genre/folder covering indexes & recent_searches table
    db.execSync(V4_INDEXES_AND_FTS_SQL);
  }
  // v4 -> v5: app_preferences table is already ensured by BASE_SCHEMA_SQL above

  db.execSync(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
}
