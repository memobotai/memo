import {
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { Platform } from "react-native";

export type ThemePreference =
  | "system"
  | "light"
  | "dark"
  | "catppuccin"
  | "tokyonight"
  | "nord"
  | "gruvbox"
  | "solarized";

export type ResolvedTheme =
  | "light"
  | "dark"
  | "latte"
  | "mocha"
  | "tokyonight-day"
  | "tokyonight-night"
  | "nord-light"
  | "nord-dark"
  | "gruvbox-light"
  | "gruvbox-dark"
  | "solarized-light"
  | "solarized-dark";

export const THEME_PREFERENCES: readonly ThemePreference[] = [
  "system",
  "light",
  "dark",
  "catppuccin",
  "tokyonight",
  "nord",
  "gruvbox",
  "solarized",
];

export const DARK_THEMES: readonly ResolvedTheme[] = [
  "dark",
  "mocha",
  "tokyonight-night",
  "nord-dark",
  "gruvbox-dark",
  "solarized-dark",
];

export function resolveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") return prefersDark ? "dark" : "light";
  if (preference === "catppuccin") return prefersDark ? "mocha" : "latte";
  if (preference === "tokyonight") {
    return prefersDark ? "tokyonight-night" : "tokyonight-day";
  }
  if (preference === "nord") return prefersDark ? "nord-dark" : "nord-light";
  if (preference === "gruvbox") {
    return prefersDark ? "gruvbox-dark" : "gruvbox-light";
  }
  if (preference === "solarized") {
    return prefersDark ? "solarized-dark" : "solarized-light";
  }
  return preference;
}

function withAlpha(hex: string, alpha: number) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export type Palette = Readonly<{
  background: string;
  groupedBackground: string;
  chatBackground: string;
  card: string;
  popover: string;
  foreground: string;
  mutedForeground: string;
  border: string;
  input: string;
  primary: string;
  primaryForeground: string;
  brand: string;
  brandForeground: string;
  brandSoft: string;
  brandBorder: string;
  secondary: string;
  muted: string;
  accent: string;
  ring: string;
  destructive: string;
  destructiveForeground: string;
  bubbleUser: string;
  bubbleUserText: string;
  bubbleAssistant: string;
  bubbleAssistantText: string;
  success: string;
  separator: string;
}>;

type PaletteInput = Readonly<{
  dark?: boolean;
  background: string;
  groupedBackground?: string;
  chatBackground?: string;
  card: string;
  popover?: string;
  foreground: string;
  mutedForeground: string;
  border: string;
  input?: string;
  primary: string;
  primaryForeground: string;
  brand: string;
  brandForeground: string;
  secondary: string;
  muted: string;
  accent: string;
  ring: string;
  destructive: string;
  destructiveForeground: string;
  bubbleUser?: string;
  bubbleUserText?: string;
  bubbleAssistant?: string;
  bubbleAssistantText?: string;
  success?: string;
  separator?: string;
}>;

function createPalette(input: PaletteInput): Palette {
  const dark = input.dark ?? false;
  return {
    background: input.background,
    groupedBackground: input.groupedBackground ?? input.background,
    chatBackground: input.chatBackground ?? input.background,
    card: input.card,
    popover: input.popover ?? input.card,
    foreground: input.foreground,
    mutedForeground: input.mutedForeground,
    border: input.border,
    input: input.input ?? input.border,
    primary: input.primary,
    primaryForeground: input.primaryForeground,
    brand: input.brand,
    brandForeground: input.brandForeground,
    brandSoft: withAlpha(input.brand, dark ? 0.18 : 0.12),
    brandBorder: withAlpha(input.brand, dark ? 0.36 : 0.28),
    secondary: input.secondary,
    muted: input.muted,
    accent: input.accent,
    ring: input.ring,
    destructive: input.destructive,
    destructiveForeground: input.destructiveForeground,
    bubbleUser: input.bubbleUser ?? input.brand,
    bubbleUserText: input.bubbleUserText ?? input.brandForeground,
    bubbleAssistant: input.bubbleAssistant ?? input.muted,
    bubbleAssistantText: input.bubbleAssistantText ?? input.foreground,
    success: input.success ?? (dark ? "#30d158" : "#34c759"),
    separator: input.separator ?? input.border,
  };
}

