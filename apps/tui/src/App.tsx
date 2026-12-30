import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { execSync } from "node:child_process";
import { homedir } from "node:os";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { TextAttributes, type KeyEvent } from "@opentui/core";
import {
  BOT_TOOL_IDS,
  agentToBot,
  botPrompt,
  CODEX_MODELS,
  formatModelLabel,
  inferCli,
  newBotConfig,
  PROVIDER_MODELS,
  findBot,
  loadModel,
  saveModel,
  type Bot,
} from "./bots";
import {
  authorizeComposioToolkit,
  checkGateway,
  createAgent,
  listAgents,
  fetchModelCatalog,
  listComposioConnections,
  listComposioToolkits,
  openExternalUrl,
  resolvePermission,
  streamResponse,
  type AgentConfig,
  type ComposioConnection,
  type InputItem,
  type PermissionRequest,
} from "./gateway";
import { loadSystemPrompt } from "./systemPrompt";
import { ensureGateway } from "./gatewayProcess";
import { Sidebar } from "./components/Sidebar";
import { MessageList } from "./components/Messages";
import { PermissionPrompt } from "./components/PermissionPrompt";
import { BotSetup } from "./components/BotSetup";
import { ModelPicker } from "./components/ModelPicker";
import { Composer } from "./components/Composer";
import { CompletionMenu } from "./components/CompletionMenu";
import { SettingsPanel } from "./components/SettingsPanel";
import { HomeScreen } from "./components/HomeScreen";
import {
  CommandPalette,
  type PaletteCommand,
} from "./components/CommandPalette";
import {
  applyTheme,
  THEME,
  THEME_OPTIONS,
  themeLabel,
} from "./theme";
import { loadSettings, saveSettings, type TuiSettings } from "./settings";
import {
  commandCompletions,
  fileCompletions,
  fileQuery,
  slashQuery,
  type CompletionItem,
} from "./completions";
import {
  visibleSidebarEntries,
  type ChatMessage,
} from "./types";

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

const IDLE = {
  face: ":P",
  detail: "ready · ctrl+x l bots · /help · /quit",
};

const HELP = [
  "commands:",
  "  /bot set \"name\"  switch bot        /bot create   new bot",
  "  /bot \"name\"      switch bot        /bots         list bots",
  "  /model [name]      pick model        /setup        create a bot",
  "  /theme [name]      switch theme      /voice        toggle voice mode",
  "  /apps [connect x]   manage app logins /login <app>  connect an app",
  "  /clear             clear chat        /status       show status",
  "  /retry             resend last       /quit         exit",
].join("\n");

let nextId = 0;
const newId = () => `m${(nextId += 1)}`;

function toolDetail(argumentsValue: unknown): string | undefined {
  if (!argumentsValue || typeof argumentsValue !== "object") return undefined;
  const record = argumentsValue as Record<string, unknown>;
  for (const key of ["command", "task", "app", "url", "query"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      const text = value.trim();
      return text.length > 100 ? `${text.slice(0, 97)}…` : text;
    }
  }
  const json = JSON.stringify(argumentsValue);
  if (!json || json === "{}") return undefined;
  return json.length > 100 ? `${json.slice(0, 97)}…` : json;
}

function connectionToolkit(connection: ComposioConnection): string {
  const toolkit = connection.toolkit;
  if (typeof toolkit === "string") return toolkit;
  if (toolkit && typeof toolkit === "object") {
    const record = toolkit as Record<string, unknown>;
    for (const key of ["slug", "name", "id"]) {
      if (typeof record[key] === "string") return record[key] as string;
    }
  }
  return typeof connection.name === "string" ? connection.name : "";
}

function toolError(call: Record<string, unknown>): string | undefined {
  if (!call.is_error) return undefined;
  const result = call.result;
  if (result && typeof result === "object") {
    const error = (result as Record<string, unknown>).error;
    if (typeof error === "string" && error.trim()) {
      const text = error.trim();
      return text.length > 100 ? `${text.slice(0, 97)}…` : text;
    }
  }
  return "tool call failed";
}

const DIM = TextAttributes.DIM;
const isReturnKey = (key: KeyEvent) =>
  key.name === "return" || key.name === "kpenter" || key.name === "linefeed";

