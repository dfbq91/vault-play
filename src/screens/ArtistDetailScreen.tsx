import React, { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
import {
  getAlbumsByArtist,
  getArtistById,
  getSongsByArtist,
} from "../storage/libraryRepo";
import type { Song } from "../types/domain";
import { pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "ArtistDetail">;

export const INITIAL_ARTIST_SONGS_SHOWN = 5;

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 20,
    paddingBottom: 28,
  },
  albumsScroll: {
    gap: 12,
  },
});

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: Song) => item.id;

/**
 * Artist detail screen (SPEC.md line 192 & Section 8 line 367):
 * - O(1) instant lookup from in-memory LibraryCatalog (zero SQLite query on push transition)
 * - Back header only, artwork, name, primary genre & counts, Play all & Shuffle,
 *   Albums carousel, Songs section showing up to 5 initially + "Show all ({total})",
 *   docked Mini-player
 */
export function ArtistDetailScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const { artistsById, albumsByArtistId, songsByArtistId, libraryVersion } =
    useLibraryCatalog();
  const currentSongId = useActiveSongId();
  const { playContext, playContextShuffled, queueSongWithFeedback } =
    usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();
  const { showToast } = useToastActions();
  const colors = useThemeColors();
  const [showAllSongs, setShowAllSongs] = useState(false);

  const { artist, artistAlbums, artistSongs } = useMemo(() => {
    const cachedArtist = artistsById.get(route.params.artistId);
    const cachedSongs = songsByArtistId.get(route.params.artistId);
    if (cachedArtist && cachedSongs) {
      return {
        artist: cachedArtist,
        artistAlbums: albumsByArtistId.get(route.params.artistId) ?? [],
        artistSongs: cachedSongs,
      };
    }
    const db = getDatabase();
    return {
      artist: getArtistById(db, route.params.artistId),
      artistAlbums: getAlbumsByArtist(db, route.params.artistId),
      artistSongs: getSongsByArtist(db, route.params.artistId),
    };
  }, [
    route.params.artistId,
    artistsById,
    albumsByArtistId,
    songsByArtistId,
    libraryVersion,
  ]);

  const artistName = artist?.name ?? "Artist";

  const visibleSongs = useMemo(() => {
    if (showAllSongs || artistSongs.length <= INITIAL_ARTIST_SONGS_SHOWN) {
      return artistSongs;
    }
    return artistSongs.slice(0, INITIAL_ARTIST_SONGS_SHOWN);
  }, [artistSongs, showAllSongs]);

  const handlePlayAll = useCallback(() => {
    if (artistSongs.length === 0) return;
    void playContext(artistSongs, 0, { type: "artist", label: artistName });
  }, [artistSongs, artistName, playContext]);

  const handleShuffle = useCallback(() => {
    if (artistSongs.length === 0) return;
    void playContextShuffled(artistSongs, {
      type: "artist",
      label: artistName,
    });
    showToast(`Shuffling ${artistName}`);
  }, [artistSongs, artistName, playContextShuffled, showToast]);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const idx =
        typeof index === "number" && artistSongs[index]?.id === song.id
          ? index
          : artistSongs.findIndex((s) => s.id === song.id);
      void playContext(artistSongs, idx >= 0 ? idx : 0, {
        type: "artist",
        label: artistName,
      });
    },
    [artistSongs, artistName, playContext]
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
        songIds: artistSongs.map((s) => s.id),
      });
    },
    [navigation, artistSongs]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const renderSongItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <SongRow
        song={item}
        index={index}
        subtitle={item.album}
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
      <View className="gap-gutter-xl pb-gutter-sm">
        {/* Hero */}
        <View className="items-center gap-gutter-sm">
          <ArtworkThumb
            uri={artist?.artworkUri}
            size={140}
            shape="circle"
            fallbackIcon="person"
          />
          <View className="items-center gap-gutter-xs mt-gutter-xs">
            <Text className="font-headline text-display-lg-mobile text-on-surface text-center">
              {artistName}
            </Text>
            {artist ? (
              <Text
                className="font-mono text-mono-sm text-on-surface-variant text-center"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {artist.primaryGenre} ·{" "}
                {pluralize(artist.albumCount, "album", "albums")} ·{" "}
                {pluralize(artist.songCount, "song", "songs")}
              </Text>
            ) : null}
          </View>

          <PlayShuffleRow
            onPlayAll={handlePlayAll}
            onShuffle={handleShuffle}
            disabled={artistSongs.length === 0}
          />
        </View>

        {/* Albums section (zero years on cards) */}
        {artistAlbums.length > 0 ? (
          <View className="gap-gutter-md">
            <View className="flex-row items-center justify-between px-gutter-xs">
              <Text className="font-headline text-headline-md text-on-surface">
                Albums
              </Text>
              <Text
                className="font-mono text-mono-sm text-on-surface-variant"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {pluralize(artistAlbums.length, "album", "albums")}
              </Text>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.albumsScroll}
            >
              {artistAlbums.map((alb) => (
                <Pressable
                  key={alb.id}
                  onPress={() =>
                    navigation.navigate("AlbumDetail", { albumId: alb.id })
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Open album ${alb.title}`}
                  className="w-[144px] p-gutter-sm rounded-md bg-surface-container-lowest gap-gutter-sm"
                  style={({ pressed }) =>
                    pressed
                      ? { backgroundColor: colors.surfaceContainerLow }
                      : undefined
                  }
                >
                  <ArtworkThumb
                    uri={alb.artworkUri}
                    size={128}
                    fallbackIcon="album"
                  />
                  <View className="px-gutter-xs gap-0.5">
                    <Text
                      numberOfLines={1}
                      className="font-title text-body-md text-on-surface"
                    >
                      {alb.title}
                    </Text>
                    <Text
                      className="font-mono text-mono-sm text-on-surface-variant"
                      style={{ fontVariant: ["tabular-nums"] }}
                    >
                      {pluralize(alb.songCount, "song", "songs")}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* Songs section header ("{shown} of {total}") */}
        <View className="flex-row items-center justify-between px-gutter-xs">
          <Text className="font-headline text-headline-md text-on-surface">
            Songs
          </Text>
          <Text
            className="font-mono text-mono-sm text-on-surface-variant"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {visibleSongs.length} of {artistSongs.length}
          </Text>
        </View>
      </View>
    ),
    [
      artist,
      artistName,
      artistAlbums,
      artistSongs.length,
      visibleSongs.length,
      handlePlayAll,
      handleShuffle,
      navigation,
      colors.surfaceContainerLow,
    ]
  );

  const listFooter = useMemo(
    () =>
      !showAllSongs && artistSongs.length > INITIAL_ARTIST_SONGS_SHOWN ? (
        <Pressable
          onPress={() => setShowAllSongs(true)}
          accessibilityRole="button"
          className="mt-gutter-md min-h-[48px] px-gutter-xl rounded-full bg-surface-container-high items-center justify-center"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: colors.surfaceContainerHighest }
              : undefined
          }
        >
          <Text className="font-label text-label-lg text-on-surface">
            Show all ({artistSongs.length})
          </Text>
        </Pressable>
      ) : null,
    [showAllSongs, artistSongs.length, colors.surfaceContainerHighest]
  );

  return (
    <View className="flex-1 bg-surface">
      <DetailHeader
        title={artistName}
        subtitle={artist?.primaryGenre}
        onBack={() => navigation.goBack()}
      />

      <FlashList<Song>
        data={visibleSongs}
        extraData={currentSongId}
        keyExtractor={keyById}
        renderItem={renderSongItem}
        ListHeaderComponent={listHeader}
        ListFooterComponent={listFooter}
        maintainVisibleContentPosition={MVCP_DISABLED}
        drawDistance={500}
        contentContainerStyle={styles.listContent}
      />

      <MiniPlayer onOpenNowPlaying={handleOpenNowPlaying} />
    </View>
  );
}
