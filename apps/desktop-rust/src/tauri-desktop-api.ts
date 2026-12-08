import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

const storageKey = (key: string) => `memo.chat-history.${key}`;
const userAgentPlatform = navigator.userAgent;
const platform = /Macintosh|Mac OS X/.test(userAgentPlatform)
  ? "darwin"
  : /Windows/.test(userAgentPlatform)
    ? "win32"
    : "linux";

const call = async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
  try {
    return await invoke<T>(command, args);
  } catch (reason) {
    throw reason instanceof Error ? reason : new Error(String(reason));
  }
};

const eventId = (payload: unknown): string | null =>
  payload && typeof payload === "object" && "id" in payload && typeof payload.id === "string"
    ? payload.id
    : null;

const listenFiltered = async <T>(
  event: string,
  requestId: string,
  onEvent: (payload: T) => void,
): Promise<UnlistenFn> => {
  const unlisten = await listen<T>(event, (incoming) => {
    if (eventId(incoming.payload) === requestId) onEvent(incoming.payload);
  });
  return unlisten;
};

const tauriDesktopApi = {
  platform,
  windowControls: {
    minimize: () => void getCurrentWindow().minimize(),
    toggleMaximize: () => void getCurrentWindow().toggleMaximize(),
    close: () => void getCurrentWindow().close(),
    setDecorations: (decorations: boolean) =>
      getCurrentWindow().setDecorations(decorations),
    isDecorated: () => getCurrentWindow().isDecorated(),
  },
  chatHistory: {
    getItem: async (key: string) => localStorage.getItem(storageKey(key)),
    setItem: async (key: string, value: string) => localStorage.setItem(storageKey(key), value),
    removeItem: async (key: string) => localStorage.removeItem(storageKey(key)),
  },
  agents: {
    list: () => call<AgentProfileData[]>("agents_list"),
    backends: () => call<AgentBackendData[]>("agents_backends"),
    create: (agent: unknown) => call("agents_create", { agent }),
    update: (agentId: string, changes: unknown) =>
      call("agents_update", { agentId, changes }),
    delete: (agentId: string) => call("agents_delete", { agentId }),
  },
  models: {
    catalog: () => call<string[]>("models_catalog"),
  },
  streamChat: (
    request: { id: string },
    onEvent: (event: ChatStreamEvent) => void,
  ) => {
    let closed = false;
    let unlisten: UnlistenFn | undefined;
    void listenFiltered<ChatStreamEvent>("chat:event", request.id, onEvent)
      .then((off) => {
        if (closed) off();
        else unlisten = off;
      })
      .catch(() => {});
    void call("chat_stream", { request }).catch((reason: unknown) => {
      onEvent({
        id: request.id,
        type: "error",
        message: reason instanceof Error ? reason.message : String(reason),
      });
    });
    return () => {
      closed = true;
      unlisten?.();
    };
  },
  cancelChat: (requestId: string) => {
    void call("chat_cancel", { requestId }).catch(() => {});
  },
  onPermissionRequest: (onRequest: (request: PermissionRequest) => void) => {
    let closed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<PermissionRequest>("permission:request", (incoming) =>
      onRequest(incoming.payload),
    )
      .then((off) => {
        if (closed) off();
        else unlisten = off;
      })
      .catch(() => {});
    return () => {
      closed = true;
      unlisten?.();
    };
  },
  respondPermission: (response: { id: string; allowed: boolean }) => {
    void call("permission_respond", {
      id: response.id,
      allowed: response.allowed,
    }).catch(() => {});
  },
  getGatewayStatus: () => call("gateway_status"),
  restartGateway: () => call("gateway_restart"),
  traceSpeech: () => undefined,
};

Object.defineProperty(window, "desktopApi", {
  configurable: false,
  enumerable: false,
  value: tauriDesktopApi,
});
