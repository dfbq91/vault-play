import React, { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlashList } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { extractFilename } from "../metadata/filenameSanitizer";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryCatalog } from "../state/LibraryContext";
import { useTheme } from "../state/ThemeContext";
import {
  DARK_COLORS,
  LIGHT_COLORS,
  type ThemeMode,
  type VaultPlayColorTokens,
} from "../theme/tokens";
import type { Song } from "../types/domain";
import { formatSongsOnDevice } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "SelectSongs">;

const MVCP_DISABLED = { disabled: true } as const;
const keyById = (item: Song) => item.id;

function buildSelectSongsAssets(c: VaultPlayColorTokens) {
  return {
    rowRipple: { color: c.surfaceContainerLow },
    styles: StyleSheet.create({
      listContent: {
        paddingHorizontal: 16,
        paddingTop: 12,
        paddingBottom: 24,
      },
      rowWrapper: {
        marginBottom: 8,
      },
      rowBase: {
        width: "100%",
        minHeight: 72,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 12,
        borderWidth: 1,
        backgroundColor: c.surfaceContainerLowest,
      },
      rowUnselected: {
        borderColor: c.outlineVariant,
      },
      rowSelected: {
        borderColor: c.selectedBorder,
      },
      textCol: {
        flex: 1,
        minWidth: 0,
        gap: 2,
      },
      titleText: {
        fontFamily: "Commissioner_600SemiBold",
        fontSize: 16,
        lineHeight: 22,
        color: c.onSurface,
      },
      artistText: {
        fontFamily: "Commissioner_400Regular",
        fontSize: 14,
        lineHeight: 20,
        color: c.onSurfaceVariant,
      },
      filenameText: {
        fontFamily: "RedHatMono_500Medium",
        fontSize: 12,
        lineHeight: 16,
        color: c.outline,
      },
    }),
  };
}

const SELECT_SONGS_ASSETS: Record<
  ThemeMode,
  ReturnType<typeof buildSelectSongsAssets>
> = {
  light: buildSelectSongsAssets(LIGHT_COLORS),
  dark: buildSelectSongsAssets(DARK_COLORS),
};

interface SelectableSongRowProps {
  song: Song;
  selected: boolean;
  onToggle: (songId: string) => void;
}

const SelectableSongRow = React.memo(function SelectableSongRow({
  song,
  selected,
  onToggle,
}: SelectableSongRowProps): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple } = SELECT_SONGS_ASSETS[mode];
  const handlePress = useCallback(() => {
    onToggle(song.id);
  }, [onToggle, song.id]);

  const filename = extractFilename(song.filePath);

  return (
    <View style={styles.rowWrapper}>
      <Pressable
        onPress={handlePress}
        android_ripple={rowRipple}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected }}
        accessibilityLabel={`${song.title} by ${song.artist}, file ${filename}`}
        style={[
          styles.rowBase,
          selected ? styles.rowSelected : styles.rowUnselected,
        ]}
      >
        <MaterialSymbol
          name={selected ? "check_box" : "check_box_outline_blank"}
          size={24}
          color={selected ? colors.primary : colors.outline}
          filled={selected}
        />

        <ArtworkThumb uri={song.artworkUri} size={48} />

        <View style={styles.textCol}>
          <Text numberOfLines={1} style={styles.titleText}>
            {song.title}
          </Text>
          <Text numberOfLines={1} style={styles.artistText}>
            {song.artist}
          </Text>
          <Text numberOfLines={1} style={styles.filenameText}>
            {filename}
          </Text>
        </View>
      </Pressable>
    </View>
  );
});

/**
 * FR-8 Select Songs for Metadata (Multi-select mode, SPEC.md lines 255-266):
 * - Entered by long-pressing any song row in Library, Detail, or Search
 * - Replaces Mini-player with sticky contextual action bar ("Get metadata ({N})" + "Edit manually")
 * - Supports Select all / Clear toggle, individual row tap toggles, and Back/Close exit
 */
