import { useAui, useAuiState } from "@assistant-ui/react-native";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlaylist,
  useAudioRecorder,
  useAudioRecorderState,
  useAudioStream,
  type AudioStreamBuffer,
} from "expo-audio";
import { File, Paths } from "expo-file-system";
import { StatusBar } from "expo-status-bar";
import * as Speech from "expo-speech";
import {
  Mic,
  MicOff,
  PhoneOff,
  ShieldAlert,
  Square,
  X,
} from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { VoiceOrb, type OrbState } from "@/src/components/voice-orb";
import { gatewayAuthHeaders } from "@/src/gateway-auth";
import {
  gatewayJson,
  readGatewayError,
  recordingFormFile,
} from "@/src/gateway-api";
import { hapticSelection } from "@/src/haptics";
import {
  respondToPermission,
  usePendingPermission,
  type PendingPermission,
} from "@/src/permission-bridge";
import { usePhone } from "@/src/providers/phone-provider";
import type { Palette } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";
import {
  decodeBase64,
  encodeBase64,
  GeminiLiveConnection,
  realtimeWebSocketUrl,
  wavFromPcm16,
  type GeminiLiveAudioChunk,
  type GeminiLiveState,
  type GeminiLiveTranscriptUpdate,
} from "@/src/voice-live";
import {
  agentResultNotice,
  approvalPromptNotice,
  buildVoiceAgentConfig,
  buildVoiceToolDeclarations,
  describeVoiceTool,
  extractMessageText,
  formatChatHistory,
  isInjectedVoiceNotice,
  messageRole,
  parseApprovalPhrase,
} from "@/src/voice-tools";

type CaptionLine = Readonly<{
  role: "user" | "assistant";
  text: string;
}>;

const STREAM_ENCODING: "float32" | "int16" =
  Platform.OS === "ios" ? "float32" : "int16";

// Keep the microphone open during Gemini playback on Android so the user can
// interrupt by speaking. On iOS the record session can mute playback.
const ALLOW_MIC_DURING_PLAYBACK = Platform.OS === "android";

// Start playback once about half a second of audio is buffered, then keep
// queuing chunks while Gemini streams the rest of the reply.
const GEMINI_STREAM_CHUNK_BYTES = 24_000;

type VoicePhase =
  | "connecting"
  | "listening"
  | "transcribing"
  | "thinking"
  | "speaking"
  | "muted"
  | "idle"
  | "error";

type PendingAgentReply = {
  baseline: number;
  sawRunning: boolean;
  previousText: string;
  task: string;
  timeout: ReturnType<typeof setTimeout>;
};

type PendingSttReply = {
  baseline: number;
  sawRunning: boolean;
  previousText: string;
  timeout: ReturnType<typeof setTimeout>;
};

