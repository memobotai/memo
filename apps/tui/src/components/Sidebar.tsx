import { TextAttributes } from "@opentui/core";
import {
  BOT_FACES,
  BOT_FACE_SPINNER,
  type SidebarEntry,
} from "../types";
import { THEME } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;

export function Sidebar({
  entries,
  activeBotName,
  search,
  cursor,
  listFocused,
  busy,
  spinnerFrame,
  width,
}: {
  entries: SidebarEntry[];
  activeBotName: string | null;
  search: string;
  cursor: number;
  listFocused: boolean;
  busy: boolean;
  spinnerFrame: number;
  width: number;
}) {
  const activeFace = busy
    ? BOT_FACE_SPINNER[spinnerFrame % BOT_FACE_SPINNER.length]
    : BOT_FACES.idle;
  const isActiveEntry = (entry: SidebarEntry) =>
    activeBotName !== null &&
    entry.bot.name.trim().toLocaleLowerCase() ===
      activeBotName.toLocaleLowerCase();
  return (
    <box
      flexDirection="column"
      width={width}
      paddingX={1}
      backgroundColor={THEME.panel}
      overflow="hidden"
      flexGrow={1}
    >
      <box flexDirection="row" marginTop={1} flexShrink={0}>
        <text fg={THEME.primary} attributes={BOLD}>
          Bots
        </text>
        <box flexGrow={1} />
        <text fg={THEME.muted} wrapMode="none">
          esc
        </text>
      </box>
      <box flexDirection="row" marginY={1} flexShrink={0}>
        <text fg={THEME.muted} attributes={DIM}>
          {"⌕ "}
        </text>
        <text fg={THEME.text} wrapMode="none">
          {search}
        </text>
        {listFocused && <text fg={THEME.primary}>▌</text>}
      </box>
      <text fg={THEME.muted} attributes={DIM} marginBottom={1} flexShrink={0}>
        {listFocused ? "↑↓ select · enter switch" : "ctrl+x l to select"}
      </text>
      <box flexDirection="column" flexShrink={0}>
        {entries.map((entry, index) => {
          const active = isActiveEntry(entry);
          const face = active ? activeFace : BOT_FACES.idle;
          const highlighted = listFocused && index === cursor;
          return (
            <box
              key={entry.key}
              flexDirection="column"
              backgroundColor={highlighted ? THEME.element : undefined}
              marginBottom={1}
            >
              <box flexDirection="row">
                <text
                  fg={active ? THEME.primary : highlighted ? THEME.text : THEME.text}
                  attributes={active ? BOLD : entry.dim ? DIM : undefined}
                  wrapMode="none"
                >
                  {`${highlighted ? "▸ " : "  "}${face} ${entry.name}`}
                </text>
              </box>
              <text
                fg={active ? THEME.muted : THEME.dim}
                attributes={DIM}
                wrapMode="none"
              >
                {`    ${entry.subtitle}`}
              </text>
            </box>
          );
        })}
        {entries.length === 0 && (
          <text fg={THEME.muted} attributes={DIM}>
            no agents yet — /setup
          </text>
        )}
      </box>
    </box>
  );
}
