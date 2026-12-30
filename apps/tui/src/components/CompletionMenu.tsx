import { TextAttributes } from "@opentui/core";
import type { CompletionItem } from "../completions";
import { THEME } from "../theme";

const DIM = TextAttributes.DIM;

export function CompletionMenu({
  items,
  selected,
}: {
  items: CompletionItem[];
  selected: number;
}) {
  if (!items.length) return null;
  const VISIBLE = 8;
  const start = Math.max(
    0,
    Math.min(selected - Math.floor(VISIBLE / 2), items.length - VISIBLE),
  );
  const window = items.slice(start, start + VISIBLE);
  return (
    <box
      flexDirection="column"
      marginBottom={1}
      flexShrink={0}
      backgroundColor={THEME.panel}
      paddingX={1}
      alignSelf="center"
      width="80%"
    >
      {start > 0 && (
        <text fg={THEME.muted} attributes={DIM}>{`  … ${start} more`}</text>
      )}
      {window.map((item, offset) => {
        const index = start + offset;
        const active = index === selected;
        return (
          <box key={item.label} flexDirection="row" flexShrink={0}>
            <text
              fg={active ? THEME.primary : THEME.text}
              attributes={active ? undefined : DIM}
              wrapMode="none"
            >
              {active ? "▸ " : "  "}
              {item.label}
              {item.hint ? `  ${item.hint}` : ""}
            </text>
          </box>
        );
      })}
      {start + VISIBLE < items.length && (
        <text fg={THEME.muted} attributes={DIM}>{`  … ${items.length - start - VISIBLE} more`}</text>
      )}
    </box>
  );
}
