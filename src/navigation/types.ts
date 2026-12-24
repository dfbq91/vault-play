export type RootStackParamList = {
  Permission: undefined;
  PermissionDenied: undefined;
  Library: undefined;
  AlbumDetail: { albumId: string };
  ArtistDetail: { artistId: string };
  GenreDetail: { genreId: string };
  FolderDetail: { folderId: string };
  Search: undefined;
  NowPlaying: undefined;
  Queue: undefined;
  SelectSongs: {
    initialSongId: string;
    songIds?: string[];
  };
  AutoUpdateMetadata: {
    songIds: string[];
  };
  EditMetadataManually: {
    songIds: string[];
  };
};
