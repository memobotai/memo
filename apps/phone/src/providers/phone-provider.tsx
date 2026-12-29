import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "axios";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";
import {
  clearPairedGatewayToken,
  GATEWAY_TOKEN_STORAGE_KEY,
  setPairedGatewayToken,
} from "@/src/gateway-auth";
import {
  agentInputFromProfile,
  createDefaultMemoAgent,
  normalizeBotSettings,
  toGatewayAgentPayload,
  type AgentInput,
  type AgentProfile,
  type ComputerTarget,
} from "@/src/agent-config";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type PhoneAgent = AgentProfile;
export type { AgentInput };

export type PhoneComputer = Readonly<{
  id: string;
  name: string;
  gatewayUrl: string;
  token: string;
}>;

type GatewayStatus = "checking" | "online" | "offline";
type RefreshOptions = Readonly<{ silent?: boolean }>;

type PhoneState = Readonly<{
  gatewayUrl: string;
  gatewayStatus: GatewayStatus;
  computers: readonly PhoneComputer[];
  activeComputer: PhoneComputer | null;
  computerStatuses: Readonly<Record<string, GatewayStatus>>;
  hydrated: boolean;
  connected: boolean;
  agents: readonly PhoneAgent[];
  models: readonly string[];
  activeAgent: PhoneAgent;
  activeModel: string;
  selectAgent: (agentId: string) => void;
  selectModel: (model: string) => void;
  selectComputer: (computerId: string) => Promise<void>;
  removeComputer: (computerId: string) => Promise<void>;
  refresh: (options?: RefreshOptions) => Promise<void>;
  paired: boolean;
  pairWithCode: (code: string, gatewayUrlOverride?: string) => Promise<void>;
  unpair: () => Promise<void>;
  createAgent: (draft: AgentInput) => Promise<PhoneAgent>;
  updateAgent: (
    agentId: string,
    changes: Partial<AgentInput>,
  ) => Promise<PhoneAgent>;
  deleteAgent: (agentId: string) => Promise<void>;
  duplicateAgent: (agentId: string) => Promise<PhoneAgent>;
}>;

const fallbackAgent: PhoneAgent = createDefaultMemoAgent();

const DEFAULT_GATEWAY_URL = "http://127.0.0.1:4010";
const PhoneContext = createContext<PhoneState | null>(null);

function resolveGatewayAssetUrl(value: unknown, gatewayUrl: string) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/")) return `${gatewayUrl}${trimmed}`;
  return trimmed;
}

function parseGatewayAgent(
  value: unknown,
  gatewayUrl: string,
): PhoneAgent | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!id || !name) return null;
  const role =
    typeof record.role === "string" && record.role.trim()
      ? record.role.trim()
      : "General assistant";
  const instructions =
    typeof record.instructions === "string" && record.instructions.trim()
      ? record.instructions.trim()
      : fallbackAgent.instructions;
  const bot = normalizeBotSettings(record.bot, name);
  const rawToolkits = record.composioToolkits;
  const composioToolkits = Array.isArray(rawToolkits)
    ? rawToolkits
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim().toLowerCase())
    : [];
  const computerTarget: ComputerTarget = [
    "auto",
    "host",
    "local_vm",
    "vps",
    "browser",
  ].includes(record.computerTarget as string)
    ? (record.computerTarget as ComputerTarget)
    : "host";
  return {
    id,
    name,
    role,
    description:
      typeof record.description === "string" && record.description.trim()
        ? record.description.trim()
        : role,
    instructions,
    style:
      typeof record.style === "string" && record.style.trim()
        ? record.style.trim()
        : "balanced",
    soul:
      typeof record.soul === "string" && record.soul.trim()
        ? record.soul.trim()
        : instructions,
    cli:
      typeof record.cli === "string" && record.cli.trim()
        ? record.cli.trim()
        : fallbackAgent.cli,
    model:
      typeof record.model === "string" && record.model.trim()
        ? record.model.trim()
        : fallbackAgent.model,
    builtIn: record.builtIn === true,
    color:
      typeof record.color === "string" && record.color.trim()
        ? record.color.trim()
        : "var(--primary)",
    avatarUrl: resolveGatewayAssetUrl(record.avatarUrl, gatewayUrl),
    composioEnabled: record.composioEnabled === true,
    composioUserId:
      typeof record.composioUserId === "string"
        ? record.composioUserId.trim()
        : "",
    composioToolkits,
    computerTarget,
    isChiefOfStaff: record.isChiefOfStaff === true,
    bot,
    command: bot.command,
  };
}

