import type {
  BrowserConfiguration,
  ResolvedTrack,
  Track,
} from "react-native-audio-browser";
import type { SqlExecutor } from "../storage/database";
import {
  getAlbums,
  getArtists,
  getFolders,
  getGenres,
  getSongsByAlbum,
  getSongsByArtist,
  getSongsByFolder,
  getSongsByGenre,
} from "../storage/spikeLibraryRepo";
import { songToBrowseTrack } from "./queueLogic";

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Builds the offline Android Auto browse tree backed strictly by on-device SQLite.
 *
 * - Exposes VaultPlay's 4 root tabs: Artists, Albums, Genres, Folders
 *   (Android Auto shows up to 4 root tabs; active Queue is exposed natively in
 *   Android Auto's Now Playing queue drawer).
 * - Sets `androidControllerOfflineError: false` so offline-only Android Auto
 *   never displays a false network error in Airplane Mode.
 * - Uses only allowed VaultPlay wording (Songs, Albums, Artists, Genres, Folders).
 */
export function buildAndroidAutoBrowserConfig(
  db: SqlExecutor
): BrowserConfiguration {
  const tabs: Track[] = [
    { title: "Artists", path: "/artists" },
    { title: "Albums", path: "/albums" },
    { title: "Genres", path: "/genres" },
    { title: "Folders", path: "/folders" },
  ];

  return {
    androidControllerOfflineError: false,
    tabs,
    routes: {
      "/artists": async (): Promise<ResolvedTrack> => {
        const artists = getArtists(db);
        return {
          path: "/artists",
          title: "Artists",
          children: artists.map((artist) => ({
            id: artist.id,
            title: artist.name,
            subtitle: `${pluralize(artist.albumCount, "album", "albums")} · ${pluralize(artist.songCount, "song", "songs")}`,
            path: `/artists/${encodeURIComponent(artist.id)}`,
            artwork: artist.artworkUri,
          })),
        };
      },
      "/artists/{id}": async ({ routeParams }): Promise<ResolvedTrack> => {
        const artistId = decodeURIComponent(routeParams?.id ?? "");
        const songs = getSongsByArtist(db, artistId);
        const title = songs[0]?.artist ?? "Artist";
        return {
          path: `/artists/${encodeURIComponent(artistId)}`,
          title,
          children: songs.map(songToBrowseTrack),
        };
      },
      "/albums": async (): Promise<ResolvedTrack> => {
        const albums = getAlbums(db);
        return {
          path: "/albums",
          title: "Albums",
          children: albums.map((album) => ({
            id: album.id,
            title: album.title,
            subtitle: `${album.artist} · ${pluralize(album.songCount, "song", "songs")}`,
            path: `/albums/${encodeURIComponent(album.id)}`,
            artwork: album.artworkUri,
          })),
        };
      },
      "/albums/{id}": async ({ routeParams }): Promise<ResolvedTrack> => {
        const albumId = decodeURIComponent(routeParams?.id ?? "");
        const songs = getSongsByAlbum(db, albumId);
        const title = songs[0]?.album ?? "Album";
        return {
          path: `/albums/${encodeURIComponent(albumId)}`,
          title,
          children: songs.map(songToBrowseTrack),
        };
      },
      "/genres": async (): Promise<ResolvedTrack> => {
        const genres = getGenres(db);
        return {
          path: "/genres",
          title: "Genres",
          children: genres.map((genre) => ({
            id: genre.id,
            title: genre.name,
            subtitle: pluralize(genre.songCount, "song", "songs"),
            path: `/genres/${genre.id}`,
          })),
        };
      },
      "/genres/{id}": async ({ routeParams }): Promise<ResolvedTrack> => {
        const genreId = routeParams?.id ?? "";
        const songs = getSongsByGenre(db, genreId);
        const title = genreId ? decodeURIComponent(genreId) : "Genre";
        return {
          path: `/genres/${genreId}`,
          title,
          children: songs.map(songToBrowseTrack),
        };
      },
      "/folders": async (): Promise<ResolvedTrack> => {
        const folders = getFolders(db);
        return {
          path: "/folders",
          title: "Folders",
          children: folders.map((folder) => ({
            id: folder.id,
            title: folder.name,
            subtitle: `${pluralize(folder.songCount, "song", "songs")} · ${folder.displayPath}`,
            path: `/folders/${encodeURIComponent(folder.id)}`,
          })),
        };
      },
      "/folders/{id}": async ({ routeParams }): Promise<ResolvedTrack> => {
        const folderId = decodeURIComponent(routeParams?.id ?? "");
        const songs = getSongsByFolder(db, folderId);
        const folders = getFolders(db);
        const folder = folders.find((f) => f.id === folderId);
        return {
          path: `/folders/${encodeURIComponent(folderId)}`,
          title: folder?.name ?? "Folder",
          children: songs.map(songToBrowseTrack),
        };
      },
    },
  };
}
