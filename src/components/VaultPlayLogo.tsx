import React from "react";
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useThemeColors } from "../state/ThemeContext";

export interface VaultPlayLogoProps {
  /** Overall square size in dp (default 40). */
  size?: number;
  /**
   * "badge" renders the VaultPlay mark inside a rounded primary-teal tile
   * (matching the onboarding/permission header).
   * "mark" renders only the vector glyph with a transparent background.
   */
  variant?: "badge" | "mark";
  backgroundColor?: string;
  foregroundColor?: string;
  accentColor?: string;
  accessibilityLabel?: string;
}

const DIAL_NOTCHES_PATH =
  "M811.2,512 L761.9,512 M723.566,723.566 L688.706,688.706 M512,811.2 L512,761.9 M300.434,723.566 L335.294,688.706 M212.8,512 L262.1,512 M300.434,300.434 L335.294,335.294 M512,212.8 L512,262.1 M723.566,300.434 L688.706,335.294";

const OUTER_RING_PATH =
  "M828.459,531.355 A317.05,317.05 0 0,1 531.355,828.459 M492.645,828.459 A317.05,317.05 0 0,1 195.541,531.355 M195.541,492.645 A317.05,317.05 0 0,1 492.645,195.541 M531.355,195.541 A317.05,317.05 0 0,1 828.459,492.645";

const VINYL_GROOVES_PATH =
  "M309.823,504.94 A202.3,202.3 0 0,1 642.036,357.029 M714.177,519.06 A202.3,202.3 0 0,1 381.964,666.971 M357.394,506.601 A154.7,154.7 0 0,1 611.439,393.493 M666.606,517.399 A154.7,154.7 0 0,1 412.561,630.507";

const PLAY_TRIANGLE_PATH =
  "M581.02,500.811 Q600.4,512 581.02,523.189 L479.53,581.784 Q460.15,592.973 460.15,570.595 L460.15,453.405 Q460.15,431.027 479.53,442.216 Z";

/**
 * VaultPlay "Vault Dial & Vinyl Play" brand logo rendered offline via react-native-svg
 * using the canonical vector geometry from assets/logo.svg and semantic theme tokens.
 */
export const VaultPlayLogo = React.memo(function VaultPlayLogo({
  size = 40,
  variant = "badge",
  backgroundColor,
  foregroundColor,
  accentColor,
  accessibilityLabel = "VaultPlay logo",
}: VaultPlayLogoProps): React.JSX.Element {
  const colors = useThemeColors();
  const resolvedBg = backgroundColor ?? colors.primary;
  const resolvedFg = foregroundColor ?? colors.onPrimary;
  const resolvedAccent = accentColor ?? colors.secondaryContainer;
  const isBadge = variant === "badge";
  const viewBox = isBadge ? "80 80 864 864" : "172 172 680 680";

  const svg = (
    <Svg width={size} height={size} viewBox={viewBox} fill="none">
      <Path
        d={DIAL_NOTCHES_PATH}
        stroke={resolvedAccent}
        strokeWidth={23.12}
        strokeLinecap="round"
      />
      <Path
        d={OUTER_RING_PATH}
        stroke={resolvedFg}
        strokeWidth={45.9}
        strokeLinecap="butt"
      />
      <Path
        d={VINYL_GROOVES_PATH}
        stroke={resolvedAccent}
        strokeWidth={21.08}
        strokeLinecap="round"
      />
      <Path d={PLAY_TRIANGLE_PATH} fill={resolvedFg} />
    </Svg>
  );

  if (!isBadge) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={accessibilityLabel}
        style={{ width: size, height: size }}
      >
        {svg}
      </View>
    );
  }

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.3),
        backgroundColor: resolvedBg,
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
      }}
    >
      {svg}
    </View>
  );
});
