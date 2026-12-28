import type { SpeechSynthesisAdapter } from "@assistant-ui/react";

const MIME_TYPE = "audio/wav";
const MAX_SEGMENT_CHARACTERS = 220;

type WavFormat = {
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  dataOffset: number;
};

type WavHeaderResult =
  | { status: "ok"; format: WavFormat }
  | { status: "incomplete" }
  | { status: "fallback" };

const decodeBase64 = (value: string) => {
  const binary = atob(value);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
};

const readAscii = (bytes: Uint8Array, offset: number, length: number) => {
  let value = "";
  for (let index = 0; index < length; index += 1) {
    value += String.fromCharCode(bytes[offset + index]);
  }
  return value;
};

const parseWavHeader = (bytes: Uint8Array): WavHeaderResult => {
  if (bytes.length >= 4 && readAscii(bytes, 0, 4) !== "RIFF") {
    return { status: "fallback" };
  }
  if (bytes.length < 12) return { status: "incomplete" };
  if (readAscii(bytes, 8, 4) !== "WAVE") return { status: "fallback" };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let format: Omit<WavFormat, "dataOffset"> | null = null;

  while (true) {
    if (offset + 8 > bytes.length) return { status: "incomplete" };
    const id = readAscii(bytes, offset, 4);
    const size = view.getUint32(offset + 4, true);
    if (id === "fmt ") {
      if (size < 16) return { status: "fallback" };
      if (offset + 8 + size > bytes.length) return { status: "incomplete" };
      const start = offset + 8;
      const audioFormat = view.getUint16(start, true);
      const channels = view.getUint16(start + 2, true);
      const sampleRate = view.getUint32(start + 4, true);
      const blockAlign = view.getUint16(start + 12, true);
      const bitsPerSample = view.getUint16(start + 14, true);
      if (!channels || !sampleRate || !bitsPerSample) {
        return { status: "fallback" };
      }
      format = {
        audioFormat,
        channels,
        sampleRate,
        bitsPerSample,
        blockAlign:
          blockAlign || Math.ceil((channels * bitsPerSample) / 8),
      };
      offset = start + size + (size % 2);
      continue;
    }
    if (id === "data") {
      if (!format) return { status: "fallback" };
      return {
        status: "ok",
        format: { ...format, dataOffset: offset + 8 },
      };
    }
    if (offset + 8 + size > bytes.length) return { status: "incomplete" };
    offset += 8 + size + (size % 2);
  }
};

const decodePcm = (
  bytes: Uint8Array,
  format: WavFormat,
): Float32Array<ArrayBuffer>[] | null => {
  const bytesPerSample = format.bitsPerSample / 8;
  if (!Number.isInteger(bytesPerSample) || bytesPerSample <= 0) return null;
  if (format.audioFormat !== 1 && format.audioFormat !== 3) return null;
  if (format.audioFormat === 3 && format.bitsPerSample !== 32) return null;
  if (format.audioFormat === 1 && ![8, 16, 24, 32].includes(format.bitsPerSample)) {
    return null;
  }

  const frameSize = Math.max(
    format.blockAlign || 0,
    format.channels * bytesPerSample,
  );
  const frames = Math.floor(bytes.length / frameSize);
  if (!frames) return [];
  const channels: Float32Array<ArrayBuffer>[] = Array.from(
    { length: format.channels },
    () => new Float32Array(frames),
  );
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  for (let frame = 0; frame < frames; frame += 1) {
    const base = frame * frameSize;
    for (let channel = 0; channel < format.channels; channel += 1) {
      const offset = base + channel * bytesPerSample;
      let sample = 0;
      if (format.audioFormat === 3) {
        sample = view.getFloat32(offset, true);
      } else if (format.bitsPerSample === 8) {
        sample = (view.getUint8(offset) - 128) / 128;
      } else if (format.bitsPerSample === 16) {
        sample = view.getInt16(offset, true) / 32768;
      } else if (format.bitsPerSample === 24) {
        const value =
          view.getUint8(offset) |
          (view.getUint8(offset + 1) << 8) |
          (view.getInt8(offset + 2) << 16);
        sample = value / 8388608;
      } else {
        sample = view.getInt32(offset, true) / 2147483648;
      }
      channels[channel][frame] = Math.max(-1, Math.min(1, sample));
    }
  }
  return channels;
};

