import type { Folder } from "../types/domain";

export type FolderRecord = Omit<Folder, "songCount">;

function cleanDirPath(displayDir: string): string {
  const cleaned = displayDir
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/+$/, "");

  if (!cleaned || cleaned === "/") {
    return "/";
  }
  return cleaned.startsWith("/") ? cleaned : `/${cleaned}`;
}

export function makeFolderId(displayDir: string): string {
  return `folder:${cleanDirPath(displayDir).toLowerCase()}`;
}

/**
 * Builds the full directory ancestry records (with deterministic parentId links)
 * for a list of audio-containing display directories (e.g. "/Music/Salsa/Classic"
 * produces "/Music", "/Music/Salsa", and "/Music/Salsa/Classic").
 *
 * Empty ancestor directories are stored in `folders` to preserve exact `parentId`
 * hierarchy while `getFolders()` hides folders without direct audio files (FR-2).
 */
export function buildFolderHierarchy(displayDirs: Iterable<string>): FolderRecord[] {
  const byId = new Map<string, FolderRecord>();

  for (const rawDir of displayDirs) {
    const dir = cleanDirPath(rawDir);
    if (dir === "/") {
      const rootId = makeFolderId("/");
      if (!byId.has(rootId)) {
        byId.set(rootId, {
          id: rootId,
          parentId: undefined,
          name: "Device Storage",
          displayPath: "/",
        });
      }
      continue;
    }

    const segments = dir.split("/").filter(Boolean);
    let currentPath = "";
    let parentId: string | undefined;

    for (const segment of segments) {
      currentPath = `${currentPath}/${segment}`;
      const id = makeFolderId(currentPath);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          parentId,
          name: segment,
          displayPath: currentPath,
        });
      }
      parentId = id;
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.displayPath.localeCompare(b.displayPath, undefined, {
      sensitivity: "base",
    })
  );
}
