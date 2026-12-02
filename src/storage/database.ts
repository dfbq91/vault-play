import * as SQLite from "expo-sqlite";

export type SqlParam = string | number | null;

export interface SqlExecutor {
  execSync(source: string): void;
  runSync(source: string, params?: SqlParam[]): void;
  getFirstSync<T>(source: string, params?: SqlParam[]): T | null;
  getAllSync<T>(source: string, params?: SqlParam[]): T[];
  withTransactionSync(task: () => void): void;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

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
  file_path TEXT NOT NULL,
  uri TEXT NOT NULL,
  source_type TEXT NOT NULL,
  artwork_uri TEXT,
  folder_id TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs(artist_id);
CREATE INDEX IF NOT EXISTS idx_songs_album ON songs(album_id);
CREATE INDEX IF NOT EXISTS idx_songs_genre ON songs(genre);
CREATE INDEX IF NOT EXISTS idx_songs_folder ON songs(folder_id);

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
`;

export function initSchema(db: SqlExecutor): void {
  db.execSync(SCHEMA_SQL);
}

let cachedDb: SqlExecutor | null = null;

export function getDatabase(): SqlExecutor {
  if (cachedDb) {
    return cachedDb;
  }

  const raw = SQLite.openDatabaseSync("vaultplay.db");
  const executor: SqlExecutor = {
    execSync(source) {
      raw.execSync(source);
    },
    runSync(source, params = []) {
      raw.runSync(source, params);
    },
    getFirstSync<T>(source: string, params: SqlParam[] = []) {
      return raw.getFirstSync<T>(source, params) ?? null;
    },
    getAllSync<T>(source: string, params: SqlParam[] = []) {
      return raw.getAllSync<T>(source, params);
    },
    withTransactionSync(task) {
      raw.withTransactionSync(task);
    },
  };

  initSchema(executor);
  cachedDb = executor;
  return executor;
}
