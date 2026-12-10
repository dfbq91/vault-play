import {
  initSchema,
  type AsyncSqlExecutor,
  type SqlExecutor,
  type SqlParam,
} from "../../src/storage/schema";

interface NodeSqliteStatement {
  run(...params: SqlParam[]): unknown;
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

interface NodeSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatement;
  close(): void;
}

interface NodeSqliteModule {
  DatabaseSync: new (location: string) => NodeSqliteDatabase;
}

/**
 * Wraps Node 22's built-in `node:sqlite` in-memory database into VaultPlay's
 * `SqlExecutor` interface (sync + async methods) so Jest tests execute real
 * SQLite SQL, CTEs, transactions, migrations, and FTS5 queries.
 */
export function createRealSqliteDb(options?: {
  skipInitSchema?: boolean;
}): SqlExecutor & { close: () => void } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require("node:sqlite") as NodeSqliteModule;
  const raw = new DatabaseSync(":memory:");
  let txDepth = 0;

  const asyncTxn: AsyncSqlExecutor = {
    async runAsync(source: string, params: SqlParam[] = []) {
      raw.prepare(source).run(...params);
    },
    async getFirstAsync<T>(source: string, params: SqlParam[] = []): Promise<T | null> {
      const row = raw.prepare(source).get(...params);
      return (row as T | undefined) ?? null;
    },
    async getAllAsync<T>(source: string, params: SqlParam[] = []): Promise<T[]> {
      return raw.prepare(source).all(...params) as T[];
    },
  };

  const executor: SqlExecutor & { close: () => void } = {
    execSync(source: string) {
      raw.exec(source);
    },
    runSync(source: string, params: SqlParam[] = []) {
      raw.prepare(source).run(...params);
    },
    getFirstSync<T>(source: string, params: SqlParam[] = []): T | null {
      const row = raw.prepare(source).get(...params);
      return (row as T | undefined) ?? null;
    },
    getAllSync<T>(source: string, params: SqlParam[] = []): T[] {
      return raw.prepare(source).all(...params) as T[];
    },
    withTransactionSync(task: () => void) {
      const isOuter = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      txDepth += 1;
      try {
        raw.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
        task();
        raw.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
      } catch (err) {
        raw.exec(
          isOuter
            ? "ROLLBACK"
            : `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`
        );
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    runAsync: asyncTxn.runAsync,
    getFirstAsync: asyncTxn.getFirstAsync,
    getAllAsync: asyncTxn.getAllAsync,
    async withExclusiveTransactionAsync(task) {
      const isOuter = txDepth === 0;
      const savepoint = `sp_${txDepth}`;
      txDepth += 1;
      try {
        raw.exec(isOuter ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
        await task(asyncTxn);
        raw.exec(isOuter ? "COMMIT" : `RELEASE SAVEPOINT ${savepoint}`);
      } catch (err) {
        raw.exec(
          isOuter
            ? "ROLLBACK"
            : `ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`
        );
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    close() {
      raw.close();
    },
  };

  if (!options?.skipInitSchema) {
    initSchema(executor);
  }

  return executor;
}
