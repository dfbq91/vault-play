import React, { useCallback, useMemo, useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { SeekBar } from "../components/SeekBar";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryCatalog } from "../state/LibraryContext";
import {
  usePlaybackActions,
  usePlaybackProgress,
  usePlaybackSnapshot,
} from "../state/PlaybackContext";
import { useThemeColors } from "../state/ThemeContext";
import type { RepeatMode } from "../types/domain";
import { formatDuration } from "../utils/format";
import { formatSourceContextHeading } from "../utils/uiHelpers";

type Props = NativeStackScreenProps<RootStackParamList, "NowPlaying">;

const ARTWORK_SWIPE_THRESHOLD = 64;
const DISMISS_SWIPE_THRESHOLD = 96;

function nextRepeatMode(current: RepeatMode): RepeatMode {
  if (current === "off") return "all";
  if (current === "all") return "one";
  return "off";
}

const NowPlayingSeekSection = React.memo(function NowPlayingSeekSection({
  hasCurrent,
  fallbackDurationMs,
  onSeekCommit,
}: {
  hasCurrent: boolean;
  fallbackDurationMs: number;
  onSeekCommit: (ms: number) => void;
}): React.JSX.Element {
  const { positionMs, durationMs } = usePlaybackProgress();
  const [scrubMs, setScrubMs] = useState<number | null>(null);

  const effectivePositionMs = scrubMs ?? positionMs;
  const totalDurationMs = durationMs || fallbackDurationMs;

  const handleCommit = useCallback(
    (ms: number) => {
      setScrubMs(null);
      onSeekCommit(ms);
    },
    [onSeekCommit]
  );

  return (
    <View className="w-full px-gutter-xs">
      <SeekBar
        positionMs={effectivePositionMs}
        durationMs={totalDurationMs}
        disabled={!hasCurrent || totalDurationMs <= 0}
        onScrubChange={setScrubMs}
        onSeekCommit={handleCommit}
      />
      <View className="flex-row items-center justify-between -mt-2">
        <Text
          className="font-mono text-mono-md text-on-surface-variant"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {formatDuration(effectivePositionMs)}
        </Text>
        <Text
          className="font-mono text-mono-md text-on-surface-variant"
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {formatDuration(totalDurationMs)}
        </Text>
      </View>
    </View>
  );
});

/**
 * Full Now Playing screen (SPEC.md lines 207-213 & Section 8):
 * - Header: dismiss chevron (expand_more), centered source context, Queue button (no Search)
 * - Swipe down on screen to dismiss; swipe left/right on artwork for Next / Previous
 * - Large artwork, title, "artist · album" (no year), codec badge
 * - UI-thread interactive seek bar with elapsed & total mono-md tabular times
 * - Transport row: Shuffle, Previous, Play/Pause, Next, Repeat (all >= 48 dp)
 * - Footer pill: "Up next: {title}" (or "Queue" when Up next is empty)
 */
