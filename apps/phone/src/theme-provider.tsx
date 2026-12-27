import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";
import {
  DARK_THEMES,
  THEME_PREFERENCES,
  getThemePalette,
  resolveTheme,
  type Palette,
  type ResolvedTheme,
  type ThemePreference,
} from "@/src/theme";

export const THEME_STORAGE_KEY = "memo.phone.theme";

type PhoneThemeState = Readonly<{
  preference: ThemePreference;
  resolved: ResolvedTheme;
  isDark: boolean;
  nativeScheme: "light" | "dark";
  palette: Palette;
  setPreference: (preference: ThemePreference) => void;
}>;

const PhoneThemeContext = createContext<PhoneThemeState | null>(null);

function isThemePreference(value: string): value is ThemePreference {
  return (THEME_PREFERENCES as readonly string[]).includes(value);
}

export function PhoneThemeProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] =
    useState<ThemePreference>("system");

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((stored) => {
        if (mounted && stored && isThemePreference(stored)) {
          setPreferenceState(stored);
        }
      })
      .catch(() => {
        // Keep the system theme when the saved choice cannot be read.
      });
    return () => {
      mounted = false;
    };
  }, []);

  const setPreference = useCallback((value: ThemePreference) => {
    setPreferenceState(value);
    void AsyncStorage.setItem(THEME_STORAGE_KEY, value);
  }, []);

  const resolved = resolveTheme(preference, systemScheme === "dark");
  const palette = getThemePalette(resolved);
  const isDark = DARK_THEMES.includes(resolved);

  const value = useMemo(
    () => ({
      preference,
      resolved,
      isDark,
      nativeScheme: isDark ? ("dark" as const) : ("light" as const),
      palette,
      setPreference,
    }),
    [preference, resolved, isDark, palette, setPreference],
  );

  return (
    <PhoneThemeContext.Provider value={value}>
      {children}
    </PhoneThemeContext.Provider>
  );
}

export function usePhoneTheme() {
  const value = useContext(PhoneThemeContext);
  if (!value) {
    throw new Error("usePhoneTheme must be used inside PhoneThemeProvider.");
  }
  return value;
}
