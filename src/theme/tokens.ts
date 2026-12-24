/**
 * VaultPlay semantic design tokens from Stitch (`VaultPlay — Design System`):
 * - Light: Daylight & Teal
 * - Dark: Midnight & Teal
 */
export type ThemeMode = "light" | "dark";

export interface VaultPlayColorTokens {
  primary: string;
  onPrimary: string;
  primaryContainer: string;
  onPrimaryContainer: string;
  secondary: string;
  onSecondary: string;
  secondaryContainer: string;
  onSecondaryContainer: string;
  tertiary: string;
  onTertiary: string;
  error: string;
  onError: string;
  errorContainer: string;
  onErrorContainer: string;
  warning: string;
  warningContainer: string;
  onWarningContainer: string;
  warningBorder: string;
  surface: string;
  background: string;
  surfaceContainerLowest: string;
  surfaceContainerLow: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceContainerHighest: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
  inverseSurface: string;
  inverseOnSurface: string;
  inversePrimary: string;
  scrim: string;
  selectedBorder: string;
  fastScrollerRailBg: string;
  warningCardBg: string;
  warningCardBorder: string;
}

export const LIGHT_COLORS: VaultPlayColorTokens = {
  primary: "#00685F",
  onPrimary: "#FFFFFF",
  primaryContainer: "#008378",
  onPrimaryContainer: "#F4FFFC",
  secondary: "#3F6560",
  onSecondary: "#FFFFFF",
  secondaryContainer: "#C2EBE3",
  onSecondaryContainer: "#456B66",
  tertiary: "#924628",
  onTertiary: "#FFFFFF",
  error: "#BA1A1A",
  onError: "#FFFFFF",
  errorContainer: "#FFDAD6",
  onErrorContainer: "#93000A",
  warning: "#C25E00",
  warningContainer: "#FFF0D6",
  onWarningContainer: "#6B2E00",
  warningBorder: "#F0B469",
  surface: "#F8F9FF",
  background: "#F8F9FF",
  surfaceContainerLowest: "#FFFFFF",
  surfaceContainerLow: "#EFF4FF",
  surfaceContainer: "#E5EEFF",
  surfaceContainerHigh: "#DCE9FF",
  surfaceContainerHighest: "#D3E4FE",
  onSurface: "#0B1C30",
  onSurfaceVariant: "#3D4947",
  outline: "#6D7A77",
  outlineVariant: "#BCC9C6",
  inverseSurface: "#213145",
  inverseOnSurface: "#EAF1FF",
  inversePrimary: "#6BD8CB",
  scrim: "rgba(11, 28, 48, 0.50)",
  selectedBorder: "rgba(0, 104, 95, 0.40)",
  fastScrollerRailBg: "rgba(229, 238, 255, 0.88)",
  warningCardBg: "rgba(146, 70, 40, 0.10)",
  warningCardBorder: "rgba(146, 70, 40, 0.30)",
};

export const DARK_COLORS: VaultPlayColorTokens = {
  primary: "#6BD8CB",
  onPrimary: "#003732",
  primaryContainer: "#29A195",
  onPrimaryContainer: "#00211D",
  secondary: "#A6CFC8",
  onSecondary: "#0E3632",
  secondaryContainer: "#274D48",
  onSecondaryContainer: "#95BDB6",
  tertiary: "#FFB59A",
  onTertiary: "#591C02",
  error: "#FFB4AB",
  onError: "#690005",
  errorContainer: "#93000A",
  onErrorContainer: "#FFDAD6",
  warning: "#FFB870",
  warningContainer: "#4B2800",
  onWarningContainer: "#FFDCBE",
  warningBorder: "#8F5000",
  surface: "#031427",
  background: "#031427",
  surfaceContainerLowest: "#000F21",
  surfaceContainerLow: "#0B1C30",
  surfaceContainer: "#102034",
  surfaceContainerHigh: "#1B2B3F",
  surfaceContainerHighest: "#26364A",
  onSurface: "#D3E4FE",
  onSurfaceVariant: "#BCC9C6",
  outline: "#879391",
  outlineVariant: "#3D4947",
  inverseSurface: "#D3E4FE",
  inverseOnSurface: "#213145",
  inversePrimary: "#006A61",
  scrim: "rgba(0, 7, 16, 0.72)",
  selectedBorder: "rgba(107, 216, 203, 0.45)",
  fastScrollerRailBg: "rgba(16, 32, 52, 0.88)",
  warningCardBg: "rgba(255, 181, 154, 0.12)",
  warningCardBorder: "rgba(255, 181, 154, 0.32)",
};

export const THEME_COLORS: VaultPlayColorTokens = LIGHT_COLORS;

export function getThemeColors(mode: ThemeMode): VaultPlayColorTokens {
  return mode === "dark" ? DARK_COLORS : LIGHT_COLORS;
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

export function getThemeCssVarMap(mode: ThemeMode): Record<string, string> {
  const c = getThemeColors(mode);
  return {
    "--color-primary": hexToRgbTriplet(c.primary),
    "--color-on-primary": hexToRgbTriplet(c.onPrimary),
    "--color-primary-container": hexToRgbTriplet(c.primaryContainer),
    "--color-on-primary-container": hexToRgbTriplet(c.onPrimaryContainer),
    "--color-secondary": hexToRgbTriplet(c.secondary),
    "--color-on-secondary": hexToRgbTriplet(c.onSecondary),
    "--color-secondary-container": hexToRgbTriplet(c.secondaryContainer),
    "--color-on-secondary-container": hexToRgbTriplet(c.onSecondaryContainer),
    "--color-tertiary": hexToRgbTriplet(c.tertiary),
    "--color-on-tertiary": hexToRgbTriplet(c.onTertiary),
    "--color-error": hexToRgbTriplet(c.error),
    "--color-on-error": hexToRgbTriplet(c.onError),
    "--color-error-container": hexToRgbTriplet(c.errorContainer),
    "--color-on-error-container": hexToRgbTriplet(c.onErrorContainer),
    "--color-warning": hexToRgbTriplet(c.warning),
    "--color-warning-container": hexToRgbTriplet(c.warningContainer),
    "--color-on-warning-container": hexToRgbTriplet(c.onWarningContainer),
    "--color-warning-border": hexToRgbTriplet(c.warningBorder),
    "--color-surface": hexToRgbTriplet(c.surface),
    "--color-background": hexToRgbTriplet(c.background),
    "--color-surface-container-lowest": hexToRgbTriplet(c.surfaceContainerLowest),
    "--color-surface-container-low": hexToRgbTriplet(c.surfaceContainerLow),
    "--color-surface-container": hexToRgbTriplet(c.surfaceContainer),
    "--color-surface-container-high": hexToRgbTriplet(c.surfaceContainerHigh),
    "--color-surface-container-highest": hexToRgbTriplet(c.surfaceContainerHighest),
    "--color-on-surface": hexToRgbTriplet(c.onSurface),
    "--color-on-surface-variant": hexToRgbTriplet(c.onSurfaceVariant),
    "--color-outline": hexToRgbTriplet(c.outline),
    "--color-outline-variant": hexToRgbTriplet(c.outlineVariant),
    "--color-inverse-surface": hexToRgbTriplet(c.inverseSurface),
    "--color-inverse-on-surface": hexToRgbTriplet(c.inverseOnSurface),
    "--color-inverse-primary": hexToRgbTriplet(c.inversePrimary),
  };
}
