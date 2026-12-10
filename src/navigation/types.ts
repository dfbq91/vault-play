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
};
