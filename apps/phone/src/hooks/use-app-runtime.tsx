import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  AssistantRuntimeProvider,
  useAui,
  useAuiState,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadAssistantMessagePart,
  type ThreadMessage,
  type ThreadMessageLike,
} from "@assistant-ui/react-native";
import { AppState, Linking } from "react-native";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  agentSystemPrompt,
  botSystemPrompt,
  normalizeBotSettings,
  type PermissionMode,
  type ThinkingMode,
} from "@/src/agent-config";
import {
  createThreadId,
  legacyLocalHistoryKey,
  loadAgentThreads,
  loadThreadMessages,
  saveThreadHistory,
} from "@/src/chat-history";
import { usePhone, type PhoneAgent } from "@/src/providers/phone-provider";
import { gatewayAuthHeaders } from "@/src/gateway-auth";
import {
  requestPermission,
  type PendingPermission,
} from "@/src/permission-bridge";
import { useThreadControls } from "@/src/thread-controls";

type ChatContent = { role: string; content: string };

function textContent(messages: readonly ThreadMessage[]): ChatContent[] {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      role: message.role,
      content: message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n"),
    }))
    .filter((message) => message.content.length > 0);
}

type SseToolEvent = Readonly<{
  id: string;
  name: string;
  args: Record<string, unknown>;
  hasResult: boolean;
  result: unknown;
  isError?: boolean;
  startedAt?: number;
  completedAt?: number;
}>;

type ParsedSseBlock = Readonly<{
  text: string;
  error: string | null;
  toolEvents: readonly SseToolEvent[];
  permissions: readonly PendingPermission[];
  images: readonly string[];
}>;

function parsePermission(value: unknown): PendingPermission | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.command !== "string" ||
    typeof record.cwd !== "string"
  ) {
    return null;
  }
  return {
    id: record.id,
    kind: "computer_control",
    command: record.command,
    cwd: record.cwd,
    osIsolated: record.os_isolated === true,
  };
}

function parseToolEvent(value: unknown): SseToolEvent | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.name !== "string" ||
    !record.arguments ||
    typeof record.arguments !== "object" ||
    Array.isArray(record.arguments)
  ) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    args: record.arguments as Record<string, unknown>,
    hasResult: "result" in record,
    result: record.result,
    isError: typeof record.is_error === "boolean" ? record.is_error : undefined,
  };
}

function parseSseBlock(block: string): ParsedSseBlock {
  let text = "";
  let error: string | null = null;
  const toolEvents: SseToolEvent[] = [];
  const permissions: PendingPermission[] = [];
  const images: string[] = [];

  for (const line of block.split("\n")) {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed.startsWith("data:")) continue;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") continue;

    try {
      const payload = JSON.parse(data) as {
        object?: unknown;
        choices?: { delta?: { content?: unknown } }[];
        error?: { message?: unknown };
        tool_call?: unknown;
        permission?: unknown;
        image?: { data?: unknown; media_type?: unknown };
      };
      if (typeof payload.error?.message === "string") {
        error = payload.error.message;
      }
      if (payload.object === "memo.permission_request") {
        const permission = parsePermission(payload.permission);
        if (permission) permissions.push(permission);
        continue;
      }
      if (payload.object === "memo.tool_call") {
        const toolEvent = parseToolEvent(payload.tool_call);
        if (toolEvent) toolEvents.push(toolEvent);
        continue;
      }
      if (
        payload.object === "memo.image" &&
        typeof payload.image?.data === "string" &&
        typeof payload.image.media_type === "string" &&
        payload.image.media_type.startsWith("image/")
      ) {
        images.push(
          `data:${payload.image.media_type};base64,${payload.image.data}`,
        );
        continue;
      }
      const content = payload.choices?.[0]?.delta?.content;
      if (typeof content === "string") text += content;
    } catch {
      // Ignore malformed or heartbeat frames.
    }
  }

  return { text, error, toolEvents, permissions, images };
}

async function gatewayErrorMessage(response: Response) {
  const fallback = `Memo gateway request failed (${response.status}).`;
  const body = await response.text();
  if (!body.trim()) return fallback;
  try {
    const payload = JSON.parse(body) as {
      detail?: unknown;
      error?: { message?: unknown };
    };
    if (typeof payload.detail === "string") return payload.detail;
    if (typeof payload.error?.message === "string") {
      return payload.error.message;
    }
  } catch {
    // Use the plain response text when the body is not JSON.
  }
  return body.trim() || fallback;
}

