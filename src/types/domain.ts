export type SongSourceType = "mediastore" | "saf";

export interface Song {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumId: string;
  artistId: string;
  genre: string;
  trackNumber?: number;
  durationMs: number;
  codec: string;
  fileSizeBytes: number;
  dateAdded: number;
  filePath: string;
  uri: string;
  sourceType: SongSourceType;
  artworkUri?: string;
  folderId: string;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  genre: string;
  songCount: number;
  totalDurationMs: number;
  artworkUri?: string;
}

export interface Artist {
  id: string;
  name: string;
  primaryGenre: string;
  albumCount: number;
  songCount: number;
  artworkUri?: string;
}

export interface Genre {
  id: string;
  name: string;
  songCount: number;
}

export interface Folder {
  id: string;
  parentId?: string;
  name: string;
  displayPath: string;
  songCount: number;
}

export interface QueueItem {
  queueItemId: string;
  songId: string;
}

export type RepeatMode = "off" | "all" | "one";

export type SourceContextType =
  | "library"
  | "album"
  | "artist"
  | "genre"
  | "folder"
  | "search";

export interface SourceContext {
  type: SourceContextType;
  label: string;
}

export interface PlaybackState {
  currentSongId: string | null;
  upNext: QueueItem[];
  historySongIds: string[];
  isPlaying: boolean;
  positionMs: number;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
  sourceContext: SourceContext;
}
