/** Google Gemini Live WebSocket connection with PCM audio streaming. */

import {
  describeMicrophoneError,
  microphoneConstraints,
} from "@/lib/audio-input";

export type GeminiLiveState =
  | "idle"
  | "connecting"
  | "connected"
  | "listening"
  | "speaking"
  | "error";

export interface GeminiLiveConfig {
  model?: string;
  voice?: string;
  deviceId?: string;
  instructions?: string;
  chatHistory?: string;
  tools?: Array<Record<string, unknown>>;
  onToolCall?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
}

export type GeminiLiveTranscriptUpdate = {
  role: "user" | "assistant";
  text: string;
};

type Listener = (payload?: unknown) => void;

const INPUT_SAMPLE_RATE = 16_000;
const DEFAULT_OUTPUT_SAMPLE_RATE = 24_000;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function parseSampleRate(mimeType: string | undefined, fallback: number): number {
  const match = mimeType ? /rate=(\d+)/i.exec(mimeType) : null;
  const rate = match ? Number(match[1]) : fallback;
  return Number.isFinite(rate) && rate > 0 ? rate : fallback;
}

function friendlyCloseReason(reason: string, code: number): string {
  const trimmed = reason.trim();
  if (trimmed) {
    if (/GOOGLE_API_KEY is required/i.test(trimmed)) {
      return "Add a Gemini API key in Settings → API keys, then try again.";
    }
    return trimmed;
  }
  if (code === 4001) {
    return "Add a Gemini API key in Settings → API keys, then try again.";
  }
  if (code === 1000 || code === 1005) {
    return "Gemini Live session ended.";
  }
  return "Gemini Live connection closed.";
}

export class GeminiLiveConnection {
  private ws: WebSocket | null = null;
  private playbackContext: AudioContext | null = null;
  private playbackSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private speakingTimer: number | undefined;
  private inputContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private inputActive = false;
  private setupReady = false;
  private intentionalClose = false;
  private state: GeminiLiveState = "idle";
  private listeners: Map<string, Set<Listener>> = new Map();
  private config: GeminiLiveConfig;
  private audioDeviceId: string;
  private suppressModelTurn = false;
  private modelTurnOpen = false;

  constructor(config: GeminiLiveConfig = {}) {
    this.config = config;
    this.audioDeviceId = config.deviceId?.trim() ?? "";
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
      this.state === "listening" ||
      this.state === "speaking"
    ) {
      return;
    }

    this.intentionalClose = false;
    this.setupReady = false;
    this.suppressModelTurn = false;
    this.modelTurnOpen = false;
    this.setState("connecting");

