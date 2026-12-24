import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AlphabetFastScroller,
  buildAlphabetSections,
  FAST_SCROLLER_MIN_ITEMS,
} from "../components/AlphabetFastScroller";
import { EmptyLibraryView } from "../components/EmptyLibraryView";
import {
  AlbumGridCard,
  ArtistRow,
  FolderRow,
  GenreRow,
} from "../components/LibraryListRows";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { MiniPlayer } from "../components/MiniPlayer";
import { SongRow } from "../components/SongRow";
import type { RootStackParamList } from "../navigation/types";
import {
  useLibraryActions,
  useLibraryCatalog,
  useLibraryScan,
} from "../state/LibraryContext";
import {
  useActiveSongId,
  usePlaybackActions,
} from "../state/PlaybackContext";
import { useSongOverlayActions } from "../state/SongOverlayContext";
import { useTheme } from "../state/ThemeContext";
import { useToastActions } from "../state/ToastContext";
import type { SongSortOrder } from "../storage/libraryRepo";
import type { Album, Artist, Folder, Genre, Song } from "../types/domain";
import {
  extractFileNameWithoutExtension,
  formatAlbumsOnDevice,
  formatArtistsOnDevice,
  formatFoldersOnDevice,
  formatGenresCount,
  formatSongsOnDevice,
} from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "Library">;
type LibraryTab = "Songs" | "Albums" | "Artists" | "Genres" | "Folders";

const LIBRARY_TABS: LibraryTab[] = [
  "Songs",
  "Albums",
  "Artists",
  "Genres",
  "Folders",
];

const styles = StyleSheet.create({
  tabPane: {
    flex: 1,
  },
  tabHidden: {
    display: "none",
  },
  songsContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 28,
  },
  albumsContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
  },
  entityContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
  },
  foldersContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 28,
  },
  emptyScroll: {
    flexGrow: 1,
  },
  tabBarContent: {
    gap: 8,
    paddingBottom: 2,
  },
  scanProgressRail: {
    width: "100%",
    height: 2,
    overflow: "hidden",
  },
  scanProgressFill: {
    width: "100%",
    height: "100%",
    transformOrigin: "left",
  },
});

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: { id: string }) => item.id;

function getSortLabel(sort: SongSortOrder): string {
  if (sort === "recent") return "Recently Added";
  if (sort === "duration") return "Duration";
  return "A–Z";
}

/**
 * Main Library screen with all 5 FlashList tabs (Songs, Albums, Artists, Genres, Folders),
 * A–Z fast-scroll scrubber (40+ items), tap-active-tab to scroll to top,
 * Empty/Live-scanning state, pull-to-refresh incremental scan, and docked Mini-player
 * (SPEC.md lines 172-187 & Stitch Library Light screens).
 */
