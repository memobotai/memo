import { BrowserWindow, ipcMain, type WebContents } from "electron";
import {
  ensureGatewayRunning,
  GATEWAY_BASE_URL,
  getGatewayToken,
} from "./gateway-process";

type BrowserPanelState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  connected: boolean;
  connecting: boolean;
  error: string;
};

type BrowserPanelEntry = {
  owner: WebContents;
  state: BrowserPanelState;
  socket: WebSocket | null;
  streamStart: Promise<void> | null;
  active: boolean;
  disposed: boolean;
  queue: Promise<unknown>;
  history: string[];
  historyIndex: number;
  pendingNav: "back" | "forward" | null;
  reconnectTimer: NodeJS.Timeout | null;
  onOwnerDestroyed: () => void;
};

const MOUSE_EVENTS = new Set([
  "mousePressed",
  "mouseReleased",
  "mouseMoved",
  "mouseWheel",
]);

const entries = new Map<number, BrowserPanelEntry>();

function enqueue<T>(entry: BrowserPanelEntry, task: () => Promise<T>): Promise<T> {
  const next: Promise<T> = entry.queue.then(
    (): Promise<T> => task(),
    (): Promise<T> => task(),
  );
  entry.queue = next.catch((): void => undefined);
  return next;
}

function displayUrl(raw: string): string {
  const value = raw.trim();
  if (!value || value.startsWith("data:") || value === "about:blank") {
    return "";
  }
  return value;
}

function isAllowedPageUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeAddress(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (isAllowedPageUrl(trimmed)) {
      return new URL(trimmed).toString();
    }
    return null;
  }
  const localHost = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])(?::\d+)?(?:[/?#]|$)/i;
  const looksLikeHost =
    !/\s/.test(trimmed) && (trimmed.includes(".") || localHost.test(trimmed));
  if (looksLikeHost) {
    const scheme = localHost.test(trimmed) ? "http://" : "https://";
    try {
      return new URL(`${scheme}${trimmed}`).toString();
    } catch {
      return null;
    }
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

function initialState(): BrowserPanelState {
  return {
    url: "",
    title: "",
    canGoBack: false,
    canGoForward: false,
    connected: false,
    connecting: false,
    error: "",
  };
}

function pushState(
  entry: BrowserPanelEntry,
  patch: Partial<BrowserPanelState> = {},
) {
  entry.state = {
    ...entry.state,
    ...patch,
    canGoBack: entry.historyIndex > 0,
    canGoForward: entry.historyIndex < entry.history.length - 1,
  };
  if (!entry.owner.isDestroyed()) {
    entry.owner.send("browser-panel:state", entry.state);
  }
}

function pushHistory(entry: BrowserPanelEntry, next: string) {
  entry.history = [...entry.history.slice(0, entry.historyIndex + 1), next].slice(
    -100,
  );
  entry.historyIndex = entry.history.length - 1;
}

function recordUrl(entry: BrowserPanelEntry, raw: string) {
  const next = displayUrl(raw);
  const current = entry.history[entry.historyIndex] ?? "";
  if (entry.pendingNav && next !== current) {
    const pending = entry.pendingNav;
    entry.pendingNav = null;
    if (
      pending === "back" &&
      entry.historyIndex > 0 &&
      entry.history[entry.historyIndex - 1] === next
    ) {
      entry.historyIndex -= 1;
    } else if (
      pending === "forward" &&
      entry.historyIndex < entry.history.length - 1 &&
      entry.history[entry.historyIndex + 1] === next
    ) {
      entry.historyIndex += 1;
    } else {
      pushHistory(entry, next);
    }
  } else if (next !== current) {
    pushHistory(entry, next);
  }
  pushState(entry, { url: next });
}

function socketText(data: unknown): string {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString(
      "utf8",
    );
  }
  return String(data);
}

function sendSocket(entry: BrowserPanelEntry, message: Record<string, unknown>) {
  const socket = entry.socket;
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // The stream socket closed while sending.
  }
}

function handleStreamMessage(entry: BrowserPanelEntry, text: string) {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return;
  }
  if (!message || typeof message !== "object") return;
  const record = message as Record<string, unknown>;
  switch (record.type) {
    case "frame": {
      const data = record.data;
      const metadata = record.metadata;
      if (
        typeof data !== "string" ||
        !metadata ||
        typeof metadata !== "object" ||
        entry.owner.isDestroyed()
      ) {
        return;
      }
      entry.owner.send("browser-panel:frame", {
        image: `data:image/jpeg;base64,${data}`,
        metadata,
      });
      return;
    }
    case "status": {
      pushState(entry, {
        connected: record.connected !== false,
        connecting: false,
      });
      return;
    }
    case "url": {
      if (typeof record.url === "string") recordUrl(entry, record.url);
      return;
    }
    case "tabs": {
      const tabs = Array.isArray(record.tabs) ? record.tabs : [];
      const active =
        tabs.find(
          (tab) =>
            tab &&
            typeof tab === "object" &&
            (tab as { active?: unknown }).active === true,
        ) ?? tabs[0];
      if (active && typeof active === "object") {
        const tab = active as Record<string, unknown>;
        if (typeof tab.url === "string") recordUrl(entry, tab.url);
        if (typeof tab.title === "string") {
          pushState(entry, { title: tab.title });
        }
      }
      return;
    }
    default:
      return;
  }
}