export function SelectSongsScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { mode, colors } = useTheme();
  const { styles } = SELECT_SONGS_ASSETS[mode];
  const { songs: allSongs, songsById } = useLibraryCatalog();

  const candidateSongs = useMemo<Song[]>(() => {
    const scopeIds = route.params.songIds;
    if (!scopeIds || scopeIds.length === 0) {
      return allSongs;
    }
    const list: Song[] = [];
    for (const id of scopeIds) {
      const found = songsById.get(id);
      if (found) {
        list.push(found);
      }
    }
    return list.length > 0 ? list : allSongs;
  }, [route.params.songIds, allSongs, songsById]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set([route.params.initialSongId])
  );

  // Filter selectedIds against current candidate list in case library changed
  const activeSelectedIds = useMemo(() => {
    const candidateIdSet = new Set(candidateSongs.map((s) => s.id));
    const filtered: string[] = [];
    for (const song of candidateSongs) {
      if (selectedIds.has(song.id) && candidateIdSet.has(song.id)) {
        filtered.push(song.id);
      }
    }
    return filtered;
  }, [candidateSongs, selectedIds]);

  const selectedCount = activeSelectedIds.length;
  const allSelected =
    candidateSongs.length > 0 && selectedCount === candidateSongs.length;

  const handleToggleSong = useCallback((songId: string) => {
    void Haptics.selectionAsync().catch(() => {});
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(songId)) {
        next.delete(songId);
      } else {
        next.add(songId);
      }
      return next;
    });
  }, []);

  const handleToggleAll = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(candidateSongs.map((s) => s.id)));
    }
  }, [allSelected, candidateSongs]);

  const handleClose = useCallback(() => {
    setSelectedIds(new Set());
    navigation.goBack();
  }, [navigation]);

  const handleGetMetadata = useCallback(() => {
    if (activeSelectedIds.length === 0) return;
    navigation.navigate("AutoUpdateMetadata", {
      songIds: activeSelectedIds,
    });
  }, [activeSelectedIds, navigation]);

  const handleEditManually = useCallback(() => {
    if (activeSelectedIds.length === 0) return;
    navigation.navigate("EditMetadataManually", {
      songIds: activeSelectedIds,
    });
  }, [activeSelectedIds, navigation]);

  const renderItem = useCallback(
    ({ item }: { item: Song }) => (
      <SelectableSongRow
        song={item}
        selected={selectedIds.has(item.id)}
        onToggle={handleToggleSong}
      />
    ),
    [selectedIds, handleToggleSong]
  );

  const listHeader = useMemo(
    () => (
      <View className="flex-row items-center gap-gutter-xs px-gutter-xs pb-gutter-md">
        <MaterialSymbol
          name="touch_app"
          size={18}
          color={colors.primary}
        />
        <Text className="font-label text-label-md text-on-surface-variant">
          Long-press a song to select · Tap to toggle
        </Text>
      </View>
    ),
    [colors.primary]
  );

  return (
    <View className="flex-1 bg-surface">
      {/* Sticky Selection Header */}
      <View
        className="bg-surface border-b border-outline-variant px-page-margin pb-gutter-md"
        style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
      >
        <View className="flex-row items-center justify-between gap-gutter-sm">
          <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
            <Pressable
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Exit selection mode"
              className="w-12 h-12 rounded-full items-center justify-center shrink-0"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.surfaceContainer }
                  : undefined
              }
            >
              <MaterialSymbol
                name="close"
                size={24}
                color={colors.onSurface}
              />
            </Pressable>

            <View className="flex-1 min-w-0">
              <Text
                numberOfLines={1}
                className="font-headline text-headline-md text-on-surface"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {selectedCount} selected
              </Text>
              <Text
                numberOfLines={1}
                className="font-body text-body-md text-on-surface-variant"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatSongsOnDevice(allSongs.length)}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={handleToggleAll}
            accessibilityRole="button"
            accessibilityLabel={allSelected ? "Clear selection" : "Select all songs"}
            className="min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high items-center justify-center shrink-0"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: colors.surfaceContainerHighest }
                : undefined
            }
          >
            <Text className="font-label text-label-lg text-on-surface">
              {allSelected ? "Clear" : "Select all"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Selectable Songs FlashList */}
      <View className="flex-1">
        <FlashList<Song>
          data={candidateSongs}
          extraData={selectedIds}
          keyExtractor={keyById}
          renderItem={renderItem}
          ListHeaderComponent={listHeader}
          maintainVisibleContentPosition={MVCP_DISABLED}
          drawDistance={500}
          contentContainerStyle={styles.listContent}
        />
      </View>

      {/* Sticky Contextual Bottom Action Bar (visible whenever N >= 1) */}
      {selectedCount >= 1 ? (
        <View
          className="bg-surface-container border-t border-outline-variant px-page-margin pt-gutter-md gap-gutter-sm"
          style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }}
        >
          <Pressable
            onPress={handleGetMetadata}
            accessibilityRole="button"
            accessibilityLabel={`Auto-update metadata for ${selectedCount} selected songs`}
            className="w-full flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-lg rounded-full bg-primary"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: colors.primaryContainer }
                : undefined
            }
          >
            <MaterialSymbol
              name="auto_fix_high"
              size={20}
              color={colors.onPrimary}
            />
            <Text
              numberOfLines={1}
              className="font-label text-label-lg text-on-primary"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              Auto-update metadata ({selectedCount})
            </Text>
          </Pressable>

          <Pressable
            onPress={handleEditManually}
            accessibilityRole="button"
            accessibilityLabel="Edit metadata manually"
            className="w-full flex-row items-center justify-center gap-gutter-xs min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high"
            style={({ pressed }) =>
              pressed
                ? { backgroundColor: colors.surfaceContainerHighest }
                : undefined
            }
          >
            <MaterialSymbol
              name="edit"
              size={18}
              color={colors.primary}
            />
            <Text
              numberOfLines={1}
              className="font-label text-label-lg text-on-surface"
            >
              Edit manually
            </Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
