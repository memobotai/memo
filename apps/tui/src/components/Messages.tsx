import { TextAttributes } from "@opentui/core";
import type { ChatMessage, ToolStatus } from "../types";
import { THEME } from "../theme";

const DIM = TextAttributes.DIM;

const TOOL_GLYPHS: Record<ToolStatus, { glyph: string; color: string }> = {
  running: { glyph: "◌", color: THEME.info },
  completed: { glyph: "✓", color: THEME.success },
  failed: { glyph: "✗", color: THEME.error },
  "needs-permission": { glyph: "?", color: THEME.warning },
  approved: { glyph: "✓", color: THEME.success },
  denied: { glyph: "✕", color: THEME.error },
};

export function ToolCall({ message }: { message: ChatMessage }) {
  if (message.kind !== "tool") return null;
  const { glyph, color } = TOOL_GLYPHS[message.status];
  return (
    <box flexDirection="column" marginLeft={4} flexShrink={0}>
      <box flexDirection="row">
        <text fg={color}>{`${glyph} `}</text>
        <text fg={THEME.text} attributes={message.status === "running" ? DIM : undefined}>
          {`${message.name} · ${message.status}`}
        </text>
      </box>
      {message.detail && (
        <text fg={THEME.muted} wrapMode="word">{`  ${message.detail}`}</text>
      )}
      {message.error && (
        <text fg={THEME.error} wrapMode="word">{`  ${message.error}`}</text>
      )}
    </box>
  );
}

function MessageBody({ message }: { message: ChatMessage }) {
  if (message.kind === "tool") return <ToolCall message={message} />;
  if (message.kind === "user") {
    return (
      <box
        flexDirection="column"
        border={["left"]}
        borderStyle="heavy"
        borderColor={THEME.border}
        paddingY={1}
        paddingX={2}
        marginY={1}
        marginLeft={1}
        flexShrink={0}
      >
        <text wrapMode="word">{message.text}</text>
      </box>
    );
  }
  if (message.kind === "error") {
    return (
      <box marginLeft={4} marginBottom={1} flexShrink={0}>
        <text fg={THEME.error} wrapMode="word">{`✗ ${message.text}`}</text>
      </box>
    );
  }
  if (message.kind === "info") {
    return (
      <box marginLeft={4} marginBottom={1} flexShrink={0}>
        <text fg={THEME.muted} attributes={DIM} wrapMode="word">
          {message.text}
        </text>
      </box>
    );
  }
  return (
    <box flexDirection="column" marginLeft={4} marginBottom={1} flexShrink={0}>
      <text wrapMode="word">{message.text}</text>
      {message.meta && (
        <text fg={THEME.muted} attributes={DIM} marginTop={1} wrapMode="none">
          {message.meta}
        </text>
      )}
    </box>
  );
}

export function messageHeight(message: ChatMessage, width: number): number {
  const textWidth = Math.max(8, width - 8);
  const lines = (text: string) =>
    text
      .split("\n")
      .reduce(
        (count, line) =>
          count + Math.max(1, Math.ceil(line.length / textWidth)),
        0,
      );
  if (message.kind === "tool") {
    return 1 + (message.detail ? 1 : 0) + (message.error ? 1 : 0);
  }
  if (message.kind === "user") {
    return lines(message.text) + 4;
  }
  return lines(message.text) + (message.kind === "assistant" ? 3 : 1);
}

export function visibleMessages(
  messages: ChatMessage[],
  width: number,
  height: number,
): ChatMessage[] {
  const visible: ChatMessage[] = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const cost = messageHeight(message, width);
    if (used + cost > height && visible.length > 0) break;
    visible.unshift(message);
    used += cost;
  }
  return visible;
}

export function MessageList({
  messages,
  width,
  height,
}: {
  messages: ChatMessage[];
  width: number;
  height: number;
}) {
  const visible = visibleMessages(messages, width, height);
  return (
    <box
      flexDirection="column"
      width={width}
      height={height}
      overflow="hidden"
      paddingX={1}
    >
      {visible.map((message) => (
        <box key={message.id} flexDirection="column" flexShrink={0}>
          <MessageBody message={message} />
        </box>
      ))}
    </box>
  );
}
