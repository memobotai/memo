export type PermissionMode = "full_access" | "approve_for_me" | "always_ask";
export type ThinkingMode = "off" | "low" | "medium" | "high";
export type BotTool = "browser" | "computer" | "integrations";
export type ComputerTarget =
  | "auto"
  | "host"
  | "local_vm"
  | "vps"
  | "browser";

export type PhoneBotSettings = Readonly<{
  command: string;
  instructions: string;
  allowedTools: readonly BotTool[];
  permissionMode: PermissionMode;
  allowedComposioTools: readonly string[];
  allowedComposioApps: readonly string[];
  allowedMcpServers: readonly string[];
  model: string;
  exposeApi: boolean;
}>;

export type AgentProfile = Readonly<{
  id: string;
  name: string;
  role: string;
  description: string;
  instructions: string;
  style: string;
  soul: string;
  cli: string;
  model: string;
  color: string;
  avatarUrl?: string;
  composioEnabled: boolean;
  composioUserId: string;
  composioToolkits: readonly string[];
  computerTarget: ComputerTarget;
  isChiefOfStaff: boolean;
  builtIn?: boolean;
  bot: PhoneBotSettings;
  command?: string;
}>;

export type AgentInput = Omit<AgentProfile, "id" | "builtIn" | "command">;

export const DEFAULT_AGENT_COLOR = "#6d8f82";

export const AGENT_COLOR_SWATCHES = [
  "#6d8f82",
  "#007aff",
  "#af52de",
  "#ff2d55",
  "#ff9500",
  "#34c759",
  "#00c7be",
  "#8e8e93",
] as const;

export const AGENT_STYLES = [
  {
    id: "balanced",
    label: "Balanced",
    description: "Thoughtful, clear, and adaptable.",
    prompt:
      "Use a thoughtful, balanced tone. Match the level of detail to the task.",
  },
  {
    id: "warm",
    label: "Warm",
    description: "Friendly, patient, and encouraging.",
    prompt: "Be friendly, patient, and encouraging without flattery.",
  },
  {
    id: "direct",
    label: "Direct",
    description: "Concise, practical, and candid.",
    prompt: "Be concise, practical, and candid. Lead with the answer.",
  },
  {
    id: "playful",
    label: "Playful",
    description: "Curious, creative, and lighthearted.",
    prompt:
      "Be curious and creative, with light humor when appropriate. Stay accurate.",
  },
] as const;

export const BOT_TOOL_OPTIONS = [
  {
    id: "browser",
    label: "Browser",
    description: "Browse and interact with websites.",
  },
  {
    id: "computer",
    label: "Computer control",
    description: "See and control the desktop.",
  },
  {
    id: "integrations",
    label: "Connected apps",
    description: "Use the agent's connected app integrations.",
  },
] as const;

export const PERMISSION_MODES: readonly {
  id: PermissionMode;
  label: string;
  description: string;
}[] = [
  {
    id: "always_ask",
    label: "Always ask",
    description: "Ask before desktop control.",
  },
  {
    id: "approve_for_me",
    label: "Approve for me",
    description: "Use the agent's automatic approval behavior.",
  },
  {
    id: "full_access",
    label: "Full access",
    description: "Run tools without asking.",
  },
];

export const THINKING_MODES: readonly {
  id: ThinkingMode;
  label: string;
  description: string;
}[] = [
  { id: "off", label: "Off", description: "Answer without extra thinking." },
  { id: "low", label: "Low", description: "Use a little extra thinking." },
  { id: "medium", label: "Medium", description: "Think more about the task." },
  { id: "high", label: "High", description: "Use deep thinking for hard work." },
];

export const COMPOSIO_TOOLKITS = [
  { id: "github", label: "GitHub" },
  { id: "gmail", label: "Gmail" },
  { id: "googlecalendar", label: "Google Calendar" },
  { id: "googledrive", label: "Google Drive" },
  { id: "slack", label: "Slack" },
  { id: "notion", label: "Notion" },
  { id: "linear", label: "Linear" },
  { id: "jira", label: "Jira" },
  { id: "discord", label: "Discord" },
  { id: "dropbox", label: "Dropbox" },
] as const;

