import React, { useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlashList } from "@shopify/flash-list";
import { DetailHeader } from "../components/DetailHeader";
import { MaterialSymbol } from "../components/MaterialSymbol";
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
import { getGenreById, getSongsByGenre } from "../storage/libraryRepo";
import type { Song } from "../types/domain";
import { pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "GenreDetail">;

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
 * Genre detail screen (SPEC.md line 193):
 * - O(1) instant lookup from in-memory LibraryCatalog (zero SQLite query on push transition)
 * - Back header only, Name, "{N} songs", Play all & Shuffle, song rows, docked Mini-player
 */
export function GenreDetailScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const { genresById, songsByGenreId, libraryVersion } = useLibraryCatalog();
  const currentSongId = useActiveSongId();
  const { playContext, playContextShuffled, queueSongWithFeedback } =
    usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();
  const { showToast } = useToastActions();
  const colors = useThemeColors();

  const { genre, genreSongs } = useMemo(() => {
    const cachedGenre = genresById.get(route.params.genreId);
    const cachedSongs = songsByGenreId.get(route.params.genreId);
    if (cachedGenre && cachedSongs) {
      return { genre: cachedGenre, genreSongs: cachedSongs };
    }
    const db = getDatabase();
    return {
      genre: getGenreById(db, route.params.genreId),
      genreSongs: getSongsByGenre(db, route.params.genreId),
    };
  }, [route.params.genreId, genresById, songsByGenreId, libraryVersion]);

  const genreName = genre?.name ?? decodeURIComponent(route.params.genreId);

  const handlePlayAll = useCallback(() => {
    if (genreSongs.length === 0) return;
    void playContext(genreSongs, 0, { type: "genre", label: genreName });
  }, [genreSongs, genreName, playContext]);

  const handleShuffle = useCallback(() => {
    if (genreSongs.length === 0) return;
    void playContextShuffled(genreSongs, { type: "genre", label: genreName });
    showToast(`Shuffling ${genreName}`);
  }, [genreSongs, genreName, playContextShuffled, showToast]);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const idx =
        typeof index === "number" && genreSongs[index]?.id === song.id
          ? index
          : genreSongs.findIndex((s) => s.id === song.id);
      void playContext(genreSongs, idx >= 0 ? idx : 0, {
        type: "genre",
        label: genreName,
      });
    },
    [genreSongs, genreName, playContext]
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
        songIds: genreSongs.map((s) => s.id),
      });
    },
    [navigation, genreSongs]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const renderSongItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <SongRow
        song={item}
        index={index}
        subtitle={item.artist}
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
        <View className="w-20 h-20 rounded-xl bg-surface-container border border-outline-variant items-center justify-center">
          <MaterialSymbol
            name="music_note"
            size={38}
            color={colors.primary}
          />
        </View>

        <View className="items-center gap-gutter-xs mt-gutter-xs">
          <Text className="font-headline text-display-lg-mobile text-on-surface text-center">
            {genreName}
          </Text>
          <Text
            className="font-mono text-mono-sm text-on-surface-variant"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {pluralize(genreSongs.length, "song", "songs")}
          </Text>
        </View>

        <PlayShuffleRow
          onPlayAll={handlePlayAll}
          onShuffle={handleShuffle}
          disabled={genreSongs.length === 0}
        />
      </View>
    ),
    [genreName, genreSongs.length, handlePlayAll, handleShuffle, colors.primary]
  );

  return (
    <View className="flex-1 bg-surface">
      <DetailHeader
        title={genreName}
        subtitle={pluralize(genreSongs.length, "song", "songs")}
        onBack={() => navigation.goBack()}
      />

      <FlashList<Song>
        data={genreSongs}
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
