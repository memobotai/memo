import {
  normalizeBotSettings,
  type AgentProfile,
} from "@/src/agent-config";

export type VoiceAgentConfig = {
  id: string;
  name: string;
  isChiefOfStaff: boolean;
  cli: string;
  model: string;
  composioEnabled: boolean;
  composioUserId: string;
  composioToolkits: readonly string[];
  computerTarget: "auto" | "host" | "local_vm" | "vps" | "browser";
  allowedTools: readonly string[];
  permissionMode: "full_access" | "approve_for_me" | "always_ask";
  thinkingMode: "off" | "low" | "medium" | "high";
  allowedComposioTools: readonly string[];
  allowedMcpServers: readonly string[];
};

export type VoiceToolDeclaration = Record<string, unknown>;

export function buildVoiceAgentConfig(agent: AgentProfile): VoiceAgentConfig {
  const botSettings = normalizeBotSettings(agent.bot, agent.name);
  const botUsesExistingApps =
    botSettings.allowedComposioApps.includes("*");
  const botComposioApps = botUsesExistingApps
    ? agent.composioToolkits
    : botSettings.allowedComposioApps;
  return {
    id: agent.id,
    name: agent.name,
    isChiefOfStaff: agent.isChiefOfStaff === true,
    cli: agent.cli,
    model: agent.model,
    composioEnabled:
      botSettings.allowedTools.includes("integrations") &&
      (botUsesExistingApps || botComposioApps.length > 0),
    composioUserId: agent.composioUserId,
    composioToolkits: botComposioApps,
    computerTarget: agent.computerTarget,
    allowedTools: botSettings.allowedTools,
    permissionMode: botSettings.permissionMode,
    thinkingMode: "off",
    allowedComposioTools: botSettings.allowedComposioTools,
    allowedMcpServers: botSettings.allowedMcpServers,
  };
}

export function buildVoiceToolDeclarations(
  agent: VoiceAgentConfig,
): VoiceToolDeclaration[] {
  const allowedTools = new Set(agent.allowedTools);
  const declarations: VoiceToolDeclaration[] = [
    {
      name: "get_chat_history",
      description:
        "Read recent messages from the current Memo chat thread. Use this when the user refers to something said earlier, a previous task, or the conversation context.",
      parametersJsonSchema: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            description: "Number of recent messages to read (1-100).",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "route_to_agent",
      description:
        "Send a task to the user's Memo agent. The agent can use all Memo tools, including computer control, connected apps, custom MCP servers, browser work, coding, and approvals. You have no direct computer-control tools: use this function for every request to look at, view, control, click, type in, or use the user's computer, including opening or closing apps, changing settings, and any single-step desktop action. Do not refuse these requests and do not say you cannot control the computer. The agent starts in the chat thread and the result comes back to you when it finishes. Do not use it for simple chat or quick lookups.",
      parametersJsonSchema: {
        type: "object",
        properties: {
          task: {
            type: "string",
            description:
              "A clear, complete instruction for the Memo agent, including any needed context from the voice conversation.",
          },
          reason: {
            type: "string",
            description: "Short reason why this task goes to the agent.",
          },
        },
        required: ["task"],
        additionalProperties: false,
      },
    },
    {
      name: "resolve_approval",
      description:
        "Approve or deny the pending computer-control approval request after the user answers by voice. Call this only when the user clearly says approve/yes or deny/no. If the user says approve, call it with approved true; if the user says deny, call it with approved false.",
      parametersJsonSchema: {
        type: "object",
        properties: {
          approved: {
            type: "boolean",
            description:
              "True when the user approves computer control; false when the user denies it.",
          },
        },
        required: ["approved"],
        additionalProperties: false,
      },
    },
  ];

  if (allowedTools.has("browser")) {
    declarations.push({
      name: "browse_web",
      description:
        "Use Memo's browser shown in Memo's browser tab, one command per call. Pass args like [\"open\", \"https://example.com\"], then [\"snapshot\", \"-i\"] to list refs, then [\"click\", \"@e2\"], [\"fill\", \"@e3\", \"text\"], [\"read\"], or [\"get\", \"text\", \"#id\"].",
      parametersJsonSchema: {
        type: "object",
        properties: {
          args: {
            type: "array",
            items: { type: "string" },
            description: "The browser command and its arguments.",
          },
        },
        required: ["args"],
        additionalProperties: false,
      },
    });
  }

  if (allowedTools.has("integrations") && agent.composioEnabled) {
    declarations.push(
      {
        name: "composio_search_tools",
        description:
          "Search connected apps for an action matching a query, such as 'send email' or 'create issue'. Use it before composio_execute.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "What the user wants to do.",
            },
            toolkits: {
              type: "array",
              items: { type: "string" },
              description: "Optional app names to limit the search.",
            },
          },
          required: ["query"],
          additionalProperties: false,
        },
      },
      {
        name: "composio_execute",
        description:
          "Run a connected app action by slug with JSON arguments. Search for the slug with composio_search_tools first when you are not sure.",
        parametersJsonSchema: {
          type: "object",
          properties: {
            slug: {
              type: "string",
              description: "The action slug from composio_search_tools.",
            },
            arguments: {
              type: "object",
              description: "Arguments for the action.",
            },
            toolkits: {
              type: "array",
              items: { type: "string" },
              description: "Optional app names to scope the action.",
            },
          },
          required: ["slug"],
          additionalProperties: false,
        },
      },
    );
  }

  return declarations;
}

