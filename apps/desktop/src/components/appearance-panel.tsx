import { useEffect, useState } from "react";
import {
  CheckIcon,
  CoffeeIcon,
  LaptopIcon,
  MoonIcon,
  PaletteIcon,
  SnowflakeIcon,
  SunIcon,
  SunriseIcon,
} from "lucide-react";
import {
  getThemePreference,
  setThemePreference,
  type ThemePreference,
} from "@/theme";

const choices = [
  { id: "system" as const, label: "System", description: "Match your computer — Catppuccin", icon: LaptopIcon },
  { id: "light" as const, label: "Light", description: "Use the light theme", icon: SunIcon },
  { id: "dark" as const, label: "Dark", description: "Use the dark theme", icon: MoonIcon },
  { id: "catppuccin" as const, label: "Catppuccin", description: "Mocha in dark mode · Latte in light mode", icon: PaletteIcon },
  { id: "tokyonight" as const, label: "TokyoNight", description: "Night in dark mode · Day in light mode", icon: MoonIcon },
  { id: "nord" as const, label: "Nord", description: "Nord in dark mode · Nord Light in light mode", icon: SnowflakeIcon },
  { id: "gruvbox" as const, label: "Gruvbox", description: "Gruvbox Dark in dark mode · Gruvbox Light in light mode", icon: CoffeeIcon },
  { id: "solarized" as const, label: "Solarized", description: "Solarized Dark in dark mode · Solarized Light in light mode", icon: SunriseIcon },
];

export function AppearancePanel() {
  const [theme, setTheme] = useState<ThemePreference>(() => getThemePreference());
  const [titlebarMode, setTitlebarMode] = useState<"custom" | "native">("custom");

  useEffect(() => {
    let active = true;
    void window.desktopApi.windowControls.getTitlebarMode().then((mode) => {
      if (active) setTitlebarMode(mode);
    });
    return () => { active = false; };
  }, []);

  const choose = (value: ThemePreference) => {
    setTheme(value);
    setThemePreference(value);
  };

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Color theme</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose how Memo looks. Your choice is saved on this computer.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Color theme">
          {choices.map((choice) => {
            const Icon = choice.icon;
            const selected = theme === choice.id;
            return (
              <button key={choice.id} type="button" role="radio" aria-checked={selected}
                onClick={() => choose(choice.id)}
                className={`relative flex min-h-28 flex-col items-start gap-3 rounded-lg border p-4 text-left transition-colors ${selected ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/60"}`}>
                <Icon className="size-5" />
                <span>
                  <span className="block text-sm font-medium">{choice.label}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{choice.description}</span>
                </span>
                {selected && <CheckIcon className="absolute right-3 top-3 size-4 text-primary" />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold">Window titlebar</h3>
          <p className="mt-1 text-sm text-muted-foreground">Choose a custom Memo titlebar or the native system titlebar. Memo restarts to apply the change.</p>
        </div>
        <div className="flex flex-wrap gap-3" role="radiogroup" aria-label="Window titlebar">
          {(["custom", "native"] as const).map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={titlebarMode === mode}
              onClick={() => {
                setTitlebarMode(mode);
                void window.desktopApi.windowControls.setTitlebarMode(mode);
              }}
              className={`rounded-lg border px-4 py-2 text-sm capitalize ${titlebarMode === mode ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/60"}`}>
              {mode} titlebar
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
