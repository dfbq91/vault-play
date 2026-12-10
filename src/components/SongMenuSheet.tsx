import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import {
  useSongOverlayActions,
  useSongOverlayState,
} from "../state/SongOverlayContext";
import { THEME_COLORS } from "../theme/tokens";
import type { Song } from "../types/domain";
import { formatDuration } from "../utils/format";
import { ArtworkThumb } from "./ArtworkThumb";
import { MaterialSymbol } from "./MaterialSymbol";

const SHEET_HIDDEN_Y = 420;
const ENTER_EASING = Easing.bezier(0.2, 0, 0, 1);
const EXIT_EASING = Easing.bezier(0.3, 0, 1, 1);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: THEME_COLORS.scrim,
  },
  scrimDismiss: {
    flex: 1,
  },
});

/**
 * Song menu bottom sheet (SPEC.md lines 220-222 & Motion 220ms enter / 150ms exit):
 * - Decoupled scrim fade + sheet slide animation with swipe-down-to-close
 * - Header: artwork, title, artist · album · duration, filePath
 * - Actions: "Add to queue", "Share", "Delete" (error color), "Cancel"
 */
export function SongMenuSheet(): React.JSX.Element | null {
  const { menuSong } = useSongOverlayState();
  const {
    closeSongMenu,
    openDeleteConfirm,
    handleAddToQueueFromMenu,
    handleShareFromMenu,
  } = useSongOverlayActions();
  const insets = useSafeAreaInsets();

  const [renderedSong, setRenderedSong] = useState<Song | null>(menuSong);
  const backdropOpacity = useSharedValue(0);
  const sheetTranslateY = useSharedValue(SHEET_HIDDEN_Y);

  const finishClose = useCallback(() => {
    setRenderedSong(null);
  }, []);

  useEffect(() => {
    if (menuSong) {
      setRenderedSong(menuSong);
      backdropOpacity.value = withTiming(1, {
        duration: 220,
        easing: ENTER_EASING,
      });
      sheetTranslateY.value = withTiming(0, {
        duration: 220,
        easing: ENTER_EASING,
      });
    } else if (renderedSong) {
      backdropOpacity.value = withTiming(0, {
        duration: 150,
        easing: EXIT_EASING,
      });
      sheetTranslateY.value = withTiming(
        SHEET_HIDDEN_Y,
        { duration: 150, easing: EXIT_EASING },
        (finished) => {
          "worklet";
          if (finished) {
            scheduleOnRN(finishClose);
          }
        }
      );
    }
  }, [menuSong, renderedSong, backdropOpacity, sheetTranslateY, finishClose]);

  const dismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 999])
        .onUpdate((event) => {
          "worklet";
          const y = Math.max(0, event.translationY);
          sheetTranslateY.value = y;
          backdropOpacity.value = Math.max(0, 1 - y / 300);
        })
        .onEnd((event) => {
          "worklet";
          if (event.translationY > 90 || event.velocityY > 650) {
            scheduleOnRN(closeSongMenu);
          } else {
            sheetTranslateY.value = withTiming(0, {
              duration: 150,
              easing: ENTER_EASING,
            });
            backdropOpacity.value = withTiming(1, { duration: 150 });
          }
        }),
    [sheetTranslateY, backdropOpacity, closeSongMenu]
  );

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetTranslateY.value }],
  }));

  if (!renderedSong) {
    return null;
  }

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={closeSongMenu}
    >
      <View style={styles.root}>
        <Animated.View style={[styles.scrim, scrimStyle]}>
          <Pressable
            style={styles.scrimDismiss}
            onPress={closeSongMenu}
            accessibilityLabel="Close song menu"
          />
        </Animated.View>

        <GestureDetector gesture={dismissGesture}>
          <Animated.View
            className="bg-surface-container-lowest rounded-t-xl px-page-margin pt-gutter-md gap-gutter-md"
            style={[
              { paddingBottom: Math.max(insets.bottom, 16) },
              sheetStyle,
            ]}
          >
            {/* Sheet grab handle */}
            <View className="items-center">
              <View className="w-10 h-1 rounded-full bg-outline-variant" />
            </View>

            {/* Song metadata header */}
            <View className="flex-row items-center gap-gutter-md pt-gutter-xs">
              <ArtworkThumb uri={renderedSong.artworkUri} size={52} />
              <View className="flex-1 min-w-0">
                <Text
                  numberOfLines={1}
                  className="font-title text-title-lg text-on-surface"
                >
                  {renderedSong.title}
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-body text-body-md text-on-surface-variant"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {renderedSong.artist} · {renderedSong.album} ·{" "}
                  {formatDuration(renderedSong.durationMs)}
                </Text>
                <Text
                  numberOfLines={1}
                  className="font-mono text-mono-sm text-on-surface-variant"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {renderedSong.filePath}
                </Text>
              </View>
            </View>

            <View className="h-[1px] bg-outline-variant" />

            {/* Action rows */}
            <View className="gap-gutter-xs">
              <Pressable
                onPress={() => void handleAddToQueueFromMenu(renderedSong)}
                accessibilityRole="menuitem"
                className="flex-row items-center gap-gutter-md min-h-[56px] px-gutter-md rounded-md"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: THEME_COLORS.surfaceContainerLow }
                    : undefined
                }
              >
                <View className="w-10 h-10 rounded-full bg-surface-container items-center justify-center shrink-0">
                  <MaterialSymbol
                    name="queue_music"
                    size={22}
                    color={THEME_COLORS.primary}
                  />
                </View>
                <Text className="font-title text-title-md text-on-surface">
                  Add to queue
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleShareFromMenu(renderedSong)}
                accessibilityRole="menuitem"
                className="flex-row items-center gap-gutter-md min-h-[56px] px-gutter-md rounded-md"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: THEME_COLORS.surfaceContainerLow }
                    : undefined
                }
              >
                <View className="w-10 h-10 rounded-full bg-surface-container items-center justify-center shrink-0">
                  <MaterialSymbol
                    name="share"
                    size={22}
                    color={THEME_COLORS.primary}
                  />
                </View>
                <Text className="font-title text-title-md text-on-surface">
                  Share
                </Text>
              </Pressable>

              <Pressable
                onPress={() => openDeleteConfirm(renderedSong)}
                accessibilityRole="menuitem"
                className="flex-row items-center gap-gutter-md min-h-[56px] px-gutter-md rounded-md"
                style={({ pressed }) =>
                  pressed
                    ? { backgroundColor: THEME_COLORS.errorContainer }
                    : undefined
                }
              >
                <View className="w-10 h-10 rounded-full bg-error-container items-center justify-center shrink-0">
                  <MaterialSymbol
                    name="delete"
                    size={22}
                    color={THEME_COLORS.error}
                  />
                </View>
                <Text className="font-title text-title-md text-error">
                  Delete
                </Text>
              </Pressable>
            </View>

            <Pressable
              onPress={closeSongMenu}
              accessibilityRole="button"
              className="min-h-[48px] rounded-full bg-surface-container-high items-center justify-center mt-gutter-xs"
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
          </Animated.View>
        </GestureDetector>
      </View>
    </Modal>
  );
}
