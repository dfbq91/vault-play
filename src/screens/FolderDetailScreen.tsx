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
import { getFolderById, getSongsByFolder } from "../storage/libraryRepo";
import type { Song } from "../types/domain";
import { pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "FolderDetail">;

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 28,
  },
});

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: Song) => item.id;

/**
 * Folder detail screen (SPEC.md line 194):
 * - O(1) instant lookup from in-memory LibraryCatalog (zero SQLite query on push transition)
 * - Back header only, folder name, displayPath, "{N} files", Play all & Shuffle,
 *   swipe hint, song rows, docked Mini-player
 */
export function FolderDetailScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const { foldersById, songsByFolderId, libraryVersion } = useLibraryCatalog();
  const currentSongId = useActiveSongId();
  const { playContext, playContextShuffled, queueSongWithFeedback } =
    usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();
  const { showToast } = useToastActions();
  const colors = useThemeColors();

  const { folder, folderSongs } = useMemo(() => {
    const cachedFolder = foldersById.get(route.params.folderId);
    const cachedSongs = songsByFolderId.get(route.params.folderId);
    if (cachedFolder && cachedSongs) {
      return { folder: cachedFolder, folderSongs: cachedSongs };
    }
    const db = getDatabase();
    return {
      folder: getFolderById(db, route.params.folderId),
      folderSongs: getSongsByFolder(db, route.params.folderId),
    };
  }, [route.params.folderId, foldersById, songsByFolderId, libraryVersion]);

  const folderName = folder?.name ?? "Folder";
  const displayPath = folder?.displayPath ?? "";

  const handlePlayAll = useCallback(() => {
    if (folderSongs.length === 0) return;
    void playContext(folderSongs, 0, {
      type: "folder",
      label: displayPath || folderName,
    });
  }, [folderSongs, displayPath, folderName, playContext]);

  const handleShuffle = useCallback(() => {
    if (folderSongs.length === 0) return;
    void playContextShuffled(folderSongs, {
      type: "folder",
      label: displayPath || folderName,
    });
    showToast(`Shuffling ${folderName}`);
  }, [folderSongs, displayPath, folderName, playContextShuffled, showToast]);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const idx =
        typeof index === "number" && folderSongs[index]?.id === song.id
          ? index
          : folderSongs.findIndex((s) => s.id === song.id);
      void playContext(folderSongs, idx >= 0 ? idx : 0, {
        type: "folder",
        label: displayPath || folderName,
      });
    },
    [folderSongs, displayPath, folderName, playContext]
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
        songIds: folderSongs.map((s) => s.id),
      });
    },
    [navigation, folderSongs]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const renderSongItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <SongRow
        song={item}
        index={index}
        subtitle={`${item.artist} · ${item.album}`}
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
      <View className="gap-gutter-md pb-gutter-sm">
        {/* Folder header card */}
        <View className="p-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant gap-gutter-md">
          <View className="flex-row items-center gap-gutter-md">
            <View className="w-14 h-14 rounded-md bg-surface-container items-center justify-center shrink-0">
              <MaterialSymbol
                name="folder"
                size={28}
                color={colors.primary}
                filled
              />
            </View>
            <View className="flex-1 min-w-0 gap-0.5">
              <Text
                numberOfLines={1}
                className="font-headline text-headline-lg text-on-surface"
              >
                {folderName}
              </Text>
              <Text
                numberOfLines={1}
                className="font-mono text-mono-sm text-on-surface-variant"
              >
                {displayPath}
              </Text>
              <Text
                className="font-mono text-mono-sm text-primary"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {pluralize(folderSongs.length, "file", "files")}
              </Text>
            </View>
          </View>

          <PlayShuffleRow
            onPlayAll={handlePlayAll}
            onShuffle={handleShuffle}
            disabled={folderSongs.length === 0}
          />
        </View>

        {/* Swipe hint */}
        <View className="flex-row items-center gap-gutter-xs px-gutter-xs">
          <MaterialSymbol
            name="swipe_right"
            size={18}
            color={colors.primary}
          />
          <Text className="font-label text-label-md text-on-surface-variant">
            Swipe a song right to add to queue
          </Text>
        </View>
      </View>
    ),
    [
      folderName,
      displayPath,
      folderSongs.length,
      handlePlayAll,
      handleShuffle,
      colors.primary,
    ]
  );

  return (
    <View className="flex-1 bg-surface">
      <DetailHeader
        title={folderName}
        subtitle={displayPath}
        onBack={() => navigation.goBack()}
      />

      <FlashList<Song>
        data={folderSongs}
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