function mergeAgentList(
  parsed: readonly PhoneAgent[],
): readonly PhoneAgent[] | null {
  if (!parsed.length) return null;
  const memo = parsed.find((agent) => agent.id === "memo") ?? fallbackAgent;
  const others = parsed.filter((agent) => agent.id !== "memo");
  return [memo, ...others];
}

const AGENT_KEY = "memo.phone.active-agent";
const MODEL_KEY = "memo.phone.active-model";
const GATEWAY_URL_KEY = "memo.phone.gateway-url";
const COMPUTERS_KEY = "memo.phone.computers";
const ACTIVE_COMPUTER_KEY = "memo.phone.active-computer";

export function normalizeGatewayUrl(value: string) {
  let candidate = value.trim();
  if (!candidate) throw new Error("Enter the Memo gateway address.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    candidate = `http://${candidate}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Enter a valid gateway address.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Use an http:// or https:// address.");
  }
  return candidate.replace(/\/+$/, "");
}

function deviceLabel() {
  const name = Constants.deviceName?.trim();
  if (name) return name;
  if (Platform.OS === "ios") return Platform.isPad ? "iPad" : "iPhone";
  if (Platform.OS === "android") return "Android phone";
  return "Phone";
}

function computerNameForUrl(value: string) {
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/\.local$/i, "");
    if (!host) return "Computer";
    if (host === "127.0.0.1" || host === "localhost" || host === "::1") {
      return "Local computer";
    }
    return host;
  } catch {
    return "Computer";
  }
}

function parseStoredComputers(raw: string | null): PhoneComputer[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const computers: PhoneComputer[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const token =
        typeof record.token === "string" ? record.token.trim() : "";
      const rawUrl =
        typeof record.gatewayUrl === "string" ? record.gatewayUrl : "";
      if (!token || !rawUrl) continue;
      let gatewayUrl: string;
      try {
        gatewayUrl = normalizeGatewayUrl(rawUrl);
      } catch {
        continue;
      }
      if (seen.has(gatewayUrl)) continue;
      seen.add(gatewayUrl);
      const name =
        typeof record.name === "string" && record.name.trim()
          ? record.name.trim()
          : computerNameForUrl(gatewayUrl);
      computers.push({ id: gatewayUrl, name, gatewayUrl, token });
    }
    return computers;
  } catch {
    return [];
  }
}

function initialGatewayUrl() {
  try {
    return normalizeGatewayUrl(
      process.env.EXPO_PUBLIC_MEMO_GATEWAY_URL ?? DEFAULT_GATEWAY_URL,
    );
  } catch {
    return DEFAULT_GATEWAY_URL;
  }
}

function gatewayResponseError(data: unknown, fallback: string) {
  if (data && typeof data === "object" && "detail" in data) {
    const detail = (data as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim()) return detail;
  }
  return fallback;
}

function agentClient(computer: PhoneComputer) {
  return create({
    baseURL: computer.gatewayUrl,
    timeout: 15000,
    validateStatus: () => true,
    headers: {
      Authorization: `Bearer ${computer.token}`,
      "X-Memo-Desktop": "1",
    },
  });
}

type ComputerCheck = Readonly<{
  id: string;
  status: "online" | "offline" | "revoked";
}>;