function VoicePermissionCard({
  permission,
  palette,
  onRespond,
}: Readonly<{
  permission: PendingPermission;
  palette: Palette;
  onRespond: (allowed: boolean) => void;
}>) {
  return (
    <View
      style={[
        styles.permissionCard,
        { backgroundColor: palette.card, borderColor: palette.brandBorder },
      ]}
    >
      <View style={styles.permissionHeader}>
        <View
          style={[
            styles.permissionIcon,
            { backgroundColor: palette.brandSoft },
          ]}
        >
          <ShieldAlert size={19} color={palette.brand} strokeWidth={2.2} />
        </View>
        <View style={styles.permissionHeaderText}>
          <Text style={[styles.permissionTitle, { color: palette.foreground }]}>
            Allow this action?
          </Text>
          <Text
            style={[styles.permissionText, { color: palette.mutedForeground }]}
          >
            Memo wants to run this on your computer for this task. Say
            “approve” or “deny”, or use the buttons.
          </Text>
        </View>
      </View>
      <Text
        style={[
          styles.permissionNote,
          { backgroundColor: palette.secondary, color: palette.mutedForeground },
        ]}
      >
        Memo may run commands, capture screen screenshots, click, type, and
        press keys. This permission lasts for this turn.
      </Text>
      {permission.command ? (
        <Text
          numberOfLines={2}
          style={[styles.permissionCommand, { color: palette.mutedForeground }]}
        >
          {permission.command}
        </Text>
      ) : null}
      <View style={styles.permissionActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Deny"
          onPress={() => onRespond(false)}
          style={({ pressed }) => [
            styles.permissionButton,
            {
              backgroundColor: palette.card,
              borderColor: palette.border,
              borderWidth: StyleSheet.hairlineWidth,
              opacity: pressed ? 0.6 : 1,
            },
          ]}
        >
          <Text style={[styles.permissionButtonText, { color: palette.foreground }]}>
            Deny
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Approve"
          onPress={() => onRespond(true)}
          style={({ pressed }) => [
            styles.permissionButton,
            { backgroundColor: palette.brand, opacity: pressed ? 0.6 : 1 },
          ]}
        >
          <Text
            style={[
              styles.permissionButtonText,
              { color: palette.brandForeground },
            ]}
          >
            Approve
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function VoiceMode({ onClose }: Readonly<{ onClose: () => void }>) {
  const insets = useSafeAreaInsets();
  const { palette } = usePhoneTheme();
  const { gatewayUrl, activeAgent } = usePhone();
  const aui = useAui();
  const messages = useAuiState((state) => state.thread.messages);
  const threadRunning = useAuiState((state) => state.thread.isRunning);
  const pendingPermission = usePendingPermission();

  const [useGeminiLive, setUseGeminiLive] = useState(Platform.OS !== "web");
  const [geminiState, setGeminiState] = useState<GeminiLiveState>("connecting");
  const [geminiAttempt, setGeminiAttempt] = useState(0);
  const [phase, setPhase] = useState<VoicePhase>("connecting");
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [volume, setVolume] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<CaptionLine[]>([]);
  const [geminiTool, setGeminiTool] = useState<string | null>(null);
  const [agentTaskActive, setAgentTaskActive] = useState(false);
  const [modeNotice, setModeNotice] = useState<string | null>(null);

  const activeAgentRef = useRef(activeAgent);
  const gatewayUrlRef = useRef(gatewayUrl);
  const messagesRef = useRef(messages);
  const threadRunningRef = useRef(threadRunning);
  const pendingPermissionRef = useRef<PendingPermission | null>(
    pendingPermission,
  );
  const useGeminiLiveRef = useRef(useGeminiLive);
  const mutedRef = useRef(muted);
  const speakingRef = useRef(speaking);

  const liveRef = useRef<GeminiLiveConnection | null>(null);
  const audioStartedRef = useRef(false);
  const audioPlaylist = useAudioPlaylist({ sources: [], updateInterval: 80 });
  const audioPlaylistRef = useRef(audioPlaylist);
  const geminiAudioPendingRef = useRef<Uint8Array[]>([]);
  const geminiAudioPendingBytesRef = useRef(0);
  const geminiAudioSampleRateRef = useRef(24_000);
  const geminiAudioFilesRef = useRef<File[]>([]);
  const geminiStreamStartedRef = useRef(false);
  const geminiStreamFinishedRef = useRef(false);
  const geminiStreamTurnDoneRef = useRef(false);
  const geminiStreamTokenRef = useRef(0);
  const geminiStreamTrackCountRef = useRef(0);
  const geminiStreamFileSeqRef = useRef(0);
  const geminiStreamWriteChainRef = useRef<Promise<void>>(Promise.resolve());
  const geminiStreamFlushesPendingRef = useRef(0);
  const geminiPlaybackGuardRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const geminiQueuedBytesRef = useRef(0);
  const geminiInputRunningRef = useRef(false);
  const streamBuffersRef = useRef(0);
  const streamLevelRef = useRef(0);
  const assistantTurnRef = useRef("");
  const turnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechTokenRef = useRef(0);
  const notifiedPermissionRef = useRef<string | null>(null);
  const lastResolvedPermissionRef = useRef<{
    id: string;
    approved: boolean;
  } | null>(null);
  const handleGeminiToolRef = useRef<
    (name: string, args: Record<string, unknown>) => Promise<string>
  >(async () => {
    throw new Error("Voice tools are not ready yet.");
  });

  const pendingAgentRef = useRef<PendingAgentReply | null>(null);
  const sttPendingRef = useRef<PendingSttReply | null>(null);
  const sttTokenRef = useRef(0);
  const sttFinishingRef = useRef(false);
  const recordingStartedAtRef = useRef(0);
  const floorSamplesRef = useRef<number[]>([]);
  const speechCandidateAtRef = useRef(0);
  const silenceStartedAtRef = useRef(0);
  const heardSpeechRef = useRef(false);
  const lastVolumeAtRef = useRef(0);

  const recorder = useAudioRecorder({
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  });
  const recorderState = useAudioRecorderState(recorder, 80);

  const appendLine = useCallback(
    (role: "user" | "assistant", text: string) => {
      setLines((previous) => {
        const next = [...previous];
        const last = next[next.length - 1];
        if (last && last.role === role) {
          next[next.length - 1] = { role, text: last.text + text };
        } else {
          next.push({ role, text });
        }
        return next.slice(-6);
      });
    },
    [],
  );

  const finishSpeech = useCallback((token: number, onFinished?: () => void) => {
    if (speechTokenRef.current !== token) return;
    speakingRef.current = false;
    setSpeaking(false);
    onFinished?.();
  }, []);

  const deleteGeminiAudioFiles = useCallback(() => {
    const files = geminiAudioFilesRef.current;
    geminiAudioFilesRef.current = [];
    for (const file of files) {
      try {
        file.delete();
      } catch {
        // The temporary file is already gone.
      }
    }
  }, []);

  const resetGeminiStream = useCallback(() => {
    if (geminiPlaybackGuardRef.current) {
      clearTimeout(geminiPlaybackGuardRef.current);
      geminiPlaybackGuardRef.current = null;
    }
    geminiAudioPendingRef.current = [];
    geminiAudioPendingBytesRef.current = 0;
    geminiQueuedBytesRef.current = 0;
    geminiStreamStartedRef.current = false;
    geminiStreamFinishedRef.current = false;
    geminiStreamTurnDoneRef.current = false;
    geminiStreamTokenRef.current = 0;
    geminiStreamTrackCountRef.current = 0;
  }, []);

  const stopGeminiPlayback = useCallback(() => {
    try {
      audioPlaylistRef.current.pause();
      audioPlaylistRef.current.clear();
    } catch {
      // The playlist is already stopped.
    }
    deleteGeminiAudioFiles();
  }, [deleteGeminiAudioFiles]);

  const haltSpeech = useCallback(() => {
    speechTokenRef.current += 1;
    speakingRef.current = false;
    setSpeaking(false);
    resetGeminiStream();
    stopGeminiPlayback();
    void Speech.stop().catch(() => undefined);
  }, [resetGeminiStream, stopGeminiPlayback]);

  const speakText = useCallback(
    (text: string, onFinished?: () => void) => {
      const trimmed = text.trim();
      if (!trimmed) {
        onFinished?.();
        return;
      }
      speechTokenRef.current += 1;
      const token = speechTokenRef.current;
      speakingRef.current = true;
      setSpeaking(true);
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      })
        .catch(() => undefined)
        .then(() => Speech.stop().catch(() => undefined))
        .finally(() => {
          if (speechTokenRef.current !== token) return;
          Speech.speak(trimmed, {
            // Let the system manage a separate speech session on iOS. The
            // shared session may still be inactive after the recorder or
            // audio stream stops, which silently drops app-session speech.
            useApplicationAudioSession: false,
            onDone: () => finishSpeech(token, onFinished),
            onStopped: () => finishSpeech(token, onFinished),
            onError: (reason) => {
              console.warn("[voice] Text-to-speech failed", reason);
              finishSpeech(token, onFinished);
            },
          });
        });
    },
    [finishSpeech],
  );

  const restoreDraft = useCallback(
    (previousText: string) => {
      if (!previousText) return;
      if ((aui.composer().getState().text ?? "").trim()) return;
      aui.composer().setText(previousText, { origin: "user" });
    },
    [aui],
  );

  const respondToVoicePermission = useCallback(
    (allowed: boolean) => {
      const pending = pendingPermissionRef.current;
      if (!pending) return;
      lastResolvedPermissionRef.current = {
        id: pending.id,
        approved: allowed,
      };
      pendingPermissionRef.current = null;
      respondToPermission(pending.id, allowed);
      if (!useGeminiLiveRef.current) {
        ++sttTokenRef.current;
        const status = recorder.getStatus();
        if (status.isRecording) {
          void recorder.stop().catch(() => undefined);
        }
        setPhase("thinking");
      }
    },
    [recorder],
  );

  const routeToAgent = useCallback(
    (task: string): string => {
      if (pendingAgentRef.current) {
        throw new Error("The Memo agent is already handling a task.");
      }
      if (aui.thread().getState().isRunning) {
        throw new Error(
          "The Memo agent is busy with a task in this chat. Wait for it to finish.",
        );
      }
      const previousText = aui.composer().getState().text ?? "";
      const timeout = setTimeout(() => {
        const pending = pendingAgentRef.current;
        if (!pending) return;
        pendingAgentRef.current = null;
        setAgentTaskActive(false);
        restoreDraft(pending.previousText);
        if (useGeminiLiveRef.current) {
          liveRef.current?.sendText(
            "System notice: The Memo agent did not finish in time. Tell the user briefly.",
          );
        }
      }, 300_000);
      const pending: PendingAgentReply = {
        baseline: messagesRef.current.length,
        sawRunning: false,
        previousText,
        task,
        timeout,
      };
      pendingAgentRef.current = pending;
      setAgentTaskActive(true);
      aui.composer().setText(task, { origin: "user" });
      setTimeout(() => {
        const current = pendingAgentRef.current;
        if (!current) return;
        if (aui.thread().getState().isRunning) {
          pendingAgentRef.current = null;
          clearTimeout(current.timeout);
          setAgentTaskActive(false);
          restoreDraft(current.previousText);
          if (useGeminiLiveRef.current) {
            liveRef.current?.sendText(
              "System notice: The Memo agent could not start the task. Tell the user briefly.",
            );
          }
          return;
        }
        aui.composer().send();
      }, 30);
      return "The Memo agent started the task in the chat thread. Tell the user it is working on it. The final result will be sent to you in a new notice when it finishes.";
    },
    [aui, restoreDraft],
  );

  const handleGeminiTool = useCallback(
    async (name: string, args: Record<string, unknown>): Promise<string> => {
      if (name === "get_chat_history") {
        const limit =
          typeof args.limit === "number" && Number.isFinite(args.limit)
            ? Math.max(1, Math.min(100, Math.floor(args.limit)))
            : 40;
        const history = formatChatHistory(messagesRef.current, {
          limit,
          maxChars: 12_000,
        });
        return history || "No earlier messages in this chat.";
      }
      if (name === "route_to_agent") {
        const task = typeof args.task === "string" ? args.task.trim() : "";
        if (!task) throw new Error("route_to_agent needs a task.");
        return routeToAgent(task);
      }
      if (name === "resolve_approval") {
        if (typeof args.approved !== "boolean") {
          throw new Error("resolve_approval needs approved true or false.");
        }
        const pending = pendingPermissionRef.current;
        if (!pending) {
          const last = lastResolvedPermissionRef.current;
          if (last) {
            return last.approved
              ? "The user already approved the request."
              : "The user already denied the request.";
          }
          return "There is no approval request waiting.";
        }
        respondToVoicePermission(args.approved);
        return args.approved
          ? "The user approved computer control. The Memo agent is continuing."
          : "The user denied computer control. The Memo agent will not control the computer.";
      }
      if (
        name === "browse_web" ||
        name === "composio_search_tools" ||
        name === "composio_execute"
      ) {
        const response = await gatewayJson<{ result?: unknown }>(
          gatewayUrlRef.current,
          "/v1/voice/tools/call",
          {
            method: "POST",
            body: {
              tool: name,
              arguments: args,
              agent: buildVoiceAgentConfig(activeAgentRef.current),
            },
          },
        );
        return typeof response.result === "string"
          ? response.result
          : JSON.stringify(response.result ?? null);
      }
      throw new Error(`Unknown Memo tool: ${name}`);
    },
    [respondToVoicePermission, routeToAgent],
  );

  const handleAudioBuffer = useCallback((buffer: AudioStreamBuffer) => {
    streamBuffersRef.current += 1;
    let rms = 0;
    let bytes: Uint8Array;
    if (STREAM_ENCODING === "float32") {
      const floats = new Float32Array(buffer.data);
      const pcm = new Int16Array(floats.length);
      let sum = 0;
      for (let index = 0; index < floats.length; index += 1) {
        const sample = Math.max(-1, Math.min(1, floats[index]));
        sum += sample * sample;
        pcm[index] =
          sample < 0
            ? Math.round(sample * 32768)
            : Math.round(sample * 32767);
      }
      if (floats.length > 0) rms = Math.sqrt(sum / floats.length);
      bytes = new Uint8Array(pcm.buffer);
    } else {
      const samples = new Int16Array(buffer.data);
      if (samples.length > 0) {
        let sum = 0;
        for (let index = 0; index < samples.length; index += 1) {
          const value = samples[index] / 32768;
          sum += value * value;
        }
        rms = Math.sqrt(sum / samples.length);
      }
      bytes = new Uint8Array(buffer.data);
    }
    if (rms > streamLevelRef.current) streamLevelRef.current = rms;
    const now = Date.now();
    if (now - lastVolumeAtRef.current >= 80) {
      lastVolumeAtRef.current = now;
      setVolume(mutedRef.current ? 0 : Math.min(1, rms * 5));
    }
    if (
      !useGeminiLiveRef.current ||
      mutedRef.current ||
      (speakingRef.current && !ALLOW_MIC_DURING_PLAYBACK)
    ) {
      return;
    }
    const connection = liveRef.current;
    if (!connection) return;
    connection.sendAudioChunk(encodeBase64(bytes), buffer.sampleRate);
  }, []);

  const { stream: audioStream } = useAudioStream({
    sampleRate: 16_000,
    channels: 1,
    encoding: STREAM_ENCODING,
    onBuffer: handleAudioBuffer,
  });

  const stopGeminiInput = useCallback(() => {
    geminiInputRunningRef.current = false;
    try {
      audioStream?.stop();
    } catch {
      // The stream is already stopped.
    }
  }, [audioStream]);

  const startGeminiInput = useCallback(async () => {
    if (!audioStream) {
      throw new Error(
        "Real-time microphone capture is not available on this device.",
      );
    }
    await setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
    });
    await audioStream.start();
    geminiInputRunningRef.current = true;
  }, [audioStream]);

  const fallbackToStt = useCallback(
    (notice: string) => {
      if (!useGeminiLiveRef.current) return;
      useGeminiLiveRef.current = false;
      audioStartedRef.current = false;
      stopGeminiInput();
      haltSpeech();
      setModeNotice(notice);
      setError(null);
      setGeminiState("connecting");
      setPhase("connecting");
      setGeminiTool(null);
      setAgentTaskActive(false);
      setVolume(0);
      setUseGeminiLive(false);
    },
    [haltSpeech, stopGeminiInput],
  );

  const resumeGeminiInput = useCallback(() => {
    if (!useGeminiLiveRef.current) return;
    if (mutedRef.current) {
      setPhase("muted");
      return;
    }
    if (geminiInputRunningRef.current) {
      audioStartedRef.current = true;
      if (!speakingRef.current) setPhase("listening");
      return;
    }
    void (async () => {
      try {
        await startGeminiInput();
        if (!useGeminiLiveRef.current) {
          stopGeminiInput();
          return;
        }
        audioStartedRef.current = true;
        if (!mutedRef.current && !speakingRef.current) {
          setPhase("listening");
        }
      } catch (reason) {
        if (!useGeminiLiveRef.current) return;
        console.warn("[voice] Gemini Live microphone restart failed", reason);
        fallbackToStt(
          "Gemini Live could not reopen the microphone. Voice mode switched to recorder mode.",
        );
      }
    })();
  }, [fallbackToStt, startGeminiInput, stopGeminiInput]);

  const completeGeminiPlayback = useCallback(
    (token: number) => {
      if (
        !token ||
        speechTokenRef.current !== token ||
        !useGeminiLiveRef.current
      ) {
        return;
      }
      const playedAudio = geminiStreamStartedRef.current;
      const text = assistantTurnRef.current.trim();
      assistantTurnRef.current = "";
      resetGeminiStream();
      stopGeminiPlayback();
      const resumeAfterSpeech = () => {
        if (!useGeminiLiveRef.current) return;
        if (mutedRef.current) {
          setPhase("muted");
          return;
        }
        resumeGeminiInput();
      };
      if (!playedAudio && text) {
        speakText(text, resumeAfterSpeech);
        return;
      }
      finishSpeech(token, resumeAfterSpeech);
    },
    [
      finishSpeech,
      resetGeminiStream,
      resumeGeminiInput,
      speakText,
      stopGeminiPlayback,
    ],
  );

  const tryFinishGeminiTurn = useCallback(() => {
    if (!geminiStreamTurnDoneRef.current) return;
    if (
      geminiAudioPendingBytesRef.current > 0 ||
      geminiStreamFlushesPendingRef.current > 0
    ) {
      return;
    }
    const token = geminiStreamTokenRef.current;
    if (!geminiStreamStartedRef.current) {
      // No Gemini audio arrived; fall back to the transcript when present.
      const fallbackToken = ++speechTokenRef.current;
      geminiStreamTokenRef.current = fallbackToken;
      completeGeminiPlayback(fallbackToken);
      return;
    }
    if (!geminiStreamFinishedRef.current) return;
    completeGeminiPlayback(token);
  }, [completeGeminiPlayback]);

  const flushGeminiAudio = useCallback(
    async (force: boolean): Promise<void> => {
      const pendingBytes = geminiAudioPendingBytesRef.current;
      if (pendingBytes === 0) return;
      if (!force && pendingBytes < GEMINI_STREAM_CHUNK_BYTES) return;

      const chunks = geminiAudioPendingRef.current;
      geminiAudioPendingRef.current = [];
      geminiAudioPendingBytesRef.current = 0;

      if (geminiStreamTokenRef.current === 0) {
        geminiStreamTokenRef.current = ++speechTokenRef.current;
      }
      const token = geminiStreamTokenRef.current;
      const sampleRate = geminiAudioSampleRateRef.current || 24_000;
      const totalBytes = chunks.reduce(
        (sum, chunk) => sum + chunk.byteLength,
        0,
      );
      const pcm = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        pcm.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const wav = wavFromPcm16(pcm, sampleRate);
      const file = new File(
        Paths.cache,
        `memo-gemini-${Date.now()}-${geminiStreamFileSeqRef.current++}.wav`,
      );
      try {
        await file.write(wav);
        if (speechTokenRef.current !== token || !useGeminiLiveRef.current) {
          try {
            file.delete();
          } catch {
            // The temporary file is already gone.
          }
          return;
        }
        if (!geminiStreamStartedRef.current) {
          // On iOS release the record-only audio session before playback,
          // then reopen the microphone when the reply finishes. Keeping the
          // stream open would mute playback there. On Android keep it open
          // for barge-in.
          const keepInputDuringSpeech =
            ALLOW_MIC_DURING_PLAYBACK && geminiInputRunningRef.current;
          if (!keepInputDuringSpeech) {
            audioStartedRef.current = false;
            stopGeminiInput();
          }
          await setAudioModeAsync({
            allowsRecording: keepInputDuringSpeech,
            playsInSilentMode: true,
          }).catch(() => undefined);
          if (speechTokenRef.current !== token || !useGeminiLiveRef.current) {
            try {
              file.delete();
            } catch {
              // The temporary file is already gone.
            }
            return;
          }
        }
        const playlist = audioPlaylistRef.current;
        const wasFinished = geminiStreamFinishedRef.current;
        const trackIndex = geminiStreamTrackCountRef.current;
        geminiAudioFilesRef.current.push(file);
        playlist.add({ uri: file.uri, name: `Gemini reply ${trackIndex + 1}` });
        geminiStreamTrackCountRef.current += 1;
        geminiQueuedBytesRef.current += wav.byteLength - 44;
        geminiStreamFinishedRef.current = false;
        if (!geminiStreamStartedRef.current) {
          geminiStreamStartedRef.current = true;
          speakingRef.current = true;
          setSpeaking(true);
          setPhase("speaking");
        }
        if (wasFinished) {
          try {
            playlist.skipTo(trackIndex);
          } catch {
            // The playlist restarts from the first track when it plays.
          }
        }
        if (!playlist.playing) playlist.play();
      } catch (reason) {
        console.warn("[voice] Gemini audio playback failed", reason);
        try {
          file.delete();
        } catch {
          // The temporary file is already gone.
        }
        if (geminiStreamTrackCountRef.current === 0) {
          geminiStreamStartedRef.current = false;
          speakingRef.current = false;
          setSpeaking(false);
        }
      }
    },
    [stopGeminiInput],
  );

  const queueGeminiAudioFlush = useCallback(
    (force: boolean) => {
      geminiStreamFlushesPendingRef.current += 1;
      geminiStreamWriteChainRef.current = geminiStreamWriteChainRef.current
        .then(() => flushGeminiAudio(force))
        .catch((reason) => {
          console.warn("[voice] Gemini audio stream failed", reason);
        })
        .finally(() => {
          geminiStreamFlushesPendingRef.current -= 1;
          tryFinishGeminiTurn();
        });
    },
    [flushGeminiAudio, tryFinishGeminiTurn],
  );

  const finishGeminiTurn = useCallback(() => {
    if (turnTimerRef.current) {
      clearTimeout(turnTimerRef.current);
      turnTimerRef.current = null;
    }
    geminiStreamTurnDoneRef.current = true;
    if (geminiPlaybackGuardRef.current) {
      clearTimeout(geminiPlaybackGuardRef.current);
    }
    const sampleRate = geminiAudioSampleRateRef.current || 24_000;
    const queuedMs =
      (geminiQueuedBytesRef.current / 2 / Math.max(1, sampleRate)) * 1000;
    geminiPlaybackGuardRef.current = setTimeout(() => {
      geminiPlaybackGuardRef.current = null;
      if (!geminiStreamTurnDoneRef.current) return;
      const token = geminiStreamTokenRef.current;
      if (token) completeGeminiPlayback(token);
    }, Math.max(1500, queuedMs + 3000));
    queueGeminiAudioFlush(true);
  }, [completeGeminiPlayback, queueGeminiAudioFlush]);

  const startSttListening = useCallback(async () => {
    if (useGeminiLiveRef.current || mutedRef.current) return;
    const token = ++sttTokenRef.current;
    setError(null);
    setVolume(0);
    setPhase("connecting");
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (token !== sttTokenRef.current) return;
      if (!permission.granted) {
        throw new Error(
          "Microphone access was denied. Allow the microphone and try again.",
        );
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      if (token !== sttTokenRef.current) return;
      await recorder.prepareToRecordAsync();
      if (token !== sttTokenRef.current) return;
      recorder.record();
      recordingStartedAtRef.current = Date.now();
      floorSamplesRef.current = [];
      speechCandidateAtRef.current = 0;
      silenceStartedAtRef.current = 0;
      heardSpeechRef.current = false;
      setPhase("listening");
    } catch (reason) {
      if (token !== sttTokenRef.current) return;
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not open the microphone.",
      );
      setPhase("error");
    }
  }, [recorder]);

  const sendSttTranscript = useCallback(
    (transcript: string) => {
      if (threadRunningRef.current) {
        throw new Error(
          "The Memo agent is busy with a task in this chat. Wait for it to finish.",
        );
      }
      const previousText = aui.composer().getState().text ?? "";
      const pending: PendingSttReply = {
        baseline: messagesRef.current.length,
        sawRunning: false,
        previousText,
        timeout: setTimeout(() => {
          if (sttPendingRef.current !== pending) return;
          sttPendingRef.current = null;
          restoreDraft(previousText);
          setError("The agent did not answer in time. Try again.");
          setPhase("error");
        }, 300_000),
      };
      sttPendingRef.current = pending;
      setPhase("thinking");
      aui.composer().setText(transcript, { origin: "user" });
      setTimeout(() => {
        if (sttPendingRef.current !== pending) return;
        try {
          aui.composer().send();
        } catch (reason) {
          if (sttPendingRef.current !== pending) return;
          sttPendingRef.current = null;
          clearTimeout(pending.timeout);
          restoreDraft(previousText);
          setError(
            reason instanceof Error ? reason.message : "Could not send the message.",
          );
          setPhase("error");
        }
      }, 30);
    },
    [aui, restoreDraft],
  );

  const stopSttAndTranscribe = useCallback(async () => {
    if (sttFinishingRef.current) return;
    sttFinishingRef.current = true;
    const token = ++sttTokenRef.current;
    try {
      const status = recorder.getStatus();
      if (status.isRecording) await recorder.stop();
      if (token !== sttTokenRef.current) return;
      const uri = recorder.uri;
      if (!uri) throw new Error("No recording was saved.");
      setPhase("transcribing");
      const form = new FormData();
      form.append("file", await recordingFormFile(uri));
      form.append("model", "whisper-1");
      let response: Response;
      try {
        response = await fetch(
          `${gatewayUrlRef.current}/v1/audio/transcriptions`,
          {
            method: "POST",
            headers: {
              Accept: "application/json",
              ...gatewayAuthHeaders(),
            },
            body: form,
          },
        );
      } catch {
        throw new Error("Could not reach the Memo gateway.");
      }
      if (token !== sttTokenRef.current) return;
      if (!response.ok) {
        throw new Error(await readGatewayError(response, "Voice input failed."));
      }
      const data = (await response.json()) as { text?: string };
      if (token !== sttTokenRef.current) return;
      const transcript = data.text?.trim();
      if (!transcript) throw new Error("No speech was recognized.");
      appendLine("user", transcript);

      if (pendingPermissionRef.current) {
        const decision = parseApprovalPhrase(transcript);
        if (decision === null) {
          setPhase(sttPendingRef.current ? "thinking" : "listening");
          appendLine("assistant", "Say approve or deny.");
          if (!sttPendingRef.current) void startSttListening();
          return;
        }
        respondToVoicePermission(decision);
        appendLine("assistant", decision ? "Approved." : "Denied.");
        return;
      }

      sendSttTranscript(transcript);
    } catch (reason) {
      if (token !== sttTokenRef.current) return;
      setError(
        reason instanceof Error ? reason.message : "Voice input failed.",
      );
      setPhase("error");
    } finally {
      sttFinishingRef.current = false;
    }
  }, [
    appendLine,
    recorder,
    respondToVoicePermission,
    sendSttTranscript,
    startSttListening,
  ]);

  // Keep refs current for callbacks and long-lived connections.
  useEffect(() => {
    activeAgentRef.current = activeAgent;
  }, [activeAgent]);

  useEffect(() => {
    gatewayUrlRef.current = gatewayUrl;
  }, [gatewayUrl]);

  useEffect(() => {
    pendingPermissionRef.current = pendingPermission;
  }, [pendingPermission]);

  useEffect(() => {
    useGeminiLiveRef.current = useGeminiLive;
  }, [useGeminiLive]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    speakingRef.current = speaking;
  }, [speaking]);

  useEffect(() => {
    handleGeminiToolRef.current = handleGeminiTool;
  }, [handleGeminiTool]);

  useEffect(() => {
    audioPlaylistRef.current = audioPlaylist;
  }, [audioPlaylist]);

  useEffect(() => {
    const subscription = audioPlaylist.addListener(
      "playlistStatusUpdate",
      (status) => {
        if (!status.didJustFinish) return;
        geminiStreamFinishedRef.current = true;
        tryFinishGeminiTurn();
      },
    );
    return () => subscription.remove();
  }, [audioPlaylist, tryFinishGeminiTurn]);

  // Gemini Live connection and microphone stream.
  useEffect(() => {
    if (!useGeminiLive) return;
    let cancelled = false;
    let connection: GeminiLiveConnection | null = null;

    const start = async () => {
      const agent = activeAgentRef.current;
      const agentConfig = buildVoiceAgentConfig(agent);
      const chatHistory = formatChatHistory(messagesRef.current, {
        limit: 24,
        maxChars: 6_000,
      });
      connection = new GeminiLiveConnection({
        url: realtimeWebSocketUrl(gatewayUrlRef.current),
        instructions: `The user's current Memo agent is ${agent.name}. Always use route_to_agent for any computer-control or screen request, even a simple one, and for hard, complex, or tool-heavy tasks.`,
        chatHistory,
        tools: buildVoiceToolDeclarations(agentConfig),
        onToolCall: (name, args) =>
          handleGeminiToolRef.current(name, args),
      });
      liveRef.current = connection;
      const active = connection;

      active.on("stateChange", () => {
        if (cancelled) return;
        const connectionState = active.getState();
        const mapped: GeminiLiveState =
          connectionState === "connected"
            ? "listening"
            : connectionState;
        setGeminiState(mapped);
        if (
          mapped === "listening" &&
          audioStartedRef.current &&
          !speakingRef.current &&
          !mutedRef.current
        ) {
          setPhase("listening");
        }
      });

      active.on("error", (payload) => {
        if (cancelled || !useGeminiLiveRef.current) return;
        audioStartedRef.current = false;
        stopGeminiInput();
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => undefined);
        setError(
          typeof payload === "string" && payload
            ? payload
            : "Connection failed",
        );
        setGeminiState("error");
        setPhase("error");
        haltSpeech();
      });

      active.on("toolStatus", (payload) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const update = payload as { name?: unknown; status?: unknown };
        const toolName = typeof update.name === "string" ? update.name : "";
        if (update.status === "start") {
          setGeminiTool(describeVoiceTool(toolName));
        } else if (update.status === "done" || update.status === "error") {
          setGeminiTool(null);
        }
      });

      active.on("transcript", (payload) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const update = payload as Partial<GeminiLiveTranscriptUpdate>;
        if (
          (update.role !== "user" && update.role !== "assistant") ||
          typeof update.text !== "string" ||
          !update.text
        ) {
          return;
        }
        appendLine(update.role, update.text);
        if (update.role === "assistant") {
          assistantTurnRef.current += update.text;
        }
        if (
          update.role === "user" &&
          pendingPermissionRef.current &&
          !isInjectedVoiceNotice(update.text)
        ) {
          const decision = parseApprovalPhrase(update.text);
          if (decision !== null) respondToVoicePermission(decision);
        }
      });

      active.on("audio", (payload) => {
        if (cancelled || !payload || typeof payload !== "object") return;
        const chunk = payload as Partial<GeminiLiveAudioChunk>;
        if (
          typeof chunk.data !== "string" ||
          typeof chunk.mimeType !== "string" ||
          !chunk.mimeType.startsWith("audio/pcm")
        ) {
          return;
        }
        const rateMatch = /rate=(\d+)/i.exec(chunk.mimeType);
        if (rateMatch) {
          const parsed = Number(rateMatch[1]);
          if (Number.isFinite(parsed) && parsed > 0) {
            geminiAudioSampleRateRef.current = parsed;
          }
        }
        const bytes = decodeBase64(chunk.data);
        if (!bytes.byteLength) return;
        if (
          geminiAudioPendingBytesRef.current + bytes.byteLength >
          16 * 1024 * 1024
        ) {
          return;
        }
        geminiAudioPendingRef.current.push(bytes);
        geminiAudioPendingBytesRef.current += bytes.byteLength;
        if (
          geminiAudioPendingBytesRef.current >= GEMINI_STREAM_CHUNK_BYTES
        ) {
          queueGeminiAudioFlush(false);
        }
      });

      active.on("interrupted", () => {
        if (cancelled) return;
        assistantTurnRef.current = "";
        if (turnTimerRef.current) {
          clearTimeout(turnTimerRef.current);
          turnTimerRef.current = null;
        }
        haltSpeech();
        if (useGeminiLiveRef.current) {
          resumeGeminiInput();
        }
      });

      active.on("turnComplete", () => {
        if (cancelled) return;
        if (turnTimerRef.current) clearTimeout(turnTimerRef.current);
        turnTimerRef.current = setTimeout(() => {
          if (!cancelled) finishGeminiTurn();
        }, 50);
      });

      try {
        await active.connect();
      } catch (reason) {
        if (cancelled) return;
        audioStartedRef.current = false;
        stopGeminiInput();
        void setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => undefined);
        setError(
          reason instanceof Error ? reason.message : "Connection failed",
        );
        setGeminiState("error");
        setPhase("error");
        return;
      }
      if (cancelled) return;
      const permission = await requestRecordingPermissionsAsync();
      if (cancelled) return;
      if (!permission.granted) {
        active.disconnect();
        setError(
          "Microphone access was denied. Allow the microphone and try again.",
        );
        setGeminiState("error");
        setPhase("error");
        return;
      }
      try {
        streamLevelRef.current = 0;
        const bufferBaseline = streamBuffersRef.current;
        await startGeminiInput();
        if (cancelled) {
          stopGeminiInput();
          return;
        }
        // If the native stream starts but never emits PCM, voice input would
        // look silent. Switch to the recorder path instead of failing.
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (cancelled) return;
        if (
          streamBuffersRef.current === bufferBaseline ||
          streamLevelRef.current === 0
        ) {
          console.warn("[voice] Gemini Live audio stream produced no input");
          fallbackToStt(
            "Gemini Live could not get audio from the microphone. Voice mode switched to recorder mode.",
          );
          return;
        }
        audioStartedRef.current = true;
        if (!mutedRef.current) setPhase("listening");
      } catch (reason) {
        if (cancelled) return;
        audioStartedRef.current = false;
        stopGeminiInput();
        console.warn("[voice] Gemini Live microphone failed", reason);
        fallbackToStt(
          "Gemini Live could not open the microphone. Voice mode switched to recorder mode.",
        );
      }
    };

    void start();

    return () => {
      cancelled = true;
      audioStartedRef.current = false;
      assistantTurnRef.current = "";
      if (turnTimerRef.current) {
        clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      connection?.disconnect();
      if (liveRef.current === connection) liveRef.current = null;
      stopGeminiInput();
      haltSpeech();
    };
  }, [
    appendLine,
    fallbackToStt,
    finishGeminiTurn,
    geminiAttempt,
    haltSpeech,
    queueGeminiAudioFlush,
    respondToVoicePermission,
    resumeGeminiInput,
    startGeminiInput,
    stopGeminiInput,
    useGeminiLive,
  ]);

  // STT/TTS fallback lifecycle.
  useEffect(() => {
    if (useGeminiLive) return;
    const timer = setTimeout(() => {
      void startSttListening();
    }, 0);
    return () => {
      clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate pending starts on cleanup
      ++sttTokenRef.current;
      sttFinishingRef.current = false;
      const status = recorder.getStatus();
      if (status.isRecording) {
        void recorder.stop().catch(() => undefined);
      }
      haltSpeech();
    };
  }, [haltSpeech, recorder, startSttListening, useGeminiLive]);

  // Auto-stop the fallback recording after speech followed by silence.
  useEffect(() => {
    if (useGeminiLive || muted || phase !== "listening") return;
    if (!recorderState.isRecording) return;
    const now = Date.now();
    const elapsed = now - recordingStartedAtRef.current;
    const metering = recorderState.metering;
    if (metering === undefined) {
      if (elapsed >= 15_000) void stopSttAndTranscribe();
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mirror native recorder level in the UI
    setVolume(Math.max(0, Math.min(1, (metering + 60) / 60)));
    if (elapsed <= 300) {
      floorSamplesRef.current.push(metering);
      return;
    }
    const sortedFloor = [...floorSamplesRef.current].sort(
      (left, right) => left - right,
    );
    const noiseFloor =
      sortedFloor[Math.floor(sortedFloor.length / 2)] ?? -60;
    const threshold = Math.max(-38, noiseFloor + 10);
    if (metering >= threshold) {
      silenceStartedAtRef.current = 0;
      if (!speechCandidateAtRef.current) {
        speechCandidateAtRef.current = now;
      }
      if (now - speechCandidateAtRef.current >= 150) {
        heardSpeechRef.current = true;
      }
    } else {
      speechCandidateAtRef.current = 0;
      if (heardSpeechRef.current) {
        if (!silenceStartedAtRef.current) {
          silenceStartedAtRef.current = now;
        }
        if (now - silenceStartedAtRef.current >= 1100) {
          void stopSttAndTranscribe();
        }
      } else if (elapsed >= 15_000) {
        void stopSttAndTranscribe();
      }
    }
    if (elapsed >= 30_000) void stopSttAndTranscribe();
  }, [
    muted,
    phase,
    recorderState,
    stopSttAndTranscribe,
    useGeminiLive,
  ]);

  // While the fallback agent waits for computer-control approval, listen for
  // "approve" or "deny".
  useEffect(() => {
    if (useGeminiLive || !pendingPermission || muted || speaking) return;
    if (phase !== "thinking" || !pendingPermissionRef.current) return;
    if (recorderState.isRecording) return;
    if (pendingAgentRef.current) return;
    void startSttListening();
  }, [
    muted,
    pendingPermission,
    phase,
    recorderState.isRecording,
    speaking,
    startSttListening,
    useGeminiLive,
  ]);

  // Send the approval notice once when Gemini Live is ready and not speaking.
  useEffect(() => {
    if (!useGeminiLive) {
      if (!pendingPermission) notifiedPermissionRef.current = null;
      return;
    }
    if (!pendingPermission) {
      notifiedPermissionRef.current = null;
      return;
    }
    if (speaking) {
      if (notifiedPermissionRef.current !== pendingPermission.id) {
        haltSpeech();
        resumeGeminiInput();
      }
      return;
    }
    if (geminiState !== "listening" && geminiState !== "connected") return;
    const connection = liveRef.current;
    if (!connection || notifiedPermissionRef.current === pendingPermission.id) {
      return;
    }
    notifiedPermissionRef.current = pendingPermission.id;
    connection.sendText(approvalPromptNotice());
  }, [
    geminiState,
    haltSpeech,
    pendingPermission,
    resumeGeminiInput,
    speaking,
    useGeminiLive,
  ]);

  // Track agent replies for route_to_agent and the fallback chat turn.
  useEffect(() => {
    messagesRef.current = messages;
    threadRunningRef.current = threadRunning;

    const pendingAgent = pendingAgentRef.current;
    if (pendingAgent) {
      if (threadRunning) {
        pendingAgent.sawRunning = true;
      } else {
        const added = messages.slice(pendingAgent.baseline);
        const assistantMessage = [...added]
          .reverse()
          .find((message) => messageRole(message) === "assistant");
        if (assistantMessage) {
          const hasUser = added.some(
            (message) => messageRole(message) === "user",
          );
          if (pendingAgent.sawRunning || hasUser) {
            pendingAgentRef.current = null;
            clearTimeout(pendingAgent.timeout);
            setAgentTaskActive(false);
            const reply =
              extractMessageText(assistantMessage) ||
              "The agent finished without a text reply.";
            restoreDraft(pendingAgent.previousText);
            if (useGeminiLiveRef.current) {
              liveRef.current?.sendText(
                agentResultNotice(pendingAgent.task, reply),
              );
            }
          }
        }
      }
    }

    const pendingStt = sttPendingRef.current;
    if (!pendingStt) return;
    if (threadRunning) {
      pendingStt.sawRunning = true;
      return;
    }
    const added = messages.slice(pendingStt.baseline);
    const assistantMessage = [...added]
      .reverse()
      .find((message) => messageRole(message) === "assistant");
    if (!assistantMessage) return;
    const hasUser = added.some((message) => messageRole(message) === "user");
    if (!pendingStt.sawRunning && !hasUser) return;
    sttPendingRef.current = null;
    clearTimeout(pendingStt.timeout);
    restoreDraft(pendingStt.previousText);
    const reply =
      extractMessageText(assistantMessage) ||
      "The agent finished without a text reply.";
    appendLine("assistant", reply);
    setPhase("speaking");
    speakText(reply, () => {
      if (useGeminiLiveRef.current) return;
      if (mutedRef.current) {
        setPhase("muted");
        return;
      }
      void startSttListening();
    });
  }, [
    appendLine,
    messages,
    restoreDraft,
    speakText,
    startSttListening,
    threadRunning,
  ]);

  useEffect(() => {
    return () => {
      const pendingAgent = pendingAgentRef.current;
      if (pendingAgent) {
        pendingAgentRef.current = null;
        clearTimeout(pendingAgent.timeout);
      }
      const pendingStt = sttPendingRef.current;
      if (pendingStt) {
        sttPendingRef.current = null;
        clearTimeout(pendingStt.timeout);
      }
      if (turnTimerRef.current) {
        clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidate pending starts on unmount
      ++sttTokenRef.current;
      haltSpeech();
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => undefined);
    };
  }, [haltSpeech]);

  const resetVoiceForMode = (gemini: boolean) => {
    setError(null);
    setModeNotice(null);
    setLines([]);
    setMuted(false);
    mutedRef.current = false;
    setGeminiTool(null);
    setAgentTaskActive(false);
    setVolume(0);
    setPhase("connecting");
    if (gemini) setGeminiState("connecting");
  };

  const switchMode = (next: boolean) => {
    hapticSelection();
    haltSpeech();
    resetVoiceForMode(next);
    setUseGeminiLive(next);
  };

  const retry = () => {
    hapticSelection();
    haltSpeech();
    if (useGeminiLive) {
      resetVoiceForMode(true);
      setGeminiAttempt((value) => value + 1);
      return;
    }
    void startSttListening();
  };

  const toggleMute = () => {
    hapticSelection();
    if (mutedRef.current) {
      setMuted(false);
      mutedRef.current = false;
      if (useGeminiLiveRef.current) {
        if (speakingRef.current) {
          setPhase("speaking");
        } else {
          resumeGeminiInput();
        }
      } else if (speakingRef.current) {
        setPhase("speaking");
      } else if (sttPendingRef.current || pendingPermissionRef.current) {
        setPhase("thinking");
      } else {
        void startSttListening();
      }
      return;
    }
    setMuted(true);
    mutedRef.current = true;
    setVolume(0);
    if (!useGeminiLiveRef.current) {
      if (phase === "listening" || phase === "connecting") {
        ++sttTokenRef.current;
        const status = recorder.getStatus();
        if (status.isRecording) {
          void recorder.stop().catch(() => undefined);
        }
        setPhase("muted");
      }
    } else if (!speakingRef.current) {
      setPhase("muted");
    }
  };

  const handleClose = () => {
    hapticSelection();
    haltSpeech();
    if (useGeminiLiveRef.current) {
      liveRef.current?.disconnect();
      stopGeminiInput();
    } else {
      ++sttTokenRef.current;
      const status = recorder.getStatus();
      if (status.isRecording) {
        void recorder.stop().catch(() => undefined);
      }
    }
    onClose();
  };

  const interruptSpeech = () => {
    hapticSelection();
    if (useGeminiLiveRef.current) {
      liveRef.current?.interrupt();
      assistantTurnRef.current = "";
      if (turnTimerRef.current) {
        clearTimeout(turnTimerRef.current);
        turnTimerRef.current = null;
      }
      haltSpeech();
      resumeGeminiInput();
      return;
    }
    haltSpeech();
    if (mutedRef.current) {
      setPhase("muted");
    } else if (sttPendingRef.current || pendingPermissionRef.current) {
      setPhase("thinking");
    } else {
      void startSttListening();
    }
  };

  const orbState: OrbState = error
    ? "error"
    : speaking
      ? "speaking"
      : muted
        ? "muted"
        : useGeminiLive
          ? geminiState === "error"
            ? "error"
            : geminiState === "connecting"
              ? "connecting"
              : geminiTool || agentTaskActive
                ? "connecting"
                : geminiState === "listening" || geminiState === "connected"
                  ? "listening"
                  : "idle"
          : phase === "listening"
            ? "listening"
            : phase === "connecting" ||
                phase === "transcribing" ||
                phase === "thinking"
              ? "connecting"
              : phase === "muted"
                ? "muted"
                : "idle";

  const statusLabel = error
    ? "Voice unavailable"
    : pendingPermission
      ? "Approval needed"
      : geminiTool && !speaking
        ? "Working"
        : agentTaskActive && !speaking
          ? "Agent working"
          : speaking
            ? "Speaking"
            : muted && !speaking
              ? "Microphone muted"
              : useGeminiLive
                ? geminiState === "connecting"
                  ? "Connecting"
                  : geminiState === "listening" ||
                      geminiState === "connected"
                    ? "Listening"
                    : "Ready"
                : phase === "connecting"
                  ? "Connecting"
                  : phase === "transcribing"
                    ? "Transcribing"
                    : phase === "thinking"
                      ? "Thinking"
                      : phase === "listening"
                        ? "Listening"
                        : phase === "muted"
                          ? "Microphone muted"
                          : "Ready";

  const hint = pendingPermission
    ? 'Say "approve" or "deny".'
    : geminiTool
      ? geminiTool
      : agentTaskActive && !speaking
        ? "Memo agent is working on the task…"
        : speaking
          ? useGeminiLive
            ? "Gemini is responding. Tap stop to interrupt."
            : `${activeAgent.name} is responding. Tap stop to interrupt.`
          : muted
            ? useGeminiLive
              ? "Unmute to talk with Gemini."
              : "Unmute to talk."
            : phase === "transcribing"
              ? "Turning your speech into text…"
              : phase === "thinking"
                ? `${activeAgent.name} is thinking…`
                : phase === "connecting"
                  ? useGeminiLive
                    ? "Connecting to Gemini Live…"
                    : "Opening the microphone…"
                  : orbState === "listening"
                    ? useGeminiLive
                      ? "Speak now. Gemini replies out loud."
                      : "Go ahead, I'm listening."
                    : "Ready";

  const captionSpeaker = (line: CaptionLine) =>
    line.role === "user"
      ? "You"
      : useGeminiLive
        ? "Gemini"
        : activeAgent.name;

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={handleClose}
    >
      <StatusBar hidden animated />
      <View style={[styles.root, { backgroundColor: palette.background }]}>
        <View
          style={[
            styles.topBar,
            { paddingTop: insets.top + 8, borderBottomColor: palette.border },
          ]}
        >
          <Text style={[styles.title, { color: palette.foreground }]}>
            {useGeminiLive ? "Gemini Live" : "Voice mode"}
          </Text>
          <View style={styles.topActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                useGeminiLive ? "Use STT/TTS" : "Use Gemini Live"
              }
              onPress={() => switchMode(!useGeminiLive)}
              style={({ pressed }) => [
                styles.modeButton,
                {
                  backgroundColor: palette.secondary,
                  opacity: pressed ? 0.6 : 1,
                },
              ]}
            >
              <Text style={[styles.modeButtonText, { color: palette.foreground }]}>
                {useGeminiLive ? "Use STT/TTS" : "Use Gemini Live"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close voice mode"
              hitSlop={10}
              onPress={handleClose}
            >
              <X size={22} color={palette.mutedForeground} strokeWidth={2.2} />
            </Pressable>
          </View>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {pendingPermission ? (
            <VoicePermissionCard
              permission={pendingPermission}
              palette={palette}
              onRespond={(allowed) => {
                hapticSelection();
                respondToVoicePermission(allowed);
              }}
            />
          ) : null}

          {error ? (
            <View style={styles.errorWrap}>
              <Text style={[styles.errorTitle, { color: palette.destructive }]}>
                Voice unavailable
              </Text>
              <Text
                style={[styles.errorMessage, { color: palette.mutedForeground }]}
              >
                {error}
              </Text>
              <View style={styles.errorActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Try again"
                  onPress={retry}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    {
                      backgroundColor: palette.brand,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.primaryButtonText,
                      { color: palette.brandForeground },
                    ]}
                  >
                    Try again
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    useGeminiLive ? "Use STT/TTS" : "Use Gemini Live"
                  }
                  onPress={() => switchMode(!useGeminiLive)}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    {
                      backgroundColor: palette.secondary,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.secondaryButtonText,
                      { color: palette.foreground },
                    ]}
                  >
                    {useGeminiLive ? "Use STT/TTS" : "Use Gemini Live"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              <VoiceOrb state={orbState} volume={volume} palette={palette} />
              <Text
                style={[
                  styles.statusLabel,
                  {
                    color:
                      orbState === "error"
                        ? palette.destructive
                        : palette.foreground,
                  },
                ]}
              >
                {statusLabel}
              </Text>
              <Text
                style={[styles.hint, { color: palette.mutedForeground }]}
              >
                {hint}
              </Text>
              {modeNotice ? (
                <Text
                  style={[styles.modeNotice, { color: palette.mutedForeground }]}
                >
                  {modeNotice}
                </Text>
              ) : null}
              {lines.length > 0 ? (
                <ScrollView
                  style={[
                    styles.captions,
                    {
                      backgroundColor: palette.card,
                      borderColor: palette.border,
                    },
                  ]}
                  contentContainerStyle={styles.captionsContent}
                  nestedScrollEnabled
                >
                  {lines.map((line, index) => (
                    <Text
                      key={`${line.role}-${index}`}
                      style={[
                        styles.captionText,
                        {
                          color:
                            line.role === "user"
                              ? palette.foreground
                              : palette.mutedForeground,
                        },
                      ]}
                    >
                      <Text style={styles.captionSpeaker}>
                        {captionSpeaker(line)}
                      </Text>
                      {`  ${line.text}`}
                    </Text>
                  ))}
                </ScrollView>
              ) : null}
            </>
          )}
        </ScrollView>

        {!error ? (
          <View
            style={[
              styles.controls,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.controlsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  muted ? "Unmute microphone" : "Mute microphone"
                }
                onPress={toggleMute}
                style={({ pressed }) => [
                  styles.muteButton,
                  {
                    backgroundColor: muted
                      ? palette.destructive
                      : palette.secondary,
                    opacity: pressed ? 0.6 : 1,
                  },
                ]}
              >
                {muted ? (
                  <MicOff
                    size={22}
                    color={palette.destructiveForeground}
                    strokeWidth={2.1}
                  />
                ) : (
                  <Mic
                    size={22}
                    color={palette.foreground}
                    strokeWidth={2.1}
                  />
                )}
              </Pressable>
              {speaking ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Interrupt response"
                  onPress={interruptSpeech}
                  style={({ pressed }) => [
                    styles.interruptButton,
                    {
                      backgroundColor: palette.brand,
                      opacity: pressed ? 0.6 : 1,
                    },
                  ]}
                >
                  <Square
                    size={20}
                    color={palette.brandForeground}
                    fill={palette.brandForeground}
                    strokeWidth={2.1}
                  />
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="End voice mode"
                onPress={handleClose}
                style={({ pressed }) => [
                  styles.endButton,
                  {
                    backgroundColor: palette.destructive,
                    opacity: pressed ? 0.6 : 1,
                  },
                ]}
              >
                <PhoneOff
                  size={26}
                  color={palette.destructiveForeground}
                  strokeWidth={2.1}
                />
              </Pressable>
            </View>
            <Text style={[styles.footerHint, { color: palette.mutedForeground }]}>
              {useGeminiLive
                ? "Speak naturally · Tap end to close"
                : "Pause briefly to send · Tap end to close"}
            </Text>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  modeButton: {
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  modeButtonText: {
    fontSize: 12,
    fontWeight: "600",
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
    paddingVertical: 20,
    gap: 10,
  },
  statusLabel: {
    minHeight: 24,
    fontSize: 15,
    fontWeight: "600",
  },
  hint: {
    minHeight: 40,
    maxWidth: 340,
    textAlign: "center",
    fontSize: 14,
    lineHeight: 20,
  },
  modeNotice: {
    maxWidth: 340,
    textAlign: "center",
    fontSize: 12,
    lineHeight: 17,
  },
  captions: {
    width: "100%",
    maxWidth: 420,
    maxHeight: 132,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    marginTop: 4,
  },
  captionsContent: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 5,
  },
  captionText: {
    fontSize: 13,
    lineHeight: 18,
  },
  captionSpeaker: {
    fontWeight: "600",
  },
  permissionCard: {
    width: "100%",
    maxWidth: 460,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    marginBottom: 6,
  },
  permissionHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  permissionIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  permissionTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  permissionText: {
    fontSize: 12,
    lineHeight: 17,
  },
  permissionNote: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12,
    lineHeight: 17,
  },
  permissionCommand: {
    fontSize: 12,
    lineHeight: 16,
  },
  permissionActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  permissionButton: {
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  permissionButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  errorWrap: {
    alignItems: "center",
    gap: 10,
    paddingVertical: 24,
    maxWidth: 420,
  },
  errorTitle: {
    fontSize: 22,
    fontWeight: "700",
    textAlign: "center",
  },
  errorMessage: {
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
  },
  errorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 10,
  },
  primaryButton: {
    borderRadius: 11,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  secondaryButton: {
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondaryButtonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  controls: {
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
  },
  muteButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  interruptButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  endButton: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: "center",
    justifyContent: "center",
  },
  footerHint: {
    fontSize: 12,
    textAlign: "center",
  },
});
