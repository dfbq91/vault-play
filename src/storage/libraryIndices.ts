import type { Album, Artist, Folder, Genre, Song } from "../types/domain";
import type { SongSortOrder } from "./libraryRepo";

export interface LibraryIndices {
  songsById: Map<string, Song>;
  albums: Album[];
  albumsById: Map<string, Album>;
  songsByAlbumId: Map<string, Song[]>;
  artists: Artist[];
  artistsById: Map<string, Artist>;
  albumsByArtistId: Map<string, Album[]>;
  songsByArtistId: Map<string, Song[]>;
  genres: Genre[];
  genresById: Map<string, Genre>;
  genresByName: Map<string, Genre>;
  songsByGenreId: Map<string, Song[]>;
  folders: Folder[];
  foldersById: Map<string, Folder>;
  songsByFolderId: Map<string, Song[]>;
}

export const EMPTY_LIBRARY_INDICES: LibraryIndices = {
  songsById: new Map(),
  albums: [],
  albumsById: new Map(),
  songsByAlbumId: new Map(),
  artists: [],
  artistsById: new Map(),
  albumsByArtistId: new Map(),
  songsByArtistId: new Map(),
  genres: [],
  genresById: new Map(),
  genresByName: new Map(),
  songsByGenreId: new Map(),
  folders: [],
  foldersById: new Map(),
  songsByFolderId: new Map(),
};

/**
 * Matches SQLite `COLLATE NOCASE` ordering (ASCII case-insensitive comparison),
 * which is also ~10x faster than `String.prototype.localeCompare`.
 */
export function compareNoCase(a: string, b: string): number {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la < lb) return -1;
  if (la > lb) return 1;
  return 0;
}

function compareTrackOrder(a: Song, b: Song): number {
  const aMissing = a.trackNumber === undefined ? 1 : 0;
  const bMissing = b.trackNumber === undefined ? 1 : 0;
  if (aMissing !== bMissing) {
    return aMissing - bMissing;
  }
  if (
    a.trackNumber !== undefined &&
    b.trackNumber !== undefined &&
    a.trackNumber !== b.trackNumber
  ) {
    return a.trackNumber - b.trackNumber;
  }
  return compareNoCase(a.title, b.title);
}

function pickPrimaryGenre(counts: Map<string, number>): string {
  let bestGenre = "Unknown Genre";
  let bestIsUnknown = 1;
  let bestCount = -1;

  for (const [genre, count] of counts) {
    const isUnknown = genre === "Unknown Genre" ? 1 : 0;
    if (
      isUnknown < bestIsUnknown ||
      (isUnknown === bestIsUnknown &&
        (count > bestCount ||
          (count === bestCount && compareNoCase(genre, bestGenre) < 0)))
    ) {
      bestGenre = genre;
      bestIsUnknown = isUnknown;
      bestCount = count;
    }
  }
  return bestGenre;
}

/**
 * Sorts an existing in-memory songs array identically to SQLite `getSongs(db, sort)`,
 * allowing instant sort toggling without querying SQLite.
 */
export function sortSongsInMemory(
  songs: readonly Song[],
  sort: SongSortOrder
): Song[] {
  const copy = [...songs];
  if (sort === "recent") {
    copy.sort(
      (a, b) => b.dateAdded - a.dateAdded || compareNoCase(a.title, b.title)
    );
  } else if (sort === "duration") {
    copy.sort(
      (a, b) => a.durationMs - b.durationMs || compareNoCase(a.title, b.title)
    );
  } else {
    copy.sort(
      (a, b) =>
        compareNoCase(a.title, b.title) || compareNoCase(a.artist, b.artist)
    );
  }
  return copy;
}

/**
 * Derives all Albums, Artists, Genres, visible Folders, and O(1) detail lookup maps
 * from the in-memory `songs` + stored `folders` in a single O(N) pass.
 *
 * Guarantees exact parity with SQLite `getAlbums`, `getArtists`, `getGenres`,
 * `getFolders`, and all detail screen queries so Detail navigation is O(1) with
 * zero synchronous SQLite overhead.
 */
