import type { AgentProfile } from "@/agents/agent-provider";

export type BotSettings = Readonly<{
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

export type PermissionMode = "full_access" | "approve_for_me" | "always_ask";

export const BOT_TOOL_OPTIONS = [
  {
    id: "browser",
    label: "Browser",
    description: "Browse and interact with websites.",
  },
  {
    id: "computer",
    label: "Computer control",
    description: "See and control the desktop through CUA Driver.",
  },
  {
    id: "integrations",
    label: "Connected apps",
    description: "Use the agent's connected app integrations.",
  },
] as const;

export type BotTool = (typeof BOT_TOOL_OPTIONS)[number]["id"];
const ALL_BOT_TOOLS = BOT_TOOL_OPTIONS.map((tool) => tool.id);

const slug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "bot";

export const DEFAULT_BOT_INSTRUCTIONS =
  "Act as a persistent task bot. Track the current objective, report progress briefly, and finish with the next useful action.";

export const defaultBotSettings = (agentName = "memo"): BotSettings => ({
  command: slug(agentName),
  instructions: DEFAULT_BOT_INSTRUCTIONS,
  allowedTools: ALL_BOT_TOOLS,
  permissionMode: "always_ask",
  allowedComposioTools: ["*"],
  allowedComposioApps: ["*"],
  allowedMcpServers: [],
  model: "",
  exposeApi: false,
});

export const normalizeBotSettings = (
  stored: unknown,
  agentName: string,
): BotSettings => {
  const defaults = defaultBotSettings(agentName);
  if (!stored || typeof stored !== "object") return defaults;
  const record = stored as Record<string, unknown>;
  return {
    command:
      typeof record.command === "string" && record.command.trim()
        ? slug(record.command)
        : defaults.command,
    instructions:
      typeof record.instructions === "string" && record.instructions.trim()
        ? record.instructions
        : defaults.instructions,
    allowedTools: Array.isArray(record.allowedTools)
      ? record.allowedTools.filter((tool): tool is BotTool =>
          ALL_BOT_TOOLS.includes(tool as BotTool),
        )
      : ALL_BOT_TOOLS,
    permissionMode: [
      "full_access",
      "approve_for_me",
      "always_ask",
    ].includes(record.permissionMode as string)
      ? (record.permissionMode as PermissionMode)
      : "always_ask",
    allowedComposioTools: Array.isArray(record.allowedComposioTools)
      ? record.allowedComposioTools.filter(
          (tool): tool is string => typeof tool === "string",
        )
      : ["*"],
    allowedComposioApps: Array.isArray(record.allowedComposioApps)
      ? record.allowedComposioApps.filter(
          (app): app is string => typeof app === "string",
        )
      : ["*"],
    allowedMcpServers: Array.isArray(record.allowedMcpServers)
      ? record.allowedMcpServers.filter(
          (server): server is string => typeof server === "string",
        )
      : [],
    model: typeof record.model === "string" ? record.model.trim() : "",
    exposeApi: record.exposeApi === true,
  };
};

export function getBotSettings(agent: AgentProfile): BotSettings {
  return normalizeBotSettings(agent.bot, agent.name);
}

export function useBotSettings(agent: AgentProfile): BotSettings {
  return getBotSettings(agent);
}

export function botSystemPrompt(agent: AgentProfile) {
  const settings = getBotSettings(agent);
  return [
    "Memo bot mode is enabled for this agent.",
    `Its bot name is ${agent.name}.`,
    `Its command name is /${settings.command}.`,
    agent.isChiefOfStaff &&
    ["codex", "claude", "opencode"].includes(agent.cli)
      ? "This bot is the user's Chief of Staff and leads the other bots. Use list_bots to see available workers and delegate_to_bot to assign work. Review each result, coordinate follow-up, and report which bots completed what."
      : "",
    `Allowed tool groups: ${settings.allowedTools.length ? settings.allowedTools.join(", ") : "none"}.`,
    `Permission mode: ${settings.permissionMode}.`,
    `Allowed Composio tools: ${settings.allowedComposioTools.join(", ") || "none"}.`,
    `Allowed Composio apps: ${settings.allowedComposioApps.join(", ") || "none"}.`,
    `Allowed MCP servers: ${settings.allowedMcpServers.join(", ") || "none"}.`,
    settings.instructions.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