function memoAgentPayload(
  agent: PhoneAgent,
  model: string,
  permissionMode: PermissionMode,
  thinkingMode: ThinkingMode,
) {
  const bot = normalizeBotSettings(agent.bot, agent.name);
  const botUsesExistingApps = bot.allowedComposioApps.includes("*");
  const botComposioApps = botUsesExistingApps
    ? agent.composioToolkits
    : bot.allowedComposioApps;
  return {
    id: agent.id,
    name: agent.name,
    isChiefOfStaff: agent.isChiefOfStaff === true,
    cli: agent.cli,
    model,
    composioEnabled:
      bot.allowedTools.includes("integrations") &&
      (botUsesExistingApps
        ? agent.composioEnabled
        : botComposioApps.length > 0),
    composioUserId: agent.composioUserId,
    composioToolkits: botComposioApps,
    computerTarget: agent.computerTarget,
    allowedTools: bot.allowedTools,
    permissionMode,
    thinkingMode,
    allowedComposioTools: bot.allowedComposioTools,
    allowedMcpServers: bot.allowedMcpServers,
  };
}

export function createMemoModelAdapter(
  gatewayUrl: string,
  agent: PhoneAgent,
  model: string,
  permissionMode: PermissionMode,
  thinkingMode: ThinkingMode,
): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      const systemPrompt = [agentSystemPrompt(agent), botSystemPrompt(agent)]
        .filter(Boolean)
        .join("\n\n");
      const body = JSON.stringify({
        model: "codex",
        memo_agent: memoAgentPayload(agent, model, permissionMode, thinkingMode),
        messages: [
          { role: "system", content: systemPrompt },
          ...textContent(messages),
        ],
        stream: true,
      });
      const headers: Record<string, string> = {
        Accept: "text/event-stream",
        "Content-Type": "application/json",
        "X-Memo-Desktop": "1",
        "X-Memo-Computer-Tools": "1",
        ...gatewayAuthHeaders(),
      };

      let response: Response;
      try {
        response = await fetch(`${gatewayUrl}/v1/chat/completions`, {
          method: "POST",
          headers,
          body,
          signal: abortSignal,
        });
      } catch (error) {
        if (abortSignal?.aborted) throw error;
        throw new Error(
          error instanceof Error && error.message
            ? error.message
            : "Could not reach the Memo gateway.",
        );
      }

      if (!response.ok) {
        throw new Error(await gatewayErrorMessage(response));
      }

      const toolCalls = new Map<string, SseToolEvent>();
      const toolOrder: string[] = [];
      const images: string[] = [];
      let text = "";
      type ToolPart = Extract<ThreadAssistantMessagePart, { type: "tool-call" }>;

      const buildContent = (): ThreadAssistantMessagePart[] => {
        const parts: ThreadAssistantMessagePart[] = [];
        for (const id of toolOrder) {
          const call = toolCalls.get(id);
          if (!call) continue;
          parts.push({
            type: "tool-call",
            toolCallId: call.id,
            toolName: call.name,
            args: call.args as ToolPart["args"],
            argsText: JSON.stringify(call.args ?? {}),
            ...(call.hasResult
              ? {
                  result: call.result ?? null,
                  ...(call.isError !== undefined
                    ? { isError: call.isError }
                    : {}),
                }
              : {}),
            ...(call.startedAt !== undefined
              ? {
                  timing: {
                    startedAt: call.startedAt,
                    ...(call.completedAt !== undefined
                      ? { completedAt: call.completedAt }
                      : {}),
                  },
                }
              : {}),
          });
        }
        if (text) parts.push({ type: "text", text });
        for (const image of images) parts.push({ type: "image", image });
        return parts;
      };

      const resolvePermission = async (permission: PendingPermission) => {
        const allowed = await requestPermission(permission, abortSignal);
        if (abortSignal?.aborted) return;
        let permissionResponse: Response;
        try {
          permissionResponse = await fetch(
            `${gatewayUrl}/v1/permissions/${encodeURIComponent(permission.id)}`,
            {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
                "X-Memo-Desktop": "1",
                "X-Memo-Computer-Tools": "1",
                ...gatewayAuthHeaders(),
              },
              body: JSON.stringify({ allowed }),
            },
          );
        } catch {
          throw new Error("Could not send the permission response.");
        }
        if (!permissionResponse.ok) {
          throw new Error(await gatewayErrorMessage(permissionResponse));
        }
      };

      const applyBlock = async (parsed: ParsedSseBlock) => {
        if (parsed.error) throw new Error(parsed.error);
        let changed = false;
        if (parsed.text) {
          text += parsed.text;
          changed = true;
        }
        for (const toolEvent of parsed.toolEvents) {
          const previous = toolCalls.get(toolEvent.id);
          if (!previous) toolOrder.push(toolEvent.id);
          if (
            toolEvent.hasResult &&
            !previous?.hasResult &&
            toolEvent.result &&
            typeof toolEvent.result === "object"
          ) {
            const signInUrl = (
              toolEvent.result as { memo_sign_in_url?: unknown }
            ).memo_sign_in_url;
            if (
              typeof signInUrl === "string" &&
              signInUrl.startsWith("https://")
            ) {
              void Linking.openURL(signInUrl).catch(() => undefined);
            }
          }
          const now = Date.now();
          toolCalls.set(toolEvent.id, {
            ...toolEvent,
            startedAt: previous?.startedAt ?? now,
            completedAt: toolEvent.hasResult
              ? previous?.completedAt ?? now
              : previous?.completedAt,
          });
          changed = true;
        }
        if (parsed.images.length) {
          images.push(...parsed.images);
          changed = true;
        }
        for (const permission of parsed.permissions) {
          await resolvePermission(permission);
        }
        return changed;
      };

      const reader = response.body?.getReader?.();
      if (!reader) {
        const parsed = parseSseBlock(await response.text());
        await applyBlock(parsed);
        const content = buildContent();
        yield {
          content: content.length
            ? content
            : [{ type: "text", text: "The gateway returned no response." }],
        };
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let yielded = false;

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            const changed = await applyBlock(parseSseBlock(block));
            if (!changed) continue;
            const content = buildContent();
            if (!content.length) continue;
            yielded = true;
            yield { content };
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          const changed = await applyBlock(parseSseBlock(buffer));
          if (changed) {
            const content = buildContent();
            if (content.length) {
              yielded = true;
              yield { content };
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      if (!yielded) {
        yield {
          content: [{ type: "text", text: "The gateway returned no response." }],
        };
      }
    },
  };
}

