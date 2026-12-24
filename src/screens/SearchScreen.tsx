import React, {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlashList } from "@shopify/flash-list";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArtistRow,
  GenreRow,
  SearchAlbumRow,
} from "../components/LibraryListRows";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { MiniPlayer } from "../components/MiniPlayer";
import { SongRow } from "../components/SongRow";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryCatalog } from "../state/LibraryContext";
import {
  useActiveSongId,
  usePlaybackActions,
} from "../state/PlaybackContext";
import { useSongOverlayActions } from "../state/SongOverlayContext";
import { getDatabase } from "../storage/database";
import {
  listRecentSearchesAsync,
  recordRecentSearchAsync,
} from "../storage/libraryRepo";
import {
  EMPTY_SEARCH_RESULTS,
  searchLibraryAsync,
  stripDiacritics,
  type SearchResults,
} from "../storage/searchRepo";
import { THEME_COLORS } from "../theme/tokens";
import type { Album, Artist, Genre, Song } from "../types/domain";
import { pluralize } from "../utils/format";
import { buildSuggestedSearchChips } from "../utils/uiHelpers";

type Props = NativeStackScreenProps<RootStackParamList, "Search">;

const SEARCH_DEBOUNCE_MS = 120;

type SearchListItem =
  | { kind: "songCountHeader"; id: string; count: number }
  | { kind: "song"; id: string; song: Song; songIndex: number }
  | { kind: "sectionHeader"; id: string; title: string }
  | { kind: "album"; id: string; album: Album }
  | { kind: "artist"; id: string; artist: Artist }
  | { kind: "genre"; id: string; genre: Genre };

const styles = StyleSheet.create({
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
  },
  chipsScroll: {
    gap: 8,
    paddingTop: 2,
  },
  songCountLabel: {
    marginBottom: 8,
    paddingHorizontal: 4,
    fontVariant: ["tabular-nums"],
  },
  sectionHeading: {
    paddingHorizontal: 4,
    paddingTop: 12,
    paddingBottom: 8,
  },
});

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: SearchListItem) => item.id;
const getSearchItemType = (item: SearchListItem) => item.kind;

/**
 * FR-5 Search screen (SPEC.md lines 196-199):
 * - Deferred keyboard focus after transitionEnd (no Android adjustResize push hitch)
 * - Async off-JS-thread FTS5 search + O(1) in-memory entity hydration + persisted recent chips
 * - FlashList with typed recycle pools across songs, albums, artists, and genres
 * - Docked Mini-player
 */
