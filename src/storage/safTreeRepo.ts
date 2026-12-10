import { dbGetAllAsync, type SqlExecutor } from "./schema";

export interface SafTreeRecord {
  treeUri: string;
  name: string;
  displayPath: string;
  addedAt: number;
}

interface SafTreeRow {
  tree_uri: string;
  name: string;
  display_path: string;
  added_at: number;
}

function mapSafTreeRow(row: SafTreeRow): SafTreeRecord {
  return {
    treeUri: row.tree_uri,
    name: row.name,
    displayPath: row.display_path,
    addedAt: row.added_at,
  };
}

export function listSafTrees(db: SqlExecutor): SafTreeRecord[] {
  return db
    .getAllSync<SafTreeRow>(
      "SELECT tree_uri, name, display_path, added_at FROM saf_trees ORDER BY display_path COLLATE NOCASE ASC"
    )
    .map(mapSafTreeRow);
}

export async function listSafTreesAsync(
  db: SqlExecutor
): Promise<SafTreeRecord[]> {
  const rows = await dbGetAllAsync<SafTreeRow>(
    db,
    "SELECT tree_uri, name, display_path, added_at FROM saf_trees ORDER BY display_path COLLATE NOCASE ASC"
  );
  return rows.map(mapSafTreeRow);
}

export function upsertSafTree(db: SqlExecutor, tree: SafTreeRecord): void {
  db.runSync(
    `INSERT INTO saf_trees (tree_uri, name, display_path, added_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(tree_uri) DO UPDATE SET
       name = excluded.name,
       display_path = excluded.display_path`,
    [tree.treeUri, tree.name, tree.displayPath, Math.round(tree.addedAt)]
  );
}

export function removeSafTree(db: SqlExecutor, treeUri: string): void {
  db.runSync("DELETE FROM saf_trees WHERE tree_uri = ?", [treeUri]);
}