function closeSocket(entry: BrowserPanelEntry) {
  const socket = entry.socket;
  entry.socket = null;
  if (socket) {
    try {
      socket.close();
    } catch {
      // Already closed.
    }
  }
}

function streamUrl() {
  const base = GATEWAY_BASE_URL.replace(/^http/, "ws");
  return `${base}/v1/browser/panel/stream?token=${encodeURIComponent(
    getGatewayToken(),
  )}`;
}

function connectSocket(entry: BrowserPanelEntry) {
  closeSocket(entry);
  let socket: WebSocket;
  try {
    socket = new WebSocket(streamUrl());
  } catch {
    pushState(entry, {
      connecting: false,
      connected: false,
      error: "Could not connect to the browser.",
    });
    return;
  }
  entry.socket = socket;
  socket.addEventListener("open", () => {
    if (entry.socket !== socket) return;
    pushState(entry, { connecting: false, connected: true, error: "" });
  });
  socket.addEventListener("message", (event) => {
    if (entry.socket !== socket) return;
    handleStreamMessage(entry, socketText(event.data));
  });
  socket.addEventListener("close", () => {
    if (entry.socket !== socket) return;
    entry.socket = null;
    pushState(entry, {
      connected: false,
      connecting: false,
      error: "The browser connection closed.",
    });
    if (!entry.active || entry.disposed) return;
    if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null;
      if (entry.active && !entry.disposed) {
        void ensureStream(entry);
      }
    }, 2_000);
  });
  socket.addEventListener("error", () => {
    if (entry.socket !== socket) return;
    pushState(entry, { error: "Lost connection to the browser." });
  });
}

