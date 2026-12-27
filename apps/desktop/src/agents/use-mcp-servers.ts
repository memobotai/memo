import { useCallback, useEffect, useState } from "react";
import {
  normalizeMcpServer,
  type McpServer,
  type NewMcpServer,
} from "@/agents/mcp-servers";

const MCP_SERVERS_EVENT = "memo:mcp-servers-changed";

function notifyMcpServersChanged() {
  window.dispatchEvent(new Event(MCP_SERVERS_EVENT));
}

export function useMcpServers() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    if (!window.desktopApi?.mcpServers) {
      setServers([]);
      setLoading(false);
      return;
    }
    try {
      const data = await window.desktopApi.mcpServers.list();
      setServers(
        data
          .map(normalizeMcpServer)
          .filter((server): server is McpServer => server !== null),
      );
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load MCP servers.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const refresh = (): void => {
      void reload();
    };
    window.addEventListener(MCP_SERVERS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(MCP_SERVERS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [reload]);

  const create = useCallback(
    async (input: NewMcpServer) => {
      const created = normalizeMcpServer(
        await window.desktopApi.mcpServers.create(input),
      );
      await reload();
      notifyMcpServersChanged();
      return created;
    },
    [reload],
  );

  const update = useCallback(
    async (serverId: string, changes: Partial<NewMcpServer>) => {
      const updated = normalizeMcpServer(
        await window.desktopApi.mcpServers.update(serverId, changes),
      );
      await reload();
      notifyMcpServersChanged();
      return updated;
    },
    [reload],
  );

  const remove = useCallback(
    async (serverId: string) => {
      await window.desktopApi.mcpServers.delete(serverId);
      await reload();
      notifyMcpServersChanged();
    },
    [reload],
  );

  return { servers, loading, error, reload, create, update, remove };
}
