import "./suppressWarnings";
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";
import App from "./App";
import { SLASH_COMMANDS } from "./completions";
import { applyTheme, setTerminalPalette, THEME } from "./theme";
import { loadSettings } from "./settings";

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  const width = Math.max(
    ...SLASH_COMMANDS.map((command) => command.name.length + (command.args?.length ?? 0)),
  );
  console.log("memo — terminal client for the memo gateway\n");
  console.log("usage: memo [--help] [--gateway | --tui]");
  console.log("\ncommands:");
  for (const command of SLASH_COMMANDS) {
    const name = command.args ? `${command.name} ${command.args}` : command.name;
    console.log(`  ${name.padEnd(width + 2)}${command.description}`);
  }
  console.log(
    "\nkeys: ctrl+x l opens the bot sidebar · shift+tab cycles bots · " +
      "ctrl+p commands · type / for commands or @ for files · enter sends",
  );
  process.exit(0);
}

applyTheme(loadSettings().theme);
const renderer = await createCliRenderer({
  backgroundColor: THEME.background,
});
// Keep the terminal cursor steady instead of blinking.
renderer.setCursorStyle({ style: "line", blinking: false });
try {
  const palette = await renderer.getPalette({ timeout: 400 });
  setTerminalPalette(palette);
} catch {
  setTerminalPalette(null);
}
const root = createRoot(renderer);
root.render(<App />);
