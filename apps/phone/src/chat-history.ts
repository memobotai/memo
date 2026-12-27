import AsyncStorage from "@react-native-async-storage/async-storage";
import type {
  ThreadAssistantMessagePart,
  ThreadMessageLike,
} from "@assistant-ui/react-native";
import { gatewayJson, readGatewayError } from "@/src/gateway-api";
import { gatewayAuthHeaders } from "@/src/gateway-auth";

export const CHAT_HISTORY_PREFIX = "memo.phone.history.";
const DESKTOP_HISTORY_PREFIX = "memo.agent.";
const DESKTOP_CLEAR_PREFIX = "memo.";
const MAX_KEY_LENGTH = 512;

type StoredThread = Readonly<{
  remoteId: string;
  status: "regular" | "archived";
  title?: string;
  externalId?: string;
  custom?: Record<string, unknown>;
}>;

type StoredMessage = Readonly<{
  id: string;
  role: "user" | "assistant" | "system";
  content: readonly unknown[];
  createdAt: string;
  attachments?: readonly unknown[];
  status?: { type: string; reason?: string };
  metadata?: Record<string, unknown>;
}>;

type StoredRepositoryItem = Readonly<{
  message: StoredMessage;
  parentId: string | null;
  runConfig?: Record<string, unknown>;
}>;

type SerializableMessage = Readonly<{
  id?: string;
  role: string;
  content?: string | readonly unknown[];
  createdAt?: Date | string | null;
}>;

export type ChatHistoryThread = Readonly<{
  id: string;
  title: string;
  preview: string;
  updatedAt: Date | null;
  messageCount: number;
}>;

type ToolPart = Extract<ThreadAssistantMessagePart, { type: "tool-call" }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function historyKey(agentId: string, suffix: string) {
  return `${DESKTOP_HISTORY_PREFIX}${agentId}${suffix}`;
}

function threadsKey(agentId: string) {
  return historyKey(agentId, "threads");
}

function messagesKey(agentId: string, threadId: string) {
  return historyKey(agentId, `messages:${threadId}`);
}

function validateKey(key: string) {
  if (!key || key.length > MAX_KEY_LENGTH) {
    throw new Error("Invalid chat-history key.");
  }
}

function historyPath(key: string) {
  validateKey(key);
  return `/v1/chat-history/${encodeURIComponent(key)}`;
}

async function getHistoryValue(
  gatewayUrl: string,
  key: string,
): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(`${gatewayUrl}${historyPath(key)}`, {
      headers: {
        Accept: "application/json",
        ...gatewayAuthHeaders(),
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message) throw error;
    throw new Error("Could not reach the Memo gateway.");
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      await readGatewayError(response, "Could not load chat history."),
    );
  }
  const payload = (await response.json()) as { value?: unknown };
  return typeof payload.value === "string" ? payload.value : null;
}

async function setHistoryValue(
  gatewayUrl: string,
  key: string,
  value: string,
): Promise<void> {
  validateKey(key);
  await gatewayJson(gatewayUrl, historyPath(key), {
    method: "PUT",
    body: { value },
  });
}

async function removeHistoryValue(gatewayUrl: string, key: string) {
  validateKey(key);
  await gatewayJson(gatewayUrl, historyPath(key), { method: "DELETE" });
}

function parseThreadMetadata(raw: string | null): StoredThread[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const threads: StoredThread[] = [];
    for (const item of parsed) {
      if (!isRecord(item) || typeof item.remoteId !== "string") continue;
      const status = item.status === "archived" ? "archived" : "regular";
      threads.push({
        remoteId: item.remoteId,
        status,
        ...(typeof item.externalId === "string"
          ? { externalId: item.externalId }
          : {}),
        ...(typeof item.title === "string" ? { title: item.title } : {}),
        ...(isRecord(item.custom) ? { custom: item.custom } : {}),
      });
    }
    return threads;
  } catch {
    return [];
  }
}

