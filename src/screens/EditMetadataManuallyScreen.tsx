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
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { MetadataWarningCard } from "../components/MetadataWarningCard";
import {
  formatBatchMetadataToast,
  hasManualOverrides,
  runBatchMetadataUpdate,
} from "../metadata";
import { getVaultPlayMediaBridge } from "../native/vaultPlayMedia";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryActions, useLibraryCatalog } from "../state/LibraryContext";
import { usePlaybackActions } from "../state/PlaybackContext";
import { useThemeColors } from "../state/ThemeContext";
import { useToastActions } from "../state/ToastContext";
import { getDatabase } from "../storage/database";
import type {
  BatchMetadataProgress,
  ManualMetadataOverride,
  Song,
} from "../types/domain";
import { pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "EditMetadataManually">;

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 28,
    gap: 16,
  },
  inputBase: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "Commissioner_400Regular",
    fontSize: 14,
    lineHeight: 20,
  },
});

/**
 * FR-8 Edit Metadata Manually (Stitch aligned, works offline):
 * - Header: "Edit manually" + "{N} songs" pill
 * - Terracotta/amber warning notice card
 * - Manual Edit Form (no file rename format card; Genre replaces Year;
 *   Song name enabled only when N = 1 per spec collision guard)
 * - Bottom action bar: `Confirm & save` (`check_circle`) + `Cancel`
 */
