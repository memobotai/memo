import React from "react";
import { useKeyboard } from "@opentui/react";
import { TextAttributes } from "@opentui/core";
import { THEME } from "../theme";

const BOLD = TextAttributes.BOLD;
const DIM = TextAttributes.DIM;

type FieldKey = "name" | "command" | "model" | "apps" | "instructions";

export function BotSetup({
  defaultModel,
  onCreate,
  onSkip,
}: {
  defaultModel: string;
  onCreate: (bot: {
    name: string;
    command: string;
    instructions: string;
    model: string;
    apps: string;
  }) => void;
  onSkip: () => void;
}) {
  const [name, setName] = React.useState("");
  const [command, setCommand] = React.useState("");
  const [commandTouched, setCommandTouched] = React.useState(false);
  const [model, setModel] = React.useState(defaultModel);
  const [apps, setApps] = React.useState("*");
  const [instructions, setInstructions] = React.useState(
    "Act as a persistent task bot. Track the current objective, report progress briefly, and finish with the next useful action.",
  );
  const [focus, setFocus] = React.useState<FieldKey>("name");

  const submit = () => {
    if (!name.trim()) {
      setFocus("name");
      return;
    }
    onCreate({
      name: name.trim(),
      command: command.trim(),
      instructions,
      model: model.trim(),
      apps: apps.trim(),
    });
  };

  const advance = (key: FieldKey) => {
    if (key === "instructions") submit();
    else if (key === "name") setFocus("command");
    else if (key === "command") setFocus("model");
    else if (key === "model") setFocus("apps");
    else setFocus("instructions");
  };

  useKeyboard((key) => {
    if (key.name === "escape") {
      key.preventDefault();
      onSkip();
    }
  });

  const field = (
    key: FieldKey,
    label: string,
    value: string,
    setValue: (value: string) => void,
    placeholder: string,
  ) => (
    <box flexDirection="column" marginTop={1}>
      <text fg={THEME.muted} attributes={DIM}>{label}</text>
      <input
        value={value}
        onInput={(next) => {
          setValue(next);
          if (key === "command") setCommandTouched(true);
          if (key === "name" && !commandTouched) setCommand(slugFor(next));
        }}
        onSubmit={() => advance(key)}
        placeholder={placeholder}
        focused={focus === key}
        cursorStyle={{ style: "line", blinking: false }}
        backgroundColor="transparent"
        focusedBackgroundColor="transparent"
        textColor={THEME.text}
        focusedTextColor={THEME.text}
        placeholderColor={THEME.muted}
        cursorColor={THEME.primary}
      />
    </box>
  );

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
      <text fg={THEME.primary} attributes={BOLD}>
        New agent
      </text>
      <text fg={THEME.muted} attributes={DIM} wrapMode="word">
        no agents yet — describe the first one. it is saved for memo and the
        desktop app.
      </text>
      {field("name", "name", name, setName, "Builder")}
      {field("command", "command (/…)", command, setCommand, "builder")}
      {field("model", "model", model, setModel, "opencode/muse-ember-1.1-free")}
      {field(
        "apps",
        "apps (gmail, slack — * for all)",
        apps,
        setApps,
        "*",
      )}
      {field(
        "instructions",
        "instructions",
        instructions,
        setInstructions,
        "What should this agent do?",
      )}
      <text fg={THEME.muted} attributes={DIM} marginTop={1}>
        {"enter next · enter on instructions creates · esc skips"}
      </text>
    </box>
  );
}

function slugFor(value: string): string {
  return (
    value
      .trim()
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "bot"
  );
}
