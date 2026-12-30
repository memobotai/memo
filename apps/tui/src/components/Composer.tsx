import { TextAttributes } from "@opentui/core";
import { THEME } from "../theme";

const DIM = TextAttributes.DIM;

export function Composer({
  input,
  onChange,
  onSubmit,
  focused,
  busy,
  blocked,
  width,
  meta,
  status,
}: {
  input: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  focused: boolean;
  busy: boolean;
  blocked: boolean;
  width: number;
  meta: string;
  status?: string;
}) {
  const innerWidth = Math.max(10, width - 1);
  return (
    <box
      flexDirection="column"
      width={width}
      alignSelf="center"
      flexShrink={0}
    >
      <box
        flexDirection="column"
        border={["left"]}
        borderStyle="heavy"
        borderColor={THEME.border}
        flexShrink={0}
      >
        <box flexDirection="column" paddingX={2}>
          <text> </text>
          <input
            value={input}
            onInput={onChange}
            onSubmit={onSubmit}
            placeholder={
              busy
                ? "Working…"
                : blocked
                  ? "finish or escape above"
                  : "Ask anything…"
            }
            focused={focused}
            cursorStyle={{ style: "line", blinking: false }}
            flexGrow={1}
            backgroundColor="transparent"
            focusedBackgroundColor="transparent"
            textColor={THEME.text}
            focusedTextColor={THEME.text}
            placeholderColor={THEME.muted}
            cursorColor={THEME.primary}
          />
          <text> </text>
          <box flexDirection="row" flexShrink={0}>
            <text fg={THEME.muted} attributes={DIM} wrapMode="none">
              {meta}
            </text>
            <box flexGrow={1} />
            {status && (
              <text fg={THEME.muted} attributes={DIM} wrapMode="none">
                {status}
              </text>
            )}
          </box>
        </box>
      </box>
      <box flexDirection="row" flexShrink={0}>
        <text fg={THEME.border} wrapMode="none">
          {"╹"}
        </text>
        <text fg={THEME.border} wrapMode="none">
          {"▀".repeat(innerWidth)}
        </text>
      </box>
    </box>
  );
}
