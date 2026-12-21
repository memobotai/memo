import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "axios";
import {
  clearPairedGatewayToken,
  GATEWAY_TOKEN_STORAGE_KEY,
  gatewayAuthHeaders,
  setPairedGatewayToken,
} from "@/src/gateway-auth";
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
  paired: boolean;
  pairWithCode: (code: string) => Promise<void>;
  unpair: () => Promise<void>;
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
  const [paired, setPaired] = useState(false);

  const refresh = useCallback(async () => {
    setGatewayStatus("checking");
    const client = create({
      baseURL: gatewayUrl,
      timeout: 8000,
      validateStatus: () => true,
      headers: gatewayAuthHeaders(),
    });

    try {
      const [healthResponse, agentsResponse, modelsResponse] =
        await Promise.all([
          client.get("/health/readiness"),
          client.get("/v1/agents"),
          client.get("/v1/models"),
        ]);

      setGatewayStatus(
        healthResponse.status >= 200 && healthResponse.status < 300
          ? "online"
          : "offline",
      );

      if (agentsResponse.status >= 200 && agentsResponse.status < 300) {
        const agentPayload = agentsResponse.data as {
          data?: readonly PhoneAgent[];
        };
        if (agentPayload.data?.length) setAgents(agentPayload.data);
      }

      if (modelsResponse.status >= 200 && modelsResponse.status < 300) {
        const modelPayload = modelsResponse.data as {
          data?: readonly { id?: unknown }[];
        };
        const catalog = (modelPayload.data ?? [])
          .map((item) => (typeof item.id === "string" ? item.id : ""))
          .filter((id) => id.length > 0);
        setModels((current) =>
          catalog.length
            ? Array.from(new Set([...catalog, ...current]))
            : current,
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
      AsyncStorage.getItem(GATEWAY_TOKEN_STORAGE_KEY),
    ]).then(([agentId, model, token]) => {
      if (!mounted) return;
      if (agentId) setActiveAgentId(agentId);
      if (model) setActiveModel(model);
      if (token) {
        setPairedGatewayToken(token);
        setPaired(true);
      }
    });
    const timer = setTimeout(() => {
      void refresh();
    }, 0);
    return () => {
      clearTimeout(timer);
      mounted = false;
    };
  }, [refresh]);

  const selectAgent = useCallback(
    (agentId: string) => {
      setActiveAgentId(agentId);
      const agent = agents.find((item) => item.id === agentId);
      if (agent?.model) {
        setActiveModel(agent.model);
        void AsyncStorage.setItem(MODEL_KEY, agent.model);
      }
      void AsyncStorage.setItem(AGENT_KEY, agentId);
    },
    [agents],
  );

  const selectModel = useCallback((model: string) => {
    setActiveModel(model);
    void AsyncStorage.setItem(MODEL_KEY, model);
  }, []);

  const pairWithCode = useCallback(
    async (code: string) => {
      const client = create({
        baseURL: gatewayUrl,
        timeout: 8000,
        validateStatus: () => true,
      });
      const response = await client.post("/v1/pair", { code: code.trim() });
      if (response.status < 200 || response.status >= 300) {
        const detail = (response.data as { detail?: string } | undefined)
          ?.detail;
        throw new Error(detail ?? "Invalid or expired pairing code.");
      }
      const token = (response.data as { token?: string })?.token;
      if (!token) throw new Error("Gateway did not return a token.");
      setPairedGatewayToken(token);
      await AsyncStorage.setItem(GATEWAY_TOKEN_STORAGE_KEY, token);
      setPaired(true);
      await refresh();
    },
    [gatewayUrl, refresh],
  );

  const unpair = useCallback(async () => {
    clearPairedGatewayToken();
    await AsyncStorage.removeItem(GATEWAY_TOKEN_STORAGE_KEY);
    setPaired(false);
    await refresh();
  }, [refresh]);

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
      paired,
      pairWithCode,
      unpair,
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
      paired,
      pairWithCode,
      unpair,
    ],
  );

  return <PhoneContext.Provider value={value}>{children}</PhoneContext.Provider>;
}

export function usePhone() {
  const value = useContext(PhoneContext);
  if (!value) throw new Error("usePhone must be used inside PhoneProvider.");
  return value;
}
