import fs from "fs";
import path from "path";
import { resolveAccessGateState } from "../src/navigation/startupRouting";
import { MATERIAL_SYMBOL_PATHS } from "../src/theme/materialSymbolsPaths";
import {
  extractFileNameWithoutExtension,
  formatAlbumsOnDevice,
  formatArtistsOnDevice,
  formatArtistSummary,
  formatCheckedFolders,
  formatFoldersOnDevice,
  formatFolderSubtitle,
  formatGenresCount,
  formatSongsOnDevice,
} from "../src/utils/format";
import {
  buildSuggestedSearchChips,
  computeQueueDropIndex,
  computeSeekPositionMs,
  computeSiblingShiftY,
  formatSourceContextHeading,
} from "../src/utils/uiHelpers";

const FORBIDDEN_COPY = /\b(tracks?|playlists?|for you|discover|radio)\b/i;

function listTsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsxFiles(full));
    } else if (entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

describe("Milestone 3A + 3B UI guardrails, formatters, icons, and interaction helpers", () => {
  it("resolves startup access gate accurately across permission, denied, and SAF-only flows", () => {
    expect(
      resolveAccessGateState({
        permissionGranted: false,
        safFolderCount: 0,
        permissionExplicitlyDenied: false,
      })
    ).toBe("needs_permission");

    expect(
      resolveAccessGateState({
        permissionGranted: false,
        safFolderCount: 0,
        permissionExplicitlyDenied: true,
      })
    ).toBe("denied");

    expect(
      resolveAccessGateState({
        permissionGranted: true,
        safFolderCount: 0,
        permissionExplicitlyDenied: false,
      })
    ).toBe("ready");

    expect(
      resolveAccessGateState({
        permissionGranted: false,
        safFolderCount: 1,
        permissionExplicitlyDenied: true,
      })
    ).toBe("ready");
  });

  it("formats VaultPlay pluralization and metadata summaries with strict wording", () => {
    expect(formatSongsOnDevice(0)).toBe("0 songs on device");
    expect(formatSongsOnDevice(1)).toBe("1 song on device");
    expect(formatSongsOnDevice(148)).toBe("148 songs on device");

    expect(formatAlbumsOnDevice(1)).toBe("1 album on device");
    expect(formatAlbumsOnDevice(6)).toBe("6 albums on device");

    expect(formatArtistsOnDevice(1)).toBe("1 artist on device");
    expect(formatArtistsOnDevice(6)).toBe("6 artists on device");

    expect(formatGenresCount(1)).toBe("1 genre");
    expect(formatGenresCount(5)).toBe("5 genres");

    expect(formatFoldersOnDevice(1)).toBe("1 folder on device");
    expect(formatFoldersOnDevice(5)).toBe("5 folders on device");

    expect(formatArtistSummary(1, 11)).toBe("1 album · 11 songs");
    expect(formatArtistSummary(3, 1)).toBe("3 albums · 1 song");

    expect(formatFolderSubtitle(18, "/Music/Salsa")).toBe(
      "18 songs · /Music/Salsa"
    );
    expect(formatCheckedFolders([])).toBe("/Music · /Downloads");
    expect(
      formatCheckedFolders(["/Music", "/Downloads", "/Music", "/SD/Jazz"])
    ).toBe("/Music · /Downloads · /SD/Jazz");
  });

  it("extracts song filename without extension for Songs tab bold display", () => {
    expect(
      extractFileNameWithoutExtension(
        "/Music/Salsa/Pedro Navaja - Willie Colón.mp3",
        "Pedro Navaja"
      )
    ).toBe("Pedro Navaja - Willie Colón");
    expect(
      extractFileNameWithoutExtension(
        "C:\\Music\\Mr. Tambourine Man - Bob Dylan.flac",
        "Mr. Tambourine Man"
      )
    ).toBe("Mr. Tambourine Man - Bob Dylan");
    expect(
      extractFileNameWithoutExtension("/Music/NoExt - Artist", "NoExt")
    ).toBe("NoExt - Artist");
    expect(extractFileNameWithoutExtension("", "Fallback Title")).toBe(
      "Fallback Title"
    );
  });

  it("builds non-year Search chips excluding Unknown defaults, duplicates, and year strings", () => {
    const chips = buildSuggestedSearchChips(
      [
        { id: "g1", name: "Unknown Genre", songCount: 10 },
        { id: "g2", name: "Salsa", songCount: 8 },
        { id: "g3", name: "Jazz", songCount: 5 },
        { id: "g4", name: "1978", songCount: 2 },
      ],
      [
        {
          id: "a1",
          name: "Unknown Artist",
          primaryGenre: "Unknown Genre",
          albumCount: 1,
          songCount: 4,
        },
        {
          id: "a2",
          name: "Willie Colón",
          primaryGenre: "Salsa",
          albumCount: 2,
          songCount: 12,
        },
        {
          id: "a3",
          name: "Miles Davis",
          primaryGenre: "Jazz",
          albumCount: 1,
          songCount: 5,
        },
      ],
      ["salsa", "1990s", "Bolero"],
      5
    );

    expect(chips).toEqual([
      "salsa",
      "Bolero",
      "Jazz",
      "Willie Colón",
      "Miles Davis",
    ]);
  });

  it("formats Now Playing source context headings accurately", () => {
    expect(formatSourceContextHeading("folder")).toBe("Playing from folder");
    expect(formatSourceContextHeading("album")).toBe("Playing from album");
    expect(formatSourceContextHeading("artist")).toBe("Playing from artist");
    expect(formatSourceContextHeading("genre")).toBe("Playing from genre");
    expect(formatSourceContextHeading("search")).toBe("Playing from search");
    expect(formatSourceContextHeading("library")).toBe("Playing from library");
  });

  it("computes clamped seek bar positions and Queue drag-reorder target/sibling offsets", () => {
    expect(computeSeekPositionMs(150, 300, 200_000)).toBe(100_000);
    expect(computeSeekPositionMs(-40, 300, 200_000)).toBe(0);
    expect(computeSeekPositionMs(500, 300, 200_000)).toBe(200_000);
    expect(computeSeekPositionMs(100, 0, 200_000)).toBe(0);

    // Dragging index 0 down by 2 rows (stride 76) targets index 2
    expect(computeQueueDropIndex(0, 152, 76, 5)).toBe(2);
    // Clamps to queue bounds
    expect(computeQueueDropIndex(1, -500, 76, 5)).toBe(0);
    expect(computeQueueDropIndex(3, 500, 76, 5)).toBe(4);

    // While dragging index 1 down to index 3: indices 2 and 3 shift UP by -76; 0 and 4 stay 0
    expect(computeSiblingShiftY(0, 1, 3, 76)).toBe(0);
    expect(computeSiblingShiftY(1, 1, 3, 76)).toBe(0);
    expect(computeSiblingShiftY(2, 1, 3, 76)).toBe(-76);
    expect(computeSiblingShiftY(3, 1, 3, 76)).toBe(-76);
    expect(computeSiblingShiftY(4, 1, 3, 76)).toBe(0);

    // While dragging index 3 up to index 1: indices 1 and 2 shift DOWN by +76
    expect(computeSiblingShiftY(0, 3, 1, 76)).toBe(0);
    expect(computeSiblingShiftY(1, 3, 1, 76)).toBe(76);
    expect(computeSiblingShiftY(2, 3, 1, 76)).toBe(76);
    expect(computeSiblingShiftY(3, 3, 1, 76)).toBe(0);
  });

  it("bundles valid offline Material Symbols Outlined and Filled SVG paths", () => {
    const entries = Object.entries(MATERIAL_SYMBOL_PATHS);
    expect(entries.length).toBeGreaterThanOrEqual(30);
    for (const [name, paths] of entries) {
      expect(paths.outlined.length).toBeGreaterThan(10);
      if (name === "play_arrow" || name === "pause" || name === "skip_next") {
        expect(paths.filled).toBeTruthy();
      }
    }
  });

  it("enforces strict VaultPlay copy wording and hides MiniPlayer on NowPlaying and Queue screens", () => {
    const screenDir = path.resolve(__dirname, "../src/screens");
    const compDir = path.resolve(__dirname, "../src/components");
    const uiFiles = [...listTsxFiles(screenDir), ...listTsxFiles(compDir)];
    expect(uiFiles.length).toBeGreaterThanOrEqual(18);

    for (const file of uiFiles) {
      const content = fs.readFileSync(file, "utf8");
      const withoutComments = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "")
        .replace(/^import\s+.*$/gm, "");

      // Check JSX text & string literals (ignoring TypeScript identifiers like trackNumber)
      const quotedLiterals = [
        ...withoutComments.matchAll(/"([^"\n]*)"|'([^'\n]*)'/g),
      ]
        .map((m) => m[1] ?? m[2] ?? "")
        .filter((s) => s !== "trackNumber");

      for (const literal of quotedLiterals) {
        expect(literal).not.toMatch(FORBIDDEN_COPY);
      }

      // Check visible JSX inner text between > and <
      const jsxTextNodes = [...withoutComments.matchAll(/>([^<{}\n]+)</g)].map(
        (m) => (m[1] ?? "").trim()
      );
      for (const node of jsxTextNodes) {
        if (node) {
          expect(node).not.toMatch(FORBIDDEN_COPY);
        }
      }
    }

    // Global rule (SPEC.md lines 149 & 218): MiniPlayer MUST NOT appear on NowPlaying or Queue
    const nowPlayingSource = fs.readFileSync(
      path.join(screenDir, "NowPlayingScreen.tsx"),
      "utf8"
    );
    const queueSource = fs.readFileSync(
      path.join(screenDir, "QueueScreen.tsx"),
      "utf8"
    );
    const selectSongsSource = fs.readFileSync(
      path.join(screenDir, "SelectSongsScreen.tsx"),
      "utf8"
    );
    const autoUpdateSource = fs.readFileSync(
      path.join(screenDir, "AutoUpdateMetadataScreen.tsx"),
      "utf8"
    );
    const editManualSource = fs.readFileSync(
      path.join(screenDir, "EditMetadataManuallyScreen.tsx"),
      "utf8"
    );
    const warningCardSource = fs.readFileSync(
      path.join(compDir, "MetadataWarningCard.tsx"),
      "utf8"
    );
    expect(nowPlayingSource).not.toContain("<MiniPlayer");
    expect(queueSource).not.toContain("<MiniPlayer");
    expect(selectSongsSource).not.toContain("<MiniPlayer");
    expect(autoUpdateSource).not.toContain("<MiniPlayer");
    expect(editManualSource).not.toContain("<MiniPlayer");

    // FR-8 strict rules: terracotta warning notice (tertiary tint, not red error),
    // zero MusicBrainz UI text, Song name N=1 guard, and Genre instead of Year
    expect(warningCardSource).toContain("THEME_COLORS.tertiary");
    expect(warningCardSource).not.toContain("bg-error-container");
    expect(warningCardSource).toContain(
      "Existing names, tags, and covers will be replaced"
    );
    expect(autoUpdateSource).toContain("<MetadataWarningCard");
    expect(editManualSource).toContain("<MetadataWarningCard");
    expect(selectSongsSource).toContain("Auto-update metadata (");
    expect(autoUpdateSource).toContain("Confirm auto-update ");
    expect(autoUpdateSource).toContain("What will happen");
    expect(autoUpdateSource).toContain("Song Name - Artist.ext");
    expect(autoUpdateSource).not.toContain("<RenameFormatCard");
    expect(editManualSource).toContain("Confirm & save");
    expect(editManualSource).not.toContain("<RenameFormatCard");
    expect(autoUpdateSource).not.toMatch(/MusicBrainz/i);
    expect(editManualSource).not.toMatch(/MusicBrainz/i);
    expect(editManualSource).toContain(
      "Song name can only be edited one song at a time"
    );
    expect(editManualSource).not.toMatch(/>\s*Year\s*</i);
  });
});
