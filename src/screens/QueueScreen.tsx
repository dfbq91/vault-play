import React, { useCallback, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { ArtworkThumb } from "../components/ArtworkThumb";
import { MaterialSymbol } from "../components/MaterialSymbol";
import { SwipeActionRow } from "../components/SwipeActionRow";
import type { RootStackParamList } from "../navigation/types";
import { useLibraryCatalog } from "../state/LibraryContext";
import {
  usePlaybackActions,
  usePlaybackSnapshot,
} from "../state/PlaybackContext";
import { useTheme } from "../state/ThemeContext";
import {
  DARK_COLORS,
  LIGHT_COLORS,
  type ThemeMode,
  type VaultPlayColorTokens,
} from "../theme/tokens";
import type { QueueItem, Song } from "../types/domain";
import { formatDuration, pluralize } from "../utils/format";

type Props = NativeStackScreenProps<RootStackParamList, "Queue">;

const QUEUE_CARD_HEIGHT = 68;
const QUEUE_ROW_GAP = 8;
const QUEUE_ROW_STRIDE = QUEUE_CARD_HEIGHT + QUEUE_ROW_GAP;

function buildQueueRowAssets(c: VaultPlayColorTokens) {
  return {
    rowRipple: { color: c.surfaceContainerLow },
    removeRipple: {
      color: c.surfaceContainerHigh,
      borderless: true,
      radius: 24,
    },
    styles: StyleSheet.create({
      rowOuter: {
        height: QUEUE_CARD_HEIGHT,
        marginBottom: QUEUE_ROW_GAP,
      },
      rowCard: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: QUEUE_CARD_HEIGHT,
        paddingHorizontal: 4,
        borderRadius: 12,
        borderWidth: 1,
        backgroundColor: c.surfaceContainerLowest,
        borderColor: "transparent",
      },
      dragHandle: {
        width: 48,
        height: 48,
        borderRadius: 9999,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      },
      tappableBody: {
        flex: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minWidth: 0,
        height: "100%",
      },
      textCol: {
        flex: 1,
        minWidth: 0,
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
      durationText: {
        fontFamily: "RedHatMono_500Medium",
        fontSize: 12,
        lineHeight: 16,
        color: c.onSurfaceVariant,
        fontVariant: ["tabular-nums"],
        flexShrink: 0,
      },
      removeBtn: {
        width: 48,
        height: 48,
        borderRadius: 9999,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      },
    }),
  };
}

const QUEUE_ROW_ASSETS: Record<ThemeMode, ReturnType<typeof buildQueueRowAssets>> = {
  light: buildQueueRowAssets(LIGHT_COLORS),
  dark: buildQueueRowAssets(DARK_COLORS),
};

function fireLightHaptic(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function fireSelectionHaptic(): void {
  void Haptics.selectionAsync().catch(() => {});
}

interface DraggableQueueRowProps {
  item: QueueItem;
  song: Song | undefined;
  index: number;
  totalCount: number;
  isDraggingAny: boolean;
  draggingIndexSV: SharedValue<number>;
  targetIndexSV: SharedValue<number>;
  dragTranslateYSV: SharedValue<number>;
  onDragStateChange: (active: boolean) => void;
  onDragCommit: (fromIndex: number, toIndex: number) => void;
  onPressPlay: (index: number) => void;
  onRemove: (queueItemId: string) => void;
}

const DraggableQueueRow = React.memo(function DraggableQueueRow({
  item,
  song,
  index,
  totalCount,
  isDraggingAny,
  draggingIndexSV,
  targetIndexSV,
  dragTranslateYSV,
  onDragStateChange,
  onDragCommit,
  onPressPlay,
  onRemove,
}: DraggableQueueRowProps): React.JSX.Element {
  const { mode, colors } = useTheme();
  const { styles, rowRipple, removeRipple } = QUEUE_ROW_ASSETS[mode];
  const primaryColor = colors.primary;
  const activeBgColor = colors.surfaceContainerLow;
  const idleBgColor = colors.surfaceContainerLowest;

  const handleRemove = useCallback(() => {
    onRemove(item.queueItemId);
  }, [onRemove, item.queueItemId]);

  const handlePressPlay = useCallback(() => {
    onPressPlay(index);
  }, [onPressPlay, index]);

  // 100% UI-thread drag-to-reorder gesture: zero React re-renders during drag
  const dragGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(4)
        .onStart(() => {
          "worklet";
          draggingIndexSV.value = index;
          targetIndexSV.value = index;
          dragTranslateYSV.value = 0;
          scheduleOnRN(fireLightHaptic);
          scheduleOnRN(onDragStateChange, true);
        })
        .onUpdate((event) => {
          "worklet";
          dragTranslateYSV.value = event.translationY;
          if (totalCount <= 1) return;
          const deltaSlots = Math.round(event.translationY / QUEUE_ROW_STRIDE);
          const nextTarget = Math.max(
            0,
            Math.min(totalCount - 1, index + deltaSlots)
          );
          if (nextTarget !== targetIndexSV.value) {
            targetIndexSV.value = nextTarget;
            scheduleOnRN(fireSelectionHaptic);
          }
        })
        .onEnd(() => {
          "worklet";
          const dropIndex = targetIndexSV.value;
          draggingIndexSV.value = -1;
          targetIndexSV.value = -1;
          dragTranslateYSV.value = 0;
          scheduleOnRN(onDragStateChange, false);
          if (dropIndex >= 0 && dropIndex !== index) {
            scheduleOnRN(onDragCommit, index, dropIndex);
          }
        })
        .onFinalize((_event, success) => {
          "worklet";
          if (!success && draggingIndexSV.value === index) {
            draggingIndexSV.value = -1;
            targetIndexSV.value = -1;
            dragTranslateYSV.value = 0;
            scheduleOnRN(onDragStateChange, false);
          }
        }),
    [
      index,
      totalCount,
      draggingIndexSV,
      targetIndexSV,
      dragTranslateYSV,
      onDragStateChange,
      onDragCommit,
    ]
  );

  const animatedRowStyle = useAnimatedStyle(() => {
    const dragIdx = draggingIndexSV.value;
    const targetIdx = targetIndexSV.value;

    if (dragIdx === index) {
      return {
        transform: [{ translateY: dragTranslateYSV.value }, { scale: 1.015 }],
        zIndex: 30,
        elevation: 6,
      };
    }

    let shift = 0;
    if (dragIdx >= 0) {
      if (dragIdx < targetIdx && index > dragIdx && index <= targetIdx) {
        shift = -QUEUE_ROW_STRIDE;
      } else if (dragIdx > targetIdx && index >= targetIdx && index < dragIdx) {
        shift = QUEUE_ROW_STRIDE;
      }
    }

    return {
      transform: [
        { translateY: withTiming(shift, { duration: 120 }) },
        { scale: 1 },
      ],
      zIndex: 1,
      elevation: 0,
    };
  });

  const cardHighlightStyle = useAnimatedStyle(() => {
    const active = draggingIndexSV.value === index;
    return {
      borderColor: active ? primaryColor : "transparent",
      backgroundColor: active ? activeBgColor : idleBgColor,
    };
  }, [primaryColor, activeBgColor, idleBgColor]);

  return (
    <Animated.View style={[styles.rowOuter, animatedRowStyle]}>
      <SwipeActionRow
        direction="left"
        enabled={!isDraggingAny}
        height={QUEUE_CARD_HEIGHT}
        borderRadius={12}
        backdropColor={colors.error}
        backdropIcon="delete"
        backdropIconColor={colors.onError}
        backdropLabel="Remove"
        backdropLabelColor={colors.onError}
        onCommit={handleRemove}
      >
        <Animated.View style={[styles.rowCard, cardHighlightStyle]}>
          {/* 48 dp Drag handle */}
          <GestureDetector gesture={dragGesture}>
            <View
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel={`Reorder ${song?.title ?? "song"}, position ${index + 1} of ${totalCount}`}
              style={styles.dragHandle}
            >
              <MaterialSymbol
                name="drag_handle"
                size={22}
                color={colors.onSurfaceVariant}
              />
            </View>
          </GestureDetector>

          {/* Tappable body: jump directly to playing this queued song */}
          <Pressable
            onPress={handlePressPlay}
            android_ripple={rowRipple}
            accessibilityRole="button"
            accessibilityLabel={`Play ${song?.title ?? "song"} now`}
            style={styles.tappableBody}
          >
            <ArtworkThumb uri={song?.artworkUri} size={44} />

            <View style={styles.textCol}>
              <Text numberOfLines={1} style={styles.titleText}>
                {song?.title ?? item.songId}
              </Text>
              <Text numberOfLines={1} style={styles.artistText}>
                {song?.artist ?? ""}
              </Text>
            </View>

            {song ? (
              <Text style={styles.durationText}>
                {formatDuration(song.durationMs)}
              </Text>
            ) : null}
          </Pressable>

          {/* 48 dp Remove button */}
          <Pressable
            onPress={handleRemove}
            android_ripple={removeRipple}
            accessibilityRole="button"
            accessibilityLabel={`Remove ${song?.title ?? "song"} from queue`}
            style={styles.removeBtn}
          >
            <MaterialSymbol
              name="close"
              size={20}
              color={colors.onSurfaceVariant}
            />
          </Pressable>
        </Animated.View>
      </SwipeActionRow>
    </Animated.View>
  );
});

const keyByQueueItemId = (item: QueueItem) => item.queueItemId;

/**
 * Full Queue screen (SPEC.md lines 214-218 & FR-4):
 * - Header: Close button (close), "Queue", "Clear" (clears Up next only; no Search icon)
 * - "Now playing" row (current song preserved on Clear)
 * - "Up next ({N} songs)" with 100% UI-thread drag-to-reorder, tap-to-jump-play,
 *   UI-thread swipe-left to remove, and remove button
 * - Empty Up next state with exact spec wording
 */
export function QueueScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const snapshot = usePlaybackSnapshot();
  const { service } = usePlaybackActions();
  const { songsById } = useLibraryCatalog();

  const [isDraggingAny, setIsDraggingAny] = useState(false);
  const draggingIndexSV = useSharedValue(-1);
  const targetIndexSV = useSharedValue(-1);
  const dragTranslateYSV = useSharedValue(0);

  const upNextCount = snapshot.upNext.length;
  const current = snapshot.currentSong;

  const handleDragCommit = useCallback(
    (fromIndex: number, toIndex: number) => {
      void service.moveUpNextItem(fromIndex, toIndex);
    },
    [service]
  );

  const handlePressPlayQueued = useCallback(
    (index: number) => {
      void service.skipToUpNextIndex(index);
    },
    [service]
  );

  const handleRemoveItem = useCallback(
    (queueItemId: string) => {
      fireLightHaptic();
      void service.removeUpNextItem(queueItemId);
    },
    [service]
  );

  const renderQueueItem = useCallback(
    ({ item, index }: { item: QueueItem; index: number }) => (
      <DraggableQueueRow
        item={item}
        song={songsById.get(item.songId)}
        index={index}
        totalCount={upNextCount}
        isDraggingAny={isDraggingAny}
        draggingIndexSV={draggingIndexSV}
        targetIndexSV={targetIndexSV}
        dragTranslateYSV={dragTranslateYSV}
        onDragStateChange={setIsDraggingAny}
        onDragCommit={handleDragCommit}
        onPressPlay={handlePressPlayQueued}
        onRemove={handleRemoveItem}
      />
    ),
    [
      songsById,
      upNextCount,
      isDraggingAny,
      draggingIndexSV,
      targetIndexSV,
      dragTranslateYSV,
      handleDragCommit,
      handlePressPlayQueued,
      handleRemoveItem,
    ]
  );

  const contentContainerStyle = useMemo(
    () => ({
      flexGrow: 1,
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: Math.max(insets.bottom, 24) + 12,
    }),
    [insets.bottom]
  );

  const listHeader = useMemo(
    () => (
      <View className="gap-5 mb-2">
        {/* Now Playing Section */}
        <View className="gap-gutter-sm">
          <Text className="font-label text-label-md text-on-surface-variant px-gutter-xs">
            Now playing
          </Text>

          {current ? (
            <View className="flex-row items-center gap-gutter-md min-h-[72px] px-gutter-md py-gutter-sm rounded-md bg-surface-container-lowest border border-primary">
              <ArtworkThumb uri={current.artworkUri} size={48} />
              <View className="flex-1 min-w-0">
                <Text
                  numberOfLines={1}
                  className="font-title text-title-md text-primary"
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
              <Text
                className="font-mono text-mono-md text-primary shrink-0"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatDuration(current.durationMs)}
              </Text>
              <MaterialSymbol
                name="graphic_eq"
                size={22}
                color={colors.primary}
              />
            </View>
          ) : (
            <View className="p-gutter-lg rounded-md bg-surface-container-low border border-outline-variant">
              <Text className="font-body text-body-md text-on-surface-variant text-center">
                Nothing playing right now
              </Text>
            </View>
          )}
        </View>

        {/* Up next Header */}
        <View className="flex-row items-center justify-between px-gutter-xs">
          <Text
            className="font-label text-label-md text-on-surface-variant"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            Up next ({pluralize(upNextCount, "song", "songs")})
          </Text>
          {upNextCount > 1 ? (
            <Text className="font-mono text-mono-sm text-on-surface-variant">
              Drag to reorder
            </Text>
          ) : null}
        </View>
      </View>
    ),
    [current, upNextCount, colors.primary]
  );

  const listEmpty = useMemo(
    () => (
      <View className="items-center justify-center py-section px-gutter-lg rounded-lg bg-surface-container-low border border-outline-variant gap-gutter-md">
        <View className="w-14 h-14 rounded-full bg-surface-container items-center justify-center">
          <MaterialSymbol
            name="queue_music"
            size={28}
            color={colors.primary}
          />
        </View>
        <Text className="font-body text-body-md text-on-surface-variant text-center max-w-[260px]">
          Queue is empty. Swipe any song right in Library to add it here.
        </Text>
      </View>
    ),
    [colors.primary]
  );

  return (
    <View className="flex-1 bg-surface">
      {/* Strict Queue Header: Close button, "Queue", "Clear" (no Search icon) */}
      <View
        className="flex-row items-center justify-between px-page-margin pb-gutter-md bg-surface border-b border-outline-variant"
        style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
      >
        <Pressable
          onPress={() => navigation.goBack()}
          accessibilityRole="button"
          accessibilityLabel="Close Queue"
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

        <Text className="font-headline text-headline-md text-on-surface">
          Queue
        </Text>

        <Pressable
          onPress={() => void service.clearUpNext()}
          disabled={upNextCount === 0}
          accessibilityRole="button"
          accessibilityLabel="Clear Up next"
          className="min-h-[48px] px-gutter-md rounded-full items-center justify-center shrink-0"
          style={({ pressed }) => [
            upNextCount === 0 ? { opacity: 0.4 } : undefined,
            pressed
              ? { backgroundColor: colors.surfaceContainer }
              : undefined,
          ]}
        >
          <Text className="font-label text-label-lg text-primary">Clear</Text>
        </Pressable>
      </View>

      <FlatList<QueueItem>
        data={snapshot.upNext}
        keyExtractor={keyByQueueItemId}
        renderItem={renderQueueItem}
        scrollEnabled={!isDraggingAny}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        updateCellsBatchingPeriod={30}
        removeClippedSubviews={!isDraggingAny}
        contentContainerStyle={contentContainerStyle}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
      />
    </View>
  );
}