export const themePalettes: Record<ResolvedTheme, Palette> = {
  light: createPalette({
    background: "#ffffff",
    groupedBackground: "#f2f2f7",
    card: "#ffffff",
    foreground: "#000000",
    mutedForeground: "#8e8e93",
    border: "#e5e5ea",
    input: "#e5e5ea",
    primary: "#007aff",
    primaryForeground: "#ffffff",
    brand: "#007aff",
    brandForeground: "#ffffff",
    secondary: "#e5e5ea",
    muted: "#e5e5ea",
    accent: "#e5e5ea",
    ring: "#007aff",
    destructive: "#ff3b30",
    destructiveForeground: "#ffffff",
    bubbleAssistant: "#e9e9eb",
    bubbleAssistantText: "#000000",
    success: "#34c759",
    separator: "#c6c6c8",
  }),
  dark: createPalette({
    dark: true,
    background: "#000000",
    groupedBackground: "#000000",
    card: "#1c1c1e",
    foreground: "#ffffff",
    mutedForeground: "#8e8e93",
    border: "#38383a",
    input: "#2c2c2e",
    primary: "#0a84ff",
    primaryForeground: "#ffffff",
    brand: "#0a84ff",
    brandForeground: "#ffffff",
    secondary: "#2c2c2e",
    muted: "#2c2c2e",
    accent: "#2c2c2e",
    ring: "#0a84ff",
    destructive: "#ff453a",
    destructiveForeground: "#ffffff",
    bubbleAssistant: "#262629",
    bubbleAssistantText: "#ffffff",
    success: "#30d158",
    separator: "#38383a",
  }),
  latte: createPalette({
    background: "#eff1f5",
    groupedBackground: "#e6e9ef",
    card: "#e6e9ef",
    popover: "#e6e9ef",
    foreground: "#4c4f69",
    mutedForeground: "#6c6f85",
    border: "#bcc0cc",
    input: "#bcc0cc",
    primary: "#1e66f5",
    primaryForeground: "#eff1f5",
    brand: "#1e66f5",
    brandForeground: "#eff1f5",
    secondary: "#ccd0da",
    muted: "#e6e9ef",
    accent: "#ccd0da",
    ring: "#1e66f5",
    destructive: "#d20f39",
    destructiveForeground: "#eff1f5",
    bubbleAssistant: "#e6e9ef",
    bubbleAssistantText: "#4c4f69",
    success: "#40a02b",
    separator: "#bcc0cc",
  }),
  mocha: createPalette({
    dark: true,
    background: "#171723",
    groupedBackground: "#171723",
    card: "#1e1e2e",
    popover: "#30303f",
    foreground: "#f6f6f6",
    mutedForeground: "#b0b0b8",
    border: "#3a3a48",
    input: "#3a3a48",
    primary: "#89b4fa",
    primaryForeground: "#11111b",
    brand: "#89b4fa",
    brandForeground: "#11111b",
    secondary: "#50505c",
    muted: "#2e2e3d",
    accent: "#30303f",
    ring: "#89b4fa",
    destructive: "#f38ba8",
    destructiveForeground: "#f6f6f6",
    bubbleAssistant: "#2e2e3d",
    bubbleAssistantText: "#f6f6f6",
    success: "#a6e3a1",
    separator: "#3a3a48",
  }),
  "tokyonight-day": createPalette({
    background: "#d5d6db",
    groupedBackground: "#cccdde",
    card: "#e1e2e7",
    popover: "#e1e2e7",
    foreground: "#3760bf",
    mutedForeground: "#6172b0",
    border: "#b4b5be",
    input: "#b4b5be",
    primary: "#0f4db8",
    primaryForeground: "#e1e2e7",
    brand: "#0f4db8",
    brandForeground: "#e1e2e7",
    secondary: "#cccdde",
    muted: "#cccdde",
    accent: "#2a98c9",
    ring: "#0f4db8",
    destructive: "#f52a65",
    destructiveForeground: "#e1e2e7",
    bubbleAssistant: "#cccdde",
    bubbleAssistantText: "#3760bf",
    success: "#587539",
    separator: "#b4b5be",
  }),
  "tokyonight-night": createPalette({
    dark: true,
    background: "#1a1b26",
    groupedBackground: "#16161e",
    card: "#16161e",
    popover: "#16161e",
    foreground: "#c0caf5",
    mutedForeground: "#a9b1d6",
    border: "#414868",
    input: "#414868",
    primary: "#7aa2f7",
    primaryForeground: "#16161e",
    brand: "#7aa2f7",
    brandForeground: "#16161e",
    secondary: "#292e42",
    muted: "#292e42",
    accent: "#bb9af7",
    ring: "#7aa2f7",
    destructive: "#f7768e",
    destructiveForeground: "#16161e",
    bubbleAssistant: "#292e42",
    bubbleAssistantText: "#c0caf5",
    success: "#9ece6a",
    separator: "#414868",
  }),
  "nord-light": createPalette({
    background: "#eceff4",
    groupedBackground: "#eceff4",
    card: "#e5e9f0",
    popover: "#e5e9f0",
    foreground: "#2e3440",
    mutedForeground: "#4c566a",
    border: "#b7c0ce",
    input: "#b7c0ce",
    primary: "#5e81ac",
    primaryForeground: "#eceff4",
    brand: "#5e81ac",
    brandForeground: "#eceff4",
    secondary: "#d8dee9",
    muted: "#e5e9f0",
    accent: "#d8dee9",
    ring: "#5e81ac",
    destructive: "#bf616a",
    destructiveForeground: "#eceff4",
    bubbleAssistant: "#d8dee9",
    bubbleAssistantText: "#2e3440",
    success: "#a3be8c",
    separator: "#b7c0ce",
  }),
  "nord-dark": createPalette({
    dark: true,
    background: "#2e3440",
    groupedBackground: "#2e3440",
    card: "#3b4252",
    popover: "#3b4252",
    foreground: "#d8dee9",
    mutedForeground: "#9aa5b1",
    border: "#4c566a",
    input: "#4c566a",
    primary: "#88c0d0",
    primaryForeground: "#2e3440",
    brand: "#88c0d0",
    brandForeground: "#2e3440",
    secondary: "#4c566a",
    muted: "#3b4252",
    accent: "#81a1c1",
    ring: "#88c0d0",
    destructive: "#bf616a",
    destructiveForeground: "#eceff4",
    bubbleAssistant: "#3b4252",
    bubbleAssistantText: "#d8dee9",
    success: "#a3be8c",
    separator: "#4c566a",
  }),
  "gruvbox-light": createPalette({
    background: "#fbf1c7",
    groupedBackground: "#fbf1c7",
    card: "#f2e5bc",
    popover: "#f2e5bc",
    foreground: "#3c3836",
    mutedForeground: "#7c6f64",
    border: "#d5c4a1",
    input: "#d5c4a1",
    primary: "#076678",
    primaryForeground: "#fbf1c7",
    brand: "#076678",
    brandForeground: "#fbf1c7",
    secondary: "#ebdbb2",
    muted: "#f2e5bc",
    accent: "#ebdbb2",
    ring: "#076678",
    destructive: "#9d0006",
    destructiveForeground: "#fbf1c7",
    bubbleAssistant: "#ebdbb2",
    bubbleAssistantText: "#3c3836",
    success: "#79740e",
    separator: "#d5c4a1",
  }),
  "gruvbox-dark": createPalette({
    dark: true,
    background: "#282828",
    groupedBackground: "#282828",
    card: "#3c3836",
    popover: "#3c3836",
    foreground: "#ebdbb2",
    mutedForeground: "#a89984",
    border: "#665c54",
    input: "#665c54",
    primary: "#8ec07c",
    primaryForeground: "#282828",
    brand: "#8ec07c",
    brandForeground: "#282828",
    secondary: "#504945",
    muted: "#3c3836",
    accent: "#504945",
    ring: "#8ec07c",
    destructive: "#fb4934",
    destructiveForeground: "#282828",
    bubbleAssistant: "#3c3836",
    bubbleAssistantText: "#ebdbb2",
    success: "#b8bb26",
    separator: "#665c54",
  }),
  "solarized-light": createPalette({
    background: "#fdf6e3",
    groupedBackground: "#fdf6e3",
    card: "#eee8d5",
    popover: "#eee8d5",
    foreground: "#657b83",
    mutedForeground: "#586e75",
    border: "#d8cfb4",
    input: "#d8cfb4",
    primary: "#268bd2",
    primaryForeground: "#002b36",
    brand: "#2aa198",
    brandForeground: "#002b36",
    secondary: "#e6dec4",
    muted: "#eee8d5",
    accent: "#e6dec4",
    ring: "#268bd2",
    destructive: "#dc322f",
    destructiveForeground: "#fdf6e3",
    bubbleAssistant: "#e6dec4",
    bubbleAssistantText: "#657b83",
    success: "#859900",
    separator: "#d8cfb4",
  }),
  "solarized-dark": createPalette({
    dark: true,
    background: "#002b36",
    groupedBackground: "#002b36",
    card: "#073642",
    popover: "#073642",
    foreground: "#839496",
    mutedForeground: "#74868f",
    border: "#1d5b6c",
    input: "#1d5b6c",
    primary: "#268bd2",
    primaryForeground: "#002b36",
    brand: "#2aa198",
    brandForeground: "#002b36",
    secondary: "#0d4455",
    muted: "#0a3a49",
    accent: "#0d4455",
    ring: "#268bd2",
    destructive: "#dc322f",
    destructiveForeground: "#eee8d5",
    bubbleAssistant: "#0a3a49",
    bubbleAssistantText: "#93a1a1",
    success: "#859900",
    separator: "#1d5b6c",
  }),
};

export function getThemePalette(resolved: ResolvedTheme): Palette {
  return themePalettes[resolved];
}

export function supportsLiquidGlass() {
  if (Platform.OS !== "ios") return false;
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

// On iOS 26+, leave the header background unset so Expo Router uses the
// system Liquid Glass header. Older iOS and Android keep the opaque header.
export function nativeHeaderStyle(palette: Palette) {
  return supportsLiquidGlass()
    ? undefined
    : { backgroundColor: palette.background };
}

export function nativeStackScreenOptions(
  palette: Palette,
  nativeScheme: "light" | "dark" = "light",
) {
  return {
    headerShown: true,
    headerBackButtonDisplayMode: "minimal" as const,
    headerShadowVisible: false,
    headerTintColor: palette.brand,
    headerUserInterfaceStyle: nativeScheme,
    headerTitleStyle: {
      color: palette.foreground,
      fontSize: 17,
      fontWeight: "600" as const,
    },
    headerStyle: nativeHeaderStyle(palette),
    contentStyle: { backgroundColor: palette.background },
  };
}
