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
    async runAsync(source, params = []) {
      await raw.runAsync(source, params);
    },
    async getFirstAsync<T>(source: string, params: SqlParam[] = []) {
      return (await raw.getFirstAsync<T>(source, params)) ?? null;
    },
    async getAllAsync<T>(source: string, params: SqlParam[] = []) {
      return raw.getAllAsync<T>(source, params);
    },
    async withExclusiveTransactionAsync(task) {
      await raw.withExclusiveTransactionAsync(async (txn) => {
        const wrappedTxn: AsyncSqlExecutor = {
          async runAsync(source, params = []) {
            await txn.runAsync(source, params);
          },
          async getFirstAsync<T>(source: string, params: SqlParam[] = []) {
            return (await txn.getFirstAsync<T>(source, params)) ?? null;
          },
          async getAllAsync<T>(source: string, params: SqlParam[] = []) {
            return txn.getAllAsync<T>(source, params);
          },
        };
        await task(wrappedTxn);
      });
    },
  };

  initSchema(executor);
  cachedDb = executor;
  return executor;
}