const splitSpeechText = (value: string) => {
  const sentences =
    value.trim().replace(/\s+/g, " ").match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [];
  const pieces: string[] = [];

  for (const sentence of sentences.map((part) => part.trim()).filter(Boolean)) {
    let remaining = sentence;
    while (remaining.length > MAX_SEGMENT_CHARACTERS) {
      const candidate = remaining.slice(0, MAX_SEGMENT_CHARACTERS + 1);
      const boundary = candidate.lastIndexOf(" ");
      const splitAt = boundary > 40 ? boundary : MAX_SEGMENT_CHARACTERS;
      pieces.push(remaining.slice(0, splitAt).trim());
      remaining = remaining.slice(splitAt).trim();
    }
    if (remaining) pieces.push(remaining);
  }

  return pieces;
};

class GatewaySpeechAdapter implements SpeechSynthesisAdapter {
  speak(text: string): SpeechSynthesisAdapter.Utterance {
    const listeners = new Set<() => void>();
    const segments = splitSpeechText(text);
    const audio = new Audio();
    const objectUrls = new Set<string>();
    const activeSources = new Set<AudioBufferSourceNode>();
    let audioContext: AudioContext | null = null;
    let nextStartTime = 0;
    let activeRequestId: string | null = null;
    let unsubscribe: (() => void) | null = null;
    let nextSegment = 0;
    let segmentDone = false;
    let segmentFinished = false;
    let status: SpeechSynthesisAdapter.Status = { type: "starting" };

    const notify = () => listeners.forEach((listener) => listener());
    const cleanupRequest = () => {
      unsubscribe?.();
      unsubscribe = null;
      activeRequestId = null;
    };
    const cleanup = () => {
      cleanupRequest();
      for (const source of activeSources) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // The source already ended.
        }
        source.disconnect();
      }
      activeSources.clear();
      if (audioContext) {
        const context = audioContext;
        audioContext = null;
        nextStartTime = 0;
        void context.close().catch((): void => undefined);
      }
      audio.pause();
      audio.removeAttribute("src");
      audio.onended = null;
      audio.onerror = null;
      window.removeEventListener(
        "memo:voice-input-start",
        handleVoiceInputStart,
      );
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.clear();
    };
    const end = (
      reason: "finished" | "cancelled" | "error",
      error?: unknown,
    ) => {
      if (status.type === "ended") return;
      status = { type: "ended", reason, ...(error ? { error } : {}) };
      cleanup();
      notify();
    };
    const cancel = () => {
      if (status.type === "ended") return;
      if (activeRequestId) window.desktopApi.cancelSpeech(activeRequestId);
      end("cancelled");
    };
    const handleVoiceInputStart = cancel;
    window.addEventListener("memo:voice-input-start", handleVoiceInputStart);

    const ensureContext = () => {
      if (!audioContext) {
        audioContext = new AudioContext();
        nextStartTime = 0;
      }
      if (audioContext.state === "suspended") {
        void audioContext.resume().catch((): void => undefined);
      }
      return audioContext;
    };

    const markRunning = () => {
      if (status.type === "starting") {
        status = { type: "running" };
        notify();
      }
    };

    const playNextSegment = () => {
      if (status.type === "ended") return;
      if (nextSegment >= segments.length) {
        end("finished");
        return;
      }

      const id = crypto.randomUUID();
      const segment = segments[nextSegment++];
      const fallbackChunks: ArrayBuffer[] = [];
      let headerBuffer = new Uint8Array(0);
      let headerResolved = false;
      let wavFormat: WavFormat | null = null;
      let leftover = new Uint8Array(0);
      let scheduledAudio = false;
      segmentDone = false;
      segmentFinished = false;
      activeRequestId = id;

      const finishSegment = () => {
        if (segmentFinished) return;
        segmentFinished = true;
        cleanupRequest();
        if (status.type === "ended") return;
        playNextSegment();
      };

      const schedulePcm = (pcmBytes: Uint8Array) => {
        if (!wavFormat || status.type === "ended") return;
        const combined = new Uint8Array(leftover.length + pcmBytes.length);
        combined.set(leftover, 0);
        combined.set(pcmBytes, leftover.length);
        const frameSize = Math.max(
          wavFormat.blockAlign,
          wavFormat.channels * (wavFormat.bitsPerSample / 8),
        );
        const usable = combined.length - (combined.length % frameSize);
        leftover = combined.slice(usable);
        if (!usable) return;

        const channels = decodePcm(combined.subarray(0, usable), wavFormat);
        if (!channels) {
          end("error", new Error("Unsupported WAV audio format."));
          return;
        }
        if (!channels.length || !channels[0].length) return;

        const context = ensureContext();
        const buffer = context.createBuffer(
          wavFormat.channels,
          channels[0].length,
          wavFormat.sampleRate,
        );
        for (let channel = 0; channel < channels.length; channel += 1) {
          buffer.copyToChannel(channels[channel], channel);
        }
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        const startAt = Math.max(nextStartTime, context.currentTime + 0.03);
        nextStartTime = startAt + buffer.duration;
        scheduledAudio = true;
        activeSources.add(source);
        source.onended = () => {
          activeSources.delete(source);
          source.disconnect();
          if (segmentDone && activeSources.size === 0) finishSegment();
        };
        source.start(startAt);
        markRunning();
      };

      const playBufferedAudio = () => {
        if (headerBuffer.length) {
          fallbackChunks.push(new Uint8Array(headerBuffer).buffer);
          headerBuffer = new Uint8Array(0);
        }
        if (!fallbackChunks.length) {
          end("error", new Error("Speech API returned no audio."));
          return;
        }

        const blob = new Blob(fallbackChunks, { type: MIME_TYPE });
        const url = URL.createObjectURL(blob);
        objectUrls.add(url);
        audio.src = url;
        audio.onended = () => {
          objectUrls.delete(url);
          URL.revokeObjectURL(url);
          playNextSegment();
        };
        audio.onerror = () =>
          end("error", new Error("WAV audio playback failed."));
        markRunning();
        void audio.play().catch((error: unknown) => end("error", error));
      };

      unsubscribe = window.desktopApi.streamSpeech({ id, text: segment }, (event) => {
        if (status.type === "ended" || activeRequestId !== id) return;
        if (event.type === "chunk") {
          const bytes = new Uint8Array(decodeBase64(event.audio));
          if (!headerResolved) {
            const combined = new Uint8Array(headerBuffer.length + bytes.length);
            combined.set(headerBuffer, 0);
            combined.set(bytes, headerBuffer.length);
            headerBuffer = combined;
            const parsed = parseWavHeader(headerBuffer);
            if (parsed.status === "incomplete") return;
            headerResolved = true;
            if (parsed.status === "fallback") {
              fallbackChunks.push(new Uint8Array(headerBuffer).buffer);
              headerBuffer = new Uint8Array(0);
              return;
            }
            wavFormat = parsed.format;
            const pcm = headerBuffer.subarray(wavFormat.dataOffset);
            headerBuffer = new Uint8Array(0);
            if (pcm.length) schedulePcm(pcm);
            return;
          }
          if (wavFormat) {
            schedulePcm(bytes);
          } else {
            fallbackChunks.push(new Uint8Array(bytes).buffer);
          }
          return;
        }

        cleanupRequest();
        if (event.type === "error") {
          end("error", new Error(event.message));
          return;
        }
        if (!wavFormat) {
          playBufferedAudio();
          return;
        }
        if (!scheduledAudio) {
          end("error", new Error("Speech API returned no audio."));
          return;
        }
        segmentDone = true;
        if (activeSources.size === 0) finishSegment();
      });
    };

    if (!segments.length) {
      end("error", new Error("Text-to-speech input cannot be empty."));
    } else {
      playNextSegment();
    }

    return {
      get status() {
        return status;
      },
      cancel,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }
}

export const gatewaySpeechAdapter = new GatewaySpeechAdapter();
