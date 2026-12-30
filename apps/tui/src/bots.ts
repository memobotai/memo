import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const BOT_TOOL_IDS = ["browser", "computer", "integrations"] as const;
export type BotToolId = (typeof BOT_TOOL_IDS)[number];
export type PermissionMode = "full_access" | "approve_for_me" | "always_ask";

/** Bot configuration stored on the agent record (`agent.bot`). */
export type BotConfig = {
  command: string;
  instructions: string;
  allowedTools: string[];
  permissionMode: PermissionMode;
  allowedComposioTools: string[];
  allowedComposioApps: string[];
  allowedMcpServers: string[];
  model: string;
  exposeApi: boolean;
};

/** Agent record as returned by GET /v1/agents (bot config included). */
export type AgentRecord = {
  id: string;
  name: string;
  role?: string;
  instructions?: string;
  cli?: string;
  model?: string;
  builtIn?: boolean;
  isChiefOfStaff?: boolean;
  bot?: Partial<BotConfig>;
};

/** View of an agent as a bot — every agent is a bot. */
export type Bot = {
  agentId?: string;
  name: string;
  command: string;
  instructions: string;
  enabled: boolean;
  cli: string;
  isChiefOfStaff?: boolean;
  model?: string;
  allowedTools: string[];
  permissionMode: PermissionMode;
  allowedComposioTools: string[];
  allowedComposioApps: string[];
  allowedMcpServers: string[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const strList = (value: unknown, fallback: string[]): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : fallback;

export function agentToBot(agent: AgentRecord): Bot {
  const bot = isRecord(agent.bot) ? agent.bot : {};
  const permissionMode = (
    ["full_access", "approve_for_me", "always_ask"] as const
  ).includes(bot.permissionMode as PermissionMode)
    ? (bot.permissionMode as PermissionMode)
    : "always_ask";
  const model =
    typeof bot.model === "string" && bot.model.trim()
      ? bot.model.trim()
      : typeof agent.model === "string"
        ? agent.model
        : undefined;
  return {
    agentId: agent.id,
    name: agent.name,
    command:
      typeof bot.command === "string" && bot.command.trim()
        ? bot.command.trim()
        : botSlug(agent.name),
    instructions:
      typeof bot.instructions === "string" ? bot.instructions : "",
    enabled: true,
    cli:
      typeof agent.cli === "string" && agent.cli.trim()
        ? agent.cli.trim()
        : "opencode",
    isChiefOfStaff: agent.isChiefOfStaff === true,
    ...(model ? { model } : {}),
    allowedTools: strList(bot.allowedTools, [...BOT_TOOL_IDS]).filter((tool) =>
      (BOT_TOOL_IDS as readonly string[]).includes(tool),
    ),
    permissionMode,
    allowedComposioTools: strList(bot.allowedComposioTools, ["*"]),
    allowedComposioApps: strList(bot.allowedComposioApps, ["*"]),
    allowedMcpServers: strList(bot.allowedMcpServers, []),
  };
}

export function findBot(name: string, bots: Bot[]): Bot | undefined {
  const expected = name.trim().toLowerCase();
  return bots.find(
    (bot) =>
      bot.enabled &&
      (bot.name.trim().toLowerCase() === expected ||
        (bot.command || "").trim().toLowerCase() === expected),
  );
}

export function botSlug(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "bot";
}

export function newBotConfig(
  name: string,
  command: string,
  instructions: string,
  model = "",
  apps: string[] = ["*"],
): BotConfig {
  const trimmedModel = model.trim();
  return {
    command: botSlug(command.trim() || name),
    instructions: instructions.trim(),
    allowedTools: [...BOT_TOOL_IDS],
    permissionMode: "always_ask",
    allowedComposioTools: ["*"],
    allowedComposioApps: apps.length ? apps : ["*"],
    allowedMcpServers: [],
    model: trimmedModel,
    exposeApi: false,
  };
}

export const CODEX_MODELS = [
  "gpt-5.6-luna",
  "gpt-5.6-sol",
  "gpt-6-sol",
  "gpt-6.1-sol",
  "gpt-6-astra",
] as const;

/** Provider-qualified models that don't need Codex login. */
export const PROVIDER_MODELS = [
  "google/gemini-2.0-flash-exp",
  "google/gemini-1.5-flash",
  "vercel/gpt-live-1",
  "vercel/gpt-4o",
  "vercel/gpt-4o-mini",
  "ollama/llama3.2",
  "ollama/qwen2.5-coder",
  "ollama/deepseek-coder",
  "openai/gpt-5",
  "openai/gpt-5-mini",
  "groq/llama-3.3-70b-versatile",
  "openrouter/auto",
  "lmstudio/llama3.2",
] as const;

export const DEFAULT_MODEL = "opencode/muse-ember-1.1-free";

export function inferCli(model: string): string {
  const prefix = model.split(/[/:]/, 1)[0]?.toLocaleLowerCase() ?? "";
  return prefix === "opencode" || prefix === "devin" ? prefix : "codex";
}

export function formatModelLabel(model: string): string {
  const id = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const words = id
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => {
      if (/^gpt$/i.test(part)) return "GPT";
      if (/^\d/.test(part)) return part;
      return part.charAt(0).toLocaleUpperCase() + part.slice(1);
    });
  return words.join(" ").replace(/GPT /gi, "GPT-");
}

const prefsPath = () => join(homedir(), ".memo", "tui.json");

export function loadModel(path: string = prefsPath()): string {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      isRecord(value) &&
      typeof value.model === "string" &&
      value.model.trim()
    ) {
      return value.model.trim();
    }
  } catch {
    // Missing or unreadable prefs fall back to the default.
  }
  return DEFAULT_MODEL;
}

export function saveModel(model: string, path: string = prefsPath()): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ model }, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}

export function botPrompt(bot: Bot): string {
  return [
    "Memo bot mode is enabled.",
    `Your bot name is ${bot.name.trim()}.`,
    `Your command name is /${bot.command.trim() || "bot"}.`,
    `Allowed tool groups: ${(bot.allowedTools.length ? bot.allowedTools : [...BOT_TOOL_IDS]).join(", ")}.`,
    `Permission mode: ${bot.permissionMode}.`,
    `Allowed Composio tools: ${(bot.allowedComposioTools.length ? bot.allowedComposioTools : ["*"]).join(", ")}.`,
    `Allowed Composio apps: ${(bot.allowedComposioApps.length ? bot.allowedComposioApps : ["*"]).join(", ")}.`,
    `Allowed MCP servers: ${bot.allowedMcpServers.join(", ")}.`,
    bot.instructions.trim(),
  ]
    .filter(Boolean)
    .join("\n");
}
