import type { ResolvedTrack, Track } from "react-native-audio-browser";
import { buildAndroidAutoBrowserConfig } from "../src/playback/browseTree";
import type { SqlExecutor, SqlParam } from "../src/storage/database";

const FORBIDDEN_WORDING = /\b(tracks?|playlists?|for you|discover|radio)\b/i;

function createLibraryStubDb(): SqlExecutor {
  const songs = [
    {
      id: "s1",
      title: "Idilio",
      artist: "Willie Colon",
      album: "Top Secrets",
      album_id: "alb-top-secrets",
      artist_id: "art-willie",
      genre: "Salsa",
      track_number: 1,
      duration_ms: 309000,
      codec: "FLAC",
      file_size_bytes: 20_000_000,
      date_added: 1700000000,
      file_path: "/Music/Salsa/Idilio.flac",
      uri: "content://media/external/audio/media/101",
      source_type: "mediastore",
      artwork_uri: null,
      folder_id: "folder-salsa",
    },
    {
      id: "s2",
      title: "Blue in Green",
      artist: "Miles Davis",
      album: "Kind of Blue",
      album_id: "alb-kob",
      artist_id: "art-miles",
      genre: "Jazz",
      track_number: 3,
      duration_ms: 337000,
      codec: "ALAC",
      file_size_bytes: 25_000_000,
      date_added: 1700000001,
      file_path: "/Music/Jazz/BlueInGreen.m4a",
      uri: "content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2FJazz%2FBlueInGreen.m4a",
      source_type: "saf",
      artwork_uri: null,
      folder_id: "folder-jazz",
    },
  ];

  return {
    execSync() {},
    runSync() {},
    getFirstSync() {
      return null;
    },
    getAllSync<T>(source: string, params: SqlParam[] = []): T[] {
      if (source.includes("GROUP BY artist_id")) {
        return [
          {
            id: "art-miles",
            name: "Miles Davis",
            primary_genre: "Jazz",
            album_count: 1,
            song_count: 1,
            artwork_uri: null,
          },
          {
            id: "art-willie",
            name: "Willie Colon",
            primary_genre: "Salsa",
            album_count: 1,
            song_count: 1,
            artwork_uri: null,
          },
        ] as unknown as T[];
      }
      if (source.includes("GROUP BY album_id")) {
        return [
          {
            id: "alb-kob",
            title: "Kind of Blue",
            artist: "Miles Davis",
            genre: "Jazz",
            song_count: 1,
            total_duration_ms: 337000,
            artwork_uri: null,
          },
          {
            id: "alb-top-secrets",
            title: "Top Secrets",
            artist: "Willie Colon",
            genre: "Salsa",
            song_count: 1,
            total_duration_ms: 309000,
            artwork_uri: null,
          },
        ] as unknown as T[];
      }
      if (source.includes("GROUP BY genre")) {
        return [
          { name: "Jazz", song_count: 1 },
          { name: "Salsa", song_count: 1 },
        ] as unknown as T[];
      }
      if (source.includes("FROM folders")) {
        return [
          {
            id: "folder-jazz",
            parent_id: null,
            name: "Jazz",
            display_path: "/Music/Jazz",
            song_count: 1,
          },
          {
            id: "folder-salsa",
            parent_id: null,
            name: "Salsa",
            display_path: "/Music/Salsa",
            song_count: 1,
          },
        ] as unknown as T[];
      }
      if (source.includes("WHERE artist_id = ?")) {
        return songs.filter((s) => s.artist_id === params[0]) as unknown as T[];
      }
      if (source.includes("WHERE album_id = ?")) {
        return songs.filter((s) => s.album_id === params[0]) as unknown as T[];
      }
      if (source.includes("WHERE genre = ?")) {
        return songs.filter((s) => s.genre === params[0]) as unknown as T[];
      }
      if (source.includes("WHERE folder_id = ?")) {
        return songs.filter((s) => s.folder_id === params[0]) as unknown as T[];
      }
      return songs as unknown as T[];
    },
    withTransactionSync(task) {
      task();
    },
  };
}

describe("buildAndroidAutoBrowserConfig", () => {
  it("disables androidControllerOfflineError for offline-only operation", () => {
    const config = buildAndroidAutoBrowserConfig(createLibraryStubDb());
    expect(config.androidControllerOfflineError).toBe(false);
  });

  it("exposes exactly the 4 required Android Auto root tabs without Queue or forbidden wording", () => {
    const config = buildAndroidAutoBrowserConfig(createLibraryStubDb());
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
  });

  it("resolves Artists, Albums, Genres, and Folders routes with playable content:// tracks", async () => {
    const config = buildAndroidAutoBrowserConfig(createLibraryStubDb());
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
      "Willie Colon",
    ]);
    for (const child of artistsPage.children ?? []) {
      expect(child.subtitle ?? "").not.toMatch(FORBIDDEN_WORDING);
      expect(child.subtitle ?? "").not.toMatch(/\b(19|20)\d{2}\b/);
    }

    const willieSongs = await resolve("/artists/{id}", "/artists/art-willie", {
      id: "art-willie",
    });
    expect(willieSongs.children?.[0]?.src).toBe(
      "content://media/external/audio/media/101"
    );

    const foldersPage = await resolve("/folders", "/folders");
    expect(foldersPage.children?.[0]?.subtitle).toContain("/Music/Jazz");

    const jazzFolderSongs = await resolve(
      "/folders/{id}",
      "/folders/folder-jazz",
      { id: "folder-jazz" }
    );
    expect(jazzFolderSongs.children?.[0]?.src).toContain("documents/tree");
  });
});