    const wsUrl = await window.desktopApi.getRealtimeUrl();
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve();
      };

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
        if (this.ws !== ws) return;
        const error = new Error("Cannot reach Gemini Live.");
        finish(error);
        this.fail(error.message);
      };

      ws.onclose = (event) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.setupReady = false;
        this.clearPlayback();
        this.stopInput(false);
        this.inputActive = false;
        if (this.intentionalClose) {
          this.setState("idle");
          return;
        }
        const message = friendlyCloseReason(event.reason, event.code);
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

  async startAudioInput(): Promise<void> {
    if (this.inputActive) return;
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: microphoneConstraints(this.audioDeviceId),
      });
      if (this.intentionalClose || !this.ws) {
        mediaStream.getTracks().forEach((track) => track.stop());
        return;
      }

      this.mediaStream = mediaStream;
      let inputContext: AudioContext;
      try {
        inputContext = new AudioContext({ sampleRate: INPUT_SAMPLE_RATE });
      } catch {
        inputContext = new AudioContext();
      }
      this.inputContext = inputContext;
      await inputContext.resume();

      const source = inputContext.createMediaStreamSource(mediaStream);
      const highPass = inputContext.createBiquadFilter();
      highPass.type = "highpass";
      highPass.frequency.value = 80;
      const lowPass = inputContext.createBiquadFilter();
      lowPass.type = "lowpass";
      lowPass.frequency.value = 8000;
      const compressor = inputContext.createDynamicsCompressor();
      compressor.threshold.value = -50;
      compressor.knee.value = 40;
      compressor.ratio.value = 12;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      // 32 ms chunks at 16 kHz keep input streaming close to real time.
      const processor = inputContext.createScriptProcessor(512, 1, 1);
      this.processor = processor;
      const sink = inputContext.createGain();
      sink.gain.value = 0;

      source.connect(highPass);
      highPass.connect(lowPass);
      lowPass.connect(compressor);
      compressor.connect(processor);
      processor.connect(sink);
      sink.connect(inputContext.destination);

      const sampleRate = inputContext.sampleRate || INPUT_SAMPLE_RATE;
      processor.onaudioprocess = (event) => {
        if (!this.inputActive) return;
        this.sendAudioChunk(event.inputBuffer.getChannelData(0), sampleRate);
      };

      this.inputActive = true;
      if (this.setupReady) this.setState("listening");
      else this.setState("connecting");
    } catch (error) {
      const message = describeMicrophoneError(error);
      this.fail(message);
      throw error;
    }
  }

  async setAudioDevice(deviceId: string): Promise<void> {
    const next = deviceId.trim();
    if (next === this.audioDeviceId) return;
    const wasActive = this.inputActive;
    if (wasActive || this.processor) this.stopInput(true);
    this.audioDeviceId = next;
    if (wasActive && this.ws && this.ws.readyState === WebSocket.OPEN) {
      await this.startAudioInput();
    }
  }

  stopAudioInput(): void {
    this.stopInput(true);
  }

  private stopInput(sendStreamEnd: boolean) {
    this.inputActive = false;
    if (this.processor) {
      this.processor.onaudioprocess = null;
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.inputContext) {
      void this.inputContext.close();
      this.inputContext = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
    if (
      sendStreamEnd &&
      this.setupReady &&
      this.ws &&
      this.ws.readyState === WebSocket.OPEN
    ) {
      try {
        this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
      } catch {
        // The socket is closing; nothing else to send.
      }
    }
    if (this.state === "listening") this.setState("connected");
  }

  private sendAudioChunk(audioData: Float32Array, sampleRate: number) {
    if (
      !this.setupReady ||
      !this.ws ||
      this.ws.readyState !== WebSocket.OPEN
    ) {
      return;
    }

    const pcmData = new Int16Array(audioData.length);
    for (let index = 0; index < audioData.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, audioData[index]));
      pcmData[index] = sample < 0 ? sample * 32768 : sample * 32767;
    }
    const bytes = new Uint8Array(pcmData.buffer, pcmData.byteOffset, pcmData.byteLength);
    const message = {
      realtimeInput: {
        audio: {
          mimeType: `audio/pcm;rate=${sampleRate}`,
          data: bytesToBase64(bytes),
        },
      },
    };
    this.ws.send(JSON.stringify(message));
  }

  private async handleMessage(
    data: unknown,
    onReady: () => void,
    onError: (message: string) => void,
  ) {
    try {
      const raw =
        typeof data === "string"
          ? data
          : data instanceof Blob
            ? await data.text()
            : data instanceof ArrayBuffer
              ? new TextDecoder().decode(data)
              : String(data);
      const message = JSON.parse(raw) as Record<string, unknown>;

      if (message.setupComplete) {
        this.setupReady = true;
        onReady();
        if (this.state === "connecting") {
          this.setState(this.inputActive ? "listening" : "connected");
        }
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
        this.clearPlayback();
        if (this.state === "speaking") {
          this.setState(this.inputActive ? "listening" : "connected");
        }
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
              typeof blob.mimeType === "string" &&
              blob.mimeType.startsWith("audio/pcm")
            ) {
              await this.playPcm(blob.data, blob.mimeType);
            }
          }
        }
      }

      if (content.turnComplete) {
        const wasSuppressed = this.suppressModelTurn;
        this.suppressModelTurn = false;
        this.modelTurnOpen = false;
        if (!wasSuppressed) {
          this.emit("turnComplete");
          this.scheduleFinishSpeaking(250);
        }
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

    const functionResponses: Array<Record<string, unknown>> = [];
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
      this.ws.send(
        JSON.stringify({ toolResponse: { functionResponses } }),
      );
    }
  }

  private async playPcm(base64Audio: string, mimeType: string) {
    if (!base64Audio) return;
    try {
      if (!this.playbackContext) {
        this.playbackContext = new AudioContext();
      }
      const context = this.playbackContext;
      if (context.state === "suspended") await context.resume();

      const sampleRate = parseSampleRate(mimeType, DEFAULT_OUTPUT_SAMPLE_RATE);
      const bytes = base64ToBytes(base64Audio);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (!sampleCount) return;

      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const samples = new Float32Array(sampleCount);
      for (let index = 0; index < sampleCount; index += 1) {
        samples[index] = view.getInt16(index * 2, true) / 32768;
      }

      const buffer = context.createBuffer(1, sampleCount, sampleRate);
      buffer.copyToChannel(samples, 0);

      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const startAt = Math.max(context.currentTime + 0.02, this.nextPlayTime);
      this.nextPlayTime = startAt + buffer.duration;
      this.playbackSources.add(source);
      source.onended = () => {
        this.playbackSources.delete(source);
        if (this.playbackSources.size === 0) {
          this.scheduleFinishSpeaking(200);
        }
      };
      source.start(startAt);
      this.setState("speaking");
      this.scheduleFinishSpeaking(
        Math.max(400, (this.nextPlayTime - context.currentTime) * 1000 + 300),
      );
    } catch (error) {
      console.error("Failed to play Gemini Live audio:", error);
      this.finishSpeaking();
    }
  }

  private scheduleFinishSpeaking(delayMs: number) {
    window.clearTimeout(this.speakingTimer);
    this.speakingTimer = window.setTimeout(() => {
      const context = this.playbackContext;
      if (
        context &&
        this.playbackSources.size > 0 &&
        this.nextPlayTime > context.currentTime + 0.05
      ) {
        this.scheduleFinishSpeaking(
          (this.nextPlayTime - context.currentTime) * 1000 + 100,
        );
        return;
      }
      this.nextPlayTime = 0;
      this.finishSpeaking();
    }, Math.max(150, delayMs));
  }

  private finishSpeaking() {
    if (this.state !== "speaking") return;
    this.setState(this.inputActive ? "listening" : "connected");
  }

  private clearPlayback() {
    window.clearTimeout(this.speakingTimer);
    this.speakingTimer = undefined;
    for (const source of this.playbackSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // The source already ended.
      }
    }
    this.playbackSources.clear();
    this.nextPlayTime = 0;
  }

  interrupt(): void {
    this.clearPlayback();
    this.suppressModelTurn = this.modelTurnOpen;
    if (this.state === "speaking") {
      this.setState(this.inputActive ? "listening" : "connected");
    }
    this.emit("interrupted");
  }

  private fail(message: string) {
    this.setupReady = false;
    this.suppressModelTurn = false;
    this.modelTurnOpen = false;
    this.clearPlayback();
    this.stopInput(false);
    this.setState("error");
    this.emit("error", message);
  }

  disconnect(): void {
    this.intentionalClose = true;
    this.suppressModelTurn = false;
    this.modelTurnOpen = false;
    this.stopInput(false);
    this.clearPlayback();
    if (this.playbackContext) {
      void this.playbackContext.close();
      this.playbackContext = null;
    }
    const ws = this.ws;
    this.ws = null;
    this.setupReady = false;
    if (ws) {
      try {
        ws.close(1000);
      } catch {
        // The socket is already closed.
      }
    }
    this.setState("idle");
  }

  sendText(text: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.setupReady) {
      return;
    }
    const message = {
      clientContent: {
        turns: [{ role: "user", parts: [{ text }] }],
        turnComplete: true,
      },
    };
    this.ws.send(JSON.stringify(message));
  }
}