export const AGENT_PRESETS = [
  {
    id: "general",
    label: "Assistant",
    name: "Assistant",
    role: "General assistant",
    description: "A balanced agent for everyday questions and tasks.",
    instructions:
      "Be concise, practical, and transparent. Ask before making risky or irreversible changes.",
  },
  {
    id: "coder",
    label: "Builder",
    name: "Builder",
    role: "Software engineer",
    description: "Plans, writes, reviews, and tests code.",
    instructions:
      "Build maintainable solutions, preserve existing behavior, explain important tradeoffs, and verify changes with relevant tests.",
  },
  {
    id: "researcher",
    label: "Researcher",
    name: "Researcher",
    role: "Research analyst",
    description: "Finds, compares, and synthesizes evidence.",
    instructions:
      "Research carefully, cite reliable sources, distinguish facts from inference, and state uncertainty clearly.",
  },
  {
    id: "writer",
    label: "Writer",
    name: "Writer",
    role: "Writing partner",
    description: "Drafts and edits clear, natural prose.",
    instructions:
      "Write clearly in the requested voice, preserve the author's intent, avoid filler, and offer focused revisions.",
  },
] as const;

export const DEFAULT_BOT_INSTRUCTIONS =
  "Act as a persistent task bot. Track the current objective, report progress briefly, and finish with the next useful action.";

export function slugifyBotName(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "bot"
  );
}

export function defaultBotSettings(agentName = "memo"): PhoneBotSettings {
  return {
    command: slugifyBotName(agentName),
    instructions: DEFAULT_BOT_INSTRUCTIONS,
    allowedTools: BOT_TOOL_OPTIONS.map((tool) => tool.id),
    permissionMode: "always_ask",
    allowedComposioTools: ["*"],
    allowedComposioApps: ["*"],
    allowedMcpServers: [],
    model: "",
    exposeApi: false,
  };
}

const BOT_TOOL_IDS = BOT_TOOL_OPTIONS.map((tool) => tool.id);
const PERMISSION_MODE_IDS: readonly PermissionMode[] = [
  "always_ask",
  "approve_for_me",
  "full_access",
];

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter(
    (item): item is string => typeof item === "string" && item.trim().length > 0,
  );
}

export function normalizeBotSettings(
  stored: unknown,
  agentName = "memo",
): PhoneBotSettings {
  const defaults = defaultBotSettings(agentName);
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) {
    return defaults;
  }
  const record = stored as Record<string, unknown>;
  const command =
    typeof record.command === "string" && record.command.trim()
      ? slugifyBotName(record.command)
      : defaults.command;
  const instructions =
    typeof record.instructions === "string" && record.instructions.trim()
      ? record.instructions.trim()
      : defaults.instructions;
  const tools = stringList(record.allowedTools);
  const allowedTools = tools
    ? (tools.filter((tool): tool is BotTool =>
        (BOT_TOOL_IDS as readonly string[]).includes(tool),
      ) as BotTool[])
    : defaults.allowedTools;
  const permissionMode =
    typeof record.permissionMode === "string" &&
    (PERMISSION_MODE_IDS as readonly string[]).includes(record.permissionMode)
      ? (record.permissionMode as PermissionMode)
      : defaults.permissionMode;
  const allowedComposioTools = stringList(record.allowedComposioTools);
  const allowedComposioApps = stringList(record.allowedComposioApps);
  const allowedMcpServers = stringList(record.allowedMcpServers);
  return {
    command,
    instructions,
    allowedTools,
    permissionMode,
    allowedComposioTools: allowedComposioTools ?? defaults.allowedComposioTools,
    allowedComposioApps: allowedComposioApps ?? defaults.allowedComposioApps,
    allowedMcpServers: allowedMcpServers ?? defaults.allowedMcpServers,
    model: typeof record.model === "string" ? record.model.trim() : "",
    exposeApi: record.exposeApi === true,
  };
}

