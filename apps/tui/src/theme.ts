export type ThemeColors = {
  background: string;
  panel: string;
  element: string;
  border: string;
  borderActive: string;
  text: string;
  muted: string;
  dim: string;
  primary: string;
  secondary: string;
  accent: string;
  success: string;
  warning: string;
  error: string;
  info: string;
};

export type ThemeName =
  | "terminal"
  | "opencode"
  | "tokyo-night"
  | "catppuccin"
  | "nord"
  | "gruvbox"
  | "solarized-light";

export const THEME_OPTIONS: ReadonlyArray<{
  id: ThemeName;
  label: string;
}> = [
  { id: "terminal", label: "Terminal" },
  { id: "opencode", label: "OpenCode" },
  { id: "tokyo-night", label: "Tokyo Night" },
  { id: "catppuccin", label: "Catppuccin" },
  { id: "nord", label: "Nord" },
  { id: "gruvbox", label: "Gruvbox" },
  { id: "solarized-light", label: "Solarized Light" },
];

const NAMED_THEMES: Record<Exclude<ThemeName, "terminal">, ThemeColors> = {
  opencode: {
    background: "#0a0a0a",
    panel: "#141414",
    element: "#1e1e1e",
    border: "#484848",
    borderActive: "#fab283",
    text: "#eeeeee",
    muted: "#808080",
    dim: "#5c5c5c",
    primary: "#fab283",
    secondary: "#5c9cf5",
    accent: "#9d7cd8",
    success: "#7fd962",
    warning: "#f5a742",
    error: "#e06c75",
    info: "#56b6c2",
  },
  "tokyo-night": {
    background: "#1a1b26",
    panel: "#16161e",
    element: "#292e42",
    border: "#3b4261",
    borderActive: "#7aa2f7",
    text: "#c0caf5",
    muted: "#787c99",
    dim: "#565f89",
    primary: "#7aa2f7",
    secondary: "#7dcfff",
    accent: "#bb9af7",
    success: "#9ece6a",
    warning: "#e0af68",
    error: "#f7768e",
    info: "#7dcfff",
  },
  catppuccin: {
    background: "#1e1e2e",
    panel: "#181825",
    element: "#313244",
    border: "#45475a",
    borderActive: "#cba6f7",
    text: "#cdd6f4",
    muted: "#a6adc8",
    dim: "#6c7086",
    primary: "#cba6f7",
    secondary: "#89b4fa",
    accent: "#f5c2e7",
    success: "#a6e3a1",
    warning: "#f9e2af",
    error: "#f38ba8",
    info: "#89dceb",
  },
  nord: {
    background: "#2e3440",
    panel: "#272c36",
    element: "#3b4252",
    border: "#4c566a",
    borderActive: "#88c0d0",
    text: "#eceff4",
    muted: "#a3abb8",
    dim: "#616e88",
    primary: "#88c0d0",
    secondary: "#81a1c1",
    accent: "#b48ead",
    success: "#a3be8c",
    warning: "#ebcb8b",
    error: "#bf616a",
    info: "#8fbcbb",
  },
  gruvbox: {
    background: "#282828",
    panel: "#1d2021",
    element: "#3c3836",
    border: "#504945",
    borderActive: "#fabd2f",
    text: "#ebdbb2",
    muted: "#a89984",
    dim: "#7c6f64",
    primary: "#fabd2f",
    secondary: "#83a598",
    accent: "#d3869b",
    success: "#b8bb26",
    warning: "#fe8019",
    error: "#fb4934",
    info: "#8ec07c",
  },
  "solarized-light": {
    background: "#fdf6e3",
    panel: "#eee8d5",
    element: "#e6dfc8",
    border: "#93a1a1",
    borderActive: "#268bd2",
    text: "#073642",
    muted: "#586e75",
    dim: "#93a1a1",
    primary: "#268bd2",
    secondary: "#2aa198",
    accent: "#6c71c4",
    success: "#859900",
    warning: "#b58900",
    error: "#dc322f",
    info: "#2aa198",
  },
};

const FALLBACK_ANSI = [
  "#000000",
  "#cd3131",
  "#0dbc79",
  "#e5e510",
  "#2472c8",
  "#bc3fbc",
  "#11a8cd",
  "#e5e5e5",
  "#666666",
  "#f14c4c",
  "#23d18b",
  "#f5f543",
  "#3b8eea",
  "#d670d6",
  "#29b8db",
  "#ffffff",
];

export type TerminalPalette = {
  palette?: ReadonlyArray<string | null>;
  defaultForeground?: string | null;
  defaultBackground?: string | null;
};

let terminalPalette: TerminalPalette | null = null;

export function setTerminalPalette(palette: TerminalPalette | null): void {
  terminalPalette = palette;
  if (currentTheme === "terminal") applyTheme("terminal");
}

function terminalColors(): ThemeColors {
  const palette = terminalPalette?.palette ?? [];
  const ansi = (index: number) =>
    palette[index] ?? FALLBACK_ANSI[index] ?? FALLBACK_ANSI[7]!;
  return {
    background: "transparent",
    panel: "transparent",
    element: ansi(8),
    border: ansi(8),
    borderActive: ansi(4),
    text: terminalPalette?.defaultForeground ?? "#eeeeee",
    muted: ansi(8),
    dim: ansi(8),
    primary: ansi(4),
    secondary: ansi(6),
    accent: ansi(5),
    success: ansi(2),
    warning: ansi(3),
    error: ansi(1),
    info: ansi(6),
  };
}

export const THEME: ThemeColors = { ...NAMED_THEMES.opencode };

let currentTheme: ThemeName = "terminal";

export function isThemeName(value: unknown): value is ThemeName {
  return THEME_OPTIONS.some((option) => option.id === value);
}

export function applyTheme(name: ThemeName): void {
  currentTheme = name;
  const colors =
    name === "terminal" ? terminalColors() : NAMED_THEMES[name];
  Object.assign(THEME, colors);
}

export function themeLabel(name: ThemeName): string {
  return THEME_OPTIONS.find((option) => option.id === name)?.label ?? name;
}

applyTheme("terminal");
