import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { MetadataWarningCard } from "../components/MetadataWarningCard";
import {
  extractFilename,
  formatBatchMetadataToast,
  runBatchMetadataUpdate,
} from "../metadata";
import { getVaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryActions, useLibraryCatalog } from "../state/LibraryContext";
import { usePlaybackActions } from "../state/PlaybackContext";
import { useToastActions } from "../state/ToastContext";
import { getDatabase } from "../storage/database";
import { THEME_COLORS } from "../theme/tokens";
import type { BatchMetadataProgress, Song } from "../types/domain";
import { pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "AutoUpdateMetadata">;

const PREVIEW_SONG_LIMIT = 5;

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
    gap: 16,
  },
});

/**
 * FR-8 Auto-Update Metadata & File Names:
 * - Terracotta/amber warning notice card
 * - "What will happen" summary card (online metadata + cover art, `Song Name - Artist.ext` rename rule, unmatched safety)
 * - Selected songs confirmation list
 * - Bottom action bar: `Confirm auto-update {N} songs` (`check_circle`) + `Cancel`
 */
export function AutoUpdateMetadataScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { songsById } = useLibraryCatalog();
  const { refreshFromDb } = useLibraryActions();
  const { service: playbackService } = usePlaybackActions();
  const { showToast } = useToastActions();

  const selectedSongs = useMemo<Song[]>(() => {
    const resolved: Song[] = [];
    for (const id of route.params.songIds) {
      const song = songsById.get(id);
      if (song) {
        resolved.push(song);
      }
    }
    return resolved;
  }, [route.params.songIds, songsById]);

  const count = selectedSongs.length;

  const [showAllSongs, setShowAllSongs] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<BatchMetadataProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (isRunning) {
        abortControllerRef.current?.abort();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [isRunning]);

  const visibleSongs = useMemo(
    () =>
      showAllSongs
        ? selectedSongs
        : selectedSongs.slice(0, PREVIEW_SONG_LIMIT),
    [selectedSongs, showAllSongs]
  );
  const hasMoreSongs = selectedSongs.length > PREVIEW_SONG_LIMIT;

  const handleFetchAndUpdate = useCallback(async () => {
    if (isRunning || selectedSongs.length === 0) {
      return;
    }

    const bridge = getVaultPlayMediaBridge();
    const online = await bridge.isNetworkConnected();
    if (!online) {
      showToast("No internet connection. Connect to fetch metadata.");
      return;
    }

    showToast(
      `Fetching metadata for ${pluralize(selectedSongs.length, "song", "songs")}...`
    );

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setProgress({
      total: selectedSongs.length,
      processed: 0,
      updated: 0,
      unmatched: 0,
      failed: 0,
      currentSongTitle: selectedSongs[0]?.title,
      cancelled: false,
    });

    try {
      const result = await runBatchMetadataUpdate(getDatabase(), {
        songs: selectedSongs,
        mode: "fetch",
        signal: controller.signal,
        onProgress: (nextProgress) => {
          setProgress(nextProgress);
        },
        bridge,
        playbackService,
      });

      if (result.updatedSongIds.length > 0) {
        await refreshFromDb();
      }

      showToast(formatBatchMetadataToast(result, selectedSongs.length));

      if (result.updatedSongIds.length > 0 && !result.offline) {
        navigation.pop(2);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Failed to update metadata"
      );
    } finally {
      abortControllerRef.current = null;
      setIsRunning(false);
      setProgress(null);
    }
  }, [
    isRunning,
    selectedSongs,
    playbackService,
    refreshFromDb,
    showToast,
    navigation,
  ]);

  const handleCancelOrBack = useCallback(() => {
    if (isRunning) {
      abortControllerRef.current?.abort();
      return;
    }
    navigation.goBack();
  }, [isRunning, navigation]);

  const countLabel = pluralize(count, "song", "songs");

  const primaryCtaLabel = isRunning
    ? `Updating ${Math.min(
        (progress?.processed ?? 0) +
          (progress && progress.processed < progress.total ? 1 : 0),
        progress?.total ?? count
      )} of ${progress?.total ?? count}...`
    : `Confirm auto-update ${countLabel}`;

  return (
    <View className="flex-1 bg-surface">
      {/* Sticky Header */}
      <View
        className="bg-surface border-b border-outline-variant px-page-margin pb-gutter-md"
        style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
      >
        <View className="flex-row items-center justify-between gap-gutter-sm">
          <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
            <Pressable
              onPress={handleCancelOrBack}
              accessibilityRole="button"
              accessibilityLabel="Back to song selection"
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

            <Text
              numberOfLines={1}
              className="font-headline text-headline-md text-on-surface flex-1"
            >
              Auto-update metadata
            </Text>
          </View>

          <View className="px-gutter-md py-gutter-xs rounded-full bg-secondary-container shrink-0">
            <Text
              className="font-label text-label-md text-on-secondary-container"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {countLabel}
            </Text>
          </View>
        </View>
      </View>

      {/* Main Content */}
      <ScrollView
        className="flex-1"
        contentContainerStyle={styles.scrollContent}
      >
        <MetadataWarningCard songCount={count} variant="auto" />

        {/* What will happen summary card */}
        <View className="p-gutter-lg rounded-lg bg-surface-container-lowest border border-outline-variant gap-gutter-md">
          <Text className="font-title text-title-md text-on-surface">
            What will happen
          </Text>

          <View className="gap-gutter-md">
            <View className="flex-row items-start gap-gutter-md">
              <View className="w-9 h-9 rounded-full bg-secondary-container items-center justify-center shrink-0">
                <MaterialSymbol
                  name="cloud_download"
                  size={18}
                  color={THEME_COLORS.primary}
                />
              </View>
              <View className="flex-1 min-w-0 gap-0.5">
                <Text className="font-label text-label-lg text-on-surface">
                  Fetch metadata & cover art
                </Text>
                <Text className="font-body text-body-md text-on-surface-variant">
                  Looks up song title, artist, album, genre, and cover art
                  online.
                </Text>
              </View>
            </View>

            <View className="flex-row items-start gap-gutter-md">
              <View className="w-9 h-9 rounded-full bg-secondary-container items-center justify-center shrink-0">
                <MaterialSymbol
                  name="edit"
                  size={18}
                  color={THEME_COLORS.primary}
                />
              </View>
              <View className="flex-1 min-w-0 gap-0.5">
                <Text className="font-label text-label-lg text-on-surface">
                  Rename matched files
                </Text>
                <Text className="font-body text-body-md text-on-surface-variant">
                  Renames updated files in their current folder using{" "}
                  <Text className="font-mono text-mono-sm text-primary">
                    Song Name - Artist.ext
                  </Text>
                  , keeping the original extension.
                </Text>
              </View>
            </View>

            <View className="flex-row items-start gap-gutter-md">
              <View className="w-9 h-9 rounded-full bg-secondary-container items-center justify-center shrink-0">
                <MaterialSymbol
                  name="check_circle"
                  size={18}
                  color={THEME_COLORS.primary}
                />
              </View>
              <View className="flex-1 min-w-0 gap-0.5">
                <Text className="font-label text-label-lg text-on-surface">
                  Unmatched songs stay safe
                </Text>
                <Text className="font-body text-body-md text-on-surface-variant">
                  Any song without a confident match keeps its current file
                  name, tags, and cover.
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* Selected songs confirmation list */}
        {selectedSongs.length > 0 ? (
          <View className="p-gutter-lg rounded-lg bg-surface-container-lowest border border-outline-variant gap-gutter-md">
            <View className="flex-row items-center justify-between gap-gutter-sm">
              <Text className="font-title text-title-md text-on-surface">
                {count === 1 ? "Selected song" : "Selected songs"}
              </Text>
              <Text
                className="font-label text-label-md text-on-surface-variant"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {countLabel}
              </Text>
            </View>

            <View className="gap-gutter-sm">
              {visibleSongs.map((song) => {
                const currentFilename = extractFilename(song.filePath);
                return (
                  <View
                    key={song.id}
                    className="flex-row items-center gap-gutter-md p-gutter-sm rounded-md bg-surface-container-low"
                  >
                    <ArtworkThumb uri={song.artworkUri} size={40} />
                    <View className="flex-1 min-w-0 gap-0.5">
                      <Text
                        numberOfLines={1}
                        className="font-label text-label-lg text-on-surface"
                      >
                        {song.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        className="font-mono text-mono-sm text-on-surface-variant"
                      >
                        {currentFilename}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>

            {hasMoreSongs ? (
              <Pressable
                onPress={() => setShowAllSongs((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={
                  showAllSongs
                    ? "Show fewer selected songs"
                    : `Show all ${count} selected songs`
                }
                className="w-full items-center justify-center min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
                    : undefined
                }
              >
                <Text className="font-label text-label-lg text-on-surface">
                  {showAllSongs ? "Show fewer" : `Show all (${count})`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      <View
        className="bg-surface-container border-t border-outline-variant px-page-margin pt-gutter-md gap-gutter-sm"
        style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }}
      >
        <Pressable
          onPress={() => void handleFetchAndUpdate()}
          disabled={isRunning || count === 0}
          accessibilityRole="button"
          accessibilityLabel={primaryCtaLabel}
          className="w-full flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl rounded-full bg-primary"
          style={({ pressed }) => [
            pressed && !isRunning
              ? { backgroundColor: THEME_COLORS.primaryContainer }
              : undefined,
            isRunning ? { opacity: 0.9 } : undefined,
          ]}
        >
          {isRunning ? (
            <ActivityIndicator size="small" color={THEME_COLORS.onPrimary} />
          ) : (
            <MaterialSymbol
              name="check_circle"
              size={20}
              color={THEME_COLORS.onPrimary}
            />
          )}
          <Text
            numberOfLines={1}
            className="font-label text-label-lg text-on-primary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {primaryCtaLabel}
          </Text>
        </Pressable>

        <Pressable
          onPress={handleCancelOrBack}
          accessibilityRole="button"
          accessibilityLabel={isRunning ? "Cancel batch update" : "Cancel"}
          className="w-full flex-row items-center justify-center min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
              : undefined
          }
        >
          <Text className="font-label text-label-lg text-on-surface">
            Cancel
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
