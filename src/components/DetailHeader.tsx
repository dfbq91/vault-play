import React from "react";
import { Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useThemeColors } from "../state/ThemeContext";
import { MaterialSymbol } from "./MaterialSymbol";

export interface DetailHeaderProps {
  title: string;
  subtitle?: string;
  onBack: () => void;
}

/**
 * Strict Detail screen header (SPEC.md lines 151 & 190):
 * Back button (48 dp), title, optional subtitle — zero extra search/playlist buttons.
 */
export function DetailHeader({
  title,
  subtitle,
  onBack,
}: DetailHeaderProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();

  return (
    <View
      className="flex-row items-center gap-gutter-sm px-page-margin pb-gutter-md bg-surface border-b border-outline-variant"
      style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
    >
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel="Go back"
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

      <View className="flex-1 min-w-0">
        <Text
          numberOfLines={1}
          className="font-headline text-headline-md text-on-surface"
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={1}
            className="font-body text-body-md text-on-surface-variant"
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
