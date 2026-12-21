import { useEffect, useState } from "react";
import type { CLIBackendId } from "@/agents/cli-options";
import { refreshAgentBackends, useAgentBackends } from "@/agents/agent-backends";

let cached: Partial<Record<CLIBackendId, readonly string[]>> = {};

export function useRuntimeModels(refreshToken = 0) {
  const { backends } = useAgentBackends();
  const [models, setModels] = useState(cached);

  useEffect(() => {
    if (refreshToken > 0) void refreshAgentBackends().catch(() => {});
  }, [refreshToken]);

  useEffect(() => {
    cached = Object.fromEntries(
      backends.map((backend) => [backend.id, backend.models ?? []]),
    ) as Partial<Record<CLIBackendId, readonly string[]>>;
    setModels(cached);
  }, [backends]);

  return models;
}
