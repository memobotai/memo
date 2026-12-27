export type McpTransport = "stdio" | "http" | "sse";

export type McpServer = Readonly<{
  id: string;
  name: string;
  transport: McpTransport;
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  url: string;
  headers: Readonly<Record<string, string>>;
  enabled: boolean;
}>;

export type NewMcpServer = Readonly<
  Omit<McpServer, "id" | "transport"> & {
    id?: string;
    transport: McpTransport;
  }
>;

export const MCP_TRANSPORT_OPTIONS: ReadonlyArray<{
  id: McpTransport;
  label: string;
  description: string;
}> = [
  {
    id: "stdio",
    label: "Local command",
    description: "Start a local program that speaks MCP over stdio.",
  },
  {
    id: "http",
    label: "HTTP",
    description: "Connect to a Streamable HTTP MCP endpoint.",
  },
  {
    id: "sse",
    label: "SSE",
    description: "Connect to a legacy Server-Sent Events endpoint.",
  },
];

export const DEFAULT_MCP_SERVER = {
  name: "",
  transport: "stdio" as McpTransport,
  command: "",
  args: [] as string[],
  env: {} as Record<string, string>,
  url: "",
  headers: {} as Record<string, string>,
  enabled: true,
};

export function mcpServerId(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "server"
  );
}

export function parseArgs(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function formatArgs(args: readonly string[]): string {
  return args.join("\n");
}

export function parseKeyValues(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.search(/[=:]/);
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

export function formatKeyValues(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

export function normalizeMcpServer(value: unknown): McpServer | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") {
    return null;
  }
  const transport = ["stdio", "http", "sse"].includes(String(record.transport))
    ? (record.transport as McpTransport)
    : "stdio";
  const stringMap = (input: unknown): Record<string, string> => {
    if (!input || typeof input !== "object") return {};
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  };
  return {
    id: record.id,
    name: record.name,
    transport,
    command: typeof record.command === "string" ? record.command : "",
    args: Array.isArray(record.args)
      ? record.args.filter((arg): arg is string => typeof arg === "string")
      : [],
    env: stringMap(record.env),
    url: typeof record.url === "string" ? record.url : "",
    headers: stringMap(record.headers),
    enabled: record.enabled !== false,
  };
}

export function mcpServerTarget(server: McpServer): string {
  if (server.transport === "stdio") {
    return [server.command, ...server.args].filter(Boolean).join(" ");
  }
  return server.url;
}

export function mcpServerPayload(input: {
  name: string;
  transport: McpTransport;
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  url: string;
  headers: Readonly<Record<string, string>>;
  enabled: boolean;
}): NewMcpServer {
  return input.transport === "stdio"
    ? {
        name: input.name.trim(),
        transport: "stdio",
        command: input.command.trim(),
        args: input.args.map((arg) => arg.trim()).filter(Boolean),
        env: input.env,
        url: "",
        headers: {},
        enabled: input.enabled,
      }
    : {
        name: input.name.trim(),
        transport: input.transport,
        command: "",
        args: [],
        env: {},
        url: input.url.trim(),
        headers: input.headers,
        enabled: input.enabled,
      };
}
