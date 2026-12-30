import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { CLIBackendId } from "@/agents/cli-options";
import { useAvatarExtras } from "@/agents/avatar-extras";
import {
  defaultBotSettings,
  getBotSettings,
  normalizeBotSettings,
  type BotSettings,
} from "@/agents/bot-settings";
import {
  DEFAULT_MASCOT_BODY,
  MASCOT_BODIES,
  type MascotBodyId,
} from "@/agents/mascot-bodies";

export type AgentProfile = Readonly<{
  id: string;
  name: string;
  role: string;
  instructions: string;
  description: string;
  style: string;
  soul: string;
  cli: CLIBackendId;
  model: string;
  composioEnabled: boolean;
  composioUserId: string;
  composioToolkits: readonly string[];
  computerTarget: ComputerTarget;
  color: string;
  body: MascotBodyId;
  avatarUrl?: string;
  bot?: BotSettings;
  builtIn?: boolean;
  isChiefOfStaff?: boolean;
}>;

export type ComputerTarget =
  | "auto"
  | "host"
  | "local_vm"
  | "vps"
  | "browser";

const COMPUTER_TARGETS: readonly ComputerTarget[] = [
  "auto",
  "host",
  "local_vm",
  "vps",
  "browser",
];

type NewAgent = Readonly<Omit<AgentProfile, "id" | "builtIn">>;

type AgentContextValue = Readonly<{
  agents: readonly AgentProfile[];
  loaded: boolean;
  loadError: string;
  reload: () => void;
  activeAgent: AgentProfile;
  selectAgent: (id: string) => void;
  createAgent: (agent: NewAgent) => Promise<AgentProfile>;
  updateAgent: (id: string, agent: NewAgent) => Promise<void>;
  duplicateAgent: (id: string) => Promise<void>;
  deleteAgent: (id: string) => Promise<void>;
  updateAgentComputer: (
    id: string,
    computerTarget: ComputerTarget,
  ) => Promise<void>;
  updateAgentModel: (id: string, model: string) => Promise<void>;
  updateAgentRuntime: (
    id: string,
    cli: CLIBackendId,
    model: string,
  ) => Promise<void>;
  updateAgentColor: (id: string, color: string) => Promise<void>;
  updateAgentAvatar: (id: string, avatarUrl: string | null) => Promise<void>;
  updateAgentBody: (id: string, body: MascotBodyId) => void;
  updateAgentBot: (id: string, changes: Partial<BotSettings>) => Promise<void>;
  updateAgentChiefOfStaff: (id: string, isChiefOfStaff: boolean) => Promise<void>;
}>;

const EMPTY_AGENT: AgentProfile = {
  id: "",
  name: "No agent",
  role: "",
  instructions: "",
  description: "",
  style: "balanced",
  soul: "",
  cli: "codex",
  model: "",
  composioEnabled: false,
  composioUserId: "",
  composioToolkits: [],
  computerTarget: "host",
  color: "var(--primary)",
  body: DEFAULT_MASCOT_BODY,
  bot: defaultBotSettings("bot"),
};

const STORAGE_KEY = "memo.agent-profiles.v1";
const MIGRATED_KEY = "memo.agent-profiles.gateway-migrated.v1";
const ACTIVE_KEY = "memo.active-agent.v1";
const AgentContext = createContext<AgentContextValue | null>(null);

const isAgentProfile = (value: unknown): value is AgentProfile => {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.role === "string" &&
    typeof record.instructions === "string" &&
    typeof record.cli === "string" &&
    typeof record.model === "string" &&
    typeof record.composioEnabled === "boolean" &&
    typeof record.composioUserId === "string" &&
    Array.isArray(record.composioToolkits) &&
    COMPUTER_TARGETS.includes(record.computerTarget as ComputerTarget) &&
    typeof record.color === "string" &&
    typeof record.body === "string" &&
    typeof record.isChiefOfStaff === "boolean"
  );
};

const migrateAgent = (value: unknown): AgentProfile | null => {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const migrated = {
    ...record,
    description:
      typeof record.description === "string"
        ? record.description
        : String(record.role ?? "Assistant"),
    style: typeof record.style === "string" ? record.style : "balanced",
    soul:
      typeof record.soul === "string"
        ? record.soul
        : String(record.instructions ?? "Be helpful and honest."),
    cli: typeof record.cli === "string" ? record.cli : "codex",
    model: typeof record.model === "string" ? record.model : "gpt-5.6-luna",
    composioEnabled:
      typeof record.composioEnabled === "boolean"
        ? record.composioEnabled
        : false,
    composioUserId:
      typeof record.composioUserId === "string" ? record.composioUserId : "",
    composioToolkits: Array.isArray(record.composioToolkits)
      ? record.composioToolkits
      : [],
    computerTarget:
      record.computerTarget === "virtual"
        ? "local_vm"
        : COMPUTER_TARGETS.includes(record.computerTarget as ComputerTarget)
          ? record.computerTarget
          : "host",
    body: typeof record.body === "string" ? record.body : DEFAULT_MASCOT_BODY,
    avatarUrl:
      typeof record.avatarUrl === "string" && record.avatarUrl.trim()
        ? record.avatarUrl
        : undefined,
    isChiefOfStaff: record.isChiefOfStaff === true,
    bot: normalizeBotSettings(
      record.bot,
      typeof record.name === "string" ? record.name : "memo",
    ),
  };
  return isAgentProfile(migrated) ? migrated : null;
};

