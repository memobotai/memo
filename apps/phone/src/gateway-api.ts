import { File } from "expo-file-system";
import { Platform } from "react-native";
import { gatewayAuthHeaders } from "@/src/gateway-auth";

export async function recordingFormFile(uri: string): Promise<Blob> {
  if (Platform.OS === "web") {
    const response = await fetch(uri);
    if (!response.ok) throw new Error("Could not read the recording.");
    return await response.blob();
  }
  // Expo's fetch cannot upload React Native's `{ uri }` FormData parts.
  // A File instance provides `name`, `type`, and `bytes()` instead.
  return new File(uri) as unknown as Blob;
}

export async function readGatewayError(response: Response, fallback?: string) {
  const message = fallback ?? `Memo gateway request failed (${response.status}).`;
  const body = await response.text();
  if (!body.trim()) return message;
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
  return body.trim() || message;
}

export type GatewayRequestOptions = Readonly<{
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}>;

export async function gatewayJson<T>(
  gatewayUrl: string,
  path: string,
  options: GatewayRequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...gatewayAuthHeaders(),
    ...(options.body !== undefined
      ? { "Content-Type": "application/json" }
      : {}),
    ...options.headers,
  };
  let response: Response;
  try {
    response = await fetch(`${gatewayUrl}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error(
      error instanceof Error && error.message
        ? error.message
        : "Could not reach the Memo gateway.",
    );
  }
  if (!response.ok) {
    throw new Error(await readGatewayError(response));
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}
