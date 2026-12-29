import { app, BrowserWindow, ipcMain, shell, type IpcMainEvent } from "electron";
import { execFile, spawn } from "node:child_process";
import { appendFileSync, readFileSync, statSync, truncateSync } from "node:fs";
import path from "node:path";
import {
  ensureGatewayRunning,
  GATEWAY_BASE_URL,
  getGatewayToken,
  getLanGatewayOrigin,
  restartManagedGateway,
} from "./gateway-process";
import {
  getComposioKey,
  getGeminiKey,
  setComposioKey,
  setGeminiKey,
  getPhotonAllowed,
  getPhotonBotId,
  getPhotonId,
  setPhotonAllowed,
  setPhotonBotId,
  setPhotonId,
  getPhotonKey,
  setPhotonKey,
  getTelegramAllowed,
  getTelegramBotId,
  setTelegramAllowed,
  setTelegramBotId,
  getTelegramToken,
  setTelegramToken,
} from "./settings-store";
import {
  startDesktopControlIndicator,
  stopDesktopControlIndicator,
} from "./desktop-control-indicator";

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { filename: string; file_data: string } };

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
};

type ChatRequest = {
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
  messages: ChatMessage[];
};

type AgentProfileRequest = {
  name: string;
  role: string;
  instructions: string;
  cli: string;
  model: string;
  color: string;
  computerTarget: "auto" | "host" | "local_vm" | "vps" | "browser";
};

type OpenAIStreamChunk = {
  object?: string;
  tool_call?: {
    id?: unknown;
    name?: unknown;
    arguments?: unknown;
    result?: unknown;
    is_error?: unknown;
  };
  image?: {
    data?: unknown;
    media_type?: unknown;
    model?: unknown;
    prompt?: unknown;
  };
  permission?: {
    id?: unknown;
    kind?: unknown;
    command?: unknown;
    cwd?: unknown;
    os_isolated?: unknown;
  };
  choices?: Array<{
    delta?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
};

function readPhotonBotFile() {
  try {
    const override = process.env.MEMO_PHOTON_AGENT_FILE;
    const file =
      override ||
      path.join(app.getPath("home"), ".memo", "photon-agent-id.txt");
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function readTelegramBotFile() {
  try {
    const override = process.env.MEMO_TELEGRAM_AGENT_FILE;
    const file =
      override ||
      path.join(app.getPath("home"), ".memo", "telegram-agent-id.txt");
    return readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

const controllers = new Map<string, AbortController>();
const speechControllers = new Map<string, AbortController>();
const permissionResponses = new Map<
  string,
  {
    senderId: number;
    resolve: (allowed: boolean) => void;
    timeout: ReturnType<typeof setTimeout>;
  }
>();
const photonPermissionIds = new Set<string>();
let photonPermissionTimer: ReturnType<typeof setInterval> | undefined;
const telegramPermissionIds = new Set<string>();
let telegramPermissionTimer: ReturnType<typeof setInterval> | undefined;

function broadcastPermissionEvent(channel: string, payload: unknown) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  }
}

async function pollPhotonPermissions() {
  try {
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/photon/permissions`, {
      headers: gatewayHeaders(),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return;
    const payload = (await response.json()) as { data?: unknown };
    const items = Array.isArray(payload.data) ? payload.data : [];
    const pending = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      if (
        item &&
        typeof item === "object" &&
        "id" in item &&
        typeof item.id === "string" &&
        item.id
      ) {
        pending.set(item.id, item as Record<string, unknown>);
      }
    }
    for (const id of [...photonPermissionIds]) {
      if (!pending.has(id)) {
        photonPermissionIds.delete(id);
        broadcastPermissionEvent("permission:resolved", id);
      }
    }
    for (const [id, permission] of pending) {
      if (photonPermissionIds.has(id)) continue;
      photonPermissionIds.add(id);
      broadcastPermissionEvent("permission:request", {
        id,
        kind: "computer_control",
        command:
          typeof permission.command === "string" && permission.command
            ? permission.command
            : "Run this tool for the Photon conversation",
        cwd: typeof permission.cwd === "string" ? permission.cwd : "",
        osIsolated: permission.os_isolated === true,
      });
    }
  } catch {
    // Gateway offline; try again on the next poll.
  }
}

async function pollTelegramPermissions() {
  try {
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/telegram/permissions`, {
      headers: gatewayHeaders(),
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return;
    const payload = (await response.json()) as { data?: unknown };
    const items = Array.isArray(payload.data) ? payload.data : [];
    const pending = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      if (
        item &&
        typeof item === "object" &&
        "id" in item &&
        typeof item.id === "string" &&
        item.id
      ) {
        pending.set(item.id, item as Record<string, unknown>);
      }
    }
    for (const id of [...telegramPermissionIds]) {
      if (!pending.has(id)) {
        telegramPermissionIds.delete(id);
        broadcastPermissionEvent("permission:resolved", id);
      }
    }
    for (const [id, permission] of pending) {
      if (telegramPermissionIds.has(id)) continue;
      telegramPermissionIds.add(id);
      broadcastPermissionEvent("permission:request", {
        id,
        kind: "computer_control",
        command:
          typeof permission.command === "string" && permission.command
            ? permission.command
            : "Run this tool for the Telegram conversation",
        cwd: typeof permission.cwd === "string" ? permission.cwd : "",
        osIsolated: permission.os_isolated === true,
      });
    }
  } catch {
    // Gateway offline; try again on the next poll.
  }
}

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

type SpeechStreamEvent =
  | { id: string; type: "chunk"; audio: string }
  | { id: string; type: "done" }
  | { id: string; type: "error"; message: string };

type SpeechTranscriptionRequest = {
  audio: string;
  mimeType: string;
  filename: string;
};

function traceVoice(stage: string, details = "") {
  try {
    const logPath = path.join(app.getPath("userData"), "memo-voice.log");
    try {
      if (statSync(logPath).size > 512 * 1024) truncateSync(logPath);
    } catch {
      // The file is created by appendFileSync below.
    }
    appendFileSync(
      logPath,
      `${new Date().toISOString()} ${stage}${details ? ` ${details}` : ""}\n`,
      "utf8",
    );
  } catch {
    // Voice functionality must not depend on diagnostics.
  }
}

function gatewayError(payload: unknown, fallback: string) {
  if (
    payload &&
    typeof payload === "object" &&
    "detail" in payload &&
    typeof payload.detail === "string"
  ) {
    return payload.detail;
  }
  return fallback;
}

async function gatewayPayload(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body) return undefined;
  try {
    return JSON.parse(body);
  } catch {
    return { detail: body };
  }
}

type AgentBackendPayload = {
  id: string;
  label?: string;
  install_url: string;
  resolved_executable: string | null;
  sdk_ready?: boolean;
  usable?: boolean;
  models: string[];
  detection?: "summary" | "full";
};

const NODE_RUNTIME_PACKAGES: Readonly<Record<string, string>> = {
  codex: "@openai/codex",
  claude: "@anthropic-ai/claude-code",
  opencode: "opencode-ai",
  pi: "@mariozechner/pi-coding-agent",
  devin: "devin",
  copilot: "@github/copilot",
  cline: "cline",
  qwen: "@qwen-code/qwen-code",
  "command-code": "command-code",
  qoder: "@qoder-ai/qodercli",
  omp: "@oh-my-pi/pi-coding-agent",
  "minimax-code": "@minimax-ai/code",
  gemini: "@google/gemini-cli",
  deepseek: "@deepseek-ai/dsh",
};

function gatewayHeaders(extra: Record<string, string> = {}) {
  return { Authorization: `Bearer ${getGatewayToken()}`, ...extra };
}

async function agentBackends(
  fast = true,
  refresh = false,
): Promise<AgentBackendPayload[]> {
  await ensureGatewayRunning();
  const params = new URLSearchParams();
  if (fast) params.set("fast", "1");
  if (refresh) params.set("refresh", "1");
  const query = params.toString();
  const response = await fetch(
    `${GATEWAY_BASE_URL}/v1/cli-backends${query ? `?${query}` : ""}`,
    {
      headers: gatewayHeaders(),
    },
  );
  const payload = (await response.json()) as { data?: unknown };
  if (!response.ok || !Array.isArray(payload.data)) {
    throw new Error(gatewayError(payload, "Could not load AI agent runtimes."));
  }
  return payload.data as AgentBackendPayload[];
}

function waitForSpawn(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      child.off("spawn", onSpawn);
      reject(error);
    };
    const onSpawn = () => {
      child.off("error", onError);
      child.unref();
      resolve();
    };
    child.once("error", onError);
    child.once("spawn", onSpawn);
  });
}

