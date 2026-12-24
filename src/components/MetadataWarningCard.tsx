import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { THEME_COLORS } from "../theme/tokens";
import { MaterialSymbol } from "./MaterialSymbol";

export interface MetadataWarningCardProps {
  songCount: number;
  variant?: "auto" | "manual";
}

// Stitch Design System: bg-tertiary/10 (#924628 at 10%) + border-tertiary/30 (#924628 at 30%)
const styles = StyleSheet.create({
  card: {
    backgroundColor: "rgba(146, 70, 40, 0.10)",
    borderColor: "rgba(146, 70, 40, 0.30)",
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
    backgroundColor: THEME_COLORS.tertiary,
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
  const body =
    variant === "manual"
      ? "Saving these changes updates the selected songs with your new metadata, song name, and cover art, removing their previous names and tags."
      : `This updates the ${songCount} selected ${
          songCount === 1 ? "song" : "songs"
        } with new metadata, song name, and cover art, removing ${
          songCount === 1 ? "its" : "their"
        } previous file names, tags, and embedded covers.`;

  return (
    <View style={styles.card}>
      <View style={styles.iconBadge}>
        <MaterialSymbol
          name="warning"
          size={22}
          color={THEME_COLORS.onTertiary}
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
