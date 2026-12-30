import React from "react";
import { useKeyboard } from "@opentui/react";
import { TextAttributes } from "@opentui/core";
import { SETTINGS_FIELDS, type TuiSettings } from "../settings";
import { THEME, THEME_OPTIONS, themeLabel } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;

export function SettingsPanel({
  settings,
  onChange,
  onClose,
}: {
  settings: TuiSettings;
  onChange: (settings: TuiSettings) => void;
  onClose: () => void;
}) {
  const [cursor, setCursor] = React.useState(0);
  const [editing, setEditing] = React.useState<number | null>(null);
  const [draft, setDraft] = React.useState("");

  const rows: Array<{ key: Exclude<keyof TuiSettings, "theme"> | "theme"; label: string }> = [
    { key: "theme", label: "theme" },
    ...SETTINGS_FIELDS,
  ];

  const saveField = (index: number, value: string) => {
    const row = rows[index];
    const field = SETTINGS_FIELDS.find((item) => item.key === row?.key);
    if (!field) return;
    onChange({ ...settings, [field.key]: value.trim() });
    setEditing(null);
  };

  const cycleTheme = (step: number) => {
    const current = THEME_OPTIONS.findIndex(
      (option) => option.id === settings.theme,
    );
    const next =
      THEME_OPTIONS[
        (current + step + THEME_OPTIONS.length) % THEME_OPTIONS.length
      ];
    if (next) onChange({ ...settings, theme: next.id });
  };

  useKeyboard((key) => {
    if (editing !== null) {
      if (key.name === "escape") {
        key.preventDefault();
        setEditing(null);
      }
      return;
    }
    if (key.name === "up") {
      key.preventDefault();
      setCursor((current) => Math.max(0, current - 1));
    } else if (key.name === "down") {
      key.preventDefault();
      setCursor((current) => Math.min(rows.length - 1, current + 1));
    } else if (key.name === "left" || key.name === "right") {
      if (rows[cursor]?.key === "theme") {
        key.preventDefault();
        cycleTheme(key.name === "left" ? -1 : 1);
      }
    } else if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      const row = rows[cursor];
      if (!row) return;
      if (row.key === "theme") {
        cycleTheme(1);
        return;
      }
      setDraft(settings[row.key as Exclude<keyof TuiSettings, "theme">]);
      setEditing(cursor);
    } else if (key.name === "escape") {
      key.preventDefault();
      onClose();
    }
  });

  return (
    <box
      flexDirection="column"
      borderStyle="rounded"
      border={true}
      borderColor={THEME.border}
      backgroundColor={THEME.panel}
      paddingX={2}
      paddingY={1}
      width={72}
      alignSelf="center"
      marginTop={1}
      flexShrink={0}
    >
      <text attributes={BOLD} fg={THEME.primary}>
        Settings
      </text>
      {rows.map((row, index) => {
        const active = index === cursor && editing === null;
        if (row.key === "theme") {
          return (
            <box
              key={row.key}
              flexDirection="row"
              marginTop={1}
              backgroundColor={active ? THEME.element : undefined}
            >
              <text fg={active ? THEME.primary : THEME.muted}>
                {`${active ? "▸ " : "  "}${row.label}: `}
              </text>
              <text fg={THEME.text} wrapMode="none">
                {themeLabel(settings.theme)}
              </text>
              <text fg={THEME.dim} wrapMode="none">
                {`  (${settings.theme})`}
              </text>
            </box>
          );
        }
        const field = SETTINGS_FIELDS.find((item) => item.key === row.key);
        if (!field) return null;
        const value = settings[field.key];
        if (editing === index) {
          return (
            <box key={field.key} flexDirection="row" marginTop={1}>
              <text fg={THEME.primary}>{`${field.label}: `}</text>
              <input
                value={draft}
                onInput={setDraft}
                onSubmit={(next) => saveField(index, next)}
                focused={true}
                cursorStyle={{ style: "line", blinking: false }}
                flexGrow={1}
                backgroundColor="transparent"
                focusedBackgroundColor="transparent"
                textColor={THEME.text}
                focusedTextColor={THEME.text}
                cursorColor={THEME.primary}
              />
            </box>
          );
        }
        return (
          <box
            key={field.key}
            flexDirection="row"
            backgroundColor={active ? THEME.element : undefined}
          >
            <text fg={active ? THEME.primary : THEME.muted}>
              {`${active ? "▸ " : "  "}${field.label}: `}
            </text>
            <text fg={value ? THEME.text : THEME.dim} wrapMode="none">
              {value || "—"}
            </text>
          </box>
        );
      })}
      <text fg={THEME.muted} attributes={DIM} marginTop={1}>
        enter edit · ←→ theme · esc close
      </text>
    </box>
  );
}
