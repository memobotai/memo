/** Gemini Live WebSocket connection for the phone voice mode. */

import { gatewayAuthToken } from "@/src/gateway-auth";

export type GeminiLiveState =
  | "idle"
  | "connecting"
  | "connected"
  | "listening"
  | "error";

export interface GeminiLiveConfig {
  url: string;
  model?: string;
  voice?: string;
  instructions?: string;
  chatHistory?: string;
  tools?: Record<string, unknown>[];
  onToolCall?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
}

export type GeminiLiveTranscriptUpdate = {
  role: "user" | "assistant";
  text: string;
};

export type GeminiLiveAudioChunk = Readonly<{
  data: string;
  mimeType: string;
}>;

type Listener = (payload?: unknown) => void;

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index];
    const second = index + 1 < bytes.length ? bytes[index + 1] : 0;
    const third = index + 2 < bytes.length ? bytes[index + 2] : 0;
    const combined = (first << 16) | (second << 8) | third;
    output += BASE64_ALPHABET[(combined >> 18) & 63];
    output += BASE64_ALPHABET[(combined >> 12) & 63];
    output +=
      index + 1 < bytes.length
        ? BASE64_ALPHABET[(combined >> 6) & 63]
        : "=";
    output +=
      index + 2 < bytes.length ? BASE64_ALPHABET[combined & 63] : "=";
  }
  return output;
}

const BASE64_VALUES = new Int16Array(128).fill(-1);
for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
  BASE64_VALUES[BASE64_ALPHABET.charCodeAt(index)] = index;
}

export function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/\s+/g, "");
  const padding = cleaned.endsWith("==")
    ? 2
    : cleaned.endsWith("=")
      ? 1
      : 0;
  const output = new Uint8Array(
    Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding),
  );
  let buffer = 0;
  let bits = 0;
  let written = 0;
  for (let index = 0; index < cleaned.length; index += 1) {
    const code = cleaned.charCodeAt(index);
    if (code === 61) break;
    const digit = code < 128 ? BASE64_VALUES[code] : -1;
    if (digit < 0) continue;
    buffer = (buffer << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output[written] = (buffer >> bits) & 255;
      written += 1;
    }
  }
  return output.slice(0, written);
}

/** Wrap mono 16-bit little-endian PCM in a WAV container. */
export function wavFromPcm16(pcm: Uint8Array, sampleRate: number): Uint8Array {
  const dataSize = pcm.byteLength - (pcm.byteLength % 2);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);
  new Uint8Array(buffer).set(pcm.subarray(0, dataSize), 44);
  return new Uint8Array(buffer);
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder().decode(bytes);
  }
  let output = "";
  for (let index = 0; index < bytes.length; ) {
    const first = bytes[index++];
    if (first < 0x80) {
      output += String.fromCharCode(first);
    } else if (first >= 0xc0 && first < 0xe0 && index < bytes.length) {
      const second = bytes[index++];
      output += String.fromCharCode(((first & 0x1f) << 6) | (second & 0x3f));
    } else if (
      first >= 0xe0 &&
      first < 0xf0 &&
      index + 1 < bytes.length
    ) {
      const second = bytes[index++];
      const third = bytes[index++];
      output += String.fromCharCode(
        ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f),
      );
    } else if (
      first >= 0xf0 &&
      first < 0xf8 &&
      index + 2 < bytes.length
    ) {
      const second = bytes[index++];
      const third = bytes[index++];
      const fourth = bytes[index++];
      const point =
        (((first & 0x07) << 18) |
          ((second & 0x3f) << 12) |
          ((third & 0x3f) << 6) |
          (fourth & 0x3f)) -
        0x10000;
      output += String.fromCharCode(
        0xd800 + (point >> 10),
        0xdc00 + (point & 0x3ff),
      );
    }
  }
  return output;
}

async function readSocketMessage(data: unknown): Promise<string> {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return decodeUtf8(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return decodeUtf8(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    );
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    const blob = data as Blob & { text?: () => Promise<string> };
    if (typeof blob.text === "function") return await blob.text();
    if (typeof FileReader !== "undefined") {
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () =>
          reject(reader.error ?? new Error("Could not read message."));
        reader.readAsText(data);
      });
    }
  }
  if (Array.isArray(data)) return decodeUtf8(new Uint8Array(data));
  return String(data);
}

export function realtimeWebSocketUrl(gatewayUrl: string): string {
  const base = gatewayUrl.replace(/^http/i, "ws").replace(/\/+$/, "");
  const token = gatewayAuthToken();
  const url = `${base}/v1/realtime`;
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
}