export function buildLibraryIndices(
  songs: readonly Song[],
  storedFolders: ReadonlyArray<Omit<Folder, "songCount">>
): LibraryIndices {
  if (songs.length === 0) {
    return EMPTY_LIBRARY_INDICES;
  }

  const songsById = new Map<string, Song>();

  interface AlbumAcc {
    id: string;
    title: string;
    artist: string;
    artistId: string;
    songCount: number;
    totalDurationMs: number;
    artworkUri?: string;
    genreCounts: Map<string, number>;
    songs: Song[];
  }

  interface ArtistAcc {
    id: string;
    name: string;
    albumIds: Set<string>;
    songCount: number;
    artworkUri?: string;
    genreCounts: Map<string, number>;
    songs: Song[];
  }

  const albumAccs = new Map<string, AlbumAcc>();
  const artistAccs = new Map<string, ArtistAcc>();
  const genreSongs = new Map<string, Song[]>();
  const folderSongs = new Map<string, Song[]>();

  for (let i = 0; i < songs.length; i += 1) {
    const song = songs[i]!;
    songsById.set(song.id, song);

    // Album accumulator (grouped by albumId = (album, artist))
    let albumAcc = albumAccs.get(song.albumId);
    if (!albumAcc) {
      albumAcc = {
        id: song.albumId,
        title: song.album,
        artist: song.artist,
        artistId: song.artistId,
        songCount: 0,
        totalDurationMs: 0,
        artworkUri: song.artworkUri,
        genreCounts: new Map(),
        songs: [],
      };
      albumAccs.set(song.albumId, albumAcc);
    }
    albumAcc.songCount += 1;
    albumAcc.totalDurationMs += song.durationMs;
    if (
      song.artworkUri &&
      (!albumAcc.artworkUri || song.artworkUri > albumAcc.artworkUri)
    ) {
      albumAcc.artworkUri = song.artworkUri;
    }
    albumAcc.genreCounts.set(
      song.genre,
      (albumAcc.genreCounts.get(song.genre) ?? 0) + 1
    );
    albumAcc.songs.push(song);

    // Artist accumulator
    let artistAcc = artistAccs.get(song.artistId);
    if (!artistAcc) {
      artistAcc = {
        id: song.artistId,
        name: song.artist,
        albumIds: new Set(),
        songCount: 0,
        artworkUri: song.artworkUri,
        genreCounts: new Map(),
        songs: [],
      };
      artistAccs.set(song.artistId, artistAcc);
    }
    artistAcc.albumIds.add(song.albumId);
    artistAcc.songCount += 1;
    if (
      song.artworkUri &&
      (!artistAcc.artworkUri || song.artworkUri > artistAcc.artworkUri)
    ) {
      artistAcc.artworkUri = song.artworkUri;
    }
    artistAcc.genreCounts.set(
      song.genre,
      (artistAcc.genreCounts.get(song.genre) ?? 0) + 1
    );
    artistAcc.songs.push(song);

    // Genre accumulator
    let gList = genreSongs.get(song.genre);
    if (!gList) {
      gList = [];
      genreSongs.set(song.genre, gList);
    }
    gList.push(song);

    // Folder accumulator
    let fList = folderSongs.get(song.folderId);
    if (!fList) {
      fList = [];
      folderSongs.set(song.folderId, fList);
    }
    fList.push(song);
  }

  // Finalize Albums & per-artist Albums
  const albums: Album[] = [];
  const albumsById = new Map<string, Album>();
  const songsByAlbumId = new Map<string, Song[]>();
  const albumsByArtistId = new Map<string, Album[]>();

  for (const acc of albumAccs.values()) {
    const album: Album = {
      id: acc.id,
      title: acc.title,
      artist: acc.artist,
      genre: pickPrimaryGenre(acc.genreCounts),
      songCount: acc.songCount,
      totalDurationMs: acc.totalDurationMs,
      artworkUri: acc.artworkUri,
    };
    albums.push(album);
    albumsById.set(album.id, album);

    acc.songs.sort(compareTrackOrder);
    songsByAlbumId.set(album.id, acc.songs);

    let artistAlbumList = albumsByArtistId.get(acc.artistId);
    if (!artistAlbumList) {
      artistAlbumList = [];
      albumsByArtistId.set(acc.artistId, artistAlbumList);
    }
    artistAlbumList.push(album);
  }

  albums.sort(
    (a, b) =>
      compareNoCase(a.title, b.title) || compareNoCase(a.artist, b.artist)
  );
  for (const list of albumsByArtistId.values()) {
    list.sort((a, b) => compareNoCase(a.title, b.title));
  }

  // Finalize Artists
  const artists: Artist[] = [];
  const artistsById = new Map<string, Artist>();
  const songsByArtistId = new Map<string, Song[]>();

  for (const acc of artistAccs.values()) {
    const artist: Artist = {
      id: acc.id,
      name: acc.name,
      primaryGenre: pickPrimaryGenre(acc.genreCounts),
      albumCount: acc.albumIds.size,
      songCount: acc.songCount,
      artworkUri: acc.artworkUri,
    };
    artists.push(artist);
    artistsById.set(artist.id, artist);

    acc.songs.sort(
      (a, b) => compareNoCase(a.album, b.album) || compareTrackOrder(a, b)
    );
    songsByArtistId.set(artist.id, acc.songs);
  }
  artists.sort((a, b) => compareNoCase(a.name, b.name));

  // Finalize Genres (ordered by songCount DESC, name NOCASE ASC)
  const genres: Genre[] = [];
  const genresById = new Map<string, Genre>();
  const genresByName = new Map<string, Genre>();
  const songsByGenreId = new Map<string, Song[]>();

  for (const [name, list] of genreSongs) {
    const id = encodeURIComponent(name);
    const genre: Genre = { id, name, songCount: list.length };
    genres.push(genre);
    genresById.set(id, genre);
    genresByName.set(name, genre);

    list.sort((a, b) => compareNoCase(a.title, b.title));
    songsByGenreId.set(id, list);
  }
  genres.sort(
    (a, b) => b.songCount - a.songCount || compareNoCase(a.name, b.name)
  );

  // Finalize visible Folders (only folders with direct songs > 0, ordered by displayPath NOCASE ASC)
  const folders: Folder[] = [];
  const foldersById = new Map<string, Folder>();
  const songsByFolderId = new Map<string, Song[]>();

  for (const stored of storedFolders) {
    const list = folderSongs.get(stored.id);
    if (!list || list.length === 0) {
      continue;
    }
    const folder: Folder = {
      id: stored.id,
      parentId: stored.parentId,
      name: stored.name,
      displayPath: stored.displayPath,
      songCount: list.length,
    };
    folders.push(folder);
    foldersById.set(folder.id, folder);

    list.sort((a, b) => compareNoCase(a.title, b.title));
    songsByFolderId.set(folder.id, list);
  }
  folders.sort((a, b) => compareNoCase(a.displayPath, b.displayPath));

  return {
    songsById,
    albums,
    albumsById,
    songsByAlbumId,
    artists,
    artistsById,
    albumsByArtistId,
    songsByArtistId,
    genres,
    genresById,
    genresByName,
    songsByGenreId,
    folders,
    foldersById,
    songsByFolderId,
  };
}
