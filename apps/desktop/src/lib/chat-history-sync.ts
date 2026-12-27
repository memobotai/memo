import type { ThreadMessageLike } from "@assistant-ui/react";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeStoredMessage(value: unknown): ThreadMessageLike | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !value.id) return null;
  if (value.role !== "user" && value.role !== "assistant") return null;
  if (!Array.isArray(value.content)) return null;
  const createdAt = parseDate(value.createdAt);
  if (!createdAt) return null;

  const message: Record<string, unknown> = {
    id: value.id,
    role: value.role,
    content: value.content,
    createdAt,
  };
  if (value.role === "user" && Array.isArray(value.attachments)) {
    message.attachments = value.attachments;
  }
  if (
    value.role === "assistant" &&
    isRecord(value.status) &&
    typeof value.status.type === "string"
  ) {
    message.status = value.status;
  }
  if (isRecord(value.metadata)) {
    message.metadata = value.metadata;
  }
  return message as unknown as ThreadMessageLike;
}

export function parseStoredChatMessages(raw: string | null): ThreadMessageLike[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.messages)) return [];

  const accepted = new Set<string>();
  const result: Array<{ message: ThreadMessageLike; parentId: string | null }> = [];
  for (const item of parsed.messages) {
    if (!isRecord(item)) continue;
    const message = normalizeStoredMessage(item.message);
    if (!message?.id) continue;
    const parentId = typeof item.parentId === "string" ? item.parentId : null;
    if (parentId !== null && !accepted.has(parentId)) continue;
    if (accepted.has(message.id)) continue;
    accepted.add(message.id);
    result.push({ message, parentId });
  }

  if (typeof parsed.headId === "string" && accepted.has(parsed.headId)) {
    const byId = new Map(result.map((item) => [item.message.id!, item]));
    const path: Array<{ message: ThreadMessageLike; parentId: string | null }> = [];
    const seen = new Set<string>();
    let currentId: string | null = parsed.headId;
    while (currentId && !seen.has(currentId)) {
      const item = byId.get(currentId);
      if (!item) break;
      seen.add(currentId);
      path.push(item);
      currentId = item.parentId;
    }
    if (path.length > 0) return path.reverse().map((item) => item.message);
  }
  return result.map((item) => item.message);
}

type SignatureMessage = {
  readonly id?: string;
  readonly role: string;
  readonly content?: string | readonly unknown[];
  readonly createdAt?: Date | string | null;
};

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

function normalizePart(part: unknown): unknown {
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

function normalizeCreatedAt(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function chatMessagesSignature(
  messages: readonly SignatureMessage[],
): string {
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
                  .map(normalizePart)
                  .filter((part) => part !== null)
              : [];
        return {
          id: message.id ?? "",
          role: message.role,
          createdAt: normalizeCreatedAt(message.createdAt),
          content: parts,
        };
      }),
  );
}