export function EditMetadataManuallyScreen({
  route,
  navigation,
}: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const { songsById } = useLibraryCatalog();
  const { refreshFromDb } = useLibraryActions();
  const { service: playbackService } = usePlaybackActions();
  const { showToast } = useToastActions();

  const inputStyle = useMemo(
    () => [
      styles.inputBase,
      {
        borderColor: colors.outlineVariant,
        backgroundColor: colors.surfaceContainerLow,
        color: colors.onSurface,
      },
    ],
    [colors.outlineVariant, colors.surfaceContainerLow, colors.onSurface]
  );

  const inputDisabledStyle = useMemo(
    () => [
      styles.inputBase,
      {
        borderColor: colors.outlineVariant,
        backgroundColor: colors.surfaceContainer,
        color: colors.outline,
      },
    ],
    [colors.outlineVariant, colors.surfaceContainer, colors.outline]
  );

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
  const isSingleSelection = count === 1;
  const firstSong = selectedSongs[0];

  const [songNameInput, setSongNameInput] = useState("");
  const [artistInput, setArtistInput] = useState("");
  const [albumInput, setAlbumInput] = useState("");
  const [genreInput, setGenreInput] = useState("");
  const [customCoverUri, setCustomCoverUri] = useState<string | undefined>(
    undefined
  );

  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<BatchMetadataProgress | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const titleInputRef = useRef<TextInput>(null);
  const artistInputRef = useRef<TextInput>(null);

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

  const manualOverride = useMemo<ManualMetadataOverride>(
    () => ({
      title: isSingleSelection ? songNameInput.trim() || undefined : undefined,
      artist: artistInput.trim() || undefined,
      album: albumInput.trim() || undefined,
      genre: genreInput.trim() || undefined,
      coverArtLocalUri: customCoverUri,
    }),
    [
      isSingleSelection,
      songNameInput,
      artistInput,
      albumInput,
      genreInput,
      customCoverUri,
    ]
  );

  const hasOverrides = useMemo(
    () => hasManualOverrides(manualOverride, isSingleSelection),
    [manualOverride, isSingleSelection]
  );

  const handlePickCover = useCallback(async () => {
    if (isRunning) return;
    try {
      const pickedUri = await getVaultPlayMediaBridge().pickCoverImage();
      if (pickedUri) {
        setCustomCoverUri(pickedUri);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Could not load selected cover image"
      );
    }
  }, [isRunning, showToast]);

  const handleSaveManual = useCallback(async () => {
    if (isRunning || selectedSongs.length === 0) {
      return;
    }
    if (!hasOverrides) {
      showToast("Enter at least one field or choose a cover image to save.");
      return;
    }

    const bridge = getVaultPlayMediaBridge();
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
        mode: "manual",
        manualOverride,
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

      if (result.updatedSongIds.length > 0) {
        navigation.pop(2);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to save changes");
    } finally {
      abortControllerRef.current = null;
      setIsRunning(false);
      setProgress(null);
    }
  }, [
    isRunning,
    selectedSongs,
    hasOverrides,
    manualOverride,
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
  const previewCoverUri = customCoverUri ?? firstSong?.artworkUri;
  const coverSourceLabel = customCoverUri ? "Custom image" : "Embedded cover";

  const primaryCtaLabel = isRunning
    ? `Updating ${Math.min(
        (progress?.processed ?? 0) +
          (progress && progress.processed < progress.total ? 1 : 0),
        progress?.total ?? count
      )} of ${progress?.total ?? count}...`
    : "Confirm & save";

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-surface"
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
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
                  ? { backgroundColor: colors.surfaceContainer }
                  : undefined
              }
            >
              <MaterialSymbol
                name="arrow_back"
                size={24}
                color={colors.onSurface}
              />
            </Pressable>

            <Text
              numberOfLines={1}
              className="font-headline text-headline-md text-on-surface flex-1"
            >
              Edit manually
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

      {/* Main Scrollable Form */}
      <ScrollView
        className="flex-1"
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <MetadataWarningCard songCount={count} variant="manual" />

        {/* Manual Edit Form (No file rename format, Genre instead of Year) */}
        <View className="p-gutter-lg rounded-lg bg-surface-container-lowest border border-outline-variant gap-gutter-md">
          {/* Song name: enabled ONLY when N = 1 */}
          <View className="gap-gutter-xs">
            <Text className="font-label text-label-md text-on-surface-variant">
              Song name
            </Text>
            {isSingleSelection ? (
              <TextInput
                ref={titleInputRef}
                value={songNameInput}
                onChangeText={setSongNameInput}
                editable={!isRunning}
                placeholder={firstSong?.title ?? "Song name"}
                placeholderTextColor={colors.outline}
                returnKeyType="next"
                onSubmitEditing={() => artistInputRef.current?.focus()}
                style={inputStyle}
                accessibilityLabel="Song name override"
              />
            ) : (
              <View className="gap-gutter-xs">
                <TextInput
                  value=""
                  editable={false}
                  placeholder="Disabled for multiple songs"
                  placeholderTextColor={colors.outline}
                  style={inputDisabledStyle}
                  accessibilityLabel="Song name disabled for multiple songs"
                />
                <Text className="font-body text-label-md text-on-surface-variant">
                  Song name can only be edited one song at a time
                </Text>
              </View>
            )}
          </View>

          {/* Artist */}
          <View className="gap-gutter-xs">
            <Text className="font-label text-label-md text-on-surface-variant">
              Artist
            </Text>
            <TextInput
              ref={artistInputRef}
              value={artistInput}
              onChangeText={setArtistInput}
              editable={!isRunning}
              placeholder={
                isSingleSelection && firstSong
                  ? firstSong.artist
                  : "Leave blank to keep existing"
              }
              placeholderTextColor={colors.outline}
              returnKeyType="next"
              style={inputStyle}
              accessibilityLabel="Artist override"
            />
          </View>

          {/* Two-column Album & Genre row */}
          <View className="flex-row gap-gutter-md">
            <View className="flex-1 gap-gutter-xs">
              <Text className="font-label text-label-md text-on-surface-variant">
                Album
              </Text>
              <TextInput
                value={albumInput}
                onChangeText={setAlbumInput}
                editable={!isRunning}
                placeholder={
                  isSingleSelection && firstSong ? firstSong.album : "Album"
                }
                placeholderTextColor={colors.outline}
                returnKeyType="next"
                style={inputStyle}
                accessibilityLabel="Album override"
              />
            </View>

            <View className="flex-1 gap-gutter-xs">
              <Text className="font-label text-label-md text-on-surface-variant">
                Genre
              </Text>
              <TextInput
                value={genreInput}
                onChangeText={setGenreInput}
                editable={!isRunning}
                placeholder={
                  isSingleSelection && firstSong ? firstSong.genre : "Genre"
                }
                placeholderTextColor={colors.outline}
                returnKeyType="done"
                style={inputStyle}
                accessibilityLabel="Genre override"
              />
            </View>
          </View>

          {/* Cover art row */}
          <View className="flex-row items-center justify-between gap-gutter-md pt-gutter-xs">
            <View className="flex-row items-center gap-gutter-md flex-1 min-w-0">
              <ArtworkThumb
                uri={previewCoverUri}
                size={48}
                fallbackIcon="image"
              />
              <View className="flex-1 min-w-0">
                <Text className="font-label text-label-lg text-on-surface">
                  Cover art
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-body text-body-md text-on-surface-variant"
                >
                  {coverSourceLabel}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => void handlePickCover()}
              disabled={isRunning}
              accessibilityRole="button"
              accessibilityLabel="Change cover art"
              className="items-center justify-center min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high shrink-0"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.surfaceContainerHighest }
                  : undefined
              }
            >
              <Text className="font-label text-label-lg text-on-surface">
                Change cover
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      {/* Sticky Bottom Action Bar */}
      <View
        className="bg-surface-container border-t border-outline-variant px-page-margin pt-gutter-md gap-gutter-sm"
        style={{ paddingBottom: Math.max(insets.bottom, 12) + 4 }}
      >
        <Pressable
          onPress={() => void handleSaveManual()}
          disabled={isRunning || count === 0}
          accessibilityRole="button"
          accessibilityLabel={primaryCtaLabel}
          className="w-full flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-xl rounded-full bg-primary"
          style={({ pressed }) => [
            pressed && !isRunning
              ? { backgroundColor: colors.primaryContainer }
              : undefined,
            isRunning || !hasOverrides ? { opacity: 0.7 } : undefined,
          ]}
        >
          {isRunning ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : (
            <MaterialSymbol
              name="check_circle"
              size={20}
              color={colors.onPrimary}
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
              ? { backgroundColor: colors.surfaceContainerHighest }
              : undefined
          }
        >
          <Text className="font-label text-label-lg text-on-surface">
            Cancel
          </Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