function friendlyCloseReason(reason: string, code: number): string {
  const trimmed = reason.trim();
  if (trimmed) {
    if (/GOOGLE_API_KEY is required/i.test(trimmed)) {
      return "Add a Gemini API key in Settings → API keys on your computer, then try again.";
    }
    return trimmed;
  }
  if (code === 4401) {
    return "Pair this phone again to use voice mode.";
  }
  if (code === 4001) {
    return "Add a Gemini API key in Settings → API keys on your computer, then try again.";
  }
  if (code === 1000 || code === 1005) {
    return "Gemini Live session ended.";
  }
  if (code === 1006) {
    return "Could not reach Gemini Live. Check the connection and try again.";
  }
  return "Gemini Live connection closed.";
}

export class GeminiLiveConnection {
  private ws: WebSocket | null = null;
  private setupReady = false;
  private intentionalClose = false;
  private state: GeminiLiveState = "idle";
  private listeners: Map<string, Set<Listener>> = new Map();
  private config: GeminiLiveConfig;
  private suppressModelTurn = false;
  private modelTurnOpen = false;

  constructor(config: GeminiLiveConfig) {
    this.config = config;
  }

  on(event: string, callback: Listener) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  off(event: string, callback: Listener) {
    this.listeners.get(event)?.delete(callback);
  }

  private emit(event: string, payload?: unknown) {
    this.listeners.get(event)?.forEach((callback) => callback(payload));
  }

  getState(): GeminiLiveState {
    return this.state;
  }

  private setState(next: GeminiLiveState) {
    if (this.state === next) return;
    this.state = next;
    this.emit("stateChange");
  }

  async connect(): Promise<void> {
    if (
      this.state === "connecting" ||
      this.state === "connected" ||
      this.state === "listening"
    ) {
      return;
    }

    this.intentionalClose = false;
    this.setupReady = false;
    this.suppressModelTurn = false;
    this.modelTurnOpen = false;
    this.setState("connecting");

    const ws = new WebSocket(this.config.url);
    // The gateway may forward Gemini's JSON frames as binary WebSocket
    // messages. ArrayBuffer is available on React Native and all browsers.
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      };
      timer = setTimeout(() => {
        if (settled) return;
        const message =
          "Gemini Live connection timed out. Check the connection and try again.";
        finish(new Error(message));
        this.fail(message);
      }, 10_000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.sendSetup();
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        void this.handleMessage(
          event.data,
          () => finish(),
          (message) => finish(new Error(message)),
        );
      };