type RuntimeBootstrap = {
  requestKey: string;
  threadId: string;
  messages: readonly ThreadMessageLike[];
};

function parseStoredMessages(raw: string | null): readonly ThreadMessageLike[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    const messages: ThreadMessageLike[] = [];
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (record.role !== "user" && record.role !== "assistant") continue;
      if (typeof record.text !== "string" || !record.text.trim()) continue;
      const createdAt =
        typeof record.createdAt === "string" && record.createdAt
          ? new Date(record.createdAt)
          : undefined;
      const validDate =
        createdAt && !Number.isNaN(createdAt.getTime()) ? createdAt : undefined;
      messages.push({
        ...(typeof record.id === "string" && record.id
          ? { id: record.id }
          : {}),
        role: record.role,
        content: [{ type: "text", text: record.text }],
        createdAt: validDate,
        ...(record.role === "assistant"
          ? { status: { type: "complete" as const, reason: "stop" as const } }
          : {}),
      });
    }
    return messages;
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
    .join(",")}}`;
}

function normalizeSignaturePart(part: unknown): unknown {
  if (!isRecord(part)) return null;
  if (part.type === "text" && typeof part.text === "string") {
    return { type: "text", text: part.text };
  }
  if (part.type === "image" && typeof part.image === "string") {
    return { type: "image", image: part.image };
  }
  if (
    part.type === "tool-call" &&
    typeof part.toolCallId === "string" &&
    typeof part.toolName === "string"
  ) {
    return {
      type: "tool-call",
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args: stableJson(part.args ?? {}),
      ...(part.result !== undefined
        ? { result: stableJson(part.result) }
        : undefined),
      ...(typeof part.isError === "boolean"
        ? { isError: part.isError }
        : undefined),
    };
  }
  return null;
}

type SignatureMessage = {
  readonly id?: string;
  readonly role: string;
  readonly content?: string | readonly unknown[];
  readonly createdAt?: Date | string | null;
};

function normalizeSignatureDate(value: Date | string | null | undefined) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function messagesSignature(messages: readonly SignatureMessage[]) {
  return JSON.stringify(
    messages
      .filter(
        (message) => message.role === "user" || message.role === "assistant",
      )
      .map((message) => {
        const rawContent = message.content;
        const parts =
          typeof rawContent === "string"
            ? [{ type: "text", text: rawContent }]
            : Array.isArray(rawContent)
              ? rawContent
                  .map(normalizeSignaturePart)
                  .filter((part) => part !== null)
              : [];
        return {
          id: message.id ?? "",
          role: message.role,
          createdAt: normalizeSignatureDate(message.createdAt),
          content: parts,
        };
      }),
  );
}

function HistorySaver({
  gatewayUrl,
  agentId,
  threadId,
  children,
}: Readonly<{
  gatewayUrl: string;
  agentId: string;
  threadId: string;
  children: ReactNode;
}>) {
  const aui = useAui();
  const messages = useAuiState((state) => state.thread.messages);
  const isRunning = useAuiState((state) => state.thread.isRunning);
  const isLoading = useAuiState((state) => state.thread.isLoading);
  const messagesRef = useRef(messages);
  const busyRef = useRef(false);
  useEffect(() => {
    messagesRef.current = messages;
    busyRef.current = isRunning || isLoading;
  }, [isLoading, isRunning, messages]);
  const lastSaved = useRef<string | null>(null);
  const pending = useRef<Readonly<{
    gatewayUrl: string;
    agentId: string;
    threadId: string;
    messages: readonly ThreadMessage[];
  }> | null>(null);

  useEffect(() => {
    const signature = messagesSignature(messages);
    if (lastSaved.current === null) {
      lastSaved.current = signature;
      return;
    }
    if (signature === lastSaved.current) return;
    pending.current = { gatewayUrl, agentId, threadId, messages };
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      const attempt = (attemptNumber: number) => {
        void saveThreadHistory(gatewayUrl, agentId, threadId, messages)
          .then(() => {
            if (!cancelled) {
              lastSaved.current = signature;
              if (pending.current?.messages === messages) {
                pending.current = null;
              }
            }
          })
          .catch(() => {
            if (!cancelled && attemptNumber < 1) {
              retryTimer = setTimeout(() => attempt(attemptNumber + 1), 1500);
            }
          });
      };
      attempt(0);
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [agentId, gatewayUrl, messages, threadId]);

  useEffect(() => {
    let cancelled = false;
    let polling = false;
    const poll = async () => {
      if (cancelled || polling) return;
      if (AppState.currentState !== "active") return;
      if (busyRef.current) return;
      polling = true;
      try {
        const remote = await loadThreadMessages(gatewayUrl, agentId, threadId);
        if (cancelled || busyRef.current) return;
        const localMessages = messagesRef.current;
        if (remote.length === 0) return;
        const remoteSignature = messagesSignature(remote);
        const localSignature = messagesSignature(localMessages);
        if (remoteSignature === localSignature) {
          if (lastSaved.current === null) lastSaved.current = remoteSignature;
          return;
        }
        if (lastSaved.current === null) return;
        if (localSignature !== lastSaved.current) return;
        lastSaved.current = remoteSignature;
        aui.thread().reset(remote);
      } catch {
        // Keep local messages when the gateway cannot be reached.
      } finally {
        polling = false;
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void poll();
    });
    return () => {
      cancelled = true;
      clearInterval(timer);
      subscription.remove();
    };
  }, [agentId, aui, gatewayUrl, threadId]);

  useEffect(() => {
    return () => {
      const latest = pending.current;
      if (!latest) return;
      pending.current = null;
      void saveThreadHistory(
        latest.gatewayUrl,
        latest.agentId,
        latest.threadId,
        latest.messages,
      ).catch(() => undefined);
    };
  }, []);

  return <>{children}</>;
}

function ConversationRuntime({
  gatewayUrl,
  activeAgent,
  activeModel,
  permissionMode,
  thinkingMode,
  threadId,
  initialMessages,
  children,
}: Readonly<{
  gatewayUrl: string;
  activeAgent: PhoneAgent;
  activeModel: string;
  permissionMode: PermissionMode;
  thinkingMode: ThinkingMode;
  threadId: string;
  initialMessages: readonly ThreadMessageLike[];
  children: ReactNode;
}>) {
  const settingsRef = useRef({
    gatewayUrl,
    activeAgent,
    activeModel,
    permissionMode,
    thinkingMode,
  });
  useEffect(() => {
    settingsRef.current = {
      gatewayUrl,
      activeAgent,
      activeModel,
      permissionMode,
      thinkingMode,
    };
  }, [gatewayUrl, activeAgent, activeModel, permissionMode, thinkingMode]);
  const adapter = useMemo<ChatModelAdapter>(
    () => ({
      run: (options) =>
        createMemoModelAdapter(
          settingsRef.current.gatewayUrl,
          settingsRef.current.activeAgent,
          settingsRef.current.activeModel,
          settingsRef.current.permissionMode,
          settingsRef.current.thinkingMode,
        ).run(options),
    }),
    [],
  );
  const runtime = useLocalRuntime(adapter, { initialMessages });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <HistorySaver
        gatewayUrl={gatewayUrl}
        agentId={activeAgent.id}
        threadId={threadId}
      >
        {children}
      </HistorySaver>
    </AssistantRuntimeProvider>
  );
}

export function PhoneRuntimeProvider({
  children,
  threadId: requestedThreadId,
}: Readonly<{ children: ReactNode; threadId?: string }>) {
  const { gatewayUrl, activeComputer, activeAgent, activeModel } = usePhone();
  const { permissionMode, thinkingMode } = useThreadControls();
  const computerId = activeComputer?.id ?? "none";
  const requested = requestedThreadId?.trim() || null;
  const requestKey = `${computerId}::${activeAgent.id}::${requested ?? "latest"}`;
  const [bootstrap, setBootstrap] = useState<RuntimeBootstrap | null>(null);

  useEffect(() => {
    let active = true;
    const agentId = activeAgent.id;
    const load = async () => {
      let resolvedThreadId = requested;
      let messages: readonly ThreadMessageLike[] = [];
      try {
        if (requested) {
          messages = await loadThreadMessages(
            gatewayUrl,
            agentId,
            requested,
          );
        } else {
          const threads = await loadAgentThreads(gatewayUrl, agentId);
          if (threads.length > 0) {
            resolvedThreadId = threads[0].id;
            messages = await loadThreadMessages(
              gatewayUrl,
              agentId,
              resolvedThreadId,
            );
          } else {
            const legacyKey = legacyLocalHistoryKey(computerId, agentId);
            const legacyRaw = await AsyncStorage.getItem(legacyKey).catch(
              () => null,
            );
            resolvedThreadId = createThreadId();
            messages = parseStoredMessages(legacyRaw);
            if (messages.length > 0) {
              try {
                await saveThreadHistory(
                  gatewayUrl,
                  agentId,
                  resolvedThreadId,
                  messages,
                );
                await AsyncStorage.removeItem(legacyKey).catch(
                  () => undefined,
                );
              } catch {
                // Keep the phone copy if the computer could not save it yet.
              }
            }
          }
        }
      } catch {
        resolvedThreadId = requested ?? createThreadId();
        messages = [];
      }
      if (!active || !resolvedThreadId) return;
      setBootstrap({
        requestKey,
        threadId: resolvedThreadId,
        messages,
      });
    };
    void load();
    return () => {
      active = false;
    };
  }, [activeAgent.id, computerId, gatewayUrl, requestKey, requested]);

  if (!bootstrap || bootstrap.requestKey !== requestKey) {
    return null;
  }

  return (
    <ConversationRuntime
      key={`${computerId}::${activeAgent.id}::${bootstrap.threadId}`}
      gatewayUrl={gatewayUrl}
      activeAgent={activeAgent}
      activeModel={activeModel}
      permissionMode={permissionMode}
      thinkingMode={thinkingMode}
      threadId={bootstrap.threadId}
      initialMessages={bootstrap.messages}
    >
      {children}
    </ConversationRuntime>
  );
}