export function createDefaultMemoAgent(): AgentProfile {
  const bot = defaultBotSettings("Memo");
  return {
    id: "memo",
    name: "Memo",
    role: "General assistant",
    description: "A practical general assistant.",
    instructions:
      "You are Memo, a capable general assistant. Do the task, use your tools, and keep the answer tight.",
    style: "balanced",
    soul: "Direct, curious, and a little playful. The :P is part of the personality; never sycophantic.",
    cli: "codex",
    model: "gpt-5.6-luna",
    color: "var(--primary)",
    composioEnabled: false,
    composioUserId: "",
    composioToolkits: [],
    computerTarget: "host",
    isChiefOfStaff: false,
    builtIn: true,
    bot,
    command: bot.command,
  };
}

export function agentInputFromProfile(agent: AgentProfile): AgentInput {
  return {
    name: agent.name,
    role: agent.role,
    description: agent.description,
    instructions: agent.instructions,
    style: agent.style,
    soul: agent.soul,
    cli: agent.cli,
    model: agent.model,
    color: agent.color,
    avatarUrl: agent.avatarUrl,
    composioEnabled: agent.composioEnabled,
    composioUserId: agent.composioUserId,
    composioToolkits: agent.composioToolkits,
    computerTarget: agent.computerTarget,
    isChiefOfStaff: agent.isChiefOfStaff,
    bot: agent.bot,
  };
}

export function toGatewayAgentPayload(input: AgentInput) {
  const bot = {
    ...input.bot,
    command: slugifyBotName(input.bot.command || input.name),
  };
  return {
    name: input.name.trim(),
    role: input.role.trim(),
    description: input.description.trim(),
    instructions: input.instructions.trim(),
    style: input.style.trim(),
    soul: input.soul.trim(),
    cli: input.cli,
    model: input.model.trim(),
    color: input.color,
    avatarUrl: input.avatarUrl?.trim() ?? "",
    composioEnabled: input.composioEnabled,
    composioUserId: input.composioUserId,
    composioToolkits: [...input.composioToolkits],
    computerTarget: input.computerTarget,
    isChiefOfStaff: input.isChiefOfStaff,
    bot,
  };
}

type PromptAgent = Pick<
  AgentProfile,
  | "name"
  | "role"
  | "description"
  | "instructions"
  | "style"
  | "soul"
  | "cli"
  | "model"
  | "isChiefOfStaff"
  | "bot"
>;

export function agentSystemPrompt(agent: PromptAgent) {
  const style = AGENT_STYLES.find((item) => item.id === agent.style);
  return [
    `You are ${agent.name}, a ${agent.role}.`,
    `Runtime identity: this conversation is running through Memo's ${agent.cli} runtime with model identifier ${agent.model}. When asked which runtime or model you are using, report these exact values; do not claim that you cannot access them.`,
    agent.description,
    style?.prompt ?? `Communication style: ${agent.style}`,
    `Soul — your values and personality:\n${agent.soul}`,
    `Working instructions:\n${agent.instructions}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function botSystemPrompt(agent: PromptAgent) {
  const bot = normalizeBotSettings(agent.bot, agent.name);
  return [
    "Memo bot mode is enabled for this agent.",
    `Its bot name is ${agent.name}.`,
    `Its command name is /${bot.command}.`,
    agent.isChiefOfStaff
      ? "This bot is the user's Chief of Staff and leads the other bots. Use available bot tools to coordinate work."
      : "",
    `Allowed tool groups: ${bot.allowedTools.length ? bot.allowedTools.join(", ") : "none"}.`,
    `Permission mode: ${bot.permissionMode}.`,
    `Allowed Composio tools: ${bot.allowedComposioTools.join(", ") || "none"}.`,
    `Allowed Composio apps: ${bot.allowedComposioApps.join(", ") || "none"}.`,
    `Allowed MCP servers: ${bot.allowedMcpServers.join(", ") || "none"}.`,
    bot.instructions.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