function parseRepository(raw: string): StoredRepositoryItem[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.messages)) return [];
  const accepted = new Set<string>();
  const result: StoredRepositoryItem[] = [];
  for (const item of parsed.messages) {
    if (!isRecord(item) || !isRecord(item.message)) continue;
    const message = item.message;
    if (
      typeof message.id !== "string" ||
      (message.role !== "user" &&
        message.role !== "assistant" &&
        message.role !== "system") ||
      !Array.isArray(message.content) ||
      !parseDate(message.createdAt)
    ) {
      continue;
    }
    const parentId =
      typeof item.parentId === "string" ? item.parentId : null;
    if (parentId !== null && !accepted.has(parentId)) continue;
    if (accepted.has(message.id)) continue;
    accepted.add(message.id);
    result.push({
      message: {
        id: message.id,
        role: message.role,
        content: message.content,
        createdAt:
          typeof message.createdAt === "string"
            ? message.createdAt
            : new Date(message.createdAt as number).toISOString(),
        ...(Array.isArray(message.attachments)
          ? { attachments: message.attachments }
          : {}),
        ...(isRecord(message.status) && typeof message.status.type === "string"
          ? {
              status: {
                type: message.status.type,
                ...(typeof message.status.reason === "string"
                  ? { reason: message.status.reason }
                  : {}),
              },
            }
          : {}),
        ...(isRecord(message.metadata)
          ? { metadata: message.metadata }
          : {}),
      },
      parentId,
      ...(isRecord(item.runConfig) ? { runConfig: item.runConfig } : {}),
    });
  }
  if (typeof parsed.headId === "string" && accepted.has(parsed.headId)) {
    const itemsById = new Map(
      result.map((item) => [item.message.id, item]),
    );
    const path: StoredRepositoryItem[] = [];
    const seen = new Set<string>();
    let currentId: string | null = parsed.headId;
    while (currentId && !seen.has(currentId)) {
      const item = itemsById.get(currentId);
      if (!item) break;
      seen.add(currentId);
      path.push(item);
      currentId = item.parentId;
    }
    if (path.length > 0) return path.reverse();
  }
  return result;
}

function modelContentParts(
  content: readonly unknown[],
): ThreadAssistantMessagePart[] {
  const parts: ThreadAssistantMessagePart[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") {
      parts.push({ type: "text", text: part.text });
      continue;
    }
    if (part.type === "image" && typeof part.image === "string") {
      parts.push({ type: "image", image: part.image });
      continue;
    }
    if (
      part.type === "tool-call" &&
      typeof part.toolCallId === "string" &&
      typeof part.toolName === "string"
    ) {
      const args = isRecord(part.args) ? part.args : {};
      parts.push({
        type: "tool-call",
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        args: args as ToolPart["args"],
        argsText:
          typeof part.argsText === "string"
            ? part.argsText
            : JSON.stringify(args),
        ...("result" in part
          ? { result: part.result ?? null }
          : {}),
        ...(typeof part.isError === "boolean"
          ? { isError: part.isError }
          : {}),
      });
    }
  }
  return parts;
}

function modelMessageToThreadMessage(
  raw: StoredMessage,
): ThreadMessageLike | null {
  if (raw.role !== "user" && raw.role !== "assistant") return null;
  const createdAt = parseDate(raw.createdAt);
  if (!createdAt) return null;
  const content = modelContentParts(raw.content);
  if (content.length === 0) return null;
  return {
    id: raw.id,
    role: raw.role,
    content: content as ThreadMessageLike["content"],
    createdAt,
    ...(raw.role === "assistant"
      ? { status: { type: "complete" as const, reason: "stop" as const } }
      : {}),
  };
}