export default function App() {
  const renderer = useRenderer();
  const { width: columns, height: rows } = useTerminalDimensions();
  const exit = useCallback(() => {
    renderer.destroy();
    void renderer.closed.then(() => process.exit(0));
  }, [renderer]);
  const basePrompt = useRef(loadSystemPrompt()).current;

  const [bots, setBots] = useState<Bot[]>([]);
  const [activeBotName, setActiveBotName] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState(IDLE);
  const [gatewayOk, setGatewayOk] = useState<boolean | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [focus, setFocus] = useState<"composer" | "list" | "model">("composer");
  const [cursor, setCursor] = useState(0);
  const [model, setModel] = useState(() => loadModel());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [pendingPermission, setPendingPermission] =
    useState<PermissionRequest | null>(null);
  const [controlling, setControlling] = useState(false);
  const [spinnerFrame, setSpinnerFrame] = useState(0);
  const [connectedApps, setConnectedApps] = useState<string[]>([]);
  const [completionItems, setCompletionItems] = useState<CompletionItem[]>([]);
  const [completionIndex, setCompletionIndex] = useState(0);
  const completionDismissed = useRef("");
  const [settings, setSettings] = useState<TuiSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [voiceMode, setVoiceMode] = useState(false);

  useEffect(() => {
    if (input === completionDismissed.current) {
      setCompletionItems([]);
      return;
    }
    const slash = slashQuery(input);
    if (slash !== null) {
      setCompletionItems(commandCompletions(slash));
      setCompletionIndex(0);
      return;
    }
    const file = fileQuery(input);
    if (file) {
      setCompletionItems(
        fileCompletions(process.cwd(), file.query),
      );
      setCompletionIndex(0);
      return;
    }
    setCompletionItems([]);
  }, [input]);

  const acceptCompletion = useCallback(() => {
    const item = completionItems[completionIndex];
    if (!item) return;
    const slash = slashQuery(input);
    if (slash !== null) {
      setInput(item.value);
    } else {
      const file = fileQuery(input);
      if (file) {
        setInput(
          `${input.slice(0, file.start)}@${item.value.replace(/^@/, "")}`,
        );
      }
    }
    setCompletionItems([]);
  }, [completionIndex, completionItems, input]);

  const historyRef = useRef<InputItem[]>([]);
  const toolIdsRef = useRef<Map<string, string>>(new Map());
  const busyRef = useRef(false);
  const conversationRef = useRef(0);
  const lastPromptRef = useRef("");
  const focusRef = useRef(focus);
  focusRef.current = focus;
  const chordRef = useRef(0);
  const cwdLabel = useMemo(() => {
    let path = process.cwd();
    const home = homedir();
    if (path === home || path.startsWith(`${home}/`)) {
      path = `~${path.slice(home.length)}`;
    }
    try {
      const branch = execSync("git rev-parse --abbrev-ref HEAD", {
        cwd: process.cwd(),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (branch) return `${path}:${branch}`;
    } catch {
      // Not a git repository.
    }
    return path;
  }, []);

  const entries = useMemo(
    () => visibleSidebarEntries(bots, search),
    [bots, search],
  );

  const [catalogModels, setCatalogModels] = useState<string[]>([]);

  const activeBot =
    bots.find(
      (bot) =>
        bot.enabled &&
        bot.name.trim().toLocaleLowerCase() ===
          (activeBotName ?? "").toLocaleLowerCase(),
    ) ?? null;

  const modelOptions = useMemo(() => {
    if (activeBot?.cli === "opencode") {
      const opencodeModels = catalogModels.filter((id) =>
        id.startsWith("opencode/"),
      );
      if (opencodeModels.length) {
        return model && !opencodeModels.includes(model)
          ? [model, ...opencodeModels]
          : opencodeModels;
      }
    }
    const base =
      model &&
      !(CODEX_MODELS as readonly string[]).includes(model) &&
      !(PROVIDER_MODELS as readonly string[]).includes(model)
        ? [model, ...CODEX_MODELS, ...PROVIDER_MODELS]
        : [...CODEX_MODELS, ...PROVIDER_MODELS];
    const extra = catalogModels.filter((id) => !base.includes(id));
    return extra.length ? [...base, ...extra] : base;
  }, [activeBot?.cli, model, catalogModels]);

  useEffect(() => {
    setCursor((current) => Math.min(current, entries.length - 1));
  }, [entries.length]);

  const refreshApps = useCallback(async () => {
    try {
      const connections = await listComposioConnections();
      const slugs = connections
        .map(connectionToolkit)
        .filter((slug) => slug.length > 0);
      setConnectedApps(slugs);
      return slugs;
    } catch {
      return [];
    }
  }, []);

  const instructions = activeBot
    ? botPrompt(activeBot)
    : settings.systemPromptPath
      ? loadSystemPrompt(settings.systemPromptPath)
      : basePrompt;

  const allowedToolIds = activeBot?.allowedTools?.length
    ? activeBot.allowedTools
    : [...BOT_TOOL_IDS];
  const botApps = activeBot?.allowedComposioApps ?? ["*"];
  const specificApps = botApps.filter((app) => app !== "*");
  const composioToolkits = specificApps.length
    ? specificApps
    : botApps.includes("*")
      ? connectedApps
      : [];

  const agentConfig: AgentConfig = {
    cli: activeBot?.cli ?? inferCli(model),
    model: model || activeBot?.model || "",
    allowedTools: allowedToolIds,
    permissionMode: activeBot?.permissionMode ?? "always_ask",
    allowedComposioTools: activeBot?.allowedComposioTools ?? ["*"],
    allowedMcpServers: activeBot?.allowedMcpServers ?? [],
    composioEnabled:
      allowedToolIds.includes("integrations") && composioToolkits.length > 0,
    composioToolkits,
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let ok = await checkGateway();
      if (!ok && !cancelled) {
        setActivity({ face: SPINNER[0], detail: "Starting gateway…" });
        const result = await ensureGateway();
        ok = result.ok;
        if (!ok && !cancelled) {
          setActivity({
            face: ":(",
            detail: `Gateway failed — ${result.message ?? "unknown error"}`,
          });
        }
      }
      if (cancelled) return;
      setGatewayOk(ok);
      if (ok) {
        void refreshApps();
        void fetchModelCatalog().then((ids) => {
          if (!cancelled) setCatalogModels(ids);
        });
        void listAgents()
          .then((agents) => {
            if (cancelled) return;
            const next = agents.map(agentToBot);
            setBots(next);
            if (!next.length) {
              setSetupOpen(true);
              return;
            }
            const initial =
              next.find((bot) => bot.isChiefOfStaff) ??
              next.find((bot) => bot.cli === "opencode") ??
              next[0];
            if (initial) {
              setActiveBotName(initial.name);
              if (initial.model) setModel(initial.model);
            }
          })
          .catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshApps]);

  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(
      () => setSpinnerFrame((frame) => (frame + 1) % SPINNER.length),
      90,
    );
    return () => clearInterval(timer);
  }, [busy]);

  const updateMessage = useCallback(
    (id: string, patch: Partial<ChatMessage>) => {
      setMessages((prev) =>
        prev.map((message) =>
          message.id === id
            ? ({ ...message, ...patch } as ChatMessage)
            : message,
        ),
      );
    },
    [],
  );

  const postInfo = useCallback((text: string) => {
    setMessages((prev) => [...prev, { id: newId(), kind: "info", text }]);
  }, []);

  const resetConversation = useCallback(() => {
    conversationRef.current += 1;
    historyRef.current = [];
    setMessages([]);
    setPendingPermission(null);
  }, []);

  const selectBot = useCallback(
    (bot: Bot) => {
      if (!bot.enabled) {
        setActivity({ face: ":(", detail: `Bot "${bot.name}" is disabled` });
        return;
      }
      setActiveBotName(bot.name.trim());
      if (bot.model) setModel(bot.model);
      setActivity({ face: ":)", detail: `Agent switched to "${bot.name}"` });
    },
    [],
  );

  const applyModel = useCallback((next: string) => {
    saveModel(next);
    setModel(next);
    setFocus("composer");
  }, []);

  const changeSettings = useCallback(
    (next: TuiSettings) => {
      applyTheme(next.theme);
      renderer.setBackgroundColor(THEME.background);
      setSettings(next);
      saveSettings(next);
    },
    [renderer],
  );

  const botsInfo = useCallback(() => {
    const enabled = bots.filter((bot) => bot.enabled);
    return enabled.length
      ? enabled
          .map(
            (bot) =>
              `• ${bot.name} — /${bot.command || "bot"}${bot.model ? ` · ${bot.model}` : ""}`,
          )
          .join("\n")
      : "no bots yet — /setup to create one";
  }, [bots]);

  const openModelPicker = useCallback(() => {
    setFocus("model");
  }, []);

  const send = useCallback(
    async (prompt: string) => {
      const text = prompt.trim();
      if (!text) return;
      if (text === "/quit") {
        exit();
        return;
      }
      const botCommand = /^\/bot(?:\s+(.+))?$/i.exec(text);
      if (botCommand) {
        const rest = botCommand[1]?.trim() ?? "";
        setInput("");
        if (!rest) {
          postInfo(botsInfo());
          return;
        }
        if (/^(?:create|new|setup)$/i.test(rest)) {
          setSetupOpen(true);
          return;
        }
        const target =
          /^(?:set|use|switch)\s+(.+)$/i.exec(rest)?.[1] ?? rest;
        const name = target.trim().replace(/^"|"$/g, "");
        const bot = findBot(name, bots);
        if (!bot) {
          const available =
            bots
              .filter((item) => item.enabled)
              .map((item) => `"${item.name}"`)
              .join(", ") || "none";
          setActivity({
            face: ":(",
            detail: `Use /bot set "name" · available: ${available}`,
          });
        } else {
          selectBot(bot);
        }
        return;
      }
      const modelCommand = /^\/model(?:\s+(.+))?$/i.exec(text);
      if (modelCommand) {
        const requested = modelCommand[1]?.trim();
        setInput("");
        if (requested) {
          const match = modelOptions.find(
            (item) =>
              item.toLocaleLowerCase() === requested.toLocaleLowerCase(),
          );
          applyModel(match ?? requested);
        } else {
          openModelPicker();
        }
        return;
      }
      const themeCommand = /^\/theme(?:\s+(.+))?$/i.exec(text);
      if (themeCommand) {
        const requested = themeCommand[1]?.trim();
        setInput("");
        if (!requested) {
          postInfo(
            THEME_OPTIONS.map(
              (option) =>
                `• ${option.id} — ${option.label}${
                  option.id === settings.theme ? " (current)" : ""
                }`,
            ).join("\n"),
          );
          return;
        }
        const match = THEME_OPTIONS.find(
          (option) =>
            option.id.toLocaleLowerCase() === requested.toLocaleLowerCase() ||
            option.label.toLocaleLowerCase() === requested.toLocaleLowerCase(),
        );
        if (!match) {
          setActivity({
            face: ":(",
            detail: `Unknown theme — ${THEME_OPTIONS.map((o) => o.id).join(", ")}`,
          });
          return;
        }
        changeSettings({ ...settings, theme: match.id });
        setActivity({ face: ":)", detail: `Theme: ${match.label}` });
        return;
      }
      if (text === "/settings") {
        setInput("");
        setSettingsOpen(true);
        return;
      }
      if (text === "/setup") {
        setSetupOpen(true);
        setInput("");
        return;
      }
      const appsCommand = /^\/(?:apps|login)(?:\s+(.+))?$/i.exec(text);
      if (appsCommand) {
        const rest = appsCommand[1]?.trim() ?? "";
        setInput("");
        const connectMatch = /^(?:connect|login|add)\s+(.+)$/i.exec(rest);
        const findMatch = /^find\s+(.+)$/i.exec(rest);
        if (connectMatch) {
          const slug = connectMatch[1].trim().toLocaleLowerCase();
          void (async () => {
            try {
              const result = await authorizeComposioToolkit(slug);
              if (result.redirect_url) {
                openExternalUrl(result.redirect_url);
                postInfo(
                  `sign-in opened for ${slug} — finish connecting in the browser`,
                );
              } else {
                postInfo(`no sign-in URL returned for ${slug}`);
              }
              await refreshApps();
            } catch (error) {
              setActivity({
                face: ":(",
                detail: `apps: ${error instanceof Error ? error.message : String(error)}`,
              });
            }
          })();
          return;
        }
        if (findMatch) {
          const query = findMatch[1].trim();
          void (async () => {
            try {
              const toolkits = await listComposioToolkits(query);
              const names = toolkits
                .map((item) => {
                  for (const key of ["slug", "name", "id"]) {
                    const value = item[key];
                    if (typeof value === "string" && value.trim()) {
                      return value.trim();
                    }
                  }
                  return "";
                })
                .filter(Boolean);
              postInfo(
                names.length
                  ? names.slice(0, 20).join("\n")
                  : `no apps found for "${query}"`,
              );
            } catch (error) {
              setActivity({
                face: ":(",
                detail: `apps: ${error instanceof Error ? error.message : String(error)}`,
              });
            }
          })();
          return;
        }
        void (async () => {
          try {
            const connections = await listComposioConnections();
            const slugs = connections
              .map(connectionToolkit)
              .filter((slug) => slug.length > 0);
            setConnectedApps(slugs);
            postInfo(
              connections.length
                ? connections
                    .map(
                      (connection) =>
                        `• ${connectionToolkit(connection) || "app"} — ${connection.status ?? "connected"}`,
                    )
                    .join("\n")
                : "no apps connected — /apps connect <app> or /apps find <name>",
            );
          } catch (error) {
            postInfo(
              `apps unavailable: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        })();
        return;
      }
      if (text === "/help" || text === "--help" || text === "-h") {
        setInput("");
        postInfo(HELP);
        return;
      }
      if (text === "/clear") {
        setInput("");
        resetConversation();
        setActivity({ face: ":)", detail: "conversation cleared" });
        return;
      }
      if (text === "/bots") {
        setInput("");
        postInfo(botsInfo());
        return;
      }
      if (text === "/status") {
        setInput("");
        const gateway =
          gatewayOk === null ? "starting…" : gatewayOk ? "online" : "offline";
        postInfo(
          [
            `gateway: ${gateway}`,
            `assistant: ${activeBot ? `"${activeBot.name}"` : "none"}`,
            `model: ${model || activeBot?.model || ""}`,
            `cli: ${activeBot?.cli ?? inferCli(model)}`,
            `permission mode: ${agentConfig.permissionMode ?? "always_ask"}`,
          ].join("\n"),
        );
        return;
      }
      if (text === "/retry") {
        setInput("");
        const last = lastPromptRef.current;
        if (last) {
          void send(last);
        } else {
          setActivity({ face: ":(", detail: "nothing to retry" });
        }
        return;
      }
      if (text === "/voice") {
        setInput("");
        setVoiceMode(!voiceMode);
        setActivity({
          face: voiceMode ? ":)" : "🎤",
          detail: voiceMode ? "Voice mode off" : "Voice mode on (Gemini Live)",
        });
        return;
      }

      if (busyRef.current) {
        setActivity({ face: SPINNER[0], detail: "Still working…" });
        return;
      }
      if (gatewayOk === false) {
        setActivity({
          face: ":(",
          detail: "Gateway unavailable — restart the TUI to retry startup",
        });
        return;
      }

      setInput("");
      busyRef.current = true;
      setBusy(true);
      setActivity({ face: SPINNER[0], detail: "Thinking…" });
      const conversation = conversationRef.current;
      lastPromptRef.current = text;

      const userItem: InputItem = {
        role: "user",
        content: [{ type: "input_text", text }],
      };
      const assistantItem: InputItem = {
        role: "assistant",
        content: [{ type: "output_text", text: "" }],
      };
      const assistantId = newId();
      setMessages((prev) => [
        ...prev,
        { id: newId(), kind: "user", text },
        { id: assistantId, kind: "assistant", text: "" },
      ]);

      let assistantText = "";
      let completed = false;
      const startedAt = Date.now();
      const responseLabel = `${activeBot?.name ?? "No bot"} · ${formatModelLabel(model || activeBot?.model || "")}`;
      const updateAssistant = (next: string) => {
        assistantText = next;
        updateMessage(assistantId, { text: next });
      };

      try {
        for await (const event of streamResponse(
          {
            instructions,
            input: [...historyRef.current, userItem],
            memo_agent: agentConfig,
          },
        )) {
          const type = event.type;
          if (type === "response.output_text.delta") {
            const delta = event.delta;
            if (typeof delta === "string") {
              updateAssistant(assistantText + delta);
              setActivity({ face: SPINNER[0], detail: "Writing…" });
            }
          } else if (type === "memo.tool_call.started") {
            const call = (event.tool_call ?? {}) as Record<string, unknown>;
            const callId = String(call.id ?? "tool");
            const name = String(call.name ?? "tool");
            setActivity({ face: SPINNER[0], detail: `Running ${name}…` });
            if (name === "control_computer") setControlling(true);
            const toolId = newId();
            toolIdsRef.current.set(callId, toolId);
            setMessages((prev) => [
              ...prev,
              {
                id: toolId,
                kind: "tool",
                name,
                status: "running",
                detail: toolDetail(call.arguments),
              },
            ]);
          } else if (type === "memo.tool_call.completed") {
            const call = (event.tool_call ?? {}) as Record<string, unknown>;
            const callId = String(call.id ?? "tool");
            const toolId = toolIdsRef.current.get(callId);
            if (toolId) {
              updateMessage(toolId, {
                status: call.is_error ? "failed" : "completed",
                error: toolError(call),
              } as Partial<ChatMessage>);
            }
            if (call.name === "control_computer") setControlling(false);
            setActivity({ face: SPINNER[0], detail: "Thinking…" });
          } else if (type === "memo.permission.requested") {
            const permission = (event.permission ?? {}) as Record<
              string,
              unknown
            >;
            const callId = String(permission.tool_call_id ?? "");
            const toolId = callId ? toolIdsRef.current.get(callId) : undefined;
            if (toolId) {
              updateMessage(toolId, {
                status: "needs-permission",
              } as Partial<ChatMessage>);
            }
            setPendingPermission({
              id: String(permission.id ?? ""),
              command: String(permission.command ?? ""),
              cwd: String(permission.cwd ?? ""),
              kind: String(permission.kind ?? "computer_control"),
              tool_call_id: callId || undefined,
            });
            setActivity({ face: "?", detail: "Waiting for permission…" });
          } else if (type === "response.completed") {
            completed = true;
            setActivity({ face: SPINNER[0], detail: "Finishing…" });
          } else if (type === "error") {
            const error = event.error as { message?: string } | undefined;
            throw new Error(error?.message ?? "Model stream failed.");
          }
        }
        if (!completed) {
          throw new Error("The model stream ended before completing.");
        }
        assistantItem.content[0].text = assistantText;
        if (conversationRef.current === conversation) {
          historyRef.current = [...historyRef.current, userItem, assistantItem];
        }
        const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
        updateMessage(assistantId, {
          meta: `${responseLabel} · ${seconds}s`,
        } as Partial<ChatMessage>);
        setActivity({ face: ":)", detail: "Done" });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        updateMessage(assistantId, {
          kind: "error",
          text: `Error: ${message}`,
        } as Partial<ChatMessage>);
        setActivity({ face: ":(", detail: "Error" });
      } finally {
        setControlling(false);
        busyRef.current = false;
        setBusy(false);
      }
    },
    [
      activeBot,
      agentConfig,
      applyModel,
      bots,
      botsInfo,
      exit,
      gatewayOk,
      instructions,
      model,
      modelOptions,
      openModelPicker,
      postInfo,
      changeSettings,
      refreshApps,
      resetConversation,
      selectBot,
      settings,
      updateMessage,
    ],
  );

  const choosePermission = useCallback(
    async (allowed: boolean) => {
      const permission = pendingPermission;
      if (!permission) return;
      setPendingPermission(null);
      try {
        await resolvePermission(permission.id, allowed);
      } catch {
        // The gateway may have already resolved or expired the request.
      }
      const toolId = permission.tool_call_id
        ? toolIdsRef.current.get(permission.tool_call_id)
        : undefined;
      if (toolId) {
        updateMessage(toolId, {
          status: allowed ? "approved" : "denied",
        } as Partial<ChatMessage>);
      }
    },
    [pendingPermission, updateMessage],
  );

  const selectEntry = useCallback(
    (index: number) => {
      const entry = entries[index];
      if (!entry) return;
      selectBot(entry.bot);
      setSidebarOpen(false);
      setFocus("composer");
    },
    [entries, selectBot],
  );

  const newChat = useCallback(() => {
    resetConversation();
    setInput("");
    setSidebarOpen(false);
    setPaletteOpen(false);
    setFocus("composer");
  }, [resetConversation]);

  const focusSidebar = useCallback(() => {
    setSidebarOpen(true);
    setFocus("list");
    const active = entries.findIndex(
      (entry) =>
        activeBotName !== null &&
        entry.bot.name.trim().toLocaleLowerCase() ===
          activeBotName.toLocaleLowerCase(),
    );
    setCursor(active >= 0 ? active : 0);
  }, [activeBotName, entries]);

  const toggleSidebar = useCallback(() => {
    if (sidebarOpen && focus === "list") {
      setSidebarOpen(false);
      setFocus("composer");
      return;
    }
    focusSidebar();
  }, [focus, focusSidebar, sidebarOpen]);

  const cycleAgent = useCallback(() => {
    if (!entries.length) return;
    const current = entries.findIndex(
      (entry) =>
        activeBotName !== null &&
        entry.bot.name.trim().toLocaleLowerCase() ===
          activeBotName.toLocaleLowerCase(),
    );
    const next = entries[(current + 1) % entries.length];
    if (!next) return;
    selectBot(next.bot);
    setActivity({
      face: ":)",
      detail: `Agent: ${next.name}`,
    });
  }, [activeBotName, entries, selectBot]);

  useKeyboard((key) => {
    if (settingsOpen || setupOpen || paletteOpen) return;
    if (focusRef.current === "model") return;
    if (pendingPermission) {
      if (isReturnKey(key) || key.name === "y") {
        key.preventDefault();
        void choosePermission(true);
      } else if (key.name === "escape" || key.name === "n") {
        key.preventDefault();
        void choosePermission(false);
      }
      return;
    }
    const now = Date.now();
    if (key.ctrl && key.name === "x") {
      key.preventDefault();
      chordRef.current = now;
      return;
    }
    if (chordRef.current && now - chordRef.current < 1500) {
      chordRef.current = 0;
      if (key.name === "n") {
        key.preventDefault();
        newChat();
        return;
      }
      if (key.name === "m") {
        key.preventDefault();
        openModelPicker();
        return;
      }
      if (key.name === "l") {
        key.preventDefault();
        toggleSidebar();
        return;
      }
    }
    if (key.ctrl && key.name === "p") {
      key.preventDefault();
      setPaletteOpen(true);
      return;
    }
    if (key.name === "tab" && key.shift) {
      key.preventDefault();
      cycleAgent();
      return;
    }
    if (focusRef.current === "list") {
      if (key.name === "up") {
        key.preventDefault();
        setCursor((current) => Math.max(0, current - 1));
        return;
      }
      if (key.name === "down") {
        key.preventDefault();
        setCursor((current) => Math.min(entries.length - 1, current + 1));
        return;
      }
      if (isReturnKey(key)) {
        key.preventDefault();
        selectEntry(cursor);
        return;
      }
      if (key.name === "escape") {
        key.preventDefault();
        setSidebarOpen(false);
        setFocus("composer");
        return;
      }
      if (key.name === "backspace") {
        key.preventDefault();
        setSearch((current) => current.slice(0, -1));
        setCursor(0);
        return;
      }
      if (!key.ctrl && !key.meta && !key.super && key.name === "space") {
        key.preventDefault();
        setSearch((current) => `${current} `);
        setCursor(0);
        return;
      }
      if (
        key.sequence.length === 1 &&
        !key.ctrl &&
        !key.meta &&
        !key.super
      ) {
        key.preventDefault();
        setSearch((current) => current + key.sequence);
        setCursor(0);
      }
      return;
    }
    if (completionItems.length) {
      if (key.name === "up") {
        key.preventDefault();
        setCompletionIndex(
          (index) => (index - 1 + completionItems.length) % completionItems.length,
        );
        return;
      }
      if (key.name === "down") {
        key.preventDefault();
        setCompletionIndex((index) => (index + 1) % completionItems.length);
        return;
      }
      if (key.name === "tab") {
        key.preventDefault();
        acceptCompletion();
        return;
      }
      if (key.name === "escape") {
        key.preventDefault();
        completionDismissed.current = input;
        setCompletionItems([]);
        return;
      }
    }
    if (key.name === "tab") {
      key.preventDefault();
    }
  });

  const createBot = useCallback(
    (bot: {
      name: string;
      command: string;
      instructions: string;
      model: string;
      apps: string;
    }) => {
      void (async () => {
        const apps = bot.apps
          .split(",")
          .map((app) => app.trim().toLocaleLowerCase())
          .filter(Boolean);
        const name = bot.name.trim();
        const model = bot.model.trim();
        try {
          const chosenModel = model || "opencode/muse-ember-1.1-free";
          await createAgent({
            name,
            role: "Bot",
            instructions: bot.instructions,
            color: "var(--primary)",
            cli: inferCli(chosenModel),
            model: chosenModel,
            computerTarget: "host",
            bot: newBotConfig(
              name,
              bot.command,
              bot.instructions,
              model,
              apps.length ? apps : ["*"],
            ),
          });
        } catch (reason) {
          setActivity({
            face: ":(",
            detail:
              reason instanceof Error
                ? reason.message
                : "Could not create the bot.",
          });
          return;
        }
        try {
          setBots((await listAgents()).map(agentToBot));
        } catch {
          // The bot was created; a stale list refreshes on next launch.
        }
        setSetupOpen(false);
        setFocus("composer");
        setActiveBotName(name);
        if (model) setModel(model);
        resetConversation();
        setActivity({ face: ":)", detail: `Bot "${name}" is ready` });
      })();
    },
    [resetConversation],
  );

  const paletteCommands: PaletteCommand[] = [
    {
      id: "new-chat",
      section: "Suggested",
      label: "New chat",
      hint: "ctrl+x n",
      run: newChat,
    },
    {
      id: "switch-agent",
      section: "Suggested",
      label: "Switch bot",
      hint: "ctrl+x l",
      run: focusSidebar,
    },
    {
      id: "switch-model",
      section: "Suggested",
      label: "Switch model",
      hint: "ctrl+x m",
      run: openModelPicker,
    },
    {
      id: "connect-app",
      section: "Suggested",
      label: "Connect an integration",
      run: () => {
        setInput("");
        void send("/apps");
      },
    },
    {
      id: "settings",
      section: "Suggested",
      label: "Open settings",
      run: () => setSettingsOpen(true),
    },
    {
      id: "create-agent",
      section: "System",
      label: "Create an agent",
      run: () => setSetupOpen(true),
    },
    {
      id: "help",
      section: "System",
      label: "Show commands",
      run: () => postInfo(HELP),
    },
    {
      id: "clear",
      section: "System",
      label: "Clear chat",
      run: newChat,
    },
    {
      id: "quit",
      section: "System",
      label: "Quit",
      run: exit,
    },
  ];

  const showChat = messages.length > 0 || busy;
  const sidebarWidth = sidebarOpen
    ? Math.min(32, Math.max(24, Math.floor(columns * 0.3)))
    : 0;
  const mainWidth = Math.max(24, columns - sidebarWidth - 2);
  const chatWidth = Math.max(20, mainWidth - 2);
  const chatHeight = Math.max(4, rows - 9);
  const effectiveModel = model || activeBot?.model || "";
  const panelOpen =
    settingsOpen ||
    setupOpen ||
    focus === "model" ||
    paletteOpen ||
    pendingPermission !== null;
  const composerWidth =
    showChat || panelOpen ? mainWidth : Math.min(76, mainWidth);
  const composerMeta = `${activeBot?.name ?? "No bot"} · ${formatModelLabel(effectiveModel)}`;
  const composerStatus = busy
    ? `${SPINNER[spinnerFrame % SPINNER.length]} ${activity.detail}`
    : controlling
      ? "controlling"
      : undefined;

  return (
    <box
      flexDirection="row"
      width="100%"
      height="100%"
      backgroundColor={THEME.background}
    >
      {sidebarOpen && (
        <box
          flexDirection="column"
          borderStyle="single"
          border={["right"]}
          borderColor={THEME.border}
          width={sidebarWidth}
          flexShrink={0}
          backgroundColor={THEME.panel}
        >
          <Sidebar
            entries={entries}
            activeBotName={activeBotName}
            search={search}
            cursor={cursor}
            listFocused={focus === "list"}
            busy={busy}
            spinnerFrame={spinnerFrame}
            width={sidebarWidth - 1}
          />
        </box>
      )}
      <box
        flexDirection="column"
        flexGrow={1}
        height="100%"
        paddingX={1}
        minWidth={0}
      >
        {showChat && (
          <box flexDirection="row" flexShrink={0} marginBottom={1}>
            <text fg={THEME.primary}>{"• "}</text>
            <text fg={THEME.text} wrapMode="none">
              {activeBot?.name ?? "No bot"}
            </text>
            <box flexGrow={1} />
            <text fg={THEME.muted} wrapMode="none">
              {"+ new"}
            </text>
          </box>
        )}
        {gatewayOk === false && showChat && (
          <text fg={THEME.error} wrapMode="word" flexShrink={0}>
            {"gateway unavailable — restart the TUI to retry startup"}
          </text>
        )}
        <box
          flexDirection="column"
          flexGrow={1}
          overflow="hidden"
          minHeight={0}
        >
          {settingsOpen ? (
            <SettingsPanel
              settings={settings}
              onChange={changeSettings}
              onClose={() => setSettingsOpen(false)}
            />
          ) : setupOpen ? (
            <BotSetup
              defaultModel={model}
              onCreate={createBot}
              onSkip={() => {
                setSetupOpen(false);
                setFocus("composer");
              }}
            />
          ) : focus === "model" ? (
            <ModelPicker
              models={modelOptions}
              selected={model}
              width={Math.min(64, Math.max(36, mainWidth - 4))}
              onPick={(next) => applyModel(next)}
              onClose={() => setFocus("composer")}
            />
          ) : paletteOpen ? (
            <CommandPalette
              commands={paletteCommands}
              width={Math.min(68, Math.max(40, mainWidth - 4))}
              onClose={() => {
                setPaletteOpen(false);
                setFocus("composer");
              }}
            />
          ) : !showChat ? (
            <HomeScreen
              gatewayOk={gatewayOk}
              setupHint={bots.length === 0}
            />
          ) : (
            <MessageList
              messages={messages}
              width={chatWidth}
              height={chatHeight}
            />
          )}
        </box>
        {pendingPermission && (
          <PermissionPrompt permission={pendingPermission} />
        )}
        {!paletteOpen &&
          focus !== "model" &&
          !settingsOpen &&
          !setupOpen && (
            <CompletionMenu
              items={completionItems}
              selected={completionIndex}
            />
          )}
        <Composer
          input={input}
          onChange={(value) => {
            completionDismissed.current = "";
            setInput(value);
          }}
          onSubmit={(value) => {
            if (completionItems.length) acceptCompletion();
            else void send(value);
          }}
          focused={
            focus === "composer" &&
            !setupOpen &&
            !settingsOpen &&
            !paletteOpen &&
            !pendingPermission
          }
          busy={busy}
          blocked={setupOpen || settingsOpen || focus === "model" || paletteOpen}
          width={composerWidth}
          meta={composerMeta}
          status={composerStatus}
        />
        <box
          flexDirection="row"
          width={mainWidth}
          alignSelf="center"
          flexShrink={0}
          marginTop={1}
        >
          <text fg={THEME.muted} attributes={DIM} wrapMode="none">
            {cwdLabel}
          </text>
          <box flexGrow={1} />
          <text fg={THEME.muted} attributes={DIM} wrapMode="none">
            {"ctrl+x l bots  shift+tab cycle  ctrl+p commands"}
          </text>
        </box>
      </box>
    </box>
  );
}
