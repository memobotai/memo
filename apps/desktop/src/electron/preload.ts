import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("desktopApi", {
  platform: process.platform,
  updates: {
    check: () => ipcRenderer.invoke("update:check"),
    install: () => ipcRenderer.invoke("update:install"),
  },
  windowControls: {
    minimize: () => ipcRenderer.send("window:minimize"),
    toggleMaximize: () => ipcRenderer.send("window:toggle-maximize"),
    close: () => ipcRenderer.send("window:close"),
    getTitlebarMode: () => ipcRenderer.invoke("window:titlebar-mode"),
    getTitlebarModeSync: () => ipcRenderer.sendSync("window:titlebar-mode-sync"),
    setTitlebarMode: (mode: "custom" | "native") => ipcRenderer.invoke("window:set-titlebar-mode", mode),
  },
  browserPanel: {
    start: () => ipcRenderer.invoke("browser-panel:start"),
    stop: () => ipcRenderer.send("browser-panel:stop"),
    command: (command: string, value?: string) =>
      ipcRenderer.invoke("browser-panel:command", command, value),
    input: (message: Record<string, unknown>) =>
      ipcRenderer.send("browser-panel:input", message),
    onState: (onState: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: unknown) =>
        onState(state);
      ipcRenderer.on("browser-panel:state", listener);
      return () => ipcRenderer.removeListener("browser-panel:state", listener);
    },
    onFrame: (onFrame: (frame: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, frame: unknown) =>
        onFrame(frame);
      ipcRenderer.on("browser-panel:frame", listener);
      return () => ipcRenderer.removeListener("browser-panel:frame", listener);
    },
  },
  streamChat: (
    request: {
      id: string;
      agent: {
        cli: string;
        model: string;
        composioEnabled: boolean;
        composioUserId: string;
        composioToolkits: readonly string[];
        allowedTools?: readonly string[];
        permissionMode: "full_access" | "approve_for_me" | "always_ask";
        thinkingMode?: "off" | "low" | "medium" | "high";
        allowedComposioTools: readonly string[];
        allowedMcpServers: readonly string[];
      };
      messages: Array<{
        role: "system" | "user" | "assistant";
        content:
          | string
          | Array<
              | { type: "text"; text: string }
              | { type: "image_url"; image_url: { url: string } }
              | {
                  type: "file";
                  file: { filename: string; file_data: string };
                }
            >;
      }>;
    },
    onEvent: (event: unknown) => void,
  ) => {
    const listener = (_event: Electron.IpcRendererEvent, event: unknown) => {
      if (
        event &&
        typeof event === "object" &&
        "id" in event &&
        event.id === request.id
      ) {
        onEvent(event);
      }
    };
    ipcRenderer.on("chat:event", listener);
    ipcRenderer.send("chat:stream", request);
    return () => ipcRenderer.removeListener("chat:event", listener);
  },
  cancelChat: (requestId: string) => ipcRenderer.send("chat:cancel", requestId),
  models: {
    catalog: () => ipcRenderer.invoke("models:catalog"),
  },
  mcpServers: {
    list: () => ipcRenderer.invoke("mcp-servers:list"),
    create: (server: unknown) => ipcRenderer.invoke("mcp-servers:create", server),
    update: (serverId: string, changes: Record<string, unknown>) =>
      ipcRenderer.invoke("mcp-servers:update", serverId, changes),
    delete: (serverId: string) =>
      ipcRenderer.invoke("mcp-servers:delete", serverId),
  },
  agents: {
    list: () => ipcRenderer.invoke("agents:list"),
    backends: (options?: { fast?: boolean; refresh?: boolean }) =>
      ipcRenderer.invoke("agents:backends", options),
    openInstallGuide: (backendId: string) =>
      ipcRenderer.invoke("agents:open-install-guide", backendId),
    signIn: (backendId: string) =>
      ipcRenderer.invoke("agents:sign-in", backendId),
    uninstall: (backendId: string) =>
      ipcRenderer.invoke("agents:uninstall", backendId),
    create: (agent: unknown) => ipcRenderer.invoke("agents:create", agent),
    delete: (agentId: string) => ipcRenderer.invoke("agents:delete", agentId),
    update: (agentId: string, changes: Record<string, unknown>) =>
      ipcRenderer.invoke("agents:update", agentId, changes),
  },
  onPermissionRequest: (onRequest: (request: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, request: unknown) =>
      onRequest(request);
    ipcRenderer.on("permission:request", listener);
    return () => ipcRenderer.removeListener("permission:request", listener);
  },
  onPermissionResolved: (onResolved: (id: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, id: unknown) =>
      onResolved(id);
    ipcRenderer.on("permission:resolved", listener);
    return () => ipcRenderer.removeListener("permission:resolved", listener);
  },
  respondPermission: (response: { id: string; allowed: boolean }) =>
    ipcRenderer.send("permission:respond", response),
  getGatewayStatus: () => ipcRenderer.invoke("gateway:status"),
  getRealtimeUrl: () => ipcRenderer.invoke("gateway:realtime-url"),
  getSystemHealth: () => ipcRenderer.invoke("system:health"),
  openCodexHelp: () => ipcRenderer.invoke("auth:open-codex-help"),
  restartGateway: () => ipcRenderer.invoke("gateway:restart"),
  virtualDesktop: {
    get: (target: "local_vm" | "vps" = "local_vm") =>
      ipcRenderer.invoke("virtual-desktop:get", target),
    save: (settings: {
      target?: "local_vm" | "vps";
      endpoint: string;
      token?: string;
    }) => ipcRenderer.invoke("virtual-desktop:save", settings),
    start: () => ipcRenderer.invoke("virtual-desktop:start"),
    stop: (target: "local_vm" | "vps" = "local_vm") =>
      ipcRenderer.invoke("virtual-desktop:stop", target),
    open: (target: "local_vm" | "vps" = "local_vm") =>
      ipcRenderer.invoke("virtual-desktop:open", target),
    preview: (target: "local_vm" | "vps" = "local_vm") =>
      ipcRenderer.invoke("virtual-desktop:preview", target),
    setupVps: (settings: {
      host: string;
      user: string;
      port: number;
      identityFile?: string;
    }) => ipcRenderer.invoke("virtual-desktop:vps-setup", settings),
  },
  workspace: {
    get: () => ipcRenderer.invoke("workspace:get"),
    choose: () => ipcRenderer.invoke("workspace:choose"),
    checkpoint: (label: string) =>
      ipcRenderer.invoke("workspace:checkpoint", label),
  },
  resources: {
    get: () => ipcRenderer.invoke("resources:get"),
    set: (mode: "low" | "balanced" | "performance") =>
      ipcRenderer.invoke("resources:set", mode),
  },
  getComposioStatus: () => ipcRenderer.invoke("composio:status"),
  pairing: {
    createCode: () => ipcRenderer.invoke("pairing:create-code"),
    revoke: () => ipcRenderer.invoke("pairing:revoke"),
    listDevices: () => ipcRenderer.invoke("pairing:devices"),
    revokeDevice: (deviceId: string) =>
      ipcRenderer.invoke("pairing:revoke-device", deviceId),
  },
  getComposioToolkits: (search = "") =>
    ipcRenderer.invoke("composio:toolkits", search),
  getComposioConnections: () => ipcRenderer.invoke("composio:connections"),
  disconnectComposio: (connectionId: string) =>
    ipcRenderer.invoke("composio:disconnect", connectionId),
  getComposioKeyStatus: () => ipcRenderer.invoke("composio:key-status"),
  setComposioKey: (key: string) => ipcRenderer.invoke("composio:set-key", key),
  getGeminiKeyStatus: () => ipcRenderer.invoke("gemini:key-status"),
  setGeminiKey: (key: string) => ipcRenderer.invoke("gemini:set-key", key),
  getPhotonIdStatus: () => ipcRenderer.invoke("photon:id-status"),
  setPhotonId: (projectId: string) => ipcRenderer.invoke("photon:set-id", projectId),
  getPhotonKeyStatus: () => ipcRenderer.invoke("photon:key-status"),
  setPhotonKey: (key: string) => ipcRenderer.invoke("photon:set-key", key),
  getPhotonBot: () => ipcRenderer.invoke("photon:bot-status"),
  setPhotonBot: (botId: string) => ipcRenderer.invoke("photon:set-bot", botId),
  getPhotonAllowed: () => ipcRenderer.invoke("photon:allowed-status"),
  setPhotonAllowed: (entries: string[]) =>
    ipcRenderer.invoke("photon:set-allowed", entries),
  getTelegramTokenStatus: () => ipcRenderer.invoke("telegram:token-status"),
  setTelegramToken: (token: string) =>
    ipcRenderer.invoke("telegram:set-token", token),
  getTelegramBot: () => ipcRenderer.invoke("telegram:bot-status"),
  setTelegramBot: (botId: string) =>
    ipcRenderer.invoke("telegram:set-bot", botId),
  getTelegramAllowed: () => ipcRenderer.invoke("telegram:allowed-status"),
  setTelegramAllowed: (entries: string[]) =>
    ipcRenderer.invoke("telegram:set-allowed", entries),
  callMemoTool: (request: {
    tool: string;
    arguments: Record<string, unknown>;
    agent: Record<string, unknown>;
  }) => ipcRenderer.invoke("memo-tools:call", request),
  authorizeComposio: (toolkit: string) =>
    ipcRenderer.invoke("composio:authorize", toolkit),
  traceSpeech: (stage: string) => ipcRenderer.send("speech:trace", stage),
  prepareSpeech: () => ipcRenderer.invoke("speech:prepare"),
  transcribeSpeech: (request: {
    audio: string;
    mimeType: string;
    filename: string;
  }) => ipcRenderer.invoke("speech:transcribe", request),
  streamSpeech: (
    request: { id: string; text: string },
    onEvent: (event: unknown) => void,
  ) => {
    const listener = (_event: Electron.IpcRendererEvent, event: unknown) => {
      if (
        event &&
        typeof event === "object" &&
        "id" in event &&
        event.id === request.id
      ) {
        onEvent(event);
      }
    };
    ipcRenderer.on("speech:event", listener);
    ipcRenderer.send("speech:stream", request);
    return () => ipcRenderer.removeListener("speech:event", listener);
  },
  cancelSpeech: (requestId: string) =>
    ipcRenderer.send("speech:cancel", requestId),
  getEnvVar: (name: string) =>
    ipcRenderer.invoke("env:get", name),
  chatHistory: {
    getItem: (key: string) => ipcRenderer.invoke("chat-history:get", key),
    setItem: (key: string, value: string) =>
      ipcRenderer.invoke("chat-history:set", key, value),
    removeItem: (key: string) => ipcRenderer.invoke("chat-history:remove", key),
    version: () => ipcRenderer.invoke("chat-history:version"),
  },
});
