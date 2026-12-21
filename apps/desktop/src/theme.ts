export type ThemePreference =
  | "system"
  | "catppuccin"
  | "tokyonight"
  | "nord"
  | "gruvbox"
  | "solarized"
  | "light"
  | "dark"
  | "latte"
  | "mocha"
  | "tokyonight-day"
  | "tokyonight-night"
  | "nord-dark"
  | "nord-light"
  | "gruvbox-dark"
  | "gruvbox-light"
  | "solarized-dark"
  | "solarized-light";

export type ResolvedTheme = Exclude<
  ThemePreference,
  "system" | "catppuccin" | "tokyonight" | "nord" | "gruvbox" | "solarized"
>;

export const THEME_STORAGE_KEY = "memo.theme";

const THEME_CLASSES = [
  "theme-latte",
  "theme-mocha",
  "theme-tokyonight-day",
  "theme-tokyonight-night",
  "theme-nord-dark",
  "theme-nord-light",
  "theme-gruvbox-dark",
  "theme-gruvbox-light",
  "theme-solarized-dark",
  "theme-solarized-light",
];
const DARK_THEMES: readonly ResolvedTheme[] = [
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
  if (preference === "catppuccin") return prefersDark ? "mocha" : "latte";
  if (preference === "tokyonight") return prefersDark ? "tokyonight-night" : "tokyonight-day";
  if (preference === "nord") return prefersDark ? "nord-dark" : "nord-light";
  if (preference === "gruvbox") return prefersDark ? "gruvbox-dark" : "gruvbox-light";
  if (preference === "solarized") return prefersDark ? "solarized-dark" : "solarized-light";
  if (preference !== "system") return preference;
  return prefersDark ? "mocha" : "latte";
}

export function getThemePreference(): ThemePreference {
  const stored = localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "catppuccin" ||
    stored === "tokyonight" ||
    stored === "light" ||
    stored === "dark" ||
    stored === "latte" ||
    stored === "mocha" ||
    stored === "tokyonight-day" ||
    stored === "tokyonight-night" ||
    stored === "nord" ||
    stored === "gruvbox" ||
    stored === "solarized" ||
    stored === "nord-dark" ||
    stored === "nord-light" ||
    stored === "gruvbox-dark" ||
    stored === "gruvbox-light" ||
    stored === "solarized-dark" ||
    stored === "solarized-light"
    ? stored
    : "system";
}

export function applyTheme(preference: ThemePreference): void {
  const resolved = resolveTheme(
    preference,
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const dark = DARK_THEMES.includes(resolved);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  for (const themeClass of THEME_CLASSES) {
    root.classList.toggle(themeClass, themeClass === `theme-${resolved}`);
  }
  root.style.colorScheme = dark ? "dark" : "light";
}

export function setThemePreference(preference: ThemePreference): void {
  localStorage.setItem(THEME_STORAGE_KEY, preference);
  applyTheme(preference);
  window.dispatchEvent(
    new CustomEvent("memo:theme-change", { detail: preference }),
  );
}

export function initializeTheme(): () => void {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const update = () => applyTheme(getThemePreference());
  update();
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
