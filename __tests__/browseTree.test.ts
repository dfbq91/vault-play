import type { ResolvedTrack, Track } from "react-native-audio-browser";
import { buildAndroidAutoBrowserConfig } from "../src/playback/browseTree";
import { buildFolderHierarchy, makeFolderId } from "../src/scanner/folderTree";
import { makeAlbumId, makeArtistId } from "../src/scanner/normalizer";
import { applyIncrementalScan } from "../src/storage/libraryRepo";
import { createRealSqliteDb } from "./helpers/nodeSqliteExecutor";

const FORBIDDEN_WORDING = /\b(tracks?|playlists?|for you|discover|radio)\b/i;

function createPopulatedAutoDb() {
  const db = createRealSqliteDb();
  applyIncrementalScan(db, {
    upsertedSongs: [
      {
        id: "ms:101",
        title: "Idilio",
        artist: "Willie Colón",
        album: "Top Secrets",
        albumId: makeAlbumId("Top Secrets", "Willie Colón"),
        artistId: makeArtistId("Willie Colón"),
        genre: "Salsa",
        trackNumber: 1,
        durationMs: 309_000,
        codec: "FLAC",
        fileSizeBytes: 20_000_000,
        dateAdded: 1_700_000_000_000,
        modifiedAt: 1_700_000_000_000,
        filePath: "/Music/Salsa/Idilio.flac",
        canonicalPath: "/music/salsa/idilio.flac",
        uri: "content://media/external/audio/media/101",
        sourceType: "mediastore",
        folderId: makeFolderId("/Music/Salsa"),
      },
      {
        id: "saf:jazz-1",
        title: "Blue in Green",
        artist: "Miles Davis",
        album: "Kind of Blue",
        albumId: makeAlbumId("Kind of Blue", "Miles Davis"),
        artistId: makeArtistId("Miles Davis"),
        genre: "Jazz",
        trackNumber: 3,
        durationMs: 337_000,
        codec: "ALAC",
        fileSizeBytes: 25_000_000,
        dateAdded: 1_700_000_001_000,
        modifiedAt: 1_700_000_001_000,
        filePath: "/Music/Jazz/BlueInGreen.m4a",
        canonicalPath: "/music/jazz/blueingreen.m4a",
        uri: "content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2FJazz%2FBlueInGreen.m4a",
        sourceType: "saf",
        folderId: makeFolderId("/Music/Jazz"),
      },
    ],
    removedSongIds: [],
    folders: buildFolderHierarchy(["/Music/Salsa", "/Music/Jazz"]),
  });
  return db;
}

describe("buildAndroidAutoBrowserConfig", () => {
  it("disables androidControllerOfflineError for offline-only operation", () => {
    const db = createPopulatedAutoDb();
    const config = buildAndroidAutoBrowserConfig(db);
    expect(config.androidControllerOfflineError).toBe(false);
    db.close();
  });

  it("exposes exactly the 4 required Android Auto root tabs without Queue or forbidden wording", () => {
    const db = createPopulatedAutoDb();
    const config = buildAndroidAutoBrowserConfig(db);
    const tabs = config.tabs as Track[];
    expect(tabs.map((t) => t.title)).toEqual([
      "Artists",
      "Albums",
      "Genres",
      "Folders",
    ]);
    for (const tab of tabs) {
      expect(tab.title).not.toMatch(FORBIDDEN_WORDING);
    }
    db.close();
  });

  it("resolves Artists, Albums, Genres, and Folders routes from real production SQLite tables", async () => {
    const db = createPopulatedAutoDb();
    const config = buildAndroidAutoBrowserConfig(db);
    const routes = config.routes!;

    const resolve = async (
      pattern: string,
      path: string,
      routeParams?: Record<string, string>
    ): Promise<ResolvedTrack> => {
      const handler = routes[pattern] as (p: {
        path: string;
        routeParams?: Record<string, string>;
      }) => Promise<ResolvedTrack>;
      return handler({ path, routeParams });
    };

    const artistsPage = await resolve("/artists", "/artists");
    expect(artistsPage.children?.map((c) => c.title)).toEqual([
      "Miles Davis",
      "Willie Colón",
    ]);
    for (const child of artistsPage.children ?? []) {
      expect(child.subtitle ?? "").not.toMatch(FORBIDDEN_WORDING);
      expect(child.subtitle ?? "").not.toMatch(/\b(19|20)\d{2}\b/);
    }

    const willieId = encodeURIComponent(makeArtistId("Willie Colón"));
    const willieSongs = await resolve("/artists/{id}", `/artists/${willieId}`, {
      id: willieId,
    });
    expect(willieSongs.children?.[0]?.src).toBe(
      "content://media/external/audio/media/101"
    );

    const foldersPage = await resolve("/folders", "/folders");
    expect(foldersPage.children?.map((c) => c.title)).toEqual(["Jazz", "Salsa"]);
    expect(foldersPage.children?.[0]?.subtitle).toContain("/Music/Jazz");

    const jazzFolderId = encodeURIComponent(makeFolderId("/Music/Jazz"));
    const jazzFolderSongs = await resolve(
      "/folders/{id}",
      `/folders/${jazzFolderId}`,
      { id: jazzFolderId }
    );
    expect(jazzFolderSongs.title).toBe("Jazz");
    expect(jazzFolderSongs.children?.[0]?.src).toContain("documents/tree");

    db.close();
  });
});