export function NowPlayingScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const snapshot = usePlaybackSnapshot();
  const { service } = usePlaybackActions();
  const { songsById } = useLibraryCatalog();
  const colors = useThemeColors();

  const roundRipple = useMemo(
    () => ({
      color: colors.surfaceContainer,
      borderless: true,
      radius: 24,
    }),
    [colors.surfaceContainer]
  );

  const current = snapshot.currentSong;
  const artworkSize = Math.min(Math.max(width - 64, 220), 320);

  const dismissY = useSharedValue(0);
  const artworkX = useSharedValue(0);

  const nextSongTitle = useMemo(() => {
    const firstUpNext = snapshot.upNext[0];
    if (!firstUpNext) return null;
    return songsById.get(firstUpNext.songId)?.title ?? null;
  }, [snapshot.upNext, songsById]);

  const handleSeekCommit = useCallback(
    (ms: number) => {
      void service.seekToMs(ms);
    },
    [service]
  );

  const handleDismiss = useCallback(() => {
    navigation.goBack();
  }, [navigation]);

  const handleSwipeNext = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    void service.skipToNext();
  }, [service]);

  const handleSwipePrevious = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    void service.skipToPrevious();
  }, [service]);

  const dismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(20)
        .failOffsetY(-20)
        .failOffsetX([-20, 20])
        .onUpdate((event) => {
          "worklet";
          dismissY.value = Math.max(0, event.translationY);
        })
        .onEnd((event) => {
          "worklet";
          if (
            event.translationY > DISMISS_SWIPE_THRESHOLD ||
            event.velocityY > 700
          ) {
            dismissY.value = withTiming(
              320,
              { duration: 140, easing: Easing.bezier(0.3, 0, 1, 1) },
              (finished) => {
                "worklet";
                if (finished) {
                  scheduleOnRN(handleDismiss);
                }
              }
            );
          } else {
            dismissY.value = withSpring(0, { damping: 22, stiffness: 280 });
          }
        })
        .onFinalize((_e, success) => {
          "worklet";
          if (!success) {
            dismissY.value = withTiming(0, { duration: 140 });
          }
        }),
    [dismissY, handleDismiss]
  );

  const artworkSwipeGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(current !== null)
        .activeOffsetX([-18, 18])
        .failOffsetY([-18, 18])
        .onUpdate((event) => {
          "worklet";
          artworkX.value = Math.max(
            -110,
            Math.min(110, event.translationX * 0.65)
          );
        })
        .onEnd((event) => {
          "worklet";
          if (
            event.translationX <= -ARTWORK_SWIPE_THRESHOLD ||
            event.velocityX < -650
          ) {
            scheduleOnRN(handleSwipeNext);
          } else if (
            event.translationX >= ARTWORK_SWIPE_THRESHOLD ||
            event.velocityX > 650
          ) {
            scheduleOnRN(handleSwipePrevious);
          }
          artworkX.value = withSpring(0, { damping: 20, stiffness: 260 });
        })
        .onFinalize((_e, success) => {
          "worklet";
          if (!success) {
            artworkX.value = withTiming(0, { duration: 140 });
          }
        }),
    [current, artworkX, handleSwipeNext, handleSwipePrevious]
  );

  const screenDragStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dismissY.value }],
  }));

  const artworkDragStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: artworkX.value }],
  }));

  return (
    <GestureDetector gesture={dismissGesture}>
      <Animated.View
        className="flex-1 bg-surface px-page-margin justify-between"
        style={[
          {
            paddingTop: Math.max(insets.top, 12) + 4,
            paddingBottom: Math.max(insets.bottom, 20),
          },
          screenDragStyle,
        ]}
      >
        {/* Strict Header: Dismiss chevron, centered source context, Queue button */}
        <View className="flex-row items-center justify-between gap-gutter-sm">
          <Pressable
            onPress={handleDismiss}
            android_ripple={roundRipple}
            accessibilityRole="button"
            accessibilityLabel="Dismiss Now Playing"
            className="w-12 h-12 rounded-full items-center justify-center shrink-0"
          >
            <MaterialSymbol
              name="expand_more"
              size={28}
              color={colors.onSurface}
            />
          </Pressable>

          <View className="flex-1 items-center min-w-0 px-gutter-xs">
            <Text className="font-label text-label-md text-on-surface-variant">
              {formatSourceContextHeading(snapshot.sourceContext.type)}
            </Text>
            <Text
              numberOfLines={1}
              className="font-title text-body-md text-on-surface"
            >
              {snapshot.sourceContext.label}
            </Text>
          </View>

          <Pressable
            onPress={() => navigation.navigate("Queue")}
            android_ripple={roundRipple}
            accessibilityRole="button"
            accessibilityLabel="Open Queue"
            className="w-12 h-12 rounded-full items-center justify-center shrink-0"
          >
            <MaterialSymbol
              name="queue_music"
              size={24}
              color={colors.onSurface}
            />
          </Pressable>
        </View>

        {/* Center Artwork (swipe left/right for Next/Previous) + Metadata */}
        <View className="items-center gap-gutter-lg my-auto">
          <GestureDetector gesture={artworkSwipeGesture}>
            <Animated.View
              className="rounded-xl overflow-hidden border border-outline-variant/40 bg-surface-container shadow-md"
              style={[{ width: artworkSize, height: artworkSize }, artworkDragStyle]}
            >
              <ArtworkThumb
                uri={current?.artworkUri}
                size={artworkSize}
                fallbackIcon="album"
              />
            </Animated.View>
          </GestureDetector>

          <View className="w-full items-center gap-gutter-xs px-gutter-sm">
            <Text
              numberOfLines={2}
              className="font-headline text-headline-lg text-on-surface text-center"
            >
              {current?.title ?? "Nothing loaded"}
            </Text>
            <Text
              numberOfLines={1}
              className="font-body text-body-lg text-on-surface-variant text-center"
            >
              {current
                ? `${current.artist} · ${current.album}`
                : "Select a song from Library"}
            </Text>
            {current ? (
              <View className="mt-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-secondary-container">
                <Text className="font-mono text-mono-sm text-primary">
                  {current.codec}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Interactive UI-thread Seek Bar + Tabular Times */}
          <NowPlayingSeekSection
            hasCurrent={current !== null}
            fallbackDurationMs={current?.durationMs ?? 0}
            onSeekCommit={handleSeekCommit}
          />

          {/* Transport Row (all >= 48 dp) */}
          <View className="w-full flex-row items-center justify-between px-gutter-sm">
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                void service.setShuffle(!snapshot.shuffleEnabled);
              }}
              android_ripple={roundRipple}
              accessibilityRole="button"
              accessibilityLabel={`Shuffle ${snapshot.shuffleEnabled ? "on" : "off"}`}
              accessibilityState={{ selected: snapshot.shuffleEnabled }}
              className={`w-12 h-12 rounded-full items-center justify-center ${
                snapshot.shuffleEnabled ? "bg-secondary-container" : ""
              }`}
            >
              <MaterialSymbol
                name="shuffle"
                size={22}
                color={
                  snapshot.shuffleEnabled
                    ? colors.primary
                    : colors.onSurfaceVariant
                }
              />
            </Pressable>

            <Pressable
              onPress={() => void service.skipToPrevious()}
              android_ripple={roundRipple}
              accessibilityRole="button"
              accessibilityLabel="Previous song"
              className="w-12 h-12 rounded-full items-center justify-center"
            >
              <MaterialSymbol
                name="skip_previous"
                size={32}
                color={colors.onSurface}
                filled
              />
            </Pressable>

            <Pressable
              onPress={() => void service.togglePlayback()}
              accessibilityRole="button"
              accessibilityLabel={snapshot.isPlaying ? "Pause" : "Play"}
              className="w-[68px] h-[68px] rounded-full bg-primary items-center justify-center shadow-sm"
              style={({ pressed }) =>
                pressed
                  ? { backgroundColor: colors.primaryContainer }
                  : undefined
              }
            >
              <MaterialSymbol
                name={snapshot.isPlaying ? "pause" : "play_arrow"}
                size={34}
                color={colors.onPrimary}
                filled
              />
            </Pressable>

            <Pressable
              onPress={() => void service.skipToNext()}
              android_ripple={roundRipple}
              accessibilityRole="button"
              accessibilityLabel="Next song"
              className="w-12 h-12 rounded-full items-center justify-center"
            >
              <MaterialSymbol
                name="skip_next"
                size={32}
                color={colors.onSurface}
                filled
              />
            </Pressable>

            <Pressable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                void service.setRepeatMode(nextRepeatMode(snapshot.repeatMode));
              }}
              android_ripple={roundRipple}
              accessibilityRole="button"
              accessibilityLabel={`Repeat ${snapshot.repeatMode}`}
              accessibilityState={{ selected: snapshot.repeatMode !== "off" }}
              className={`w-12 h-12 rounded-full items-center justify-center ${
                snapshot.repeatMode !== "off" ? "bg-secondary-container" : ""
              }`}
            >
              <MaterialSymbol
                name={snapshot.repeatMode === "one" ? "repeat_one" : "repeat"}
                size={22}
                color={
                  snapshot.repeatMode !== "off"
                    ? colors.primary
                    : colors.onSurfaceVariant
                }
              />
            </Pressable>
          </View>
        </View>

        {/* Footer Queue Pill */}
        <Pressable
          onPress={() => navigation.navigate("Queue")}
          accessibilityRole="button"
          accessibilityLabel={
            nextSongTitle ? `Up next: ${nextSongTitle}` : "Open Queue"
          }
          className="flex-row items-center justify-between gap-gutter-sm min-h-[48px] px-gutter-lg rounded-full bg-surface-container border border-outline-variant/60"
          style={({ pressed }) =>
            pressed
              ? { backgroundColor: colors.surfaceContainerHigh }
              : undefined
          }
        >
          <View className="flex-row items-center gap-gutter-sm flex-1 min-w-0">
            <MaterialSymbol
              name="queue_music"
              size={20}
              color={colors.primary}
            />
            <Text
              numberOfLines={1}
              className="flex-1 font-label text-label-lg text-on-surface"
            >
              {nextSongTitle ? `Up next: ${nextSongTitle}` : "Queue"}
            </Text>
          </View>
          <MaterialSymbol
            name="chevron_right"
            size={20}
            color={colors.onSurfaceVariant}
          />
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}
