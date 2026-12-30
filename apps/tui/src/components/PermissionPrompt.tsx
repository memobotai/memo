import { TextAttributes } from "@opentui/core";
import type { PermissionRequest } from "../gateway";
import { THEME } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;

export function PermissionPrompt({
  permission,
}: {
  permission: PermissionRequest;
}) {
  return (
    <box
      flexDirection="column"
      borderStyle="rounded"
      border={true}
      borderColor={THEME.warning}
      paddingX={2}
      marginY={1}
      alignSelf="center"
      width="80%"
      flexShrink={0}
    >
      <text fg={THEME.warning} attributes={BOLD}>
        allow computer control?
      </text>
      <text fg={THEME.text} wrapMode="word">{permission.command}</text>
      {permission.cwd && (
        <text fg={THEME.muted} attributes={DIM} wrapMode="word">{`cwd: ${permission.cwd}`}</text>
      )}
      <text fg={THEME.muted} attributes={DIM}>
        {"enter allow · esc deny"}
      </text>
    </box>
  );
}
