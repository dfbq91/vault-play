import React from "react";
import Svg, { Path } from "react-native-svg";
import {
  MATERIAL_SYMBOL_PATHS,
  type MaterialSymbolName,
} from "../theme/materialSymbolsPaths";
import { useThemeColors } from "../state/ThemeContext";

export interface MaterialSymbolProps {
  name: MaterialSymbolName;
  size?: number;
  color?: string;
  filled?: boolean;
}

/**
 * Offline bundled Google Material Symbols Outlined (weight 400) icon renderer
 * supporting optional filled glyphs (e.g. primary Play/Pause, album/folder badges).
 */
export const MaterialSymbol = React.memo(function MaterialSymbol({
  name,
  size = 24,
  color,
  filled = false,
}: MaterialSymbolProps): React.JSX.Element {
  const colors = useThemeColors();
  const resolvedColor = color ?? colors.onSurface;
  const entry = MATERIAL_SYMBOL_PATHS[name];
  const d = filled && entry.filled ? entry.filled : entry.outlined;

  return (
    <Svg width={size} height={size} viewBox="0 -960 960 960" fill="none">
      <Path d={d} fill={resolvedColor} />
    </Svg>
  );
});
