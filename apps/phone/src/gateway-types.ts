export type AgentBackend = Readonly<{
  id: string;
  label?: string;
  provider?: string;
  executable?: string;
  install_url?: string;
  install_command?: string;
  resolved_executable?: string | null;
  installed?: boolean;
  sdk_ready?: boolean;
  usable?: boolean;
  auth_status?: string;
  auth_message?: string;
  models?: readonly string[];
}>;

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

export type ComposioConnection = Readonly<{
  id: string;
  toolkit: string;
  status: string;
}>;

export type ComposioToolkit = Readonly<{
  id: string;
  label: string;
  icon?: string;
}>;

export type SystemHealth = Readonly<{
  status: "ok" | "degraded" | string;
  gateway?: Readonly<{ status?: string; api_version?: number }>;
  provider?: Readonly<{
    id?: string;
    status?: string;
    message?: string;
    expires_at?: number | null;
  }>;
}>;

export function statusLabelMcp(transport: string) {
  if (transport === "stdio") return "Local command";
  if (transport === "http") return "HTTP";
  if (transport === "sse") return "SSE";
  return transport;
}
