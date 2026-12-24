/**
 * VaultPlay semantic design tokens — Daylight & Teal (Light, active v1).
 * Deferred Midnight & Teal Dark tokens live alongside so theme switching
 * can be activated post-v1 without touching screen layouts.
 */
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
};

export const THEME_COLORS: VaultPlayColorTokens = LIGHT_COLORS;