function terminalArgsFor(terminal: string, command: string): string[] {
  const name = path.basename(terminal);
  const shell = `${command}; exec sh`;
  if (
    name === "xdg-terminal-exec" ||
    name === "gnome-terminal" ||
    name === "kgx" ||
    name === "ptyxis"
  ) {
    return ["--", "sh", "-lc", shell];
  }
  if (name === "foot" || name === "kitty") {
    return ["sh", "-lc", shell];
  }
  if (name === "xfce4-terminal" || name === "mate-terminal") {
    return ["-x", "sh", "-lc", shell];
  }
  if (name === "wezterm") {
    return ["start", "--", "sh", "-lc", shell];
  }
  return ["-e", "sh", "-lc", shell];
}

async function launchTerminalCommand(command: string) {
  if (process.platform === "darwin") {
    const script = `on run argv
set commandText to item 1 of argv
tell application "Terminal"
  activate
  do script commandText
end tell
end run`;
    await new Promise<void>((resolve, reject) => {
      execFile("/usr/bin/osascript", ["-e", script, command], (error) =>
        error ? reject(error) : resolve(),
      );
    });
    return;
  }
  if (process.platform === "win32") {
    const child = spawn("cmd.exe", ["/d", "/k", command], {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    await waitForSpawn(child);
    return;
  }
  const terminals = new Set<string>();
  const preferred = process.env.TERMINAL?.trim();
  if (preferred) terminals.add(preferred);
  for (const candidate of [
    "xdg-terminal-exec",
    "x-terminal-emulator",
    "foot",
    "gnome-terminal",
    "konsole",
    "xfce4-terminal",
    "kitty",
    "alacritty",
    "wezterm",
    "kgx",
    "ptyxis",
    "xterm",
    "lxterminal",
    "mate-terminal",
  ]) {
    terminals.add(candidate);
  }
  for (const terminal of terminals) {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(terminal, terminalArgsFor(terminal, command), {
        detached: true,
        stdio: "ignore",
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    try {
      await waitForSpawn(child);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  throw new Error(
    "Could not open a terminal. No supported terminal app was found. Install foot, xdg-terminal-exec, GNOME Terminal, or xterm, then try again.",
  );
}

function uninstallCommand(backend: AgentBackendPayload): string | null {
  const packageName = NODE_RUNTIME_PACKAGES[backend.id];
  if (!packageName || !backend.resolved_executable) return null;
  const executable = backend.resolved_executable
    .replaceAll("\\", "/")
    .toLowerCase();
  if (executable.includes("/.bun/bin/")) return `bun remove -g ${packageName}`;
  if (executable.includes("/pnpm/") || executable.includes("/library/pnpm/")) {
    return `pnpm remove -g ${packageName}`;
  }
  if (process.platform === "darwin" && backend.id === "codex") {
    return `if command -v brew >/dev/null 2>&1 && brew list --cask codex >/dev/null 2>&1; then brew uninstall --cask codex; else npm uninstall -g ${packageName}; fi`;
  }
  return `npm uninstall -g ${packageName}`;
}

function sendChatEvent(event: IpcMainEvent, payload: ChatStreamEvent) {
  if (!event.sender.isDestroyed()) {
    event.sender.send("chat:event", payload);
  }
}

function sendSpeechEvent(event: IpcMainEvent, payload: SpeechStreamEvent) {
  if (!event.sender.isDestroyed()) {
    event.sender.send("speech:event", payload);
  }
}

function sseData(block: string): string | null {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  return data || null;
}

async function resolveShellPermission(
  event: IpcMainEvent,
  requestId: string,
  permission: NonNullable<OpenAIStreamChunk["permission"]>,
) {
  if (
    typeof permission.id !== "string" ||
    typeof permission.command !== "string" ||
    typeof permission.cwd !== "string"
  ) {
    throw new Error("Gateway returned an invalid permission request.");
  }

  const allowed = await new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => {
      permissionResponses.delete(permission.id as string);
      resolve(false);
    }, 120_000);
    permissionResponses.set(permission.id as string, {
      senderId: event.sender.id,
      resolve,
      timeout,
    });
    if (event.sender.isDestroyed()) {
      clearTimeout(timeout);
      permissionResponses.delete(permission.id as string);
      resolve(false);
      return;
    }
    event.sender.send("permission:request", {
      id: permission.id,
      kind: "computer_control",
      command: permission.command,
      cwd: permission.cwd,
      osIsolated: permission.os_isolated === true,
    });
  });

  if (allowed && permission.kind === "computer_control") {
    startDesktopControlIndicator(requestId);
  }

  const response = await fetch(
    `${GATEWAY_BASE_URL}/v1/permissions/${encodeURIComponent(permission.id)}`,
    {
      method: "POST",
      headers: gatewayHeaders({
        "Content-Type": "application/json",
        "X-Memo-Desktop": "1",
        "X-Memo-Computer-Tools": "1",
      }),
      body: JSON.stringify({ allowed }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      // Use the status fallback for non-JSON errors.
    }
    throw new Error(
      gatewayError(payload, `Permission response failed (${response.status}).`),
    );
  }
}

async function emitSseData(
  event: IpcMainEvent,
  requestId: string,
  data: string,
) {
  if (data === "[DONE]") {
    sendChatEvent(event, { id: requestId, type: "done" });
    return true;
  }

  const payload = JSON.parse(data) as OpenAIStreamChunk;
  if (payload.error?.message) {
    throw new Error(payload.error.message);
  }

  if (payload.object === "memo.permission_request") {
    if (!payload.permission) {
      throw new Error("Gateway returned an empty permission request.");
    }
    await resolveShellPermission(event, requestId, payload.permission);
    return false;
  }

  if (payload.object === "memo.tool_call") {
    const toolCall = payload.tool_call;
    if (
      typeof toolCall?.id === "string" &&
      typeof toolCall.name === "string" &&
      toolCall.arguments !== null &&
      typeof toolCall.arguments === "object" &&
      !Array.isArray(toolCall.arguments)
    ) {
      if (
        toolCall.result &&
        typeof toolCall.result === "object" &&
        "memo_sign_in_url" in toolCall.result &&
        typeof toolCall.result.memo_sign_in_url === "string"
      ) {
        try {
          const signInUrl = new URL(toolCall.result.memo_sign_in_url);
          if (signInUrl.protocol === "https:") {
            await shell.openExternal(signInUrl.toString());
          }
        } catch {
          // Ignore malformed authorization URLs from an integration provider.
        }
      }
      sendChatEvent(event, {
        id: requestId,
        type: "tool-call",
        toolCall: {
          id: toolCall.id,
          name: toolCall.name,
          arguments: toolCall.arguments as Record<string, unknown>,
          ...("result" in toolCall ? { result: toolCall.result } : {}),
          ...(typeof toolCall.is_error === "boolean"
            ? { isError: toolCall.is_error }
            : {}),
        },
      });
    }
    return false;
  }

  if (
    payload.object === "memo.image" &&
    typeof payload.image?.data === "string" &&
    typeof payload.image.media_type === "string" &&
    payload.image.media_type.startsWith("image/")
  ) {
    sendChatEvent(event, {
      id: requestId,
      type: "image",
      image: `data:${payload.image.media_type};base64,${payload.image.data}`,
      ...(typeof payload.image.model === "string"
        ? { model: payload.image.model }
        : {}),
      ...(typeof payload.image.prompt === "string"
        ? { prompt: payload.image.prompt }
        : {}),
    });
    return false;
  }

  const content = payload.choices?.[0]?.delta?.content;
  if (content) {
    sendChatEvent(event, {
      id: requestId,
      type: "delta",
      content,
    });
  }
  return false;
}

async function streamResponse(
  event: IpcMainEvent,
  requestId: string,
  response: Response,
) {
  if (!response.body) {
    throw new Error("Chat API returned no response stream.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneEventReceived = false;

  try {
    while (!doneEventReceived) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replaceAll("\r\n", "\n");

      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = sseData(block);
        if (data) {
          doneEventReceived = await emitSseData(event, requestId, data);
          if (doneEventReceived) break;
        }
        boundary = buffer.indexOf("\n\n");
      }

      if (done) break;
    }

    if (!doneEventReceived) {
      const trailingData = sseData(buffer);
      if (trailingData) {
        doneEventReceived = await emitSseData(event, requestId, trailingData);
      }
    }
    if (!doneEventReceived) {
      sendChatEvent(event, { id: requestId, type: "done" });
    }
  } finally {
    if (doneEventReceived) await reader.cancel();
    reader.releaseLock();
  }
}

function isChatContentPart(value: unknown): value is ChatContentPart {
  if (!value || typeof value !== "object") return false;
  const part = value as Partial<ChatContentPart>;

  if (part.type === "text") return typeof part.text === "string";
  if (part.type === "image_url") {
    return (
      !!part.image_url &&
      typeof part.image_url === "object" &&
      typeof part.image_url.url === "string" &&
      part.image_url.url.startsWith("data:image/")
    );
  }
  return (
    part.type === "file" &&
    !!part.file &&
    typeof part.file === "object" &&
    typeof part.file.filename === "string" &&
    typeof part.file.file_data === "string" &&
    part.file.file_data.startsWith("data:")
  );
}

function isChatContent(value: unknown): value is ChatMessage["content"] {
  return (
    typeof value === "string" ||
    (Array.isArray(value) && value.length > 0 && value.every(isChatContentPart))
  );
}

function isChatRequest(value: unknown): value is ChatRequest {
  if (!value || typeof value !== "object") return false;

  const request = value as Partial<ChatRequest>;
  return (
    typeof request.id === "string" &&
    !!request.agent &&
    typeof request.agent.cli === "string" &&
    typeof request.agent.model === "string" &&
    (request.agent.id === undefined ||
      typeof request.agent.id === "string") &&
    (request.agent.name === undefined ||
      typeof request.agent.name === "string") &&
    ["auto", "host", "local_vm", "vps", "browser"].includes(
      request.agent.computerTarget,
    ) &&
    (request.agent.allowedTools === undefined ||
      (Array.isArray(request.agent.allowedTools) &&
        request.agent.allowedTools.every((tool) =>
          ["browser", "computer", "integrations"].includes(tool),
        ))) &&
    ["full_access", "approve_for_me", "always_ask"].includes(
      request.agent.permissionMode,
    ) &&
    (request.agent.thinkingMode === undefined ||
      ["off", "low", "medium", "high"].includes(request.agent.thinkingMode)) &&
    Array.isArray(request.agent.allowedComposioTools) &&
    request.agent.allowedComposioTools.every(
      (tool) => typeof tool === "string",
    ) &&
    Array.isArray(request.agent.allowedMcpServers) &&
    request.agent.allowedMcpServers.every(
      (server) => typeof server === "string",
    ) &&
    Array.isArray(request.messages) &&
    request.messages.every(
      (message) =>
        !!message &&
        typeof message === "object" &&
        ["system", "user", "assistant"].includes(message.role) &&
        isChatContent(message.content),
    )
  );
}

export function registerChatApi() {
  traceVoice("ipc.registered");
  if (!photonPermissionTimer) {
    photonPermissionTimer = setInterval(() => {
      void pollPhotonPermissions();
    }, 1_500);
    (photonPermissionTimer as { unref?: () => void }).unref?.();
  }
  if (!telegramPermissionTimer) {
    telegramPermissionTimer = setInterval(() => {
      void pollTelegramPermissions();
    }, 1_500);
    (telegramPermissionTimer as { unref?: () => void }).unref?.();
  }
  ipcMain.on("permission:respond", (event, response: unknown) => {
    if (
      !response ||
      typeof response !== "object" ||
      !("id" in response) ||
      typeof response.id !== "string" ||
      !("allowed" in response) ||
      typeof response.allowed !== "boolean"
    ) {
      return;
    }
    const pending = permissionResponses.get(response.id);
    if (pending && pending.senderId === event.sender.id) {
      clearTimeout(pending.timeout);
      permissionResponses.delete(response.id);
      pending.resolve(response.allowed);
      return;
    }
    if (
      photonPermissionIds.delete(response.id) ||
      telegramPermissionIds.delete(response.id)
    ) {
      void fetch(
        `${GATEWAY_BASE_URL}/v1/permissions/${encodeURIComponent(response.id)}`,
        {
          method: "POST",
          headers: gatewayHeaders({
            "Content-Type": "application/json",
            "X-Memo-Desktop": "1",
            "X-Memo-Computer-Tools": "1",
          }),
          body: JSON.stringify({ allowed: response.allowed }),
          signal: AbortSignal.timeout(10_000),
        },
      ).catch(() => {
        // The messaging turn may have already ended.
      });
    }
  });
  ipcMain.on("speech:trace", (_event, stage: unknown) => {
    if (typeof stage === "string") traceVoice(`renderer.${stage}`);
  });

  ipcMain.handle("system:health", async () => {
    await ensureGatewayRunning();
    const startedAt = performance.now();
    const response = await fetch(`${GATEWAY_BASE_URL}/health/readiness`, {
      headers: gatewayHeaders(),
      signal: AbortSignal.timeout(5_000),
    });
    const payload = await gatewayPayload(response);
    if (!response.ok || !payload || typeof payload !== "object") {
      throw new Error(
        gatewayError(payload, "Could not inspect provider health."),
      );
    }
    return {
      ...payload,
      latency_ms: Math.round(performance.now() - startedAt),
    };
  });

  ipcMain.handle("auth:open-codex-help", async () => {
    await shell.openExternal("https://developers.openai.com/codex/auth");
    return { opened: true };
  });

  ipcMain.handle("agents:list", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/agents`, {
      headers: gatewayHeaders(),
    });
    const payload = (await response.json()) as { data?: unknown };
    if (!response.ok || !Array.isArray(payload.data)) {
      throw new Error(gatewayError(payload, "Could not load agents."));
    }
    return payload.data;
  });

  ipcMain.handle("mcp-servers:list", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/mcp-servers`, {
      headers: gatewayHeaders(),
    });
    const payload = await gatewayPayload(response);
    const data =
      payload && typeof payload === "object" && "data" in payload
        ? payload.data
        : undefined;
    if (!response.ok || !Array.isArray(data)) {
      throw new Error(gatewayError(payload, "Could not load MCP servers."));
    }
    return data;
  });

  ipcMain.handle("mcp-servers:create", async (_event, request: unknown) => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/mcp-servers`, {
      method: "POST",
      headers: gatewayHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(request),
    });
    const payload = await gatewayPayload(response);
    if (!response.ok) {
      throw new Error(gatewayError(payload, "Could not add the MCP server."));
    }
    return payload;
  });

  ipcMain.handle(
    "mcp-servers:update",
    async (_event, serverId: unknown, changes: unknown) => {
      if (typeof serverId !== "string" || !serverId.trim()) {
        throw new Error("Invalid MCP server id.");
      }
      await ensureGatewayRunning();
      const response = await fetch(
        `${GATEWAY_BASE_URL}/v1/mcp-servers/${encodeURIComponent(serverId)}`,
        {
          method: "PATCH",
          headers: gatewayHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(changes),
        },
      );
      const payload = await gatewayPayload(response);
      if (!response.ok) {
        throw new Error(gatewayError(payload, "Could not update the MCP server."));
      }
      return payload;
    },
  );

  ipcMain.handle("mcp-servers:delete", async (_event, serverId: unknown) => {
    if (typeof serverId !== "string" || !serverId.trim()) {
      throw new Error("Invalid MCP server id.");
    }
    await ensureGatewayRunning();
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/mcp-servers/${encodeURIComponent(serverId)}`,
      { method: "DELETE", headers: gatewayHeaders() },
    );
    if (!response.ok) {
      const payload = await gatewayPayload(response);
      throw new Error(gatewayError(payload, "Could not delete the MCP server."));
    }
  });

  ipcMain.handle(
    "agents:backends",
    async (
      _event,
      options?: { fast?: boolean; refresh?: boolean },
    ) => {
      return agentBackends(
        options?.fast !== false,
        options?.refresh === true,
      );
    },
  );

  ipcMain.handle("models:catalog", async () => {
    try {
      await ensureGatewayRunning();
      const response = await fetch(`${GATEWAY_BASE_URL}/v1/models`, {
        headers: gatewayHeaders(),
        signal: AbortSignal.timeout(30_000),
      });
      const payload = (await response.json()) as {
        data?: Array<{ id?: unknown }>;
      };
      if (!response.ok) return [];
      return (payload.data ?? [])
        .map((item) => (typeof item.id === "string" ? item.id : ""))
        .filter((id) => id.includes("/"));
    } catch {
      return [];
    }
  });

  ipcMain.handle(
    "agents:open-install-guide",
    async (_event, backendId: unknown) => {
      if (typeof backendId !== "string") throw new Error("Invalid runtime.");
      const backend = (await agentBackends()).find(
        (item) => item.id === backendId,
      );
      if (!backend) throw new Error("Unknown runtime.");
      const url = new URL(backend.install_url);
      if (url.protocol !== "https:")
        throw new Error("Invalid installation guide.");
      await shell.openExternal(url.toString());
      return { opened: true };
    },
  );

  ipcMain.handle("agents:sign-in", async (_event, backendId: unknown) => {
    const loginCommands: Record<string, string> = {
      codex: "login",
      claude: "auth login",
      antigravity: "login",
      hermes: "portal",
      cursor: "login",
      "grok-build": "login",
      devin: "auth login",
      copilot: "login",
      cline: "auth",
      qwen: "",
      kimi: "login",
      droid: "",
      "command-code": "login",
      kiro: "login",
      qoder: "login",
      omp: "login",
      "minimax-code": "login",
      "mistral-vibe": "--setup",
      gemini: "",
    };
    if (typeof backendId !== "string" || !(backendId in loginCommands)) {
      throw new Error("This runtime has no sign-in action.");
    }
    const backend = (await agentBackends()).find(
      (item) => item.id === backendId,
    );
    if (!backend?.resolved_executable) {
      throw new Error(`Install ${backend?.label ?? backendId} before signing in.`);
    }
    const loginCommand = loginCommands[backendId]!.trim();
    const quotedExecutable =
      process.platform === "win32"
        ? `"${backend.resolved_executable}"`
        : `'${backend.resolved_executable.replaceAll("'", `'\\''`)}'`;
    await launchTerminalCommand(
      loginCommand
        ? `${quotedExecutable} ${loginCommand}`
        : quotedExecutable,
    );
    return { launched: true };
  });

  ipcMain.handle("agents:uninstall", async (_event, backendId: unknown) => {
    if (typeof backendId !== "string") throw new Error("Invalid runtime.");
    const backend = (await agentBackends()).find(
      (item) => item.id === backendId,
    );
    if (!backend?.resolved_executable)
      throw new Error("Runtime is not installed.");
    const command = uninstallCommand(backend);
    if (!command) {
      const url = new URL(backend.install_url);
      if (url.protocol !== "https:")
        throw new Error("Invalid uninstall guide.");
      await shell.openExternal(url.toString());
      return { launched: false, openedGuide: true };
    }
    await launchTerminalCommand(command);
    return { launched: true, openedGuide: false };
  });

  ipcMain.handle("pairing:create-code", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/pairing/codes`, {
      method: "POST",
      headers: gatewayHeaders(),
    });
    const payload = (await gatewayPayload(response)) as {
      code?: unknown;
      expires_at?: unknown;
    };
    if (!response.ok || typeof payload.code !== "string") {
      throw new Error(gatewayError(payload, "Could not create a pairing code."));
    }
    const gatewayUrl = getLanGatewayOrigin();
    const pairingLink = `memo://pair?code=${encodeURIComponent(payload.code)}&address=${encodeURIComponent(gatewayUrl)}`;
    return {
      code: payload.code,
      expiresAt:
        typeof payload.expires_at === "number" ? payload.expires_at : null,
      gatewayUrl,
      pairingLink,
    };
  });

  ipcMain.handle("pairing:revoke", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/pairing/codes`, {
      method: "DELETE",
      headers: gatewayHeaders(),
    });
    if (!response.ok) {
      throw new Error("Could not revoke the pairing code.");
    }
    return { revoked: true };
  });

  ipcMain.handle("pairing:devices", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/pairing/devices`, {
      headers: gatewayHeaders(),
    });
    const payload = (await gatewayPayload(response)) as { devices?: unknown };
    if (!response.ok || !Array.isArray(payload.devices)) {
      throw new Error(
        gatewayError(payload, "Could not load paired devices."),
      );
    }
    const devices = payload.devices.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const record = item as Record<string, unknown>;
      if (typeof record.id !== "string" || !record.id) return [];
      const createdAt =
        typeof record.created_at === "number" ? record.created_at : null;
      return [
        {
          id: record.id,
          name:
            typeof record.name === "string" && record.name.trim()
              ? record.name.trim()
              : "Phone",
          platform:
            typeof record.platform === "string" ? record.platform : "unknown",
          createdAt,
        },
      ];
    });
    return { devices };
  });

  ipcMain.handle("pairing:revoke-device", async (_event, deviceId: unknown) => {
    if (typeof deviceId !== "string" || !deviceId.trim()) {
      throw new Error("Invalid paired device.");
    }
    await ensureGatewayRunning();
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/pairing/devices/${encodeURIComponent(deviceId)}`,
      { method: "DELETE", headers: gatewayHeaders() },
    );
    if (!response.ok) {
      const payload = await gatewayPayload(response);
      throw new Error(
        gatewayError(payload, "Could not revoke device access."),
      );
    }
    return { revoked: true };
  });

  ipcMain.handle("composio:status", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/composio/status`, {
      headers: gatewayHeaders(),
    });
    const payload = (await response.json()) as { configured?: unknown };
    if (!response.ok || typeof payload.configured !== "boolean") {
      throw new Error(gatewayError(payload, "Could not read Composio status."));
    }
    return { configured: payload.configured };
  });

  ipcMain.handle("composio:toolkits", async (_event, search: unknown) => {
    if (typeof search !== "string" || search.length > 100)
      throw new Error("Invalid app search.");
    await ensureGatewayRunning();
    const query = new URLSearchParams({ search });
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/composio/toolkits?${query}`,
      { headers: gatewayHeaders() },
    );
    const payload = (await gatewayPayload(response)) as { data?: unknown };
    if (!response.ok || !Array.isArray(payload.data))
      throw new Error(
        gatewayError(payload, "Could not search app integrations."),
      );
    return payload;
  });
  ipcMain.handle("composio:connections", async () => {
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/composio/connections`, {
      headers: gatewayHeaders(),
    });
    const payload = (await gatewayPayload(response)) as { data?: unknown };
    if (!response.ok || !Array.isArray(payload.data))
      throw new Error(gatewayError(payload, "Could not load app connections."));
    return payload;
  });
  ipcMain.handle(
    "composio:disconnect",
    async (_event, connectionId: unknown) => {
      if (typeof connectionId !== "string" || !connectionId)
        throw new Error("Invalid app connection.");
      await ensureGatewayRunning();
      const response = await fetch(
        `${GATEWAY_BASE_URL}/v1/composio/connections/${encodeURIComponent(connectionId)}`,
        { method: "DELETE", headers: gatewayHeaders() },
      );
      if (!response.ok)
        throw new Error(
          gatewayError(
            await gatewayPayload(response),
            "Could not disconnect the app.",
          ),
        );
    },
  );

  ipcMain.handle("composio:key-status", () => ({
    hasKey: Boolean(getComposioKey()),
  }));
  ipcMain.handle("composio:set-key", async (_event, key: unknown) => {
    if (typeof key !== "string" || !key.trim())
      throw new Error("Enter a Composio API key.");
    setComposioKey(key.trim());
    await restartManagedGateway();
    return { saved: true };
  });
  ipcMain.handle("gemini:key-status", () => ({
    hasKey: Boolean(
      getGeminiKey() ||
        process.env.GOOGLE_API_KEY ||
        process.env.GEMINI_API_KEY,
    ),
  }));
  const applyPhotonConfig = async (includeAgent = false) => {
    await ensureGatewayRunning();
    const body: Record<string, unknown> = {
      project_id: getPhotonId() || process.env.PHOTON_PROJECT_ID || "",
      api_key: getPhotonKey() || process.env.PHOTON_API_KEY || "",
      allowed: getPhotonAllowed(),
    };
    if (includeAgent) {
      body.agent_id = getPhotonBotId() || "";
    }
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/photon/config`, {
      method: "POST",
      headers: gatewayHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const payload = await gatewayPayload(response);
      throw new Error(gatewayError(payload, "Could not apply Photon settings."));
    }
  };
  ipcMain.handle("photon:set-id", async (_event, projectId: unknown) => {
    if (typeof projectId !== "string" || !projectId.trim())
      throw new Error("Enter a Photon (beta) Project ID.");
    setPhotonId(projectId.trim());
    await restartManagedGateway();
    await applyPhotonConfig().catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("photon:id-status", () => ({
    hasKey: Boolean(getPhotonId() || process.env.PHOTON_PROJECT_ID),
  }));
  ipcMain.handle("photon:set-key", async (_event, key: unknown) => {
    if (typeof key !== "string" || !key.trim())
      throw new Error("Enter a Photon (beta) API key.");
    setPhotonKey(key.trim());
    await restartManagedGateway();
    await applyPhotonConfig().catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("photon:key-status", () => ({
    hasKey: Boolean(getPhotonKey() || process.env.PHOTON_API_KEY),
  }));
  ipcMain.handle("photon:bot-status", () => ({
    botId:
      readPhotonBotFile() ||
      getPhotonBotId() ||
      process.env.MEMO_PHOTON_AGENT_ID ||
      "",
  }));
  ipcMain.handle("photon:set-bot", async (_event, botId: unknown) => {
    if (typeof botId !== "string")
      throw new Error("Pick a bot for Photon.");
    setPhotonBotId(botId.trim());
    await restartManagedGateway();
    await applyPhotonConfig(true).catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("photon:allowed-status", () => ({
    entries: getPhotonAllowed(),
  }));
  ipcMain.handle("photon:set-allowed", async (_event, entries: unknown) => {
    if (
      !Array.isArray(entries) ||
      entries.some((entry) => typeof entry !== "string")
    ) {
      throw new Error("Enter allowed emails or phone numbers.");
    }
    setPhotonAllowed(
      (entries as string[]).map((entry) => entry.trim()).filter(Boolean),
    );
    await restartManagedGateway();
    await applyPhotonConfig().catch(() => {});
    return { saved: true };
  });
  const applyTelegramConfig = async (includeAgent = false) => {
    await ensureGatewayRunning();
    const body: Record<string, unknown> = {
      token: getTelegramToken() || process.env.TELEGRAM_BOT_TOKEN || "",
      allowed: getTelegramAllowed(),
    };
    if (includeAgent) {
      body.agent_id = getTelegramBotId() || "";
    }
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/telegram/config`, {
      method: "POST",
      headers: gatewayHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      const payload = await gatewayPayload(response);
      throw new Error(gatewayError(payload, "Could not apply Telegram settings."));
    }
  };
  ipcMain.handle("telegram:token-status", () => ({
    hasKey: Boolean(getTelegramToken() || process.env.TELEGRAM_BOT_TOKEN),
  }));
  ipcMain.handle("telegram:set-token", async (_event, token: unknown) => {
    if (typeof token !== "string" || !token.trim())
      throw new Error("Enter a Telegram bot token.");
    setTelegramToken(token.trim());
    await restartManagedGateway();
    await applyTelegramConfig().catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("telegram:bot-status", () => ({
    botId:
      readTelegramBotFile() ||
      getTelegramBotId() ||
      process.env.MEMO_TELEGRAM_AGENT_ID ||
      "",
  }));
  ipcMain.handle("telegram:set-bot", async (_event, botId: unknown) => {
    if (typeof botId !== "string")
      throw new Error("Pick a bot for Telegram.");
    setTelegramBotId(botId.trim());
    await restartManagedGateway();
    await applyTelegramConfig(true).catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("telegram:allowed-status", () => ({
    entries: getTelegramAllowed(),
  }));
  ipcMain.handle("telegram:set-allowed", async (_event, entries: unknown) => {
    if (
      !Array.isArray(entries) ||
      entries.some((entry) => typeof entry !== "string")
    ) {
      throw new Error("Enter allowed Telegram user IDs or usernames.");
    }
    setTelegramAllowed(
      (entries as string[]).map((entry) => entry.trim()).filter(Boolean),
    );
    await restartManagedGateway();
    await applyTelegramConfig().catch(() => {});
    return { saved: true };
  });
  ipcMain.handle("gemini:set-key", async (_event, key: unknown) => {
    if (typeof key !== "string" || !key.trim())
      throw new Error("Enter a Gemini API key.");
    setGeminiKey(key.trim());
    await restartManagedGateway();
    return { saved: true };
  });
  ipcMain.handle("memo-tools:call", async (_event, request: unknown) => {
    if (
      !request ||
      typeof request !== "object" ||
      !("tool" in request) ||
      typeof request.tool !== "string" ||
      !("arguments" in request) ||
      !request.arguments ||
      typeof request.arguments !== "object" ||
      Array.isArray(request.arguments) ||
      !("agent" in request) ||
      !request.agent ||
      typeof request.agent !== "object" ||
      Array.isArray(request.agent)
    ) {
      throw new Error("Invalid Memo tool request.");
    }
    await ensureGatewayRunning();
    const response = await fetch(`${GATEWAY_BASE_URL}/v1/voice/tools/call`, {
      method: "POST",
      headers: gatewayHeaders({
        "Content-Type": "application/json",
        "X-Memo-Desktop": "1",
      }),
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(600_000),
    });
    const payload = await gatewayPayload(response);
    if (!response.ok) {
      throw new Error(gatewayError(payload, "Memo tool call failed."));
    }
    return payload;
  });
  ipcMain.handle("composio:authorize", async (_event, toolkit: unknown) => {
    if (typeof toolkit !== "string" || !toolkit)
      throw new Error("Invalid toolkit.");
    await ensureGatewayRunning();
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/composio/authorize/${encodeURIComponent(toolkit)}`,
      { method: "POST", headers: gatewayHeaders() },
    );
    const payload = (await gatewayPayload(response)) as {
      redirect_url?: unknown;
      detail?: unknown;
    };
    if (!response.ok || typeof payload.redirect_url !== "string")
      throw new Error(
        gatewayError(payload, "Could not start Composio sign in."),
      );
    const url = new URL(payload.redirect_url);
    if (url.protocol !== "https:")
      throw new Error("Composio returned an invalid sign-in URL.");
    await shell.openExternal(url.href);
    return { opened: true };
  });

  ipcMain.handle(
    "agents:create",
    async (_event, request: AgentProfileRequest) => {
      await ensureGatewayRunning();
      const response = await fetch(`${GATEWAY_BASE_URL}/v1/agents`, {
        method: "POST",
        headers: gatewayHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(request),
      });
      const payload = (await response.json()) as unknown;
      if (!response.ok) {
        throw new Error(gatewayError(payload, "Could not create agent."));
      }
      return payload;
    },
  );

  ipcMain.handle("agents:delete", async (_event, agentId: unknown) => {
    if (typeof agentId !== "string") throw new Error("Invalid agent id.");
    await ensureGatewayRunning();
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/agents/${encodeURIComponent(agentId)}`,
      { method: "DELETE", headers: gatewayHeaders() },
    );
    if (!response.ok) {
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        /* status fallback */
      }
      throw new Error(gatewayError(payload, "Could not delete agent."));
    }
  });

  ipcMain.handle(
    "agents:update",
    async (_event, agentId: unknown, changes: unknown) => {
      if (typeof agentId !== "string") throw new Error("Invalid agent id.");
      await ensureGatewayRunning();
      const response = await fetch(
        `${GATEWAY_BASE_URL}/v1/agents/${encodeURIComponent(agentId)}`,
        {
          method: "PATCH",
          headers: gatewayHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(changes),
        },
      );
      const payload = await gatewayPayload(response);
      if (!response.ok) {
        throw new Error(gatewayError(payload, "Could not update agent."));
      }
      return payload;
    },
  );

  ipcMain.handle("speech:prepare", async () => {
    traceVoice("prepare.received");
    try {
      await ensureGatewayRunning();
      const response = await fetch(
        `${GATEWAY_BASE_URL}/v1/audio/transcriptions/prepare`,
        {
          method: "POST",
          headers: gatewayHeaders({
            "X-Memo-Desktop": "1",
          }),
          signal: AbortSignal.timeout(120_000),
        },
      );
      if (!response.ok) {
        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          // Use the status fallback for non-JSON errors.
        }
        throw new Error(
          gatewayError(
            payload,
            `Speech preparation failed (${response.status}).`,
          ),
        );
      }
      traceVoice("prepare.ready");
      return { ready: true };
    } catch (error) {
      traceVoice(
        "prepare.error",
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }
  });

  ipcMain.handle("speech:transcribe", async (_event, request: unknown) => {
    traceVoice("transcribe.received");
    if (
      !request ||
      typeof request !== "object" ||
      !("audio" in request) ||
      typeof request.audio !== "string" ||
      !("mimeType" in request) ||
      typeof request.mimeType !== "string" ||
      !("filename" in request) ||
      typeof request.filename !== "string"
    ) {
      throw new Error("Invalid speech transcription request.");
    }

    const speech = request as SpeechTranscriptionRequest;
    traceVoice(
      "transcribe.validated",
      `base64_chars=${speech.audio.length} mime=${speech.mimeType}`,
    );
    const form = new FormData();
    form.set(
      "file",
      new Blob([Buffer.from(speech.audio, "base64")], {
        type: speech.mimeType || "audio/webm",
      }),
      speech.filename || "recording.webm",
    );
    form.set("model", "ink-whisper");

    await ensureGatewayRunning();
    traceVoice("transcribe.gateway-ready");
    const response = await fetch(
      `${GATEWAY_BASE_URL}/v1/audio/transcriptions`,
      {
        method: "POST",
        headers: gatewayHeaders({
          "X-Memo-Desktop": "1",
        }),
        body: form,
        signal: AbortSignal.timeout(120_000),
      },
    );
    traceVoice("transcribe.response", `status=${response.status}`);
    const payload = (await response.json()) as { text?: unknown };
    if (!response.ok) {
      throw new Error(
        gatewayError(
          payload,
          `Speech transcription failed (${response.status}).`,
        ),
      );
    }
    if (typeof payload.text !== "string") {
      throw new Error("Gateway returned an invalid transcription.");
    }
    return { text: payload.text };
  });

  ipcMain.on("speech:stream", (event, request: unknown) => {
    if (
      !request ||
      typeof request !== "object" ||
      !("id" in request) ||
      typeof request.id !== "string" ||
      !("text" in request) ||
      typeof request.text !== "string"
    ) {
      return;
    }

    const id = request.id;
    speechControllers.get(id)?.abort();
    const controller = new AbortController();
    speechControllers.set(id, controller);

    void (async () => {
      try {
        await ensureGatewayRunning();
        const response = await fetch(`${GATEWAY_BASE_URL}/v1/audio/speech`, {
          method: "POST",
          headers: gatewayHeaders({
            Accept: "audio/wav",
            "Content-Type": "application/json",
          }),
          body: JSON.stringify({
            model: "pocket-tts",
            voice: "alba",
            input: request.text,
            response_format: "wav",
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          let payload: unknown;
          try {
            payload = await response.json();
          } catch {
            // Use the status fallback below for non-JSON responses.
          }
          throw new Error(
            gatewayError(
              payload,
              `Speech synthesis failed (${response.status}).`,
            ),
          );
        }
        if (!response.body) {
          throw new Error("Speech API returned no audio stream.");
        }

        const reader = response.body.getReader();
        try {
          let streamEnded = false;
          while (!streamEnded) {
            const { value, done } = await reader.read();
            streamEnded = done;
            if (value?.byteLength) {
              sendSpeechEvent(event, {
                id,
                type: "chunk",
                audio: Buffer.from(value).toString("base64"),
              });
            }
          }
        } finally {
          reader.releaseLock();
        }
        sendSpeechEvent(event, { id, type: "done" });
      } catch (error) {
        if (controller.signal.aborted) {
          sendSpeechEvent(event, { id, type: "done" });
        } else {
          sendSpeechEvent(event, {
            id,
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        if (speechControllers.get(id) === controller) {
          speechControllers.delete(id);
        }
      }
    })();
  });

  ipcMain.on("speech:cancel", (_event, requestId: unknown) => {
    if (typeof requestId === "string") {
      speechControllers.get(requestId)?.abort();
    }
  });

  ipcMain.on("chat:stream", (event, request: unknown) => {
    if (!isChatRequest(request)) {
      const id =
        request &&
        typeof request === "object" &&
        "id" in request &&
        typeof request.id === "string"
          ? request.id
          : "";
      sendChatEvent(event, {
        id,
        type: "error",
        message: "Invalid chat request.",
      });
      return;
    }

    controllers.get(request.id)?.abort();
    const controller = new AbortController();
    controllers.set(request.id, controller);

    void (async () => {
      try {
        await ensureGatewayRunning();
        const requestChat = () =>
          fetch(`${GATEWAY_BASE_URL}/v1/chat/completions`, {
            method: "POST",
            headers: gatewayHeaders({
              Accept: "text/event-stream",
              "Content-Type": "application/json",
              "X-Memo-Desktop": "1",
              "X-Memo-Computer-Tools": "1",
            }),
            body: JSON.stringify({
              model: "codex",
              memo_agent: request.agent,
              messages: request.messages,
              stream: true,
            }),
            signal: controller.signal,
          });

        let response = await requestChat();
        if (response.status === 502 && !controller.signal.aborted) {
          await response.body?.cancel();
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
          response = await requestChat();
        }

        if (!response.ok) {
          const payload = (await response.json()) as unknown;
          throw new Error(
            gatewayError(
              payload,
              `Chat API request failed (${response.status}).`,
            ),
          );
        }

        await streamResponse(event, request.id, response);
      } catch (error) {
        if (controller.signal.aborted) {
          sendChatEvent(event, { id: request.id, type: "done" });
        } else {
          sendChatEvent(event, {
            id: request.id,
            type: "error",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        stopDesktopControlIndicator(request.id);
        if (controllers.get(request.id) === controller) {
          controllers.delete(request.id);
        }
      }
    })();
  });

  ipcMain.on("chat:cancel", (_event, requestId: unknown) => {
    if (typeof requestId === "string") {
      controllers.get(requestId)?.abort();
    }
  });
}