      ws.onerror = () => {
        // Wait for onclose to get the gateway close code and reason.
      };

      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.setupReady = false;
        if (this.intentionalClose) {
          this.setState("idle");
          return;
        }
        const message = friendlyCloseReason(
          event.reason ?? "",
          event.code ?? 0,
        );
        const error = new Error(message);
        finish(error);
        this.fail(message);
      };
    });
  }

  private sendSetup() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    const instructions = [
      "You are Memo, a helpful voice assistant. Give short, clear spoken answers.",
      "You can see the current chat history and use Memo tools. Use get_chat_history when the user refers to earlier messages.",
      "Use browse_web and connected app tools for quick tool tasks when they are available. You have no direct computer-control tools: call route_to_agent for every request to view or control the user's computer, click, type, open apps or files, or change settings, even for a single action. Also use route_to_agent for complex, multi-step, tool-heavy, or hard tasks that need the Memo agent, custom MCP tools, or more work in the chat thread. Never say you cannot control the computer; route the request instead.",
      "After a tool returns, summarize the result aloud. Never invent tool results.",
      this.config.instructions?.trim() ?? "",
      this.config.chatHistory?.trim()
        ? `Recent chat history from this conversation (oldest to newest):\n${this.config.chatHistory.trim()}`
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const setupMessage = {
      setup: {
        model: `models/${this.config.model || "gemini-live-1"}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: this.config.voice || "Aoede",
              },
            },
          },
        },
        realtimeInputConfig: {
          automaticActivityDetection: {
            prefixPaddingMs: 100,
            silenceDurationMs: 500,
          },
        },
        systemInstruction: {
          parts: [{ text: instructions }],
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        ...(this.config.tools && this.config.tools.length > 0
          ? { tools: [{ functionDeclarations: this.config.tools }] }
          : {}),
      },
    };

    this.ws.send(JSON.stringify(setupMessage));
  }

  sendAudioChunk(base64Pcm: string, sampleRate: number) {
    if (
      !this.setupReady ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN ||
      !base64Pcm
    ) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            mimeType: `audio/pcm;rate=${sampleRate}`,
            data: base64Pcm,
          },
        },
      }),
    );
  }

  sendAudioStreamEnd() {
    if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
  }

  sendText(text: string) {
    if (!this.setupReady || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: true,
        },
      }),
    );
  }

  interrupt() {
    this.suppressModelTurn = this.modelTurnOpen;
    this.emit("interrupted");
  }

  private async handleMessage(
    data: unknown,
    onReady: () => void,
    onError: (message: string) => void,
  ) {
    try {
      const raw = await readSocketMessage(data);
      const message = JSON.parse(raw) as Record<string, unknown>;

      if (message.setupComplete) {
        this.setupReady = true;
        onReady();
        this.setState("listening");
        return;
      }

      const error = message.error;
      if (error && typeof error === "object") {
        const errorRecord = error as Record<string, unknown>;
        const text =
          typeof errorRecord.message === "string"
            ? errorRecord.message
            : "Gemini Live returned an error.";
        this.fail(text);
        onError(text);
        return;
      }

      const toolCall = message.toolCall;
      if (toolCall && typeof toolCall === "object") {
        await this.handleToolCall(toolCall as Record<string, unknown>);
        return;
      }

      const serverContent = message.serverContent;
      if (!serverContent || typeof serverContent !== "object") return;
      const content = serverContent as Record<string, unknown>;

      if (content.interrupted) {
        this.suppressModelTurn = false;
        this.modelTurnOpen = false;
        this.emit("interrupted");
      }

      const readTranscription = (value: unknown) => {
        if (!value || typeof value !== "object") return "";
        const text = (value as Record<string, unknown>).text;
        return typeof text === "string" ? text : "";
      };

      const inputText = readTranscription(content.inputTranscription);
      if (inputText) {
        this.emit("transcript", {
          role: "user",
          text: inputText,
        } satisfies GeminiLiveTranscriptUpdate);
      }

      const outputText = readTranscription(content.outputTranscription);
      if (outputText) this.modelTurnOpen = true;
      if (outputText && !this.suppressModelTurn) {
        this.emit("transcript", {
          role: "assistant",
          text: outputText,
        } satisfies GeminiLiveTranscriptUpdate);
      }

      const modelTurn = content.modelTurn;
      if (modelTurn && typeof modelTurn === "object") {
        this.modelTurnOpen = true;
        const parts = (modelTurn as Record<string, unknown>).parts;
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (!part || typeof part !== "object") continue;
            const inlineData = (part as Record<string, unknown>).inlineData;
            if (!inlineData || typeof inlineData !== "object") continue;
            const blob = inlineData as Record<string, unknown>;
            if (
              !this.suppressModelTurn &&
              typeof blob.data === "string" &&
              blob.data.length > 0 &&
              typeof blob.mimeType === "string" &&
              blob.mimeType.startsWith("audio/pcm")
            ) {
              this.emit("audio", {
                data: blob.data,
                mimeType: blob.mimeType,
              } satisfies GeminiLiveAudioChunk);
            }
          }
        }
      }

      if (content.turnComplete) {
        const wasSuppressed = this.suppressModelTurn;
        this.suppressModelTurn = false;
        this.modelTurnOpen = false;
        if (!wasSuppressed) this.emit("turnComplete");
        this.setState("listening");
      }
    } catch (error) {
      console.error("Failed to parse Gemini Live message:", error);
    }
  }

  private async handleToolCall(payload: Record<string, unknown>) {
    const functionCalls = Array.isArray(payload.functionCalls)
      ? payload.functionCalls
      : [];
    if (functionCalls.length === 0) return;

    const functionResponses: Record<string, unknown>[] = [];
    for (const rawCall of functionCalls) {
      if (!rawCall || typeof rawCall !== "object") continue;
      const call = rawCall as Record<string, unknown>;
      const id = typeof call.id === "string" ? call.id : "";
      const name = typeof call.name === "string" ? call.name : "";
      const args =
        call.args && typeof call.args === "object" && !Array.isArray(call.args)
          ? (call.args as Record<string, unknown>)
          : {};
      this.emit("toolStatus", { name, status: "start" });
      try {
        if (!this.config.onToolCall) {
          throw new Error("This voice session has no tools.");
        }
        const result = await this.config.onToolCall(name, args);
        const serialized =
          typeof result === "string"
            ? result
            : JSON.stringify(result ?? null);
        const text =
          serialized.length > 12_000
            ? `${serialized.slice(0, 12_000)}…`
            : serialized;
        const entry: Record<string, unknown> = {
          name,
          response: { result: text },
        };
        if (id) entry.id = id;
        functionResponses.push(entry);
        this.emit("toolStatus", { name, status: "done" });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        const entry: Record<string, unknown> = {
          name,
          response: { error: message },
        };
        if (id) entry.id = id;
        functionResponses.push(entry);
        this.emit("toolStatus", { name, status: "error", error: message });
      }
    }

    if (
      this.ws &&
      this.ws.readyState === WebSocket.OPEN &&
      this.setupReady &&
      functionResponses.length > 0
    ) {
      this.ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
    }
  }

  private fail(message: string) {
    this.setupReady = false;
    this.setState("error");
    this.emit("error", message);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000);
      } catch {
        // The socket is already closed.
      }
    }
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.setupReady = false;
    this.suppressModelTurn = false;
    this.modelTurnOpen = false;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000);
      } catch {
        // The socket is already closed.
      }
    }
    this.setState("idle");
  }
}