export function LibraryScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [activeTab, setActiveTab] = useState<LibraryTab>("Songs");
  const [mountedTabs, setMountedTabs] = useState<Record<LibraryTab, boolean>>({
    Songs: true,
    Albums: false,
    Artists: false,
    Genres: false,
    Folders: false,
  });

  const songsListRef = useRef<FlashListRef<Song>>(null);
  const albumsListRef = useRef<FlashListRef<Album>>(null);
  const artistsListRef = useRef<FlashListRef<Artist>>(null);
  const genresListRef = useRef<FlashListRef<Genre>>(null);
  const foldersListRef = useRef<FlashListRef<Folder>>(null);

  const { songs, albums, artists, genres, folders, sortOrder } =
    useLibraryCatalog();
  const { isScanning, scanProgress, checkedFolders } = useLibraryScan();
  const { cycleSortOrder, rescanLibrary, chooseFolderManually } =
    useLibraryActions();
  const currentSongId = useActiveSongId();
  const { playContext, playContextShuffled, queueSongWithFeedback } =
    usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();
  const { showToast } = useToastActions();
  const { isDark, colors, toggleTheme } = useTheme();

  const handleToggleTheme = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const next = toggleTheme();
    showToast(next === "dark" ? "Dark theme enabled" : "Light theme enabled");
  }, [toggleTheme, showToast]);

  // Deterministic square album artwork pixel width for 2-column FlashList grid
  const albumArtSize = useMemo(() => {
    const colWidth = (windowWidth - 32 - 12) / 2;
    return Math.max(100, Math.floor(colWidth - 16));
  }, [windowWidth]);

  const handleSelectTab = useCallback(
    (tab: LibraryTab) => {
      if (tab === activeTab) {
        // One-handed convenience: tapping the already-active tab scrolls smoothly back to top
        if (tab === "Songs") songsListRef.current?.scrollToTop({ animated: true });
        else if (tab === "Albums") albumsListRef.current?.scrollToTop({ animated: true });
        else if (tab === "Artists") artistsListRef.current?.scrollToTop({ animated: true });
        else if (tab === "Genres") genresListRef.current?.scrollToTop({ animated: true });
        else if (tab === "Folders") foldersListRef.current?.scrollToTop({ animated: true });
        return;
      }
      setActiveTab(tab);
      setMountedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
    },
    [activeTab]
  );

  const handlePullRefresh = useCallback(() => {
    void rescanLibrary({ withToast: true });
  }, [rescanLibrary]);

  const handleShuffleHeader = useCallback(async () => {
    if (songs.length === 0) return;
    await playContextShuffled(songs, { type: "library", label: "Library" });
    if (activeTab === "Albums") {
      showToast(
        `Shuffling ${albums.length} local ${albums.length === 1 ? "album" : "albums"}`
      );
    } else {
      showToast(
        `Shuffling ${songs.length} local ${songs.length === 1 ? "song" : "songs"}`
      );
    }
  }, [songs, albums.length, activeTab, playContextShuffled, showToast]);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const idx =
        typeof index === "number" && songs[index]?.id === song.id
          ? index
          : songs.findIndex((s) => s.id === song.id);
      void playContext(songs, idx >= 0 ? idx : 0, {
        type: "library",
        label: "Library",
      });
    },
    [songs, playContext]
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
      });
    },
    [navigation]
  );

  const handleOpenAlbum = useCallback(
    (albumId: string) => {
      navigation.navigate("AlbumDetail", { albumId });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate("ArtistDetail", { artistId });
    },
    [navigation]
  );

  const handleOpenGenre = useCallback(
    (genreId: string) => {
      navigation.navigate("GenreDetail", { genreId });
    },
    [navigation]
  );

  const handleOpenFolder = useCallback(
    (folderId: string) => {
      navigation.navigate("FolderDetail", { folderId });
    },
    [navigation]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const handleJumpSongIndex = useCallback((index: number) => {
    void songsListRef.current?.scrollToIndex({ index, animated: false });
  }, []);

  const handleJumpAlbumIndex = useCallback((index: number) => {
    void albumsListRef.current?.scrollToIndex({ index, animated: false });
  }, []);

  const handleJumpArtistIndex = useCallback((index: number) => {
    void artistsListRef.current?.scrollToIndex({ index, animated: false });
  }, []);

  // Pre-computed A–Z fast-scroll buckets (only for >= 40 items)
  const songAlphaSections = useMemo(
    () =>
      sortOrder === "az" && songs.length >= FAST_SCROLLER_MIN_ITEMS
        ? buildAlphabetSections(songs, (s) => s.title)
        : [],
    [songs, sortOrder]
  );

  const albumAlphaSections = useMemo(
    () =>
      albums.length >= FAST_SCROLLER_MIN_ITEMS
        ? buildAlphabetSections(albums, (a) => a.title)
        : [],
    [albums]
  );

  const artistAlphaSections = useMemo(
    () =>
      artists.length >= FAST_SCROLLER_MIN_ITEMS
        ? buildAlphabetSections(artists, (a) => a.name)
        : [],
    [artists]
  );

  const renderSongItem = useCallback(
    ({ item, index }: { item: Song; index: number }) => (
      <SongRow
        song={item}
        index={index}
        title={extractFileNameWithoutExtension(item.filePath, item.title)}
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

  const renderAlbumItem = useCallback(
    ({ item, index }: { item: Album; index: number }) => (
      <AlbumGridCard
        album={item}
        index={index}
        artSize={albumArtSize}
        onPress={handleOpenAlbum}
      />
    ),
    [albumArtSize, handleOpenAlbum]
  );

  const renderArtistItem = useCallback(
    ({ item }: { item: Artist }) => (
      <ArtistRow artist={item} onPress={handleOpenArtist} />
    ),
    [handleOpenArtist]
  );

  const renderGenreItem = useCallback(
    ({ item }: { item: Genre }) => (
      <GenreRow genre={item} onPress={handleOpenGenre} />
    ),
    [handleOpenGenre]
  );

  const renderFolderItem = useCallback(
    ({ item }: { item: Folder }) => (
      <FolderRow folder={item} onPress={handleOpenFolder} />
    ),
    [handleOpenFolder]
  );

  const songsHeader = useMemo(
    () => (
      <View className="flex-row items-center justify-between gap-gutter-sm mb-gutter-sm">
        <View className="flex-row items-center gap-gutter-xs flex-1 min-w-0">
          <MaterialSymbol
            name="swipe_right"
            size={18}
            color={colors.primary}
          />
          <Text
            numberOfLines={1}
            className="font-label text-label-md text-on-surface-variant flex-1"
          >
            Swipe a song right to add to queue
          </Text>
        </View>

        <Pressable
          onPress={cycleSortOrder}
          accessibilityRole="button"
          accessibilityLabel={`Sort songs: ${getSortLabel(sortOrder)}`}
          className="flex-row items-center gap-gutter-xs min-h-[48px] px-gutter-md rounded-full bg-surface-container-low border border-outline-variant shrink-0"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: colors.surfaceContainer }
              : undefined
          }
        >
          <MaterialSymbol
            name="sort"
            size={18}
            color={colors.primary}
          />
          <Text className="font-label text-label-md text-on-surface">
            {getSortLabel(sortOrder)}
          </Text>
        </Pressable>
      </View>
    ),
    [cycleSortOrder, sortOrder, colors.primary, colors.surfaceContainer]
  );

  const albumsHeader = useMemo(
    () => (
      <View className="flex-row items-center justify-between px-gutter-xs mb-gutter-md">
        <Text
          className="font-label text-label-md text-on-surface-variant"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {formatAlbumsOnDevice(albums.length)}
        </Text>
        <Text className="font-mono text-mono-sm text-on-surface-variant">
          A–Z
        </Text>
      </View>
    ),
    [albums.length]
  );

  const artistsHeader = useMemo(
    () => (
      <View className="flex-row items-center justify-between px-gutter-xs mb-gutter-sm">
        <Text
          className="font-label text-label-md text-on-surface-variant"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {formatArtistsOnDevice(artists.length)}
        </Text>
        <Text className="font-mono text-mono-sm text-on-surface-variant">
          A–Z
        </Text>
      </View>
    ),
    [artists.length]
  );

  const genresHeader = useMemo(
    () => (
      <View className="flex-row items-center justify-between px-gutter-xs mb-gutter-sm">
        <Text
          className="font-label text-label-md text-on-surface-variant"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {formatGenresCount(genres.length)}
        </Text>
        <Text className="font-mono text-mono-sm text-on-surface-variant">
          By songs
        </Text>
      </View>
    ),
    [genres.length]
  );

  const foldersHeader = useMemo(
    () => (
      <View className="flex-row items-center justify-between gap-gutter-sm px-gutter-xs mb-gutter-sm">
        <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0 flex-wrap">
          <Text
            className="font-label text-label-md text-on-surface-variant"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {formatFoldersOnDevice(folders.length)}
          </Text>
          <View className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container">
            <Text className="font-mono text-mono-sm text-on-surface-variant">
              Device storage
            </Text>
          </View>
        </View>

        <Pressable
          onPress={() => void chooseFolderManually()}
          accessibilityRole="button"
          accessibilityLabel="Choose folder"
          className="flex-row items-center gap-gutter-xs min-h-[48px] px-gutter-md rounded-full bg-surface-container-high shrink-0"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: colors.surfaceContainerHighest }
              : undefined
          }
        >
          <MaterialSymbol
            name="create_new_folder"
            size={18}
            color={colors.primary}
          />
          <Text className="font-label text-label-md text-on-surface">
            Choose folder
          </Text>
        </Pressable>
      </View>
    ),
    [
      folders.length,
      chooseFolderManually,
      colors.surfaceContainerHighest,
      colors.primary,
    ]
  );

  const isEmpty = songs.length === 0;
  const progressiveRatio =
    isScanning && scanProgress && scanProgress.total > 0
      ? Math.max(0.05, Math.min(1, scanProgress.parsed / scanProgress.total))
      : null;

  return (
    <View className="flex-1 bg-surface">
      {/* Sticky Library Header */}
      <View
        className="bg-surface border-b border-outline-variant px-page-margin pb-gutter-md"
        style={{ paddingTop: Math.max(insets.top, 12) + 8 }}
      >
        <View className="flex-row items-center justify-between gap-gutter-md mb-gutter-md">
          <View className="flex-1 min-w-0">
            <Text className="font-headline text-display-lg-mobile text-on-surface">
              Library
            </Text>
            <Text
              className="font-body text-body-md text-on-surface-variant"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {formatSongsOnDevice(songs.length)}
            </Text>
          </View>

          <View className="flex-row items-center gap-gutter-sm shrink-0">
            {!isEmpty ? (
              <Pressable
                onPress={() => void handleShuffleHeader()}
                accessibilityRole="button"
                accessibilityLabel="Shuffle library"
                className="flex-row items-center justify-center gap-gutter-xs min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: colors.surfaceContainerHighest }
                    : undefined
                }
              >
                <MaterialSymbol
                  name="shuffle"
                  size={20}
                  color={colors.primary}
                />
                <Text className="font-label text-label-lg text-on-surface">
                  Shuffle
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={handleToggleTheme}
              accessibilityRole="button"
              accessibilityLabel={
                isDark ? "Switch to light theme" : "Switch to dark theme"
              }
              accessibilityState={{ checked: isDark }}
              className="w-12 h-12 rounded-full bg-surface-container-high items-center justify-center shrink-0"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.surfaceContainerHighest }
                  : undefined
              }
            >
              <MaterialSymbol
                name={isDark ? "light_mode" : "dark_mode"}
                size={22}
                color={colors.onSurface}
              />
            </Pressable>

            <Pressable
              onPress={() => navigation.navigate("Search")}
              accessibilityRole="button"
              accessibilityLabel="Search library"
              className="w-12 h-12 rounded-full bg-surface-container-high items-center justify-center shrink-0"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.surfaceContainerHighest }
                  : undefined
              }
            >
              <MaterialSymbol
                name="search"
                size={22}
                color={colors.onSurface}
              />
            </Pressable>
          </View>
        </View>

        {/* Horizontal 48 dp Pill Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabBarContent}
        >
          {LIBRARY_TABS.map((tab) => {
            const selected = activeTab === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => handleSelectTab(tab)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                className={`min-h-[48px] px-gutter-lg rounded-full items-center justify-center ${
                  selected ? "bg-primary" : "bg-surface-container"
                }`}
              >
                <Text
                  className={`font-label text-label-lg ${
                    selected ? "text-on-primary" : "text-on-surface-variant"
                  }`}
                >
                  {tab}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Non-blocking live progress bar during large progressive background scans */}
      {!isEmpty && progressiveRatio !== null ? (
        <View
          style={[
            styles.scanProgressRail,
            { backgroundColor: colors.surfaceContainerHighest },
          ]}
        >
          <View
            style={[
              styles.scanProgressFill,
              {
                backgroundColor: colors.primary,
                transform: [{ scaleX: progressiveRatio }],
              },
            ]}
          />
        </View>
      ) : null}

      {/* Main Content */}
      <View className="flex-1">
        {isEmpty ? (
          <ScrollView
            contentContainerStyle={styles.emptyScroll}
            refreshControl={
              <RefreshControl
                refreshing={isScanning}
                onRefresh={handlePullRefresh}
                colors={[colors.primary]}
                tintColor={colors.primary}
                progressBackgroundColor={colors.surfaceContainer}
              />
            }
          >
            <EmptyLibraryView
              checkedFolders={checkedFolders}
              isScanning={isScanning}
              scanProgress={scanProgress}
              onScanAgain={() => void rescanLibrary({ withToast: true })}
              onChooseFolder={() => void chooseFolderManually()}
            />
          </ScrollView>
        ) : (
          <>
            {mountedTabs.Songs ? (
              <View
                style={[
                  styles.tabPane,
                  activeTab !== "Songs" && styles.tabHidden,
                ]}
              >
                <FlashList<Song>
                  ref={songsListRef}
                  data={songs}
                  extraData={currentSongId}
                  keyExtractor={keyById}
                  renderItem={renderSongItem}
                  ListHeaderComponent={songsHeader}
                  maintainVisibleContentPosition={MVCP_DISABLED}
                  drawDistance={500}
                  refreshControl={
                    <RefreshControl
                      refreshing={isScanning}
                      onRefresh={handlePullRefresh}
                      colors={[colors.primary]}
                      tintColor={colors.primary}
                      progressBackgroundColor={colors.surfaceContainer}
                    />
                  }
                  contentContainerStyle={styles.songsContent}
                />
                <AlphabetFastScroller
                  sections={songAlphaSections}
                  visible={activeTab === "Songs"}
                  onJumpToIndex={handleJumpSongIndex}
                />
              </View>
            ) : null}

            {mountedTabs.Albums ? (
              <View
                style={[
                  styles.tabPane,
                  activeTab !== "Albums" && styles.tabHidden,
                ]}
              >
                <FlashList<Album>
                  ref={albumsListRef}
                  data={albums}
                  numColumns={2}
                  keyExtractor={keyById}
                  renderItem={renderAlbumItem}
                  ListHeaderComponent={albumsHeader}
                  maintainVisibleContentPosition={MVCP_DISABLED}
                  drawDistance={600}
                  refreshControl={
                    <RefreshControl
                      refreshing={isScanning}
                      onRefresh={handlePullRefresh}
                      colors={[colors.primary]}
                      tintColor={colors.primary}
                      progressBackgroundColor={colors.surfaceContainer}
                    />
                  }
                  contentContainerStyle={styles.albumsContent}
                />
                <AlphabetFastScroller
                  sections={albumAlphaSections}
                  visible={activeTab === "Albums"}
                  onJumpToIndex={handleJumpAlbumIndex}
                />
              </View>
            ) : null}

            {mountedTabs.Artists ? (
              <View
                style={[
                  styles.tabPane,
                  activeTab !== "Artists" && styles.tabHidden,
                ]}
              >
                <FlashList<Artist>
                  ref={artistsListRef}
                  data={artists}
                  keyExtractor={keyById}
                  renderItem={renderArtistItem}
                  ListHeaderComponent={artistsHeader}
                  maintainVisibleContentPosition={MVCP_DISABLED}
                  drawDistance={500}
                  refreshControl={
                    <RefreshControl
                      refreshing={isScanning}
                      onRefresh={handlePullRefresh}
                      colors={[colors.primary]}
                      tintColor={colors.primary}
                      progressBackgroundColor={colors.surfaceContainer}
                    />
                  }
                  contentContainerStyle={styles.entityContent}
                />
                <AlphabetFastScroller
                  sections={artistAlphaSections}
                  visible={activeTab === "Artists"}
                  onJumpToIndex={handleJumpArtistIndex}
                />
              </View>
            ) : null}

            {mountedTabs.Genres ? (
              <View
                style={[
                  styles.tabPane,
                  activeTab !== "Genres" && styles.tabHidden,
                ]}
              >
                <FlashList<Genre>
                  ref={genresListRef}
                  data={genres}
                  keyExtractor={keyById}
                  renderItem={renderGenreItem}
                  ListHeaderComponent={genresHeader}
                  maintainVisibleContentPosition={MVCP_DISABLED}
                  drawDistance={500}
                  refreshControl={
                    <RefreshControl
                      refreshing={isScanning}
                      onRefresh={handlePullRefresh}
                      colors={[colors.primary]}
                      tintColor={colors.primary}
                      progressBackgroundColor={colors.surfaceContainer}
                    />
                  }
                  contentContainerStyle={styles.entityContent}
                />
              </View>
            ) : null}

            {mountedTabs.Folders ? (
              <View
                style={[
                  styles.tabPane,
                  activeTab !== "Folders" && styles.tabHidden,
                ]}
              >
                <FlashList<Folder>
                  ref={foldersListRef}
                  data={folders}
                  keyExtractor={keyById}
                  renderItem={renderFolderItem}
                  ListHeaderComponent={foldersHeader}
                  maintainVisibleContentPosition={MVCP_DISABLED}
                  drawDistance={500}
                  refreshControl={
                    <RefreshControl
                      refreshing={isScanning}
                      onRefresh={handlePullRefresh}
                      colors={[colors.primary]}
                      tintColor={colors.primary}
                      progressBackgroundColor={colors.surfaceContainer}
                    />
                  }
                  contentContainerStyle={styles.foldersContent}
                />
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* Docked Mini-player (hidden when currentSong === null) */}
      <MiniPlayer onOpenNowPlaying={handleOpenNowPlaying} />
    </View>
  );
}