async function panelRequest(
  path: string,
  init: RequestInit = {},
): Promise<Record<string, unknown>> {
  await ensureGatewayRunning();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${getGatewayToken()}`,
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  const response = await fetch(`${GATEWAY_BASE_URL}${path}`, {
    ...init,
    headers,
  });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Use the fallback message below.
  }
  const record =
    payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : {};
  if (!response.ok) {
    const message =
      (typeof record.detail === "string" && record.detail) ||
      (typeof record.error === "string" && record.error) ||
      `Browser request failed (${response.status}).`;
    throw new Error(message);
  }
  return record;
}

function applyPanelResponse(
  entry: BrowserPanelEntry,
  payload: Record<string, unknown>,
) {
  if (typeof payload.url === "string") recordUrl(entry, payload.url);
  if (typeof payload.title === "string" && payload.title) {
    pushState(entry, { title: payload.title });
  }
}

async function ensureStream(entry: BrowserPanelEntry): Promise<void> {
  if (
    entry.socket &&
    (entry.socket.readyState === WebSocket.OPEN ||
      entry.socket.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }
  if (entry.streamStart) return entry.streamStart;
  entry.streamStart = (async () => {
    pushState(entry, { connecting: true, error: "" });
    try {
      const payload = await panelRequest("/v1/browser/panel/start", {
        method: "POST",
      });
      if (!entry.active || entry.disposed) {
        pushState(entry, { connecting: false });
        return;
      }
      applyPanelResponse(entry, payload);
      connectSocket(entry);
    } catch (error) {
      pushState(entry, {
        connecting: false,
        connected: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not start the browser.",
      });
    }
  })().finally(() => {
    entry.streamStart = null;
  });
  return entry.streamStart;
}

function sanitizeInput(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.type === "input_mouse") {
    if (
      typeof record.eventType !== "string" ||
      !MOUSE_EVENTS.has(record.eventType) ||
      typeof record.x !== "number" ||
      typeof record.y !== "number" ||
      !Number.isFinite(record.x) ||
      !Number.isFinite(record.y)
    ) {
      return null;
    }
    const message: Record<string, unknown> = {
      type: "input_mouse",
      eventType: record.eventType,
      x: record.x,
      y: record.y,
    };
    for (const key of ["deltaX", "deltaY", "clickCount", "modifiers"]) {
      const field = record[key];
      if (typeof field === "number" && Number.isFinite(field)) {
        message[key] = field;
      }
    }
    if (
      typeof record.button === "string" &&
      ["left", "right", "middle", "none"].includes(record.button)
    ) {
      message.button = record.button;
    }
    return message;
  }
  if (record.type === "input_keyboard") {
    if (
      (record.eventType !== "keyDown" && record.eventType !== "keyUp") ||
      typeof record.key !== "string" ||
      !record.key
    ) {
      return null;
    }
    const message: Record<string, unknown> = {
      type: "input_keyboard",
      eventType: record.eventType,
      key: record.key,
    };
    for (const key of ["code", "text"]) {
      if (typeof record[key] === "string") message[key] = record[key];
    }
    for (const key of [
      "windowsVirtualKeyCode",
      "nativeVirtualKeyCode",
      "modifiers",
    ]) {
      const field = record[key];
      if (typeof field === "number" && Number.isFinite(field)) {
        message[key] = field;
      }
    }
    return message;
  }
  return null;
}

function clearPendingNavLater(entry: BrowserPanelEntry) {
  setTimeout(() => {
    entry.pendingNav = null;
  }, 2_000).unref?.();
}

function ensureEntry(owner: WebContents): BrowserPanelEntry {
  const existing = entries.get(owner.id);
  if (existing && !existing.disposed) return existing;
  const entry: BrowserPanelEntry = {
    owner,
    state: initialState(),
    socket: null,
    streamStart: null,
    active: false,
    disposed: false,
    queue: Promise.resolve(),
    history: [""],
    historyIndex: 0,
    pendingNav: null,
    reconnectTimer: null,
    onOwnerDestroyed: () => disposeEntry(entry),
  };
  entries.set(owner.id, entry);
  owner.once("destroyed", entry.onOwnerDestroyed);
  return entry;
}

function disposeEntry(entry: BrowserPanelEntry) {
  if (entry.disposed) return;
  entry.disposed = true;
  entry.active = false;
  if (entry.reconnectTimer) clearTimeout(entry.reconnectTimer);
  entry.reconnectTimer = null;
  closeSocket(entry);
  entries.delete(entry.owner.id);
}

async function runPanelCommand(
  entry: BrowserPanelEntry,
  command: string,
  value?: string,
): Promise<void> {
  const body: Record<string, unknown> = { command };
  if (value !== undefined) body.value = value;
  const payload = await enqueue(entry, () =>
    panelRequest("/v1/browser/panel/command", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
  applyPanelResponse(entry, payload);
}

export function registerInAppBrowser() {
  ipcMain.handle("browser-panel:start", async (event) => {
    const owner = event.sender;
    const win = BrowserWindow.fromWebContents(owner);
    if (!win || win.isDestroyed()) {
      throw new Error("The Memo window is not available.");
    }
    const entry = ensureEntry(owner);
    entry.active = true;
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
    await ensureStream(entry);
    if (
      entry.active &&
      !entry.disposed &&
      !entry.socket &&
      !entry.state.connecting &&
      !entry.state.error
    ) {
      void ensureStream(entry);
    }
    return entry.state;
  });

  ipcMain.on("browser-panel:stop", (event) => {
    const entry = entries.get(event.sender.id);
    if (!entry) return;
    entry.active = false;
    entry.pendingNav = null;
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer);
      entry.reconnectTimer = null;
    }
    closeSocket(entry);
    entry.state = { ...entry.state, connected: false, connecting: false };
  });

  ipcMain.on("browser-panel:input", (event, value: unknown) => {
    const entry = entries.get(event.sender.id);
    if (!entry) return;
    const message = sanitizeInput(value);
    if (!message) return;
    sendSocket(entry, message);
  });

  ipcMain.handle(
    "browser-panel:command",
    async (event, command: unknown, value: unknown) => {
      const owner = event.sender;
      const win = BrowserWindow.fromWebContents(owner);
      if (!win || win.isDestroyed()) {
        throw new Error("The Memo window is not available.");
      }
      const entry = ensureEntry(owner);
      entry.active = true;
      if (!entry.socket && !entry.streamStart) {
        void ensureStream(entry);
      }
      switch (command) {
        case "back": {
          if (entry.historyIndex <= 0) return entry.state;
          entry.pendingNav = "back";
          clearPendingNavLater(entry);
          try {
            await runPanelCommand(entry, "back");
          } catch (error) {
            entry.pendingNav = null;
            const message =
              error instanceof Error ? error.message : "Could not go back.";
            pushState(entry, { error: message });
            throw new Error(message);
          }
          if (!entry.socket) {
            entry.pendingNav = null;
            entry.historyIndex = Math.max(0, entry.historyIndex - 1);
            pushState(entry, {
              url: entry.history[entry.historyIndex] ?? "",
              error: "",
            });
          }
          return entry.state;
        }
        case "forward": {
          if (entry.historyIndex >= entry.history.length - 1) {
            return entry.state;
          }
          entry.pendingNav = "forward";
          clearPendingNavLater(entry);
          try {
            await runPanelCommand(entry, "forward");
          } catch (error) {
            entry.pendingNav = null;
            const message =
              error instanceof Error ? error.message : "Could not go forward.";
            pushState(entry, { error: message });
            throw new Error(message);
          }
          if (!entry.socket) {
            entry.pendingNav = null;
            entry.historyIndex += 1;
            pushState(entry, {
              url: entry.history[entry.historyIndex] ?? "",
              error: "",
            });
          }
          return entry.state;
        }
        case "reload": {
          try {
            await runPanelCommand(entry, "reload");
            pushState(entry, { error: "" });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Could not reload the page.";
            pushState(entry, { error: message });
            throw new Error(message);
          }
          return entry.state;
        }
        case "home": {
          try {
            await runPanelCommand(entry, "home");
            pushState(entry, { error: "" });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Could not open the start page.";
            pushState(entry, { error: message });
            throw new Error(message);
          }
          return entry.state;
        }
        case "navigate": {
          const url = normalizeAddress(typeof value === "string" ? value : "");
          if (!url) {
            throw new Error("Enter a web address, for example example.com.");
          }
          entry.pendingNav = null;
          try {
            await runPanelCommand(entry, "navigate", url);
            pushState(entry, { error: "" });
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Could not load the page.";
            pushState(entry, { error: message });
            throw new Error(message);
          }
          return entry.state;
        }
        default:
          throw new Error("Unknown browser command.");
      }
    },
  );
}
