import React, { useCallback, useEffect, useState } from "react";
import { StyleSheet, View, type ImageStyle, type ViewStyle } from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useThemeColors } from "../state/ThemeContext";
import type { MaterialSymbolName } from "../theme/materialSymbolsPaths";
import { MaterialSymbol } from "./MaterialSymbol";

export interface ArtworkThumbProps {
  uri?: string;
  size: number;
  shape?: "rounded" | "circle";
  fallbackIcon?: MaterialSymbolName;
}

const imageStyleCache = new Map<string, ImageStyle>();
const fallbackStyleCache = new Map<string, ViewStyle>();

function getImageStyle(
  size: number,
  shape: "rounded" | "circle",
  backgroundColor: string
): ImageStyle {
  const key = `${size}:${shape}:${backgroundColor}`;
  let cached = imageStyleCache.get(key);
  if (!cached) {
    cached = {
      width: size,
      height: size,
      borderRadius: shape === "circle" ? size / 2 : 8,
      backgroundColor,
    };
    imageStyleCache.set(key, cached);
  }
  return cached;
}

function getFallbackStyle(
  size: number,
  shape: "rounded" | "circle",
  backgroundColor: string
): ViewStyle {
  const key = `${size}:${shape}:${backgroundColor}`;
  let cached = fallbackStyleCache.get(key);
  if (!cached) {
    cached = {
      width: size,
      height: size,
      borderRadius: shape === "circle" ? size / 2 : 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor,
    };
    fallbackStyleCache.set(key, cached);
  }
  return cached;
}

export const ArtworkThumb = React.memo(function ArtworkThumb({
  uri,
  size,
  shape = "rounded",
  fallbackIcon = "music_note",
}: ArtworkThumbProps): React.JSX.Element {
  const colors = useThemeColors();
  const [failedUri, setFailedUri] = useState<string | null>(null);

  useEffect(() => {
    if (failedUri !== null && failedUri !== uri) {
      setFailedUri(null);
    }
  }, [uri, failedUri]);

  const handleError = useCallback(() => {
    if (uri) {
      setFailedUri(uri);
    }
  }, [uri]);

  if (uri && failedUri !== uri) {
    return (
      <ExpoImage
        source={uri}
        recyclingKey={uri}
        contentFit="cover"
        cachePolicy="memory-disk"
        transition={0}
        onError={handleError}
        style={getImageStyle(size, shape, colors.surfaceContainer)}
      />
    );
  }

  return (
    <View style={getFallbackStyle(size, shape, colors.secondaryContainer)}>
      <MaterialSymbol
        name={fallbackIcon}
        size={Math.round(size * 0.48)}
        color={colors.primary}
      />
    </View>
  );
});

export const artworkPlaceholderStyles = StyleSheet.create({
  hidden: { opacity: 0 },
});
