import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { useThemeColors } from "../state/ThemeContext";
import { MaterialSymbol } from "./MaterialSymbol";

export interface MetadataWarningCardProps {
  songCount: number;
  variant?: "auto" | "manual";
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 9999,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
});

/**
 * Stitch-aligned terracotta/amber warning notice advising the user that
 * updating metadata replaces existing names, tags, and embedded covers.
 */
export function MetadataWarningCard({
  songCount,
  variant = "auto",
}: MetadataWarningCardProps): React.JSX.Element {
  const colors = useThemeColors();
  const body =
    variant === "manual"
      ? "Saving these changes updates the selected songs with your new metadata, song name, and cover art, removing their previous names and tags."
      : `This updates the ${songCount} selected ${
          songCount === 1 ? "song" : "songs"
        } with new metadata, song name, and cover art, removing ${
          songCount === 1 ? "its" : "their"
        } previous file names, tags, and embedded covers.`;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: colors.warningCardBg,
          borderColor: colors.warningCardBorder,
        },
      ]}
    >
      <View
        style={[styles.iconBadge, { backgroundColor: colors.tertiary }]}
      >
        <MaterialSymbol
          name="warning"
          size={22}
          color={colors.onTertiary}
        />
      </View>
      <View className="flex-1 min-w-0 gap-gutter-xs">
        <Text className="font-title text-title-md text-on-surface">
          Existing names, tags, and covers will be replaced
        </Text>
        <Text className="font-body text-body-md text-on-surface-variant">
          {body}
        </Text>
      </View>
    </View>
  );
}
