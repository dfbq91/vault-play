import {
  getThemeModeSync,
  setThemeModeAsync,
  setThemeModeSync,
} from "../src/storage/themePreferenceRepo";
import {
  DARK_COLORS,
  getThemeColors,
  getThemeCssVarMap,
  LIGHT_COLORS,
} from "../src/theme/tokens";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

describe("themePreferenceRepo & theme tokens", () => {
  it("defaults to light mode when no theme preference has been stored", () => {
    const db = createRealSqliteDb();
    expect(getThemeModeSync(db)).toBe("light");
    db.close();
  });

  it("persists and restores dark and light mode synchronously and asynchronously", async () => {
    const db = createRealSqliteDb();

    setThemeModeSync(db, "dark");
    expect(getThemeModeSync(db)).toBe("dark");

    await setThemeModeAsync(db, "light");
    expect(getThemeModeSync(db)).toBe("light");

    await setThemeModeAsync(db, "dark");
    expect(getThemeModeSync(db)).toBe("dark");

    db.close();
  });

  it("falls back safely to light when an unrecognized value exists in app_preferences", () => {
    const db = createRealSqliteDb();
    db.runSync("INSERT INTO app_preferences (key, value) VALUES (?, ?)", [
      "theme_mode",
      "sepia",
    ]);
    expect(getThemeModeSync(db)).toBe("light");
    db.close();
  });

  it("maps Stitch Daylight & Teal (light) and Midnight & Teal (dark) tokens and CSS vars", () => {
    expect(getThemeColors("light")).toEqual(LIGHT_COLORS);
    expect(getThemeColors("dark")).toEqual(DARK_COLORS);

    expect(DARK_COLORS.surface).toBe("#031427");
    expect(DARK_COLORS.primary).toBe("#6BD8CB");
    expect(DARK_COLORS.onSurface).toBe("#D3E4FE");

    const lightVars = getThemeCssVarMap("light");
    const darkVars = getThemeCssVarMap("dark");
    expect(lightVars["--color-surface"]).toBe("248 249 255");
    expect(lightVars["--color-primary"]).toBe("0 104 95");
    expect(darkVars["--color-surface"]).toBe("3 20 39");
    expect(darkVars["--color-primary"]).toBe("107 216 203");
  });
});