const loadAgents = (): readonly AgentProfile[] => {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(migrateAgent)
      .filter((a): a is AgentProfile => a !== null && !a.builtIn);
  } catch {
    return [];
  }
};

export function AgentProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [agents, setAgents] = useState(loadAgents);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setLoaded(false);
    setLoadError("");
    setRevision((value) => value + 1);
  }, []);
  const [activeId, setActiveId] = useState(
    () => window.localStorage.getItem(ACTIVE_KEY) ?? "",
  );
  const activeAgent =
    agents.find((agent) => agent.id === activeId) ?? agents[0] ?? EMPTY_AGENT;

  const persist = useCallback((profiles: readonly AgentProfile[]) => {
    setAgents(profiles);
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(profiles.filter((agent) => !agent.builtIn)),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!window.desktopApi?.agents) {
      setLoadError("Open Memo in the desktop app to load and create agents.");
      return;
    }
    const cached = window.localStorage.getItem(MIGRATED_KEY)
      ? []
      : agents.filter((agent) => !agent.builtIn);
    void window.desktopApi.agents
      .list()
      .then(async (profiles) => {
        const localBodies = new Map(
          loadAgents().map((agent) => [agent.id, agent.body]),
        );
        const loaded = profiles
          .map(migrateAgent)
          .filter(
            (agent): agent is AgentProfile => agent !== null && !agent.builtIn,
          )
          .map((agent) => ({
            ...agent,
            body: localBodies.get(agent.id) ?? agent.body,
          }));
        const serverIds = new Set(loaded.map((agent) => agent.id));
        const missing = cached.filter((agent) => !serverIds.has(agent.id));
        const migrated = await Promise.all(
          missing.map((agent) =>
            window.desktopApi.agents.create(agent).then(migrateAgent),
          ),
        );
        if (cancelled) return;
        const combined = [
          ...loaded,
          ...migrated.filter((agent): agent is AgentProfile => agent !== null),
        ];
        const synced = await Promise.all(
          combined.map(async (agent) => {
            const extras = useAvatarExtras.getState();
            if (agent.avatarUrl) {
              if (extras.extras[agent.id]?.avatarUrl !== agent.avatarUrl) {
                extras.setAvatarUrl(agent.id, agent.avatarUrl);
              }
              return agent;
            }
            const localAvatarUrl = extras.extras[agent.id]?.avatarUrl;
            if (!localAvatarUrl) return agent;
            try {
              const saved = migrateAgent(
                await window.desktopApi.agents.update(agent.id, {
                  avatarUrl: localAvatarUrl,
                }),
              );
              return saved ? { ...saved, body: agent.body } : agent;
            } catch {
              return agent;
            }
          }),
        );
        if (cancelled) return;
        persist(synced);
        window.localStorage.setItem(MIGRATED_KEY, "1");
        setLoadError("");
        setLoaded(true);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setLoadError(
          reason instanceof Error
            ? reason.message
            : "Could not load your agents.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [persist, revision]);

  const selectAgent = useCallback((id: string) => {
    setActiveId(id);
    window.localStorage.setItem(ACTIVE_KEY, id);
  }, []);

  const createAgent = useCallback(
    async (agent: NewAgent) => {
      const created = migrateAgent({
        ...agent,
        ...(await window.desktopApi.agents.create(agent)),
      });
      if (!created) throw new Error("The gateway returned an invalid agent.");
      persist([...agents.filter((item) => item.id !== created.id), created]);
      selectAgent(created.id);
      return created;
    },
    [agents, persist, selectAgent],
  );

  const updateAgent = useCallback(
    async (id: string, agent: NewAgent) => {
      const { body, ...changes } = agent;
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, changes),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((item) =>
          item.id === id ? { ...updated, body } : item,
        ),
      );
    },
    [agents, persist],
  );

  const duplicateAgent = useCallback(
    async (id: string) => {
      const source = agents.find((agent) => agent.id === id);
      if (!source) return;
      const profiles = agents;
      const commands = new Set(
        profiles.map((agent) => getBotSettings(agent).command),
      );
      const names = new Set(
        profiles.map((agent) => agent.name.trim().toLowerCase()),
      );
      const baseCommand = getBotSettings(source).command;
      let command = `${baseCommand}-copy`;
      for (let index = 2; commands.has(command); index += 1) {
        command = `${baseCommand}-copy-${index}`;
      }
      let name = `${source.name} copy`;
      while (names.has(name.toLowerCase())) name = `${name} copy`;
      const { id: sourceId, builtIn: sourceBuiltIn, ...profile } = source;
      void sourceId;
      void sourceBuiltIn;
      await createAgent({
        ...profile,
        isChiefOfStaff: false,
        name,
        bot: { ...getBotSettings(source), command },
      });
    },
    [agents, createAgent],
  );

  const deleteAgent = useCallback(
    async (id: string) => {
      const profile = agents.find((agent) => agent.id === id);
      if (!profile) return;
      await window.desktopApi.agents.delete(id);
      const remaining = agents.filter((agent) => agent.id !== id);
      persist(remaining);
      if (activeId === id) selectAgent(remaining[0]?.id ?? "");
    },
    [activeId, agents, persist, selectAgent],
  );

  const updateAgentComputer = useCallback(
    async (id: string, computerTarget: ComputerTarget) => {
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { computerTarget }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((agent) =>
          agent.id === id ? { ...updated, body: agent.body } : agent,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentModel = useCallback(
    async (id: string, model: string) => {
      const value = model.trim();
      if (!value) throw new Error("Model must not be empty.");
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { model: value }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((agent) =>
          agent.id === id ? { ...updated, body: agent.body } : agent,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentRuntime = useCallback(
    async (id: string, cli: CLIBackendId, model: string) => {
      const value = model.trim();
      if (!value) throw new Error("Model must not be empty.");
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { cli, model: value }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((agent) =>
          agent.id === id ? { ...updated, body: agent.body } : agent,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentColor = useCallback(
    async (id: string, color: string) => {
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { color }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((agent) =>
          agent.id === id ? { ...updated, body: agent.body } : agent,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentAvatar = useCallback(
    async (id: string, avatarUrl: string | null) => {
      const value = avatarUrl ?? "";
      useAvatarExtras.getState().setAvatarUrl(id, avatarUrl);
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { avatarUrl: value }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((item) =>
          item.id === id ? { ...updated, body: item.body } : item,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentBody = useCallback(
    (id: string, body: MascotBodyId) => {
      persist(
        agents.map((agent) => (agent.id === id ? { ...agent, body } : agent)),
      );
    },
    [agents, persist],
  );

  const updateAgentBot = useCallback(
    async (id: string, changes: Partial<BotSettings>): Promise<void> => {
      const agent = agents.find((item) => item.id === id);
      if (!agent) return;
      const bot = { ...getBotSettings(agent), ...changes };
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { bot }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((item) =>
          item.id === id ? { ...updated, body: item.body } : item,
        ),
      );
    },
    [agents, persist],
  );

  const updateAgentChiefOfStaff = useCallback(
    async (id: string, isChiefOfStaff: boolean) => {
      const updated = migrateAgent(
        await window.desktopApi.agents.update(id, { isChiefOfStaff }),
      );
      if (!updated) throw new Error("The gateway returned an invalid agent.");
      persist(
        agents.map((agent) => ({
          ...agent,
          isChiefOfStaff:
            agent.id === id
              ? updated.isChiefOfStaff
              : isChiefOfStaff
                ? false
                : agent.isChiefOfStaff,
        })),
      );
    },
    [agents, persist],
  );

  const value = useMemo(
    () => ({
      agents,
      activeAgent,
      loaded,
      loadError,
      reload,
      selectAgent,
      createAgent,
      updateAgent,
      duplicateAgent,
      deleteAgent,
      updateAgentComputer,
      updateAgentModel,
      updateAgentRuntime,
      updateAgentColor,
      updateAgentAvatar,
      updateAgentBody,
      updateAgentBot,
      updateAgentChiefOfStaff,
    }),
    [
      agents,
      activeAgent,
      loaded,
      loadError,
      reload,
      selectAgent,
      createAgent,
      updateAgent,
      duplicateAgent,
      deleteAgent,
      updateAgentComputer,
      updateAgentModel,
      updateAgentRuntime,
      updateAgentColor,
      updateAgentAvatar,
      updateAgentBody,
      updateAgentBot,
      updateAgentChiefOfStaff,
    ],
  );

  return (
    <AgentContext.Provider value={value}>{children}</AgentContext.Provider>
  );
}

export function useAgents(): AgentContextValue {
  const context = useContext(AgentContext);
  if (!context) throw new Error("useAgents must be used within AgentProvider.");
  return context;
}
