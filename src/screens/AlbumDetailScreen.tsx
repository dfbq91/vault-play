import React, { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlashList } from "@shopify/flash-list";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { DetailHeader } from "../components/DetailHeader";
import { MiniPlayer } from "../components/MiniPlayer";
import { PlayShuffleRow } from "../components/PlayShuffleRow";
import { SongRow } from "../components/SongRow";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryCatalog } from "../state/LibraryContext";
import {
  useActiveSongId,
  usePlaybackActions,
} from "../state/PlaybackContext";
import { useSongOverlayActions } from "../state/SongOverlayContext";
import { useThemeColors } from "../state/ThemeContext";
import { useToastActions } from "../state/ToastContext";
import { getDatabase } from "../storage/database";
import { getAlbumById, getSongsByAlbum } from "../storage/libraryRepo";
import type { Song } from "../types/domain";
import { formatDuration, pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "AlbumDetail">;

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 28,
  },
});

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: Song) => item.id;

/**
 * Album detail screen (SPEC.md line 191 & Stitch Album: Siembra):
 * - O(1) instant lookup from in-memory LibraryCatalog (zero SQLite query on push transition)
 * - Back header only, 176 dp artwork, tappable artist pill, Play all & Shuffle,
 *   sequence-ordered song list with swipe-to-queue & song menu, docked Mini-player
 */
export function AlbumDetailScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const { albumsById, songsByAlbumId, libraryVersion } = useLibraryCatalog();
  const currentSongId = useActiveSongId();
  const { playContext, playContextShuffled, queueSongWithFeedback } =
    usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();
  const { showToast } = useToastActions();
  const colors = useThemeColors();

  const { album, albumSongs } = useMemo(() => {
    const cachedAlbum = albumsById.get(route.params.albumId);
    const cachedSongs = songsByAlbumId.get(route.params.albumId);
    if (cachedAlbum && cachedSongs) {
      return { album: cachedAlbum, albumSongs: cachedSongs };
    }
    const db = getDatabase();
    return {
      album: getAlbumById(db, route.params.albumId),
      albumSongs: getSongsByAlbum(db, route.params.albumId),
    };
  }, [route.params.albumId, albumsById, songsByAlbumId, libraryVersion]);

  const artistId = albumSongs[0]?.artistId ?? null;
  const albumTitle = album?.title ?? "Album";

  const handlePlayAll = useCallback(() => {
    if (albumSongs.length === 0) return;
    void playContext(albumSongs, 0, { type: "album", label: albumTitle });
  }, [albumSongs, albumTitle, playContext]);

  const handleShuffle = useCallback(() => {
    if (albumSongs.length === 0) return;
    void playContextShuffled(albumSongs, { type: "album", label: albumTitle });
    showToast(`Shuffling ${albumTitle}`);
  }, [albumSongs, albumTitle, playContextShuffled, showToast]);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const idx =
        typeof index === "number" && albumSongs[index]?.id === song.id
          ? index
          : albumSongs.findIndex((s) => s.id === song.id);
      void playContext(albumSongs, idx >= 0 ? idx : 0, {
        type: "album",
        label: albumTitle,
      });
    },
    [albumSongs, albumTitle, playContext]
  );

  const handleSwipeQueue = useCallback(
    (song: Song) => {
      void queueSongWithFeedback(song);
    },
    [queueSongWithFeedback]
  );

  const handleLongPressSong = useCallback(
    (song: Song) => {
      navigation.navigate("SelectSongs", {
        initialSongId: song.id,
        songIds: albumSongs.map((s) => s.id),
      });
    },
    [navigation, albumSongs]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const renderSongItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <SongRow
        song={item}
        index={index}
        leadingMode="trackNumber"
        isActive={item.id === currentSongId}
        onPress={handlePlaySong}
        onLongPress={handleLongPressSong}
        onSwipeQueue={handleSwipeQueue}
        onOpenMenu={openSongMenu}
      />
    ),
    [
      currentSongId,
      handlePlaySong,
      handleLongPressSong,
      handleSwipeQueue,
      openSongMenu,
    ]
  );

  const listHeader = useMemo(
    () => (
      <View className="items-center gap-gutter-sm pb-gutter-lg">
        <View className="rounded-lg overflow-hidden shadow-sm">
          <ArtworkThumb
            uri={album?.artworkUri}
            size={176}
            fallbackIcon="album"
          />
        </View>

        <View className="items-center gap-gutter-xs mt-gutter-xs">
          <Text className="font-headline text-display-lg-mobile text-on-surface text-center">
            {albumTitle}
          </Text>

          {album ? (
            <Pressable
              onPress={() => {
                if (artistId) {
                  navigation.navigate("ArtistDetail", { artistId });
                }
              }}
              disabled={!artistId}
              accessibilityRole="button"
              accessibilityLabel={`Open artist ${album.artist}`}
              className="min-h-[48px] px-gutter-md rounded-full items-center justify-center"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.surfaceContainer }
                  : undefined
              }
            >
              <Text className="font-title text-title-md text-primary text-center">
                {album.artist}
              </Text>
            </Pressable>
          ) : null}

          {album ? (
            <Text
              className="font-mono text-mono-sm text-on-surface-variant text-center"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {album.genre} · {pluralize(album.songCount, "song", "songs")} ·{" "}
              {formatDuration(album.totalDurationMs)}
            </Text>
          ) : null}
        </View>

        <PlayShuffleRow
          onPlayAll={handlePlayAll}
          onShuffle={handleShuffle}
          disabled={albumSongs.length === 0}
        />
      </View>
    ),
    [
      album,
      albumTitle,
      artistId,
      navigation,
      handlePlayAll,
      handleShuffle,
      albumSongs.length,
      colors.surfaceContainer,
    ]
  );

  return (
    <View className="flex-1 bg-surface">
      <DetailHeader
        title={albumTitle}
        subtitle={album?.artist}
        onBack={() => navigation.goBack()}
      />

      <FlashList<Song>
        data={albumSongs}
        extraData={currentSongId}
        keyExtractor={keyById}
        renderItem={renderSongItem}
        ListHeaderComponent={listHeader}
        maintainVisibleContentPosition={MVCP_DISABLED}
        drawDistance={500}
        contentContainerStyle={styles.listContent}
      />

      <MiniPlayer onOpenNowPlaying={handleOpenNowPlaying} />
    </View>
  );
}
