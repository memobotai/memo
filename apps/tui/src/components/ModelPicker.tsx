import React from "react";
import { useKeyboard } from "@opentui/react";
import { TextAttributes } from "@opentui/core";
import { THEME } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;
const VISIBLE = 10;

export function ModelPicker({
  models,
  selected,
  width,
  onPick,
  onClose,
}: {
  models: readonly string[];
  selected: string;
  width: number;
  onPick: (model: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = React.useState("");
  const [cursor, setCursor] = React.useState(0);

  const filtered = React.useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) {
      const selectedIndex = models.indexOf(selected);
      if (selectedIndex <= 0) return [...models];
      return [
        models[selectedIndex],
        ...models.slice(0, selectedIndex),
        ...models.slice(selectedIndex + 1),
      ];
    }
    return models.filter((model) =>
      model.toLocaleLowerCase().includes(needle),
    );
  }, [models, query, selected]);

  React.useEffect(() => {
    setCursor((current) => Math.max(0, Math.min(filtered.length - 1, current)));
  }, [filtered.length]);

  const pick = (model: string | undefined) => {
    if (model) onPick(model);
  };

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
        Math.min(Math.max(0, filtered.length - 1), current + 1),
      );
      return;
    }
    if (key.name === "return" || key.name === "kpenter") {
      key.preventDefault();
      pick(filtered[cursor]);
    }
  });

  const start = Math.max(
    0,
    Math.min(cursor - Math.floor(VISIBLE / 2), filtered.length - VISIBLE),
  );
  const window = filtered.slice(start, start + VISIBLE);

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
      <text fg={THEME.primary} attributes={BOLD}>
        Select model
      </text>
      <box flexDirection="row" flexShrink={0}>
        <input
          value={query}
          onInput={(value) => {
            setQuery(value);
            setCursor(0);
          }}
          placeholder="Search models"
          focused={true}
          cursorStyle={{ style: "line", blinking: false }}
          flexGrow={1}
          backgroundColor="transparent"
          focusedBackgroundColor="transparent"
          textColor={THEME.text}
          focusedTextColor={THEME.text}
          placeholderColor={THEME.muted}
          cursorColor={THEME.primary}
        />
        <text fg={THEME.muted} wrapMode="none">
          esc
        </text>
      </box>
      <box flexDirection="column" marginTop={1}>
        {start > 0 && (
          <text fg={THEME.muted} attributes={DIM}>{`  … ${start} more`}</text>
        )}
        {window.length === 0 && (
          <text fg={THEME.muted} attributes={DIM}>
            No matching models
          </text>
        )}
        {window.map((model, offset) => {
          const index = start + offset;
          const highlighted = index === cursor;
          const active = model === selected;
          return (
            <box
              key={model}
              flexDirection="row"
              backgroundColor={highlighted ? THEME.element : undefined}
            >
              <text
                fg={highlighted ? THEME.primary : THEME.text}
                attributes={active ? BOLD : undefined}
                wrapMode="none"
              >
                {`${highlighted ? "▸ " : "  "}${active ? "●" : "○"} ${model}`}
              </text>
            </box>
          );
        })}
        {start + VISIBLE < filtered.length && (
          <text fg={THEME.muted} attributes={DIM}>
            {`  … ${filtered.length - start - VISIBLE} more`}
          </text>
        )}
      </box>
      <text fg={THEME.muted} attributes={DIM} marginTop={1}>
        ↑↓ select · enter apply · esc cancel
      </text>
    </box>
  );
}
