import React from "react";
import { useKeyboard } from "@opentui/react";
import { TextAttributes } from "@opentui/core";
import { THEME } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;

export type PaletteCommand = {
  id: string;
  label: string;
  hint?: string;
  section?: string;
  run: () => void;
};

export function CommandPalette({
  commands,
  width,
  onClose,
}: {
  commands: PaletteCommand[];
  width: number;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const [cursor, setCursor] = React.useState(0);

  const visible = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return commands;
    return commands.filter((command) =>
      `${command.label} ${command.hint ?? ""} ${command.section ?? ""}`
        .toLocaleLowerCase()
        .includes(needle),
    );
  }, [commands, query]);

  React.useEffect(() => {
    setCursor((current) => Math.max(0, Math.min(visible.length - 1, current)));
  }, [visible.length]);

  useKeyboard((key) => {
    if (key.name === "escape") {
      key.preventDefault();
      onClose();
      return;
    }
    if (key.name === "up") {
      key.preventDefault();
      setCursor((current) => Math.max(0, current - 1));
      return;
    }
    if (key.name === "down") {
      key.preventDefault();
      setCursor((current) =>
        Math.min(Math.max(0, visible.length - 1), current + 1),
      );
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      const item = visible[cursor];
      if (!item) return;
      item.run();
      onClose();
    }
  });

  return (
    <box
      flexDirection="column"
      width={width}
      alignSelf="center"
      marginTop={2}
      backgroundColor={THEME.panel}
      paddingX={2}
      paddingY={1}
      flexShrink={0}
    >
      <box flexDirection="row" flexShrink={0}>
        <input
          value={query}
          onInput={(value) => {
            setQuery(value);
            setCursor(0);
          }}
          placeholder="Search commands"
          focused={true}
          cursorStyle={{ style: "line", blinking: false }}
          flexGrow={1}
          backgroundColor="transparent"
          focusedBackgroundColor="transparent"
          textColor={THEME.text}
          focusedTextColor={THEME.text}
          placeholderColor={THEME.muted}
          cursorColor={THEME.primary}
          marginBottom={1}
        />
        <text fg={THEME.muted} wrapMode="none">
          esc
        </text>
      </box>
      {visible.length === 0 && (
        <text fg={THEME.muted} attributes={DIM}>
          No matching commands
        </text>
      )}
      {visible.map((command, index) => {
        const selected = index === cursor;
        return (
          <box key={command.id} flexDirection="column" flexShrink={0}>
            {command.section && (index === 0 || visible[index - 1]?.section !== command.section) && (
              <text fg={THEME.muted} attributes={DIM} marginTop={index === 0 ? 0 : 1}>
                {command.section}
              </text>
            )}
            <box
              flexDirection="row"
              backgroundColor={selected ? THEME.element : undefined}
            >
              <text
                fg={selected ? THEME.primary : THEME.text}
                attributes={selected ? BOLD : undefined}
              >
                {`  ${command.label}`}
              </text>
              <box flexGrow={1} />
              {command.hint && (
                <text fg={THEME.muted} wrapMode="none">
                  {`${command.hint}  `}
                </text>
              )}
            </box>
          </box>
        );
      })}
    </box>
  );
}