export function describeVoiceTool(name: string): string {
  switch (name) {
    case "get_chat_history":
      return "Reading chat history…";
    case "route_to_agent":
      return "Asking the Memo agent…";
    case "resolve_approval":
      return "Saving your approval…";
    case "browse_web":
      return "Browsing the web…";
    case "composio_search_tools":
      return "Searching connected apps…";
    case "composio_execute":
      return "Using a connected app…";
    default:
      return `Using ${name}…`;
  }
}

export function messageRole(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const role = (message as { role?: unknown }).role;
  return typeof role === "string" ? role : "";
}

export function extractMessageText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const record = part as {
      type?: unknown;
      text?: unknown;
      toolName?: unknown;
      result?: unknown;
    };
    if (
      record.type === "text" &&
      typeof record.text === "string" &&
      record.text.trim()
    ) {
      parts.push(record.text.trim());
    } else if (
      record.type === "tool-call" &&
      typeof record.toolName === "string"
    ) {
      const result =
        record.result === undefined
          ? ""
          : typeof record.result === "string"
            ? record.result
            : JSON.stringify(record.result);
      parts.push(`[tool ${record.toolName}${result ? ` → ${result}` : ""}]`);
    }
  }
  return parts.join("\n").trim();
}

export function formatChatHistory(
  messages: readonly unknown[],
  options: { limit?: number; maxChars?: number } = {},
): string {
  const limit = Math.max(1, Math.min(200, options.limit ?? 40));
  const maxChars = options.maxChars ?? 8_000;
  const lines: string[] = [];
  for (const message of messages.slice(-limit)) {
    const role = messageRole(message);
    if (role !== "user" && role !== "assistant") continue;
    const text = extractMessageText(message).replace(/\s+/g, " ").trim();
    if (!text) continue;
    const clipped = text.length > 800 ? `${text.slice(0, 800)}…` : text;
    lines.push(`${role === "user" ? "User" : "Memo"}: ${clipped}`);
  }
  const history = lines.join("\n");
  if (history.length <= maxChars) return history;
  return `…${history.slice(history.length - maxChars)}`;
}

const APPROVE_PATTERN =
  /^(?:(?:yes|yeah|yep|yup)[,\s]+)?(?:please\s+)?(?:i\s+)?(?:approve|approved|approval|allow|allowed|go ahead|okay|ok|sure|do it|continue|proceed|please do|permission granted)\b/;

const DENY_PATTERN =
  /^(?:no|nope|nah|deny|denied|reject|rejected|decline|declined|cancel|stop|don't|do not|not now|never mind|i\s+(?:don't|do not)\s+(?:approve|allow))\b/;

export function parseApprovalPhrase(text: string): boolean | null {
  const segments = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .split(/[.!?;\n]+/)
    .map((segment) => segment.replace(/^[\s,]+|[\s,]+$/g, ""))
    .filter(Boolean);
  for (const segment of segments) {
    if (DENY_PATTERN.test(segment)) return false;
    if (APPROVE_PATTERN.test(segment)) return true;
    if (/^(?:yes|yeah|yep|yup)$/.test(segment)) return true;
  }
  return null;
}

export function isInjectedVoiceNotice(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    normalized.includes("system notice:") ||
    normalized.includes("the memo agent is waiting for the user's approval") ||
    normalized.includes("the memo agent finished the task") ||
    normalized.includes("ask the user clearly") ||
    normalized.includes("approve or deny") ||
    normalized.includes("call resolve_approval") ||
    normalized.includes("approved true or false")
  );
}

export const APPROVAL_QUESTION =
  "Memo wants to run an action on your computer for this task. Say approve or deny.";

export function approvalPromptNotice(): string {
  return `System notice: The Memo agent is waiting for the user's approval to act on the computer. Ask the user clearly: "${APPROVAL_QUESTION}" Then wait for the answer. When the user answers, call resolve_approval with approved true or false. Do not call any other tool yet.`;
}

export function agentResultNotice(task: string, reply: string): string {
  return `System notice: The Memo agent finished the task.\nTask: ${task}\nResult:\n${reply}\nTell the user the result briefly in speech. Do not call any tools for this notice.`;
}
