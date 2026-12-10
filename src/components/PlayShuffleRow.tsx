import React from "react";
import { Pressable, Text, View } from "react-native";
import { THEME_COLORS } from "../theme/tokens";
import { MaterialSymbol } from "./MaterialSymbol";

export interface PlayShuffleRowProps {
  onPlayAll: () => void;
  onShuffle: () => void;
  disabled?: boolean;
}

/**
 * Canonical 2-column Play all / Shuffle pill row (48 dp touch targets).
 */
export function PlayShuffleRow({
  onPlayAll,
  onShuffle,
  disabled = false,
}: PlayShuffleRowProps): React.JSX.Element {
  return (
    <View className="w-full flex-row gap-gutter-md pt-gutter-xs">
      <Pressable
        onPress={onPlayAll}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Play all"
        className="flex-1 flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-lg rounded-full bg-primary"
        style={({ pressed }) => [
          disabled ? { opacity: 0.5 } : undefined,
          pressed
            ? { backgroundColor: THEME_COLORS.primaryContainer }
            : undefined,
        ]}
      >
        <MaterialSymbol
          name="play_arrow"
          size={20}
          color={THEME_COLORS.onPrimary}
          filled
        />
        <Text className="font-label text-label-lg text-on-primary">
          Play all
        </Text>
      </Pressable>

      <Pressable
        onPress={onShuffle}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel="Shuffle"
        className="flex-1 flex-row items-center justify-center gap-gutter-sm min-h-[48px] px-gutter-lg rounded-full bg-surface-container-high"
        style={({ pressed }) => [
          disabled ? { opacity: 0.5 } : undefined,
          pressed
            ? { backgroundColor: THEME_COLORS.surfaceContainerHighest }
            : undefined,
        ]}
      >
        <MaterialSymbol
          name="shuffle"
          size={20}
          color={THEME_COLORS.primary}
        />
        <Text className="font-label text-label-lg text-on-surface">
          Shuffle
        </Text>
      </Pressable>
    </View>
  );
}