export function SearchScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [recentQueries, setRecentQueries] = useState<string[]>([]);
  const [results, setResults] = useState<SearchResults>(EMPTY_SEARCH_RESULTS);
  const [isQuerying, setIsQuerying] = useState(false);

  const {
    genres,
    artists,
    albumsById,
    artistsById,
    genresByName,
    libraryVersion,
  } = useLibraryCatalog();
  const currentSongId = useActiveSongId();
  const { playContext, queueSongWithFeedback } = usePlaybackActions();
  const { openSongMenu } = useSongOverlayActions();

  // Focus input cleanly after screen entrance transition to avoid mid-slide adjustResize jank
  useEffect(() => {
    let focused = false;
    const focusOnce = () => {
      if (focused) return;
      focused = true;
      inputRef.current?.focus();
    };
    const unsub = navigation.addListener("transitionEnd", focusOnce);
    const fallbackTimer = setTimeout(focusOnce, 220);
    return () => {
      unsub();
      clearTimeout(fallbackTimer);
    };
  }, [navigation]);

  // Hydrate persisted recent searches once on mount
  useEffect(() => {
    let active = true;
    void listRecentSearchesAsync(getDatabase(), 4)
      .then((recent) => {
        if (active && recent.length > 0) {
          setRecentQueries(recent);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Fast 120 ms debounce while typing
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setDebouncedQuery("");
      setResults(EMPTY_SEARCH_RESULTS);
      setIsQuerying(false);
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  // Off-JS-thread async FTS5 search with cancellation & React.startTransition
  useEffect(() => {
    if (debouncedQuery.length === 0) {
      setResults(EMPTY_SEARCH_RESULTS);
      setIsQuerying(false);
      return;
    }
    let cancelled = false;
    setIsQuerying(true);
    void searchLibraryAsync(getDatabase(), debouncedQuery, {
      entityMaps: { albumsById, artistsById, genresByName },
    })
      .then((next) => {
        if (cancelled) return;
        startTransition(() => {
          setResults(next);
          setIsQuerying(false);
        });
      })
      .catch((err) => {
        console.error("[VaultPlay] Search query failed:", err);
        if (!cancelled) {
          setIsQuerying(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, albumsById, artistsById, genresByName, libraryVersion]);

  const trimmedQuery = query.trim();
  const normalizedQuery = stripDiacritics(trimmedQuery);
  const latestQueryRef = useRef(trimmedQuery);
  latestQueryRef.current = trimmedQuery;

  const chips = useMemo(
    () => buildSuggestedSearchChips(genres, artists, recentQueries, 6),
    [genres, artists, recentQueries]
  );

  const listItems = useMemo<SearchListItem[]>(() => {
    if (debouncedQuery.length === 0) {
      return [];
    }
    const items: SearchListItem[] = [];
    if (results.songs.length > 0) {
      items.push({
        kind: "songCountHeader",
        id: "hdr-songs",
        count: results.songs.length,
      });
      for (let i = 0; i < results.songs.length; i += 1) {
        const song = results.songs[i]!;
        items.push({ kind: "song", id: `song:${song.id}`, song, songIndex: i });
      }
    }
    if (results.albums.length > 0) {
      items.push({ kind: "sectionHeader", id: "hdr-albums", title: "Albums" });
      for (const album of results.albums) {
        items.push({ kind: "album", id: `album:${album.id}`, album });
      }
    }
    if (results.artists.length > 0) {
      items.push({
        kind: "sectionHeader",
        id: "hdr-artists",
        title: "Artists",
      });
      for (const artist of results.artists) {
        items.push({ kind: "artist", id: `artist:${artist.id}`, artist });
      }
    }
    if (results.genres.length > 0) {
      items.push({ kind: "sectionHeader", id: "hdr-genres", title: "Genres" });
      for (const genre of results.genres) {
        items.push({ kind: "genre", id: `genre:${genre.id}`, genre });
      }
    }
    return items;
  }, [debouncedQuery, results]);

  const recordRecent = useCallback((text: string) => {
    const cleaned = text.trim();
    if (cleaned.length < 2) return;
    setRecentQueries((prev) => {
      const filtered = prev.filter(
        (item) => item.toLowerCase() !== cleaned.toLowerCase()
      );
      return [cleaned, ...filtered].slice(0, 4);
    });
    void recordRecentSearchAsync(getDatabase(), cleaned).catch(() => {});
  }, []);

  const handleSelectChip = useCallback(
    (chip: string) => {
      if (stripDiacritics(chip) === normalizedQuery) {
        setQuery("");
        setDebouncedQuery("");
      } else {
        setQuery(chip);
        setDebouncedQuery(chip.trim());
        Keyboard.dismiss();
      }
    },
    [normalizedQuery]
  );

  const handleClearQuery = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
  }, []);

  const handlePlaySong = useCallback(
    (song: Song, index?: number) => {
      const label = debouncedQuery || latestQueryRef.current || "Search";
      recordRecent(label);
      const idx =
        typeof index === "number" && results.songs[index]?.id === song.id
          ? index
          : results.songs.findIndex((s) => s.id === song.id);
      void playContext(results.songs, idx >= 0 ? idx : 0, {
        type: "search",
        label,
      });
    },
    [results.songs, debouncedQuery, playContext, recordRecent]
  );

  const handleSwipeQueue = useCallback(
    (song: Song) => {
      void queueSongWithFeedback(song);
    },
    [queueSongWithFeedback]
  );

  const handleLongPressSong = useCallback(
    (song: Song) => {
      Keyboard.dismiss();
      navigation.navigate("SelectSongs", {
        initialSongId: song.id,
        songIds: results.songs.map((s) => s.id),
      });
    },
    [navigation, results.songs]
  );

  const handleOpenAlbum = useCallback(
    (albumId: string) => {
      recordRecent(debouncedQuery || latestQueryRef.current);
      navigation.navigate("AlbumDetail", { albumId });
    },
    [debouncedQuery, recordRecent, navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      recordRecent(debouncedQuery || latestQueryRef.current);
      navigation.navigate("ArtistDetail", { artistId });
    },
    [debouncedQuery, recordRecent, navigation]
  );

  const handleOpenGenre = useCallback(
    (genreId: string) => {
      recordRecent(debouncedQuery || latestQueryRef.current);
      navigation.navigate("GenreDetail", { genreId });
    },
    [debouncedQuery, recordRecent, navigation]
  );

  const handleOpenNowPlaying = useCallback(() => {
    navigation.navigate("NowPlaying");
  }, [navigation]);

  const renderSearchItem = useCallback(
    ({ item }: { item: SearchListItem }) => {
      switch (item.kind) {
        case "songCountHeader":
          return (
            <Text
              className="font-label text-label-md text-on-surface-variant"
              style={styles.songCountLabel}
            >
              {pluralize(item.count, "matching song", "matching songs")}
            </Text>
          );
        case "song":
          return (
            <SongRow
              song={item.song}
              index={item.songIndex}
              isActive={item.song.id === currentSongId}
              onPress={handlePlaySong}
              onLongPress={handleLongPressSong}
              onSwipeQueue={handleSwipeQueue}
              onOpenMenu={openSongMenu}
            />
          );
        case "sectionHeader":
          return (
            <Text
              className="font-headline text-headline-md text-on-surface"
              style={styles.sectionHeading}
            >
              {item.title}
            </Text>
          );
        case "album":
          return (
            <SearchAlbumRow album={item.album} onPress={handleOpenAlbum} />
          );
        case "artist":
          return (
            <ArtistRow artist={item.artist} onPress={handleOpenArtist} />
          );
        case "genre":
          return <GenreRow genre={item.genre} onPress={handleOpenGenre} />;
      }
    },
    [
      currentSongId,
      handlePlaySong,
      handleLongPressSong,
      handleSwipeQueue,
      openSongMenu,
      handleOpenAlbum,
      handleOpenArtist,
      handleOpenGenre,
    ]
  );

  const isSearching =
    isQuerying || (trimmedQuery.length > 0 && debouncedQuery !== trimmedQuery);
  const showEmptyPrompt = trimmedQuery.length === 0;
  const showNoMatches =
    !showEmptyPrompt && !isSearching && listItems.length === 0;

  return (
    <View className="flex-1 bg-surface">
      {/* Top Search Header */}
      <View
        className="bg-surface border-b border-outline-variant px-page-margin pb-gutter-md gap-gutter-sm"
        style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
      >
        <View className="flex-row items-center gap-gutter-sm">
          <Pressable
            onPress={() => navigation.goBack()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            className="w-12 h-12 rounded-full items-center justify-center shrink-0"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: THEME_COLORS.surfaceContainer }
                : undefined
            }
          >
            <MaterialSymbol
              name="arrow_back"
              size={24}
              color={THEME_COLORS.onSurface}
            />
          </Pressable>

          <View className="flex-1 flex-row items-center min-h-[48px] pl-gutter-md pr-gutter-xs rounded-full bg-surface-container-lowest border border-outline-variant">
            <MaterialSymbol
              name="search"
              size={20}
              color={THEME_COLORS.onSurfaceVariant}
            />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={() => {
                setDebouncedQuery(trimmedQuery);
                recordRecent(trimmedQuery);
              }}
              returnKeyType="search"
              placeholder="Songs, albums, artists, and genres"
              placeholderTextColor={THEME_COLORS.outline}
              className="flex-1 px-gutter-sm py-gutter-sm font-body text-body-lg text-on-surface"
            />
            {query.length > 0 ? (
              <Pressable
                onPress={handleClearQuery}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                className="w-12 h-12 rounded-full items-center justify-center shrink-0"
              >
                <MaterialSymbol
                  name="close"
                  size={20}
                  color={THEME_COLORS.onSurfaceVariant}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Suggested / recent non-year filter chips (>= 48 dp touch target) */}
        {chips.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipsScroll}
          >
            {chips.map((chip) => {
              const active =
                normalizedQuery.length > 0 &&
                stripDiacritics(chip) === normalizedQuery;
              return (
                <Pressable
                  key={chip}
                  onPress={() => handleSelectChip(chip)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  className={`flex-row items-center gap-gutter-xs min-h-[48px] px-gutter-lg rounded-full border ${
                    active
                      ? "bg-primary border-primary"
                      : "bg-surface-container-low border-outline-variant"
                  }`}
                >
                  <Text
                    className={`font-label text-label-lg ${
                      active ? "text-on-primary" : "text-on-surface"
                    }`}
                  >
                    {chip}
                  </Text>
                  {active ? (
                    <MaterialSymbol
                      name="close"
                      size={18}
                      color={THEME_COLORS.onPrimary}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      {/* Virtualized Live Search Results */}
      {showEmptyPrompt ? (
        <View className="flex-1 items-center justify-center px-page-margin py-section gap-gutter-md">
          <View className="w-16 h-16 rounded-full bg-surface-container items-center justify-center">
            <MaterialSymbol
              name="search"
              size={30}
              color={THEME_COLORS.primary}
            />
          </View>
          <View className="items-center gap-gutter-xs max-w-[280px]">
            <Text className="font-headline text-headline-md text-on-surface text-center">
              Search your local library
            </Text>
            <Text className="font-body text-body-md text-on-surface-variant text-center">
              Find songs, albums, artists, and genres instantly offline—even
              without typing accents.
            </Text>
          </View>
        </View>
      ) : showNoMatches ? (
        <View className="flex-1 items-center justify-center px-page-margin py-section gap-gutter-md">
          <View className="w-16 h-16 rounded-full bg-surface-container items-center justify-center">
            <MaterialSymbol
              name="music_note"
              size={30}
              color={THEME_COLORS.onSurfaceVariant}
            />
          </View>
          <View className="items-center gap-gutter-xs max-w-[280px]">
            <Text className="font-headline text-headline-md text-on-surface text-center">
              No matches found
            </Text>
            <Text className="font-body text-body-md text-on-surface-variant text-center">
              No local songs, albums, artists, or genres matched &ldquo;
              {trimmedQuery}&rdquo;.
            </Text>
          </View>
          <Pressable
            onPress={handleClearQuery}
            accessibilityRole="button"
            className="min-h-[48px] px-gutter-xl rounded-full bg-surface-container-high items-center justify-center"
          >
            <Text className="font-label text-label-lg text-on-surface">
              Clear search
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlashList<SearchListItem>
          data={listItems}
          extraData={currentSongId}
          keyExtractor={keyById}
          getItemType={getSearchItemType}
          renderItem={renderSearchItem}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          maintainVisibleContentPosition={MVCP_DISABLED}
          drawDistance={500}
          contentContainerStyle={styles.listContent}
        />
      )}

      <MiniPlayer onOpenNowPlaying={handleOpenNowPlaying} />
    </View>
  );
}
