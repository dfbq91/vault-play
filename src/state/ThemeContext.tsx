import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { View } from "react-native";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { colorScheme, vars } from "nativewind";
import { getDatabase } from "../storage/database";
import {
  getThemeModeSync,
  setThemeModeAsync,
} from "../storage/themePreferenceRepo";
import {
  getThemeColors,
  getThemeCssVarMap,
  LIGHT_COLORS,
  type ThemeMode,
  type VaultPlayColorTokens,
} from "../theme/tokens";

export interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  colors: VaultPlayColorTokens;
  setThemeMode: (mode: ThemeMode) => void;
  toggleTheme: () => ThemeMode;
}

const DEFAULT_THEME_VALUE: ThemeContextValue = {
  mode: "light",
  isDark: false,
  colors: LIGHT_COLORS,
  setThemeMode: () => {},
  toggleTheme: () => "light",
};

const ThemeContext = createContext<ThemeContextValue>(DEFAULT_THEME_VALUE);

function loadInitialThemeMode(): ThemeMode {
  try {
    const db = getDatabase();
    return getThemeModeSync(db);
  } catch {
    return "light";
  }
}

export function ThemeProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const initial = loadInitialThemeMode();
    try {
      colorScheme.set(initial);
    } catch {
      // Ignore if called in non-RN test environments
    }
    return initial;
  });

  const colors = useMemo(() => getThemeColors(mode), [mode]);
  const cssVars = useMemo(() => vars(getThemeCssVarMap(mode)), [mode]);

  useEffect(() => {
    try {
      colorScheme.set(mode);
    } catch {
      // Ignore if unavailable
    }
    void SystemUI.setBackgroundColorAsync(colors.surface).catch(() => {});
  }, [mode, colors.surface]);

  const persistThemeMode = useCallback((next: ThemeMode) => {
    try {
      const db = getDatabase();
      void setThemeModeAsync(db, next).catch(() => {});
    } catch {
      // Ignore persistence errors if DB is unavailable
    }
  }, []);

  const setThemeMode = useCallback(
    (next: ThemeMode) => {
      setModeState((prev) => {
        if (prev === next) return prev;
        persistThemeMode(next);
        return next;
      });
    },
    [persistThemeMode]
  );

  const toggleTheme = useCallback((): ThemeMode => {
    let nextMode: ThemeMode = "light";
    setModeState((prev) => {
      nextMode = prev === "dark" ? "light" : "dark";
      persistThemeMode(nextMode);
      return nextMode;
    });
    return nextMode;
  }, [persistThemeMode]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      isDark: mode === "dark",
      colors,
      setThemeMode,
      toggleTheme,
    }),
    [mode, colors, setThemeMode, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>
      <View
        style={[{ flex: 1, backgroundColor: colors.surface }, cssVars]}
        className={mode === "dark" ? "dark" : undefined}
      >
        <StatusBar style={mode === "dark" ? "light" : "dark"} />
        {children}
      </View>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

export function useThemeColors(): VaultPlayColorTokens {
  return useContext(ThemeContext).colors;
}
