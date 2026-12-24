import React, { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Haptics from "expo-haptics";
import { THEME_COLORS } from "../theme/tokens";
import type { Song } from "../types/domain";
import { formatDuration } from "../utils/format";
import { ArtworkThumb } from "./ArtworkThumb";
import { MaterialSymbol } from "./MaterialSymbol";
import { SwipeActionRow } from "./SwipeActionRow";

export const SONG_ROW_HEIGHT = 72;
export const SONG_ROW_GAP = 8;
export const SONG_ROW_STRIDE = SONG_ROW_HEIGHT + SONG_ROW_GAP;

export interface SongRowProps {
  song: Song;
  index?: number;
  title?: string;
  subtitle?: string;
  /**
   * When set to "trackNumber", replaces the leading thumbnail with a tabular
   * mono number (e.g. "01", "02", or "—") for Album detail screens.
   */
  leadingMode?: "artwork" | "trackNumber";
  isActive: boolean;
  /** Adds `SONG_ROW_GAP` bottom margin for FlashList recycling layouts. */
  withBottomGap?: boolean;
  onPress: (song: Song, index?: number) => void;
  onLongPress?: (song: Song) => void;
  onSwipeQueue: (song: Song) => void;
  onOpenMenu: (song: Song) => void;
}

const styles = StyleSheet.create({
  gapWrapper: {
    marginBottom: SONG_ROW_GAP,
  },
  rowPressable: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    height: SONG_ROW_HEIGHT,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: THEME_COLORS.surfaceContainerLowest,
    borderColor: "transparent",
  },
  rowPressableActive: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    height: SONG_ROW_HEIGHT,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: THEME_COLORS.surfaceContainerLowest,
    borderColor: THEME_COLORS.primary,
  },
  leadingCol: {
    width: 28,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  titleText: {
    fontFamily: "Commissioner_600SemiBold",
    fontSize: 16,
    lineHeight: 22,
    color: THEME_COLORS.onSurface,
  },
  titleTextActive: {
    fontFamily: "Commissioner_600SemiBold",
    fontSize: 16,
    lineHeight: 22,
    color: THEME_COLORS.primary,
  },
  subtitleText: {
    fontFamily: "Commissioner_400Regular",
    fontSize: 14,
    lineHeight: 20,
    color: THEME_COLORS.onSurfaceVariant,
  },
  monoText: {
    fontFamily: "RedHatMono_500Medium",
    fontSize: 13,
    lineHeight: 18,
    color: THEME_COLORS.onSurfaceVariant,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  monoTextActive: {
    fontFamily: "RedHatMono_500Medium",
    fontSize: 13,
    lineHeight: 18,
    color: THEME_COLORS.primary,
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
  menuButton: {
    width: 48,
    height: 48,
    borderRadius: 9999,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
});

const ROW_RIPPLE = { color: THEME_COLORS.surfaceContainerLow };
const MENU_RIPPLE = {
  color: THEME_COLORS.surfaceContainerHigh,
  borderless: true,
  radius: 24,
};

/**
 * Canonical VaultPlay song row:
 * - 48 dp artwork (or mono sequence number on Album detail), title, subtitle,
 *   tabular duration, and 48 dp more_vert menu button
 * - Active song highlight in primary teal
 * - UI-thread swipe right reveals teal "Queue" pill and appends song to Up next (FR-4)
 */
export const SongRow = React.memo(function SongRow({
  song,
  index,
  title,
  subtitle,
  leadingMode = "artwork",
  isActive,
  withBottomGap = true,
  onPress,
  onLongPress,
  onSwipeQueue,
  onOpenMenu,
}: SongRowProps): React.JSX.Element {
  const handlePress = useCallback(() => {
    onPress(song, index);
  }, [onPress, song, index]);

  const handleLongPress = useCallback(() => {
    if (!onLongPress) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onLongPress(song);
  }, [onLongPress, song]);

  const handleOpenMenu = useCallback(() => {
    onOpenMenu(song);
  }, [onOpenMenu, song]);

  const handleSwipeCommit = useCallback(() => {
    onSwipeQueue(song);
  }, [onSwipeQueue, song]);

  const displayTitle = title ?? song.title;
  const displaySubtitle = subtitle ?? song.artist;

  const sequenceLabel =
    song.trackNumber !== undefined && song.trackNumber > 0
      ? String(song.trackNumber).padStart(2, "0")
      : "—";

  const content = (
    <SwipeActionRow
      direction="right"
      height={SONG_ROW_HEIGHT}
      borderRadius={12}
      backdropColor={THEME_COLORS.primary}
      backdropIcon="queue_music"
      backdropIconColor={THEME_COLORS.onPrimary}
      backdropLabel="Queue"
      backdropLabelColor={THEME_COLORS.onPrimary}
      onCommit={handleSwipeCommit}
    >
      <Pressable
        onPress={handlePress}
        onLongPress={onLongPress ? handleLongPress : undefined}
        delayLongPress={320}
        android_ripple={ROW_RIPPLE}
        accessibilityRole="button"
        accessibilityLabel={`Play ${displayTitle} by ${song.artist}`}
        style={isActive ? styles.rowPressableActive : styles.rowPressable}
      >
        {leadingMode === "trackNumber" ? (
          <View style={styles.leadingCol}>
            <Text style={isActive ? styles.monoTextActive : styles.monoText}>
              {sequenceLabel}
            </Text>
          </View>
        ) : (
          <ArtworkThumb uri={song.artworkUri} size={48} />
        )}

        <View style={styles.textCol}>
          <Text
            numberOfLines={1}
            style={isActive ? styles.titleTextActive : styles.titleText}
          >
            {displayTitle}
          </Text>
          <Text numberOfLines={1} style={styles.subtitleText}>
            {displaySubtitle}
          </Text>
        </View>

        <Text style={isActive ? styles.monoTextActive : styles.monoText}>
          {formatDuration(song.durationMs)}
        </Text>

        <Pressable
          onPress={handleOpenMenu}
          android_ripple={MENU_RIPPLE}
          accessibilityRole="button"
          accessibilityLabel={`Options for ${displayTitle}`}
          hitSlop={4}
          style={styles.menuButton}
        >
          <MaterialSymbol
            name="more_vert"
            size={22}
            color={THEME_COLORS.onSurfaceVariant}
          />
        </Pressable>
      </Pressable>
    </SwipeActionRow>
  );

  if (withBottomGap) {
    return <View style={styles.gapWrapper}>{content}</View>;
  }
  return content;
});