export function PhoneProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [computers, setComputers] = useState<readonly PhoneComputer[]>([]);
  const [activeComputerId, setActiveComputerId] = useState<string | null>(
    null,
  );
  const [computerStatuses, setComputerStatuses] = useState<
    Record<string, GatewayStatus>
  >({});
  const [hydrated, setHydrated] = useState(false);
  const [agents, setAgents] = useState<readonly PhoneAgent[]>([fallbackAgent]);
  const [models, setModels] = useState<readonly string[]>([
    fallbackAgent.model,
  ]);
  const [activeAgentId, setActiveAgentId] = useState("memo");
  const [activeModel, setActiveModel] = useState(fallbackAgent.model);

  const activeComputer =
    computers.find((computer) => computer.id === activeComputerId) ??
    computers[0] ??
    null;
  const gatewayUrl = activeComputer?.gatewayUrl ?? initialGatewayUrl();
  const paired = computers.length > 0;
  const gatewayStatus: GatewayStatus = activeComputer
    ? computerStatuses[activeComputer.id] ?? "checking"
    : "offline";

  useEffect(() => {
    if (activeComputer) {
      setPairedGatewayToken(activeComputer.token);
    } else {
      clearPairedGatewayToken();
    }
  }, [activeComputer]);

  const refresh = useCallback(
    async (options?: RefreshOptions) => {
      const active =
        computers.find((computer) => computer.id === activeComputerId) ??
        computers[0] ??
        null;

      if (!options?.silent && active) {
        setComputerStatuses((current) =>
          current[active.id] === "online"
            ? current
            : { ...current, [active.id]: "checking" },
        );
      }

      if (computers.length === 0) {
        setComputerStatuses({});
        return;
      }

      const checks: ComputerCheck[] = await Promise.all(
        computers.map(async (computer) => {
          const client = create({
            baseURL: computer.gatewayUrl,
            timeout: 8000,
            validateStatus: () => true,
            headers: { Authorization: `Bearer ${computer.token}` },
          });
          try {
            const healthResponse = await client.get("/health/readiness");
            const status: ComputerCheck["status"] =
              healthResponse.status === 401
                ? "revoked"
                : healthResponse.status >= 200 && healthResponse.status < 300
                  ? "online"
                  : "offline";
            return { id: computer.id, status };
          } catch {
            return { id: computer.id, status: "offline" };
          }
        }),
      );

      const revokedIds = new Set(
        checks
          .filter((check) => check.status === "revoked")
          .map((check) => check.id),
      );
      setComputerStatuses((current) => {
        const next: Record<string, GatewayStatus> = { ...current };
        for (const id of revokedIds) delete next[id];
        for (const check of checks) {
          if (revokedIds.has(check.id)) continue;
          next[check.id] = check.status === "online" ? "online" : "offline";
        }
        return next;
      });

      if (revokedIds.size > 0) {
        const remaining = computers.filter(
          (computer) => !revokedIds.has(computer.id),
        );
        setComputers(remaining);
        await AsyncStorage.setItem(
          COMPUTERS_KEY,
          JSON.stringify(remaining),
        );
        if (active && revokedIds.has(active.id)) {
          const nextActive = remaining[0] ?? null;
          setActiveComputerId(nextActive?.id ?? null);
          setAgents([fallbackAgent]);
          setModels([fallbackAgent.model]);
          if (nextActive) {
            setPairedGatewayToken(nextActive.token);
            await AsyncStorage.setItem(ACTIVE_COMPUTER_KEY, nextActive.id);
            await AsyncStorage.setItem(GATEWAY_URL_KEY, nextActive.gatewayUrl);
            await AsyncStorage.setItem(
              GATEWAY_TOKEN_STORAGE_KEY,
              nextActive.token,
            );
          } else {
            clearPairedGatewayToken();
            await AsyncStorage.removeItem(ACTIVE_COMPUTER_KEY);
            await AsyncStorage.removeItem(GATEWAY_URL_KEY);
            await AsyncStorage.removeItem(GATEWAY_TOKEN_STORAGE_KEY);
          }
          return;
        }
      }

      if (!active) return;
      const activeCheck = checks.find((check) => check.id === active.id);
      if (activeCheck?.status !== "online") return;

      const client = create({
        baseURL: active.gatewayUrl,
        timeout: 8000,
        validateStatus: () => true,
        headers: { Authorization: `Bearer ${active.token}` },
      });

      try {
        const [agentsResponse, modelsResponse] = await Promise.all([
          client.get("/v1/agents"),
          client.get("/v1/models"),
        ]);

        if (agentsResponse.status >= 200 && agentsResponse.status < 300) {
          const agentPayload = agentsResponse.data as {
            data?: readonly unknown[];
          };
          const parsedAgents = (agentPayload.data ?? [])
            .map((agent) => parseGatewayAgent(agent, active.gatewayUrl))
            .filter((agent): agent is PhoneAgent => agent !== null);
          const merged = mergeAgentList(parsedAgents);
          if (merged) setAgents(merged);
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
        // Keep the previous agent list when the active computer drops offline.
      }
    },
    [activeComputerId, computers],
  );

  useEffect(() => {
    let mounted = true;
    void Promise.all([
      AsyncStorage.getItem(AGENT_KEY),
      AsyncStorage.getItem(MODEL_KEY),
      AsyncStorage.getItem(GATEWAY_TOKEN_STORAGE_KEY),
      AsyncStorage.getItem(GATEWAY_URL_KEY),
      AsyncStorage.getItem(COMPUTERS_KEY),
      AsyncStorage.getItem(ACTIVE_COMPUTER_KEY),
    ])
      .then(
        async ([agentId, model, legacyToken, legacyUrl, computersRaw, activeId]) => {
          let loaded = parseStoredComputers(computersRaw);

          if (!loaded.length && legacyToken) {
            let migratedUrl = initialGatewayUrl();
            if (legacyUrl) {
              try {
                migratedUrl = normalizeGatewayUrl(legacyUrl);
              } catch {
                // Keep the default gateway address if the legacy value is bad.
              }
            }
            loaded = [
              {
                id: migratedUrl,
                name: computerNameForUrl(migratedUrl),
                gatewayUrl: migratedUrl,
                token: legacyToken,
              },
            ];
            await AsyncStorage.setItem(COMPUTERS_KEY, JSON.stringify(loaded));
          }

          let active = activeId
            ? loaded.find((computer) => computer.id === activeId)
            : undefined;
          if (!active && legacyUrl) {
            try {
              const legacyNormalized = normalizeGatewayUrl(legacyUrl);
              active = loaded.find(
                (computer) => computer.gatewayUrl === legacyNormalized,
              );
            } catch {
              // Ignore bad legacy URL.
            }
          }
          if (!active) active = loaded[0];
          if (active && active.id !== activeId) {
            await AsyncStorage.setItem(ACTIVE_COMPUTER_KEY, active.id);
          }

          if (!mounted) return;
          setComputers(loaded);
          setActiveComputerId(active?.id ?? null);
          if (agentId) setActiveAgentId(agentId);
          if (model) setActiveModel(model);
          setHydrated(true);
        },
      )
      .catch(() => {
        if (mounted) setHydrated(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timer = setTimeout(() => {
      void refresh();
    }, 0);
    return () => clearTimeout(timer);
  }, [hydrated, refresh]);

  useEffect(() => {
    if (!hydrated) return;
    const timer = setInterval(() => {
      void refresh({ silent: true });
    }, 10000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh({ silent: true });
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [hydrated, refresh]);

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

  const selectComputer = useCallback(
    async (computerId: string) => {
      const computer = computers.find((item) => item.id === computerId);
      if (!computer) return;
      setActiveComputerId(computer.id);
      setPairedGatewayToken(computer.token);
      setComputerStatuses((current) => ({
        ...current,
        [computer.id]: current[computer.id] ?? "checking",
      }));
      setAgents([fallbackAgent]);
      setModels([fallbackAgent.model]);
      await AsyncStorage.setItem(ACTIVE_COMPUTER_KEY, computer.id);
      await AsyncStorage.setItem(GATEWAY_URL_KEY, computer.gatewayUrl);
      await AsyncStorage.setItem(GATEWAY_TOKEN_STORAGE_KEY, computer.token);
    },
    [computers],
  );

  const removeComputer = useCallback(
    async (computerId: string) => {
      const remaining = computers.filter(
        (computer) => computer.id !== computerId,
      );
      setComputers(remaining);
      setComputerStatuses((current) => {
        const next = { ...current };
        delete next[computerId];
        return next;
      });
      await AsyncStorage.setItem(COMPUTERS_KEY, JSON.stringify(remaining));

      if (activeComputer?.id === computerId) {
        const nextActive = remaining[0] ?? null;
        setActiveComputerId(nextActive?.id ?? null);
        setAgents([fallbackAgent]);
        setModels([fallbackAgent.model]);
        if (nextActive) {
          setPairedGatewayToken(nextActive.token);
          await AsyncStorage.setItem(ACTIVE_COMPUTER_KEY, nextActive.id);
          await AsyncStorage.setItem(
            GATEWAY_URL_KEY,
            nextActive.gatewayUrl,
          );
          await AsyncStorage.setItem(
            GATEWAY_TOKEN_STORAGE_KEY,
            nextActive.token,
          );
        } else {
          clearPairedGatewayToken();
          await AsyncStorage.removeItem(ACTIVE_COMPUTER_KEY);
          await AsyncStorage.removeItem(GATEWAY_URL_KEY);
          await AsyncStorage.removeItem(GATEWAY_TOKEN_STORAGE_KEY);
        }
      }
    },
    [activeComputer, computers],
  );

  const pairWithCode = useCallback(
    async (code: string, gatewayUrlOverride?: string) => {
      const targetGatewayUrl = normalizeGatewayUrl(
        gatewayUrlOverride ??
          activeComputer?.gatewayUrl ??
          initialGatewayUrl(),
      );
      const client = create({
        baseURL: targetGatewayUrl,
        timeout: 8000,
        validateStatus: () => true,
      });
      let response;
      try {
        response = await client.post("/v1/pair", {
          code: code.trim(),
          name: deviceLabel(),
          platform: Platform.OS,
        });
      } catch {
        throw new Error(
          "Could not reach the Memo gateway. Check the address and that Memo is running.",
        );
      }
      if (response.status < 200 || response.status >= 300) {
        const detail = (response.data as { detail?: string } | undefined)
          ?.detail;
        throw new Error(detail ?? "Invalid or expired pairing code.");
      }
      const token = (response.data as { token?: string })?.token;
      if (!token) throw new Error("Gateway did not return a token.");

      const computer: PhoneComputer = {
        id: targetGatewayUrl,
        name: computerNameForUrl(targetGatewayUrl),
        gatewayUrl: targetGatewayUrl,
        token,
      };
      const exists = computers.some((item) => item.id === computer.id);
      const nextComputers = exists
        ? computers.map((item) =>
            item.id === computer.id ? computer : item,
          )
        : [...computers, computer];

      setComputers(nextComputers);
      await AsyncStorage.setItem(
        COMPUTERS_KEY,
        JSON.stringify(nextComputers),
      );
      await AsyncStorage.setItem(ACTIVE_COMPUTER_KEY, computer.id);
      await AsyncStorage.setItem(GATEWAY_URL_KEY, computer.gatewayUrl);
      await AsyncStorage.setItem(GATEWAY_TOKEN_STORAGE_KEY, token);
      setActiveComputerId(computer.id);
      setPairedGatewayToken(token);
      setComputerStatuses((current) => ({
        ...current,
        [computer.id]: "checking",
      }));
      setAgents([fallbackAgent]);
      setModels([fallbackAgent.model]);
    },
    [activeComputer, computers],
  );

  const createAgent = useCallback(
    async (draft: AgentInput) => {
      if (!activeComputer) throw new Error("Connect to a computer first.");
      const client = agentClient(activeComputer);
      let response;
      try {
        response = await client.post(
          "/v1/agents",
          toGatewayAgentPayload(draft),
        );
      } catch {
        throw new Error("Could not reach the Memo gateway.");
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(
          gatewayResponseError(response.data, "Could not create agent."),
        );
      }
      const created = parseGatewayAgent(
        response.data,
        activeComputer.gatewayUrl,
      );
      if (!created) throw new Error("The gateway returned an invalid agent.");
      setAgents((current) => {
        const memo = current.find((item) => item.id === "memo") ?? fallbackAgent;
        return [
          memo,
          ...current.filter(
            (item) => item.id !== "memo" && item.id !== created.id,
          ),
          created,
        ];
      });
      setActiveAgentId(created.id);
      void AsyncStorage.setItem(AGENT_KEY, created.id);
      if (created.model) {
        setActiveModel(created.model);
        void AsyncStorage.setItem(MODEL_KEY, created.model);
      }
      return created;
    },
    [activeComputer],
  );

  const updateAgent = useCallback(
    async (agentId: string, changes: Partial<AgentInput>) => {
      if (!activeComputer) throw new Error("Connect to a computer first.");
      const client = agentClient(activeComputer);
      let response;
      try {
        response = await client.patch(
          `/v1/agents/${encodeURIComponent(agentId)}`,
          changes,
        );
      } catch {
        throw new Error("Could not reach the Memo gateway.");
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(
          gatewayResponseError(response.data, "Could not save agent."),
        );
      }
      const updated = parseGatewayAgent(
        response.data,
        activeComputer.gatewayUrl,
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      setAgents((current) =>
        current.map((item) =>
          item.id === agentId
            ? updated
            : changes.isChiefOfStaff === true
              ? { ...item, isChiefOfStaff: false }
              : item,
        ),
      );
      if (activeAgentId === agentId && updated.model) {
        setActiveModel(updated.model);
        void AsyncStorage.setItem(MODEL_KEY, updated.model);
      }
      return updated;
    },
    [activeComputer, activeAgentId],
  );

  const deleteAgent = useCallback(
    async (agentId: string) => {
      if (agentId === "memo") {
        throw new Error("The built-in Memo agent cannot be deleted.");
      }
      if (!activeComputer) throw new Error("Connect to a computer first.");
      const client = agentClient(activeComputer);
      let response;
      try {
        response = await client.delete(
          `/v1/agents/${encodeURIComponent(agentId)}`,
        );
      } catch {
        throw new Error("Could not reach the Memo gateway.");
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error(
          gatewayResponseError(response.data, "Could not delete agent."),
        );
      }
      setAgents((current) => {
        const remaining = current.filter((item) => item.id !== agentId);
        const memo = remaining.find((item) => item.id === "memo") ?? fallbackAgent;
        return [memo, ...remaining.filter((item) => item.id !== "memo")];
      });
      if (activeAgentId === agentId) {
        const memo = agents.find((item) => item.id === "memo") ?? fallbackAgent;
        setActiveAgentId("memo");
        setActiveModel(memo.model);
        void AsyncStorage.setItem(AGENT_KEY, "memo");
        void AsyncStorage.setItem(MODEL_KEY, memo.model);
      }
    },
    [activeComputer, activeAgentId, agents],
  );

  const duplicateAgent = useCallback(
    async (agentId: string) => {
      const source =
        agents.find((item) => item.id === agentId) ??
        (agentId === "memo" ? fallbackAgent : undefined);
      if (!source) throw new Error("Agent not found.");
      const names = new Set(
        agents.map((item) => item.name.trim().toLowerCase()),
      );
      let name = `${source.name} copy`;
      while (names.has(name.toLowerCase())) name = `${name} copy`;
      const commands = new Set(agents.map((item) => item.bot.command));
      let command = `${source.bot.command}-copy`;
      for (let index = 2; commands.has(command); index += 1) {
        command = `${source.bot.command}-copy-${index}`;
      }
      const draft: AgentInput = {
        ...agentInputFromProfile(source),
        name,
        isChiefOfStaff: false,
        bot: { ...source.bot, command },
      };
      return createAgent(draft);
    },
    [agents, createAgent],
  );

  const unpair = useCallback(async () => {
    if (!activeComputer) return;
    await removeComputer(activeComputer.id);
  }, [activeComputer, removeComputer]);

  const activeAgent =
    agents.find((agent) => agent.id === activeAgentId) ??
    agents[0] ??
    fallbackAgent;
  const connected =
    hydrated &&
    paired &&
    activeComputer !== null &&
    gatewayStatus === "online";

  const value = useMemo(
    () => ({
      gatewayUrl,
      gatewayStatus,
      computers,
      activeComputer,
      computerStatuses,
      hydrated,
      connected,
      agents,
      models,
      activeAgent,
      activeModel,
      selectAgent,
      selectModel,
      selectComputer,
      removeComputer,
      refresh,
      paired,
      pairWithCode,
      unpair,
      createAgent,
      updateAgent,
      deleteAgent,
      duplicateAgent,
    }),
    [
      gatewayUrl,
      gatewayStatus,
      computers,
      activeComputer,
      computerStatuses,
      hydrated,
      connected,
      agents,
      models,
      activeAgent,
      activeModel,
      selectAgent,
      selectModel,
      selectComputer,
      removeComputer,
      refresh,
      paired,
      pairWithCode,
      unpair,
      createAgent,
      updateAgent,
      deleteAgent,
      duplicateAgent,
    ],
  );

  return <PhoneContext.Provider value={value}>{children}</PhoneContext.Provider>;
}

export function usePhone() {
  const value = useContext(PhoneContext);
  if (!value) throw new Error("usePhone must be used inside PhoneProvider.");
  return value;
}
