export {};

declare global {
  interface Window {
    desktopApi: {
      platform: NodeJS.Platform;
      updates: {
        check(): Promise<{
          available: boolean;
          currentVersion: string;
          latestVersion: string;
        }>;
        install(): Promise<void>;
      };
      windowControls: {
        minimize(): void;
        toggleMaximize(): void;
        close(): void;
        getTitlebarMode(): Promise<"custom" | "native">;
        getTitlebarModeSync(): "custom" | "native";
        setTitlebarMode(mode: "custom" | "native"): Promise<void>;
      };
      browserPanel: {
        start(): Promise<BrowserPanelState>;
        stop(): void;
        command(
          command: "back" | "forward" | "reload" | "home" | "navigate",
          value?: string,
        ): Promise<BrowserPanelState>;
        input(message: Record<string, unknown>): void;
        onState(onState: (state: BrowserPanelState) => void): () => void;
        onFrame(onFrame: (frame: BrowserPanelFrame) => void): () => void;
      };
      streamChat(
        request: {
          id: string;
          agent: {
            id?: string;
            name?: string;
            cli: string;
            model: string;
            composioEnabled: boolean;
            composioUserId: string;
            composioToolkits: readonly string[];
            computerTarget:
              | "auto"
              | "host"
              | "local_vm"
              | "vps"
              | "browser";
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
        onEvent: (event: ChatStreamEvent) => void,
      ): () => void;
      cancelChat(requestId: string): void;
      models: {
        catalog(): Promise<string[]>;
      };
      mcpServers: {
        list(): Promise<McpServerData[]>;
        create(server: NewMcpServerData): Promise<McpServerData>;
        update(
          serverId: string,
          changes: Partial<NewMcpServerData>,
        ): Promise<McpServerData>;
        delete(serverId: string): Promise<void>;
      };
      agents: {
        list(): Promise<AgentProfileData[]>;
        backends(options?: {
          fast?: boolean;
          refresh?: boolean;
        }): Promise<AgentBackendData[]>;
        openInstallGuide(backendId: string): Promise<{ opened: true }>;
        signIn(backendId: string): Promise<{ launched: true }>;
        uninstall(backendId: string): Promise<{
          launched: boolean;
          openedGuide: boolean;
        }>;
        create(agent: NewAgentData): Promise<AgentProfileData>;
        delete(agentId: string): Promise<void>;
        update(agentId: string, changes: Partial<NewAgentData>): Promise<AgentProfileData>;
      };
      onPermissionRequest(
        onRequest: (request: PermissionRequest) => void,
      ): () => void;
      onPermissionResolved(onResolved: (id: unknown) => void): () => void;
      respondPermission(response: { id: string; allowed: boolean }): void;
      restartGateway(): Promise<void>;
      virtualDesktop: {
        get(target?: "local_vm" | "vps"): Promise<VirtualDesktopStatus>;
        save(settings: {
          target?: "local_vm" | "vps";
          endpoint: string;
          token?: string;
        }): Promise<{ saved: true }>;
        start(): Promise<VirtualDesktopProbe>;
        stop(target?: "local_vm" | "vps"): Promise<{
          stopped: true;
          containerEngine: "podman" | "docker";
        }>;
        open(target?: "local_vm" | "vps"): Promise<{ opened: true }>;
        preview(target?: "local_vm" | "vps"): Promise<{ image: string }>;
        setupVps(settings: {
          host: string;
          user: string;
          port: number;
          identityFile?: string;
        }): Promise<VirtualDesktopProbe>;
      };
      workspace: {
        get(): Promise<WorkspaceStatus>;
        choose(): Promise<WorkspaceStatus>;
        checkpoint(label: string): Promise<{
          id: string;
          path: string;
          changes: number;
          untrackedFiles: number;
        }>;
      };
      resources: {
        get(): Promise<{ mode: ResourceMode }>;
        set(mode: ResourceMode): Promise<{ mode: ResourceMode }>;
      };
      getGatewayStatus(): Promise<{
        state: "connecting" | "online" | "offline" | "error";
        running: boolean;
        latencyMs: number | null;
        message?: string;
      }>;
      getRealtimeUrl(): Promise<string>;
      getSystemHealth(): Promise<{
        status: "ok" | "degraded";
        gateway: { status: string; api_version: number };
        provider: {
          id: string;
          status: "ready" | "expired" | "missing" | "invalid";
          message: string;
          expires_at: number | null;
        };
        latency_ms: number;
      }>;
      openCodexHelp(): Promise<{ opened: true }>;
      pairing: {
        createCode(): Promise<{
          code: string;
          expiresAt: number | null;
          gatewayUrl: string;
          pairingLink: string;
        }>;
        revoke(): Promise<{ revoked: true }>;
        listDevices(): Promise<{ devices: PairedDevice[] }>;
        revokeDevice(deviceId: string): Promise<{ revoked: true }>;
      };
      getComposioStatus(): Promise<{ configured: boolean }>;
      getComposioKeyStatus(): Promise<{ hasKey: boolean }>;
      setComposioKey(key: string): Promise<{ saved: true }>;
      getGeminiKeyStatus(): Promise<{ hasKey: boolean }>;
      setGeminiKey(key: string): Promise<{ saved: true }>;
      getPhotonIdStatus(): Promise<{ hasKey: boolean }>;
      setPhotonId(projectId: string): Promise<{ saved: true }>;
      getPhotonKeyStatus(): Promise<{ hasKey: boolean }>;
      setPhotonKey(key: string): Promise<{ saved: true }>;
      getPhotonBot(): Promise<{ botId: string }>;
      setPhotonBot(botId: string): Promise<{ saved: true }>;
      getPhotonAllowed(): Promise<{ entries: string[] }>;
      setPhotonAllowed(entries: string[]): Promise<{ saved: true }>;
      getTelegramTokenStatus(): Promise<{ hasKey: boolean }>;
      setTelegramToken(token: string): Promise<{ saved: true }>;
      getTelegramBot(): Promise<{ botId: string }>;
      setTelegramBot(botId: string): Promise<{ saved: true }>;
      getTelegramAllowed(): Promise<{ entries: string[] }>;
      setTelegramAllowed(entries: string[]): Promise<{ saved: true }>;
      callMemoTool(request: {
        tool: string;
        arguments: Record<string, unknown>;
        agent: Record<string, unknown>;
      }): Promise<{ result?: unknown }>;
      getComposioToolkits(search?: string): Promise<{
        data: Array<{ id: string; label: string; icon?: string }>;
      }>;
      getComposioConnections(): Promise<{ data: ComposioConnection[] }>;
      disconnectComposio(connectionId: string): Promise<void>;
      authorizeComposio(toolkit: string): Promise<{ opened: true }>;
      traceSpeech(stage: string): void;
      prepareSpeech(): Promise<{ ready: true }>;
      transcribeSpeech(request: {
        audio: string;
        mimeType: string;
        filename: string;
      }): Promise<{ text: string }>;
      streamSpeech(
        request: { id: string; text: string },
        onEvent: (event: SpeechStreamEvent) => void,
      ): () => void;
      cancelSpeech(requestId: string): void;
      getEnvVar(name: string): Promise<string | null>;
      chatHistory: {
        getItem(key: string): Promise<string | null>;
        setItem(key: string, value: string): Promise<void>;
        removeItem(key: string): Promise<void>;
        version(): Promise<number>;
      };
    };
  }

  type BrowserPanelState = {
    url: string;
    title: string;
    canGoBack: boolean;
    canGoForward: boolean;
    connected: boolean;
    connecting: boolean;
    error: string;
  };

  type BrowserPanelFrame = {
    image: string;
    metadata: {
      deviceWidth: number;
      deviceHeight: number;
      pageScaleFactor?: number;
      offsetTop?: number;
      scrollOffsetX?: number;
      scrollOffsetY?: number;
      timestamp?: number;
    };
  };

  type ChatStreamEvent =
    | { id: string; type: "delta"; content: string }
    | {
        id: string;
        type: "tool-call";
        toolCall: {
          id: string;
          name: string;
          arguments: Record<string, unknown>;
          result?: unknown;
          isError?: boolean;
        };
      }
    | {
        id: string;
        type: "image";
        image: string;
        model?: string;
        prompt?: string;
      }
    | { id: string; type: "done" }
    | { id: string; type: "error"; message: string };

  type PairedDevice = {
    id: string;
    name: string;
    platform: string;
    createdAt: number | null;
  };

  type ComposioConnection = { id: string; toolkit: string; status: string };

  type VirtualDesktopProbe = {
    reachable: boolean;
    latencyMs: number | null;
    message: string;
    containerEngine?: "podman" | "docker" | null;
  };
  type VirtualDesktopStatus = VirtualDesktopProbe & {
    endpoint: string;
    hasToken: boolean;
    containerEngine: "podman" | "docker" | null;
    host?: string;
    user?: string;
    port?: number;
    identityFile?: string;
  };
  type ResourceMode = "low" | "balanced" | "performance";
  type WorkspaceStatus = {
    path: string;
    name: string;
    git: boolean;
    changes: number;
  };

  type NewAgentData = {
    name: string;
    role: string;
    instructions: string;
    description: string;
    style: string;
    soul: string;
    cli: string;
    model: string;
    avatarUrl?: string;
    color: string;
    composioEnabled: boolean;
    composioUserId: string;
    composioToolkits: readonly string[];
    computerTarget:
      | "auto"
      | "host"
      | "local_vm"
      | "vps"
      | "browser";
    isChiefOfStaff?: boolean;
    bot?: Record<string, unknown>;
  };

  type AgentProfileData = NewAgentData & {
    id: string;
    builtIn?: boolean;
  };

  type McpServerTransport = "stdio" | "http" | "sse";

  type NewMcpServerData = {
    id?: string;
    name: string;
    transport: McpServerTransport;
    command?: string;
    args?: readonly string[];
    env?: Readonly<Record<string, string>>;
    url?: string;
    headers?: Readonly<Record<string, string>>;
    enabled: boolean;
  };

  type McpServerData = NewMcpServerData & {
    id: string;
    transport: McpServerTransport;
    command: string;
    args: readonly string[];
    env: Readonly<Record<string, string>>;
    url: string;
    headers: Readonly<Record<string, string>>;
    enabled: boolean;
  };

  type AgentBackendData = {
    id: string;
    label: string;
    executable: string;
    model_flag: string | null;
    native_tools_policy: string;
    installed: boolean;
    resolved_executable: string | null;
    sdk_ready: boolean;
    usable: boolean;
    install_url: string;
    install_command: string;
    auth_status: "ready" | "expired" | "missing" | "invalid" | "unknown";
    auth_message: string;
    models: string[];
    usage: AgentBackendUsage | null;
    detection?: "summary" | "full";
  };

  type AgentBackendUsageLimit = {
    id: string;
    group: string;
    label: string;
    used_percent: number | null;
    window_minutes: number | null;
    resets_at: number | null;
  };

  type AgentBackendUsage = {
    plan: string | null;
    limits: AgentBackendUsageLimit[];
    credits: {
      has_credits: boolean;
      unlimited: boolean;
      balance: string | null;
    } | null;
  };

  type PermissionRequest = {
    id: string;
    kind: "computer_control";
    command: string;
    cwd: string;
    osIsolated: boolean;
  };

  type SpeechStreamEvent =
    | { id: string; type: "chunk"; audio: string }
    | { id: string; type: "done" }
    | { id: string; type: "error"; message: string };
}
