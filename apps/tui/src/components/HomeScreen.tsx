import { TextAttributes } from "@opentui/core";
import { THEME } from "../theme";

const DIM = TextAttributes.DIM;

const LOGO = [
  "█▀▄▀█ █▀▀ █▀▄▀█ █▀▀█",
  "█ ▀ █ █▀▀ █ ▀ █ █  █",
  "▀   ▀ ▀▀▀ ▀   ▀ ▀▀▀▀",
];

export function HomeScreen({
  gatewayOk,
  setupHint,
}: {
  gatewayOk: boolean | null;
  setupHint?: boolean;
}) {
  return (
    <box
      flexGrow={1}
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
    >
      <box flexDirection="column" alignItems="center">
        {LOGO.map((line) => (
          <text key={line} fg={THEME.muted} wrapMode="none">
            {line}
          </text>
        ))}
        <text fg={THEME.dim} attributes={DIM} marginTop={1}>
          {gatewayOk === false
            ? "gateway offline"
            : setupHint
              ? "no agents yet — /setup to create one"
              : "terminal client for memo"}
        </text>
      </box>
    </box>
  );
}