function threadMessageText(message: {
  content?:
    | string
    | readonly { type?: string; text?: unknown }[]
    | unknown;
}) {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        isRecord(part) &&
        part.type === "text" &&
        typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

function messageTime(message: {
  createdAt?: Date | string | null;
}): Date | null {
  return parseDate(message.createdAt);
}

export async function loadThreadMessages(
  gatewayUrl: string,
  agentId: string,
  threadId: string,
): Promise<readonly ThreadMessageLike[]> {
  const raw = await getHistoryValue(
    gatewayUrl,
    messagesKey(agentId, threadId),
  );
  if (!raw) return [];
  return parseRepository(raw)
    .map((item) => modelMessageToThreadMessage(item.message))
    .filter((message): message is ThreadMessageLike => message !== null);
}

export function deriveThreadTitle(
  messages: readonly ThreadMessageLike[],
) {
  const firstUser = messages.find((message) => message.role === "user");
  if (!firstUser) return "New Chat";
  const text = threadMessageText(firstUser).trim();
  if (!text) return "New Chat";
  return text.length > 50 ? `${text.slice(0, 47)}...` : text;
}

export async function loadAgentThreads(
  gatewayUrl: string,
  agentId: string,
): Promise<readonly ChatHistoryThread[]> {
  const raw = await getHistoryValue(gatewayUrl, threadsKey(agentId));
  const threads = parseThreadMetadata(raw).filter(
    (thread) => thread.status === "regular",
  );
  const loaded = await Promise.all(
    threads.map(async (thread): Promise<ChatHistoryThread | null> => {
      try {
        const messages = await loadThreadMessages(
          gatewayUrl,
          agentId,
          thread.remoteId,
        );
        if (messages.length === 0) return null;
        const last = messages[messages.length - 1];
        const previewMessage =
          [...messages]
            .reverse()
            .find((message) => threadMessageText(message).trim().length > 0) ??
          last;
        const previewText = threadMessageText(previewMessage)
          .trim()
          .replace(/\s+/g, " ");
        return {
          id: thread.remoteId,
          title: thread.title?.trim() || deriveThreadTitle(messages),
          preview:
            previewText.length > 100
              ? `${previewText.slice(0, 97)}...`
              : previewText,
          updatedAt: messageTime(last),
          messageCount: messages.length,
        };
      } catch {
        return null;
      }
    }),
  );
  return loaded
    .filter((thread): thread is ChatHistoryThread => thread !== null)
    .sort(
      (a, b) =>
        (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0),
    );
}

function createStoredId(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

export function createThreadId() {
  return createStoredId("thread");
}

function serializeThreadRepository(messages: readonly SerializableMessage[]) {
  const items: StoredRepositoryItem[] = [];
  let parentId: string | null = null;
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const rawContent =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : Array.isArray(message.content)
          ? message.content
          : [];
    const content: Record<string, unknown>[] = [];
    for (const part of rawContent) {
      if (!isRecord(part)) continue;
      if (part.type === "text" && typeof part.text === "string") {
        if (part.text) content.push({ type: "text", text: part.text });
      } else if (part.type === "image" && typeof part.image === "string") {
        content.push({ type: "image", image: part.image });
      } else if (
        part.type === "tool-call" &&
        typeof part.toolCallId === "string" &&
        typeof part.toolName === "string"
      ) {
        content.push({
          type: "tool-call",
          toolCallId: part.toolCallId,
          toolName: part.toolName,
          args: part.args,
          argsText: part.argsText,
          ...("result" in part ? { result: part.result } : {}),
          ...(typeof part.isError === "boolean"
            ? { isError: part.isError }
            : {}),
        });
      }
    }
    if (content.length === 0) continue;
    const id = message.id || createStoredId("msg");
    const created =
      message.createdAt instanceof Date
        ? message.createdAt
        : parseDate(message.createdAt);
    const createdAt =
      created && !Number.isNaN(created.getTime())
        ? created.toISOString()
        : new Date().toISOString();
    const stored: StoredMessage = {
      id,
      role: message.role,
      content,
      createdAt,
      ...(message.role === "user"
        ? { attachments: [] }
        : { status: { type: "complete", reason: "stop" } }),
      metadata:
        message.role === "assistant"
          ? {
              unstable_state: null,
              unstable_annotations: [],
              unstable_data: [],
              steps: [],
              custom: {},
            }
          : { custom: {} },
    };
    items.push({ message: stored, parentId });
    parentId = id;
  }
  return {
    headId: parentId,
    messages: items,
  };
}

async function ensureThreadMetadata(
  gatewayUrl: string,
  agentId: string,
  threadId: string,
  messages: readonly SerializableMessage[],
) {
  const raw = await getHistoryValue(gatewayUrl, threadsKey(agentId));
  const threads = parseThreadMetadata(raw);
  const index = threads.findIndex((thread) => thread.remoteId === threadId);
  let changed = false;
  const title = deriveThreadTitle(
    serializeThreadRepository(messages).messages
      .map((item) => modelMessageToThreadMessage(item.message))
      .filter((item): item is ThreadMessageLike => item !== null),
  );
  if (index < 0) {
    threads.unshift({
      remoteId: threadId,
      status: "regular",
      title,
    });
    changed = true;
  } else if (!threads[index].title?.trim()) {
    threads[index] = { ...threads[index], title };
    changed = true;
  }
  if (changed) {
    await setHistoryValue(gatewayUrl, threadsKey(agentId), JSON.stringify(threads));
  }
}

export async function saveThreadHistory(
  gatewayUrl: string,
  agentId: string,
  threadId: string,
  messages: readonly SerializableMessage[],
): Promise<void> {
  if (messages.length === 0) return;
  const repository = serializeThreadRepository(messages);
  if (repository.messages.length === 0) return;
  await setHistoryValue(
    gatewayUrl,
    messagesKey(agentId, threadId),
    JSON.stringify(repository),
  );
  await ensureThreadMetadata(gatewayUrl, agentId, threadId, messages);
}

export async function archiveThread(
  gatewayUrl: string,
  agentId: string,
  threadId: string,
): Promise<void> {
  const raw = await getHistoryValue(gatewayUrl, threadsKey(agentId));
  const threads = parseThreadMetadata(raw);
  const index = threads.findIndex((thread) => thread.remoteId === threadId);
  if (index < 0 || threads[index].status === "archived") return;
  threads[index] = { ...threads[index], status: "archived" };
  await setHistoryValue(
    gatewayUrl,
    threadsKey(agentId),
    JSON.stringify(threads),
  );
}

export async function deleteThread(
  gatewayUrl: string,
  agentId: string,
  threadId: string,
): Promise<void> {
  const raw = await getHistoryValue(gatewayUrl, threadsKey(agentId));
  const threads = parseThreadMetadata(raw);
  const remaining = threads.filter((thread) => thread.remoteId !== threadId);
  if (remaining.length !== threads.length) {
    await setHistoryValue(
      gatewayUrl,
      threadsKey(agentId),
      JSON.stringify(remaining),
    );
  }
  await removeHistoryValue(gatewayUrl, messagesKey(agentId, threadId));
}

export function legacyLocalHistoryKey(computerId: string, agentId: string) {
  return `${CHAT_HISTORY_PREFIX}${encodeURIComponent(
    computerId,
  )}::${encodeURIComponent(agentId)}`;
}

export async function clearAllChatHistory(gatewayUrl?: string) {
  if (gatewayUrl) {
    await gatewayJson(
      gatewayUrl,
      `/v1/chat-history?prefix=${encodeURIComponent(DESKTOP_CLEAR_PREFIX)}`,
      { method: "DELETE" },
    );
  }
  const keys = await AsyncStorage.getAllKeys();
  const historyKeys = keys.filter((key) =>
    key.startsWith(CHAT_HISTORY_PREFIX),
  );
  if (historyKeys.length > 0) {
    await AsyncStorage.multiRemove(historyKeys);
  }
}

export { removeHistoryValue, threadsKey, messagesKey };
