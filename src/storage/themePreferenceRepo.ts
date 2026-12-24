import type { ThemeMode } from "../theme/tokens";
import { dbRunAsync, type SqlExecutor } from "./schema";

const THEME_MODE_KEY = "theme_mode";

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

export function getThemeModeSync(db: SqlExecutor): ThemeMode {
  const row = db.getFirstSync<{ value: string }>(
    "SELECT value FROM app_preferences WHERE key = ?",
    [THEME_MODE_KEY]
  );
  return isValidThemeMode(row?.value) ? row.value : "light";
}

export function setThemeModeSync(db: SqlExecutor, mode: ThemeMode): void {
  db.runSync(
    `INSERT INTO app_preferences (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [THEME_MODE_KEY, mode]
  );
}

export async function setThemeModeAsync(
  db: SqlExecutor,
  mode: ThemeMode
): Promise<void> {
  await dbRunAsync(
    db,
    `INSERT INTO app_preferences (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [THEME_MODE_KEY, mode]
  );
}
