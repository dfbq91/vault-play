import * as SQLite from "expo-sqlite";
import {
  CURRENT_SCHEMA_VERSION,
  dbGetAllAsync,
  dbGetFirstAsync,
  dbRunAsync,
  dbWithTransactionAsync,
  initSchema,
  rebuildSongsFts,
  type AsyncSqlExecutor,
  type SqlExecutor,
  type SqlParam,
} from "./schema";

export {
  CURRENT_SCHEMA_VERSION,
  dbGetAllAsync,
  dbGetFirstAsync,
  dbRunAsync,
  dbWithTransactionAsync,
  initSchema,
  rebuildSongsFts,
  type AsyncSqlExecutor,
  type SqlExecutor,
  type SqlParam,
};

let cachedDb: SqlExecutor | null = null;

const ASYNC_CONNECTION_PRAGMAS_SQL = `
PRAGMA busy_timeout = 5000;
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -8000;
PRAGMA foreign_keys = ON;
`;

/**
 * FIFO async mutex to guarantee at most one native expo-sqlite statement
 * executes/finalizes at a time on a given SQLiteDatabase connection.
 * Prevents concurrent Kotlin coroutine calls (e.g. Promise.all) from triggering
 * native exsqlite3_finalize double-free / Scudo aborts on Android.
 */
function createSerialQueue(): <T>(op: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(op: () => Promise<T>): Promise<T> => {
    const next = tail.then(op, op);
    tail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };
}

export function getDatabase(): SqlExecutor {
  if (cachedDb) {
    return cachedDb;
  }

  // Keep sync JS-thread reads and async Kotlin-coroutine queries on separate
  // WAL connections so they never race on the same native sqlite3* handle.
  const syncRaw = SQLite.openDatabaseSync("vaultplay.db", {
    useNewConnection: true,
  });
  const asyncRaw = SQLite.openDatabaseSync("vaultplay.db", {
    useNewConnection: true,
  });
  asyncRaw.execSync(ASYNC_CONNECTION_PRAGMAS_SQL);

  const enqueueAsync = createSerialQueue();

  const executor: SqlExecutor = {
    execSync(source) {
      syncRaw.execSync(source);
    },
    runSync(source, params = []) {
      syncRaw.runSync(source, params);
    },
    getFirstSync<T>(source: string, params: SqlParam[] = []) {
      return syncRaw.getFirstSync<T>(source, params) ?? null;
    },
    getAllSync<T>(source: string, params: SqlParam[] = []) {
      return syncRaw.getAllSync<T>(source, params);
    },
    withTransactionSync(task) {
      syncRaw.withTransactionSync(task);
    },
    runAsync(source, params = []) {
      return enqueueAsync(async () => {
        await asyncRaw.runAsync(source, params);
      });
    },
    getFirstAsync<T>(source: string, params: SqlParam[] = []) {
      return enqueueAsync(async () => {
        return (await asyncRaw.getFirstAsync<T>(source, params)) ?? null;
      });
    },
    getAllAsync<T>(source: string, params: SqlParam[] = []) {
      return enqueueAsync(() => asyncRaw.getAllAsync<T>(source, params));
    },
    withExclusiveTransactionAsync(task) {
      return enqueueAsync(async () => {
        // Run the exclusive transaction directly on the long-lived async WAL
        // connection rather than expo-sqlite's withExclusiveTransactionAsync,
        // which opens and closes a temporary NativeDatabase per transaction and
        // triggers a native Scudo double-free inside sqlite3_close() on Android 16.
        await asyncRaw.execAsync("BEGIN IMMEDIATE");
        try {
          const enqueueTxn = createSerialQueue();
          const wrappedTxn: AsyncSqlExecutor = {
            runAsync(source, params = []) {
              return enqueueTxn(async () => {
                await asyncRaw.runAsync(source, params);
              });
            },
            getFirstAsync<T>(source: string, params: SqlParam[] = []) {
              return enqueueTxn(async () => {
                return (await asyncRaw.getFirstAsync<T>(source, params)) ?? null;
              });
            },
            getAllAsync<T>(source: string, params: SqlParam[] = []) {
              return enqueueTxn(() => asyncRaw.getAllAsync<T>(source, params));
            },
          };
          await task(wrappedTxn);
          await asyncRaw.execAsync("COMMIT");
        } catch (err) {
          try {
            await asyncRaw.execAsync("ROLLBACK");
          } catch {
            // Ignore rollback failure if SQLite already rolled back the transaction
          }
          throw err;
        }
      });
    },
  };

  initSchema(executor);
  cachedDb = executor;
  return executor;
}
