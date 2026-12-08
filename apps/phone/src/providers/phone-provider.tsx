import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type PhoneAgent = Readonly<{
  id: string;
  name: string;
  role: string;
  description: string;
  cli: string;
  model: string;
  builtIn?: boolean;
  color?: string;
}>;

type GatewayStatus = "checking" | "online" | "offline";

type PhoneState = Readonly<{
  gatewayUrl: string;
  gatewayStatus: GatewayStatus;
  agents: readonly PhoneAgent[];
  models: readonly string[];
  activeAgent: PhoneAgent;
  activeModel: string;
  selectAgent: (agentId: string) => void;
  selectModel: (model: string) => void;
  refresh: () => Promise<void>;
}>;

const fallbackAgent: PhoneAgent = {
  id: "memo",
  name: "Memo",
  role: "General assistant",
  description: "A practical general assistant.",
  cli: "codex",
  model: "gpt-5.6-luna",
  builtIn: true,
};

const PhoneContext = createContext<PhoneState | null>(null);
const AGENT_KEY = "memo.phone.active-agent";
const MODEL_KEY = "memo.phone.active-model";

export function PhoneProvider({ children }: Readonly<{ children: ReactNode }>) {
  const gatewayUrl =
    process.env.EXPO_PUBLIC_MEMO_GATEWAY_URL?.replace(/\/$/, "") ??
    "http://127.0.0.1:4010";
  const [gatewayStatus, setGatewayStatus] =
    useState<GatewayStatus>("checking");
  const [agents, setAgents] = useState<readonly PhoneAgent[]>([fallbackAgent]);
  const [models, setModels] = useState<readonly string[]>([
    fallbackAgent.model,
  ]);
  const [activeAgentId, setActiveAgentId] = useState("memo");
  const [activeModel, setActiveModel] = useState(fallbackAgent.model);

  const refresh = useCallback(async () => {
    setGatewayStatus("checking");

    try {
      const [healthResponse, agentsResponse, modelsResponse] =
        await Promise.all([
          fetch(`${gatewayUrl}/health/readiness`),
          fetch(`${gatewayUrl}/v1/agents`),
          fetch(`${gatewayUrl}/v1/models`),
        ]);

      setGatewayStatus(healthResponse.ok ? "online" : "offline");

      if (agentsResponse.ok) {
        const payload = (await agentsResponse.json()) as {
          data?: readonly PhoneAgent[];
        };
        if (payload.data?.length) setAgents(payload.data);
      }

      if (modelsResponse.ok) {
        const payload = (await modelsResponse.json()) as {
          data?: readonly { id?: unknown }[];
        };
        const catalog = (payload.data ?? [])
          .map((item) => (typeof item.id === "string" ? item.id : ""))
          .filter((id) => id.length > 0);
        setModels((current) =>
          catalog.length ? Array.from(new Set([...catalog, ...current])) : current,
        );
      }
    } catch {
      setGatewayStatus("offline");
    }
  }, [gatewayUrl]);

  useEffect(() => {
    let mounted = true;
    void Promise.all([
      AsyncStorage.getItem(AGENT_KEY),
      AsyncStorage.getItem(MODEL_KEY),
    ]).then(([agentId, model]) => {
      if (!mounted) return;
      if (agentId) setActiveAgentId(agentId);
      if (model) setActiveModel(model);
    });
    const timer = setTimeout(() => {
      void refresh();
    }, 0);
    return () => {
      clearTimeout(timer);
      mounted = false;
    };
  }, [refresh]);

  const selectAgent = useCallback((agentId: string) => {
    setActiveAgentId(agentId);
    void AsyncStorage.setItem(AGENT_KEY, agentId);
  }, []);

  const selectModel = useCallback((model: string) => {
    setActiveModel(model);
    void AsyncStorage.setItem(MODEL_KEY, model);
  }, []);

  const activeAgent =
    agents.find((agent) => agent.id === activeAgentId) ?? fallbackAgent;

  const value = useMemo(
    () => ({
      gatewayUrl,
      gatewayStatus,
      agents,
      models,
      activeAgent,
      activeModel,
      selectAgent,
      selectModel,
      refresh,
    }),
    [
      gatewayUrl,
      gatewayStatus,
      agents,
      models,
      activeAgent,
      activeModel,
      selectAgent,
      selectModel,
      refresh,
    ],
  );

  return <PhoneContext.Provider value={value}>{children}</PhoneContext.Provider>;
}

export function usePhone() {
  const value = useContext(PhoneContext);
  if (!value) throw new Error("usePhone must be used inside PhoneProvider.");
  return value;
}
