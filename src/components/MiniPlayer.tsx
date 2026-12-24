import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  usePlaybackActions,
  usePlaybackProgress,
  usePlaybackSnapshot,
} from "../state/PlaybackContext";
import { useThemeColors } from "../state/ThemeContext";
import { ArtworkThumb } from "./ArtworkThumb";
import { MaterialSymbol } from "./MaterialSymbol";

export interface MiniPlayerProps {
  onOpenNowPlaying: () => void;
}

const styles = StyleSheet.create({
  progressRail: {
    width: "100%",
    height: 3,
    overflow: "hidden",
  },
  progressFill: {
    width: "100%",
    height: "100%",
    transformOrigin: "left",
  },
});

const MiniPlayerProgressBar = React.memo(function MiniPlayerProgressBar({
  fallbackDurationMs,
}: {
  fallbackDurationMs: number;
}): React.JSX.Element {
  const { positionMs, durationMs } = usePlaybackProgress();
  const colors = useThemeColors();
  const totalMs = durationMs || fallbackDurationMs;
  const progressRatio =
    totalMs > 0 ? Math.max(0, Math.min(1, positionMs / totalMs)) : 0;

  return (
    <View
      style={[
        styles.progressRail,
        { backgroundColor: colors.surfaceContainerHighest },
      ]}
    >
      <View
        style={[
          styles.progressFill,
          {
            backgroundColor: colors.primary,
            transform: [{ scaleX: progressRatio }],
          },
        ]}
      />
    </View>
  );
});

/**
 * Canonical docked Mini-player (SPEC.md lines 201-205):
 * - Hidden when currentSong is null
 * - Top 1 dp outline-variant border and 3 dp primary progress bar along top edge
 * - 44 dp artwork, title, artist, 48 dp Play/Pause (filled), 48 dp Next (filled)
 * - Respects Android 15-16 edge-to-edge bottom safe area insets
 */
export const MiniPlayer = React.memo(function MiniPlayer({
  onOpenNowPlaying,
}: MiniPlayerProps): React.JSX.Element | null {
  const snapshot = usePlaybackSnapshot();
  const { service } = usePlaybackActions();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const current = snapshot.currentSong;

  const ripples = useMemo(
    () => ({
      play: {
        color: colors.primaryContainer,
        borderless: true,
        radius: 24,
      },
      next: {
        color: colors.surfaceContainerHigh,
        borderless: true,
        radius: 24,
      },
      body: { color: colors.surfaceContainerHigh },
    }),
    [colors.primaryContainer, colors.surfaceContainerHigh]
  );

  if (!current) {
    return null;
  }

  return (
    <View
      className="bg-surface-container border-t border-outline-variant"
      style={{ paddingBottom: Math.max(insets.bottom, 6) }}
    >
      {/* 3 dp primary progress bar along the top edge (GPU scaleX, isolated from MiniPlayer re-renders) */}
      <MiniPlayerProgressBar fallbackDurationMs={current.durationMs} />

      <View className="flex-row items-center gap-gutter-sm px-page-margin py-gutter-sm">
        <Pressable
          onPress={onOpenNowPlaying}
          android_ripple={ripples.body}
          accessibilityRole="button"
          accessibilityLabel={`Open Now Playing for ${current.title}`}
          className="flex-row items-center gap-gutter-md flex-1 min-w-0 min-h-[48px] rounded-md"
        >
          <ArtworkThumb uri={current.artworkUri} size={44} />
          <View className="flex-1 min-w-0">
            <Text
              numberOfLines={1}
              className="font-title text-title-md text-on-surface"
            >
              {current.title}
            </Text>
            <Text
              numberOfLines={1}
              className="font-body text-body-md text-on-surface-variant"
            >
              {current.artist}
            </Text>
          </View>
        </Pressable>

        <View className="flex-row items-center gap-gutter-xs shrink-0">
          <Pressable
            onPress={() => void service.togglePlayback()}
            android_ripple={ripples.play}
            accessibilityRole="button"
            accessibilityLabel={
              snapshot.isPlaying
                ? `Pause ${current.title}`
                : `Play ${current.title}`
            }
            className="w-12 h-12 rounded-full bg-primary items-center justify-center shrink-0"
          >
            <MaterialSymbol
              name={snapshot.isPlaying ? "pause" : "play_arrow"}
              size={24}
              color={colors.onPrimary}
              filled
            />
          </Pressable>

          <Pressable
            onPress={() => void service.skipToNext()}
            android_ripple={ripples.next}
            accessibilityRole="button"
            accessibilityLabel="Next song"
            className="w-12 h-12 rounded-full items-center justify-center shrink-0"
          >
            <MaterialSymbol
              name="skip_next"
              size={26}
              color={colors.onSurface}
              filled
            />
          </Pressable>
        </View>
      </View>
    </View>
  );
});
