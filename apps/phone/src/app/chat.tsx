import {
  ComposerPrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type ThreadMessage,
  type ThreadAssistantMessagePart,
} from "@assistant-ui/react-native";
import { Host, Picker } from "@expo/ui";
import * as Clipboard from "expo-clipboard";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import * as Speech from "expo-speech";
import {
  AlertCircle,
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History as HistoryIcon,
  Mic,
  ShieldAlert,
  Square,
  SquarePen,
  XCircle,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  PERMISSION_MODES,
  THINKING_MODES,
  type PermissionMode,
  type ThinkingMode,
} from "@/src/agent-config";
import { ActionSheet, type ActionSheetItem } from "@/src/components/action-sheet";
import { AgentAvatar } from "@/src/components/agent-avatar";
import { GlassSurface } from "@/src/components/glass-surface";
import { MarkdownText } from "@/src/components/markdown-text";
import { VoiceMode } from "@/src/components/voice-mode";
import { createThreadId } from "@/src/chat-history";
import { PhoneRuntimeProvider } from "@/src/hooks/use-app-runtime";
import { readGatewayError, recordingFormFile } from "@/src/gateway-api";
import { gatewayAuthHeaders } from "@/src/gateway-auth";
import { hapticSelection } from "@/src/haptics";
import {
  cancelPendingPermissions,
  respondToPermission,
  usePendingPermission,
} from "@/src/permission-bridge";
import {
  usePhonePreferences,
  type ChatTextSize,
} from "@/src/providers/phone-preferences";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle, type Palette } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";
import { useThreadControls } from "@/src/thread-controls";

type ToolCallPart = Extract<
  ThreadAssistantMessagePart,
  { type: "tool-call" }
>;

const CHAT_TEXT_METRICS: Record<
  ChatTextSize,
  Readonly<{ fontSize: number; lineHeight: number }>
> = {
  small: { fontSize: 15, lineHeight: 20 },
  medium: { fontSize: 17, lineHeight: 23 },
  large: { fontSize: 20, lineHeight: 27 },
};

function messageText(message: ThreadMessage) {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

function toolCallParts(message: ThreadMessage): ToolCallPart[] {
  if (message.role !== "assistant") return [];
  return message.content.filter(
    (part): part is ToolCallPart => part.type === "tool-call",
  );
}

function messageErrorText(message: ThreadMessage) {
  if (message.role !== "assistant") return "";
  const status = message.status;
  if (status?.type !== "incomplete" || status.reason !== "error") return "";
  const error = (status as unknown as { error?: unknown }).error;
  if (!error || typeof error !== "object") return "";
  const errorText = (error as { message?: unknown }).message;
  return typeof errorText === "string" ? errorText.trim() : "";
}

function timestampLabel(value: Date) {
  return value.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function formatValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2) ?? "";
  } catch {
    return String(value);
  }
}

type ToolPartStatus = Readonly<{
  type?: string;
  reason?: string;
  error?: unknown;
}>;

function formatToolDuration(ms: number) {
  if (ms < 1000) return "<1s";
  const seconds = ms / 1000;
  if (seconds < 10) return `${(Math.floor(seconds * 10) / 10).toFixed(1)}s`;
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

function toolErrorText(status: ToolPartStatus | undefined) {
  if (status?.type !== "incomplete" || status.error === undefined) return "";
  if (typeof status.error === "string") return status.error;
  if (
    status.error &&
    typeof status.error === "object" &&
    "message" in status.error &&
    typeof (status.error as { message?: unknown }).message === "string"
  ) {
    return (status.error as { message: string }).message;
  }
  return formatValue(status.error);
}

function ToolCallCard({
  part,
  palette,
}: Readonly<{ part: ToolCallPart; palette: Palette }>) {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const status = (part as { status?: ToolPartStatus }).status;
  const statusType =
    status?.type ??
    (part.result !== undefined || part.isError !== undefined
      ? "complete"
      : "running");
  const isCancelled =
    status?.type === "incomplete" && status.reason === "cancelled";
  const failed =
    part.isError === true ||
    (status?.type === "incomplete" && status.reason !== "cancelled");
  const requiresAction = statusType === "requires-action";
  const running = statusType === "running";
  const completed =
    !running &&
    !requiresAction &&
    (part.result !== undefined ||
      part.isError !== undefined ||
      statusType === "complete" ||
      statusType === "incomplete");
  const statusLabel = isCancelled
    ? "Cancelled"
    : failed
      ? "Failed"
      : requiresAction
        ? "Needs approval"
        : completed
          ? "Done"
          : "Running…";
  const argsText = part.argsText || formatValue(part.args ?? {});
  const errorText = isCancelled
    ? toolErrorText(status)
    : failed
      ? toolErrorText(status) ||
        (part.result !== undefined ? formatValue(part.result) : "")
      : "";
  const resultText =
    completed && !isCancelled && !failed && part.result !== undefined
      ? formatValue(part.result)
      : "";
  const timing = part.timing;
  const durationMs =
    timing?.startedAt !== undefined
      ? timing.completedAt !== undefined
        ? Math.max(0, timing.completedAt - timing.startedAt)
        : running
          ? Math.max(0, now - timing.startedAt)
          : undefined
      : undefined;

  useEffect(() => {
    if (!running || timing?.startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running, timing?.startedAt]);

  return (
    <View style={styles.toolCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${part.toolName} tool, ${statusLabel}`}
        accessibilityState={{ expanded }}
        onPress={() => {
          hapticSelection();
          setExpanded((value) => !value);
        }}
        style={({ pressed }) => [
          styles.toolTrigger,
          { opacity: pressed ? 0.65 : 1 },
        ]}
      >
        {running ? (
          <ActivityIndicator size="small" color={palette.mutedForeground} />
        ) : isCancelled ? (
          <XCircle
            size={15}
            color={palette.mutedForeground}
            strokeWidth={2.1}
          />
        ) : failed ? (
          <XCircle
            size={15}
            color={palette.destructive}
            strokeWidth={2.1}
          />
        ) : requiresAction ? (
          <AlertCircle size={15} color={palette.brand} strokeWidth={2.1} />
        ) : (
          <Check size={15} color={palette.mutedForeground} strokeWidth={2.1} />
        )}
        <Text
          numberOfLines={1}
          style={[
            styles.toolTriggerLabel,
            {
              color: isCancelled
                ? palette.mutedForeground
                : failed
                  ? palette.destructive
                  : palette.mutedForeground,
            },
            isCancelled ? styles.toolCancelledText : null,
          ]}
        >
          {isCancelled ? "Cancelled tool: " : "Used tool: "}
          <Text style={[styles.toolName, { color: palette.foreground }]}>
            {part.toolName}
          </Text>
        </Text>
        {durationMs !== undefined ? (
          <Text style={[styles.toolDuration, { color: palette.mutedForeground }]}>
            {formatToolDuration(durationMs)}
          </Text>
        ) : null}
        <ChevronDown
          size={15}
          color={palette.mutedForeground}
          strokeWidth={2.2}
          style={{
            transform: [{ rotate: expanded ? "0deg" : "-90deg" }],
          }}
        />
      </Pressable>
      {expanded ? (
        <View style={styles.toolDetails}>
          {errorText ? (
            <View style={styles.toolSection}>
              <Text
                style={[
                  styles.toolSectionLabel,
                  { color: palette.mutedForeground },
                ]}
              >
                {isCancelled ? "Cancelled reason:" : "Error:"}
              </Text>
              <Text
                selectable
                style={[styles.toolErrorText, { color: palette.mutedForeground }]}
              >
                {errorText}
              </Text>
            </View>
          ) : null}
          {argsText ? (
            <Text
              selectable
              style={[
                styles.toolCodeBox,
                {
                  backgroundColor: palette.secondary,
                  color: palette.foreground,
                  opacity: isCancelled ? 0.6 : 1,
                },
              ]}
            >
              {argsText}
            </Text>
          ) : null}
          {resultText ? (
            <View style={styles.toolSection}>
              <Text
                style={[
                  styles.toolSectionLabel,
                  { color: palette.mutedForeground },
                ]}
              >
                Result:
              </Text>
              <Text
                selectable
                style={[
                  styles.toolCodeBox,
                  {
                    backgroundColor: palette.secondary,
                    color: palette.foreground,
                  },
                ]}
              >
                {resultText}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function PermissionPrompt({ palette }: Readonly<{ palette: Palette }>) {
  const permission = usePendingPermission();
  if (!permission) return null;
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
            styles.permissionIconBox,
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
            style={[
              styles.permissionSubtitle,
              { color: palette.mutedForeground },
            ]}
          >
            Memo wants to run this on your computer for this task.
          </Text>
        </View>
      </View>
      <View
        style={[
          styles.permissionExplanation,
          { backgroundColor: palette.secondary },
        ]}
      >
        <Text
          style={[
            styles.permissionExplanationText,
            { color: palette.foreground },
          ]}
        >
          Memo may run commands, capture visible screens, and send
          screenshots to the configured AI model.
        </Text>
        <Text
          style={[
            styles.permissionExplanationMuted,
            { color: palette.mutedForeground },
          ]}
        >
          It may click, type, press keys, and scroll until this response
          finishes.
        </Text>
        <Text
          numberOfLines={3}
          style={[
            styles.permissionCommand,
            { color: palette.foreground },
          ]}
        >
          {permission.command}
        </Text>
        <Text
          numberOfLines={2}
          style={[styles.permissionCwd, { color: palette.mutedForeground }]}
        >
          in {permission.cwd}
        </Text>
      </View>
      <Text style={[styles.permissionNote, { color: palette.mutedForeground }]}>
        This permission lasts for this turn and is never remembered.
      </Text>
      <View style={styles.permissionActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Deny"
          onPress={() => {
            hapticSelection();
            respondToPermission(permission.id, false);
          }}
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
          <Text style={[styles.permissionDenyText, { color: palette.foreground }]}>
            Deny
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Allow this turn"
          onPress={() => {
            hapticSelection();
            respondToPermission(permission.id, true);
          }}
          style={({ pressed }) => [
            styles.permissionButton,
            {
              backgroundColor: palette.brand,
              opacity: pressed ? 0.6 : 1,
            },
          ]}
        >
          <Text
            style={[
              styles.permissionAllowText,
              { color: palette.brandForeground },
            ]}
          >
            Allow this turn
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function EditMessageComposer({
  messageId,
  initialText,
  palette,
  fontSize,
  lineHeight,
}: Readonly<{
  messageId: string;
  initialText: string;
  palette: Palette;
  fontSize: number;
  lineHeight: number;
}>) {
  const aui = useAui();
  const [text, setText] = useState(initialText);
  const composer = () => aui.thread().message({ id: messageId }).composer();

  const updateText = (value: string) => {
    setText(value);
    composer().setText(value);
  };

  const cancelEdit = () => {
    hapticSelection();
    composer().cancel();
  };

  const saveEdit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    hapticSelection();
    composer().setText(trimmed);
    composer().send();
  };

  return (
    <View style={styles.editComposerWrap}>
      <View
        style={[
          styles.editComposer,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}
      >
        <TextInput
          autoFocus
          multiline
          value={text}
          onChangeText={updateText}
          accessibilityLabel="Edit message"
          style={[
            styles.editComposerInput,
            {
              color: palette.foreground,
              fontSize,
              lineHeight,
            },
          ]}
        />
        <View style={styles.editComposerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel editing"
            onPress={cancelEdit}
            style={({ pressed }) => [
              styles.editComposerButton,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Text
              style={[
                styles.editComposerCancelText,
                { color: palette.mutedForeground },
              ]}
            >
              Cancel
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Update message"
            disabled={!text.trim()}
            onPress={saveEdit}
            style={({ pressed }) => [
              styles.editComposerButton,
              {
                backgroundColor: palette.brand,
                opacity: !text.trim() ? 0.4 : pressed ? 0.65 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.editComposerUpdateText,
                { color: palette.brandForeground },
              ]}
            >
              Update
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

type MessageMenu = Readonly<{
  id: string;
  text: string;
  isLast: boolean;
  assistant: boolean;
}>;

function ChatThread() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const headerHeight = useHeaderHeight();
  const { palette, isDark } = usePhoneTheme();
  const { chatTextSize, showTimestamps } = usePhonePreferences();
  const { activeAgent, gatewayUrl } = usePhone();
  const {
    permissionMode,
    setPermissionMode,
    thinkingMode,
    setThinkingMode,
  } = useThreadControls();
  const router = useRouter();
  const aui = useAui();
  const messages = useAuiState((state) => state.thread.messages);
  const composerText = useAuiState((state) => state.composer.text);
  const isRunning = useAuiState((state) => state.thread.isRunning);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [messageMenu, setMessageMenu] = useState<MessageMenu | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const textMetrics = CHAT_TEXT_METRICS[chatTextSize];
  const nativeScheme = isDark ? "dark" : "light";
  const maxContentWidth = Math.min(width - 20, 760);

  useEffect(() => {
    return () => {
      cancelPendingPermissions();
      void Speech.stop().catch(() => undefined);
      setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(
        () => undefined,
      );
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", () =>
      setKeyboardVisible(true),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardVisible(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const submitComposer = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !gatewayUrl) return;
    hapticSelection();
    aui.composer().setText(trimmed);
    aui.composer().send();
  };

  const startNewChat = () => {
    if (!gatewayUrl) return;
    cancelPendingPermissions();
    hapticSelection();
    router.setParams({ threadId: createThreadId() });
  };

  const retryMessage = (messageId: string) => {
    if (!gatewayUrl) return;
    hapticSelection();
    aui.thread().message({ id: messageId }).reload();
  };

  const copyMessage = async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      // Ignore clipboard failures.
    }
  };

  const shareMessage = async (text: string) => {
    try {
      await Share.share({ message: text });
    } catch {
      // Ignore share cancellation/failures.
    }
  };

  const exportMarkdown = async () => {
    const sections = messages
      .map((message) => {
        const text = messageText(message).trim();
        if (!text) return null;
        const speaker = message.role === "user" ? "User" : "Assistant";
        return `**${speaker}**\n\n${text}`;
      })
      .filter((section): section is string => section !== null);
    if (sections.length === 0) return;
    const markdown = `# ${activeAgent.name}\n\n${sections.join("\n\n")}\n`;
    try {
      await Share.share({
        title: `${activeAgent.name} chat`,
        message: markdown,
      });
    } catch {
      // Ignore share cancellation/failures.
    }
  };

  const editMessage = (messageId: string) => {
    hapticSelection();
    aui.thread().message({ id: messageId }).composer().beginEdit();
  };

  const toggleSpeak = async (messageId: string, text: string) => {
    if (speakingId === messageId) {
      setSpeakingId(null);
      await Speech.stop().catch(() => undefined);
      return;
    }
    setSpeakingId(messageId);
    await Speech.stop().catch(() => undefined);
    Speech.speak(text, {
      useApplicationAudioSession: false,
      onDone: () =>
        setSpeakingId((current) => (current === messageId ? null : current)),
      onStopped: () =>
        setSpeakingId((current) => (current === messageId ? null : current)),
      onError: () =>
        setSpeakingId((current) => (current === messageId ? null : current)),
    });
  };

  const messageActions: readonly ActionSheetItem[] = messageMenu
    ? [
        {
          label: "Copy message",
          onPress: () => void copyMessage(messageMenu.text),
        },
        {
          label: "Share",
          onPress: () => void shareMessage(messageMenu.text),
        },
        {
          label: speakingId === messageMenu.id ? "Stop Speaking" : "Read Aloud",
          onPress: () => void toggleSpeak(messageMenu.id, messageMenu.text),
        },
        ...(messageMenu.assistant
          ? [
              ...(messageMenu.isLast && messageMenu.text
                ? [
                    {
                      label: "Regenerate",
                      disabled: isRunning,
                      onPress: () => retryMessage(messageMenu.id),
                    },
                  ]
                : []),
              ...(messageMenu.text
                ? [
                    {
                      label: "Export as Markdown",
                      onPress: () => void exportMarkdown(),
                    },
                  ]
                : []),
            ]
          : [
              {
                label: "Edit message",
                disabled: isRunning,
                onPress: () => editMessage(messageMenu.id),
              },
            ]),
      ]
    : [];

  const toggleDictation = async () => {
    if (transcribing) return;
    if (recording) {
      setRecording(false);
      try {
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) throw new Error("No recording was saved.");
        const form = new FormData();
        form.append("file", await recordingFormFile(uri));
        form.append("model", "whisper-1");
        setTranscribing(true);
        let response: Response;
        try {
          const headers: Record<string, string> = {
            Accept: "application/json",
            ...gatewayAuthHeaders(),
          };
          response = await fetch(`${gatewayUrl}/v1/audio/transcriptions`, {
            method: "POST",
            headers,
            body: form,
          });
        } catch {
          throw new Error("Could not reach the Memo gateway.");
        }
        if (!response.ok) {
          throw new Error(
            await readGatewayError(response, "Voice input failed."),
          );
        }
        const data = (await response.json()) as { text?: string };
        const transcript = data.text?.trim();
        if (!transcript) throw new Error("No speech was recognized.");
        const next = composerText.trim()
          ? `${composerText.trim()} ${transcript}`
          : transcript;
        aui.composer().setText(next, { origin: "user" });
      } catch (reason) {
        Alert.alert(
          "Voice input failed",
          reason instanceof Error ? reason.message : "Try again.",
        );
      } finally {
        setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        }).catch(() => undefined);
        setTranscribing(false);
      }
      return;
    }

    setTranscribing(true);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Microphone access needed",
          "Allow microphone access to dictate a message.",
        );
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
      hapticSelection();
      setRecording(true);
    } catch (reason) {
      Alert.alert(
        "Could not start recording",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setTranscribing(false);
    }
  };

  const lastMessage = messages[messages.length - 1];
  const waitingForReply =
    isRunning &&
    (!lastMessage ||
      lastMessage.role === "user" ||
      (!messageText(lastMessage).trim() &&
        !messageErrorText(lastMessage) &&
        (lastMessage.role !== "assistant" ||
          toolCallParts(lastMessage).length === 0)));
  const listEmpty = messages.length === 0 && !isRunning;

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Voice mode"
                hitSlop={10}
                onPress={() => {
                  hapticSelection();
                  setVoiceModeOpen(true);
                }}
              >
                <AudioLines
                  size={21}
                  color={palette.brand}
                  strokeWidth={2.2}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Chat History"
                hitSlop={10}
                onPress={() => router.push("/history")}
              >
                <HistoryIcon
                  size={21}
                  color={palette.brand}
                  strokeWidth={2.2}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New Chat"
                hitSlop={10}
                onPress={startNewChat}
              >
                <SquarePen size={21} color={palette.brand} strokeWidth={2.2} />
              </Pressable>
            </View>
          ),
          unstable_headerRightItems: () => [
            {
              type: "button",
              label: "Voice mode",
              accessibilityLabel: "Voice mode",
              icon: { type: "sfSymbol", name: "waveform" },
              tintColor: palette.brand,
              onPress: () => {
                hapticSelection();
                setVoiceModeOpen(true);
              },
            },
            {
              type: "button",
              label: "Chat History",
              accessibilityLabel: "Chat History",
              icon: { type: "sfSymbol", name: "clock.arrow.circlepath" },
              tintColor: palette.brand,
              onPress: () => router.push("/history"),
            },
            {
              type: "button",
              label: "New Chat",
              accessibilityLabel: "New Chat",
              icon: { type: "sfSymbol", name: "square.and.pencil" },
              tintColor: palette.brand,
              onPress: startNewChat,
            },
          ],
        }}
      />

      <KeyboardAvoidingView
        style={[styles.root, { backgroundColor: palette.chatBackground }]}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        {listEmpty ? (
          <View style={styles.empty}>
            <AgentAvatar agent={activeAgent} size={84} palette={palette} />
            <Text style={[styles.emptyTitle, { color: palette.foreground }]}>
              {activeAgent.name}
            </Text>
            <Text style={[styles.emptyRole, { color: palette.mutedForeground }]}>
              {activeAgent.role || activeAgent.description}
            </Text>
          </View>
        ) : (
          <ThreadPrimitive.Messages
            key={`messages-${messages.length}`}
            contentInsetAdjustmentBehavior="automatic"
          >
            {({ message }) => {
              if (message.role !== "user" && message.role !== "assistant") {
                return null;
              }
              const isUser = message.role === "user";
              const text = messageText(message);
              const composerState = (
                message as ThreadMessage & {
                  composer?: { isEditing?: boolean; text?: string };
                }
              ).composer;
              if (composerState?.isEditing) {
                return (
                  <EditMessageComposer
                    messageId={message.id}
                    initialText={composerState.text || text}
                    palette={palette}
                    fontSize={textMetrics.fontSize}
                    lineHeight={textMetrics.lineHeight}
                  />
                );
              }
              const errorText = messageErrorText(message);
              const toolParts = isUser ? [] : toolCallParts(message);
              const imageParts = isUser
                ? []
                : message.content.filter(
                    (part): part is Extract<
                      ThreadAssistantMessagePart,
                      { type: "image" }
                    > => part.type === "image",
                  );
              if (
                !isUser &&
                !text &&
                !errorText &&
                toolParts.length === 0 &&
                imageParts.length === 0
              ) {
                return null;
              }
              const isLast = Boolean(message.isLast);
              const canRetry = Boolean(errorText) && !isRunning && isLast;
              const branchCount = message.branchCount ?? 1;
              const branchNumber = message.branchNumber ?? 1;
              const openMenu =
                text || errorText
                  ? () =>
                      setMessageMenu({
                        id: message.id,
                        text: text || errorText,
                        isLast,
                        assistant: !isUser,
                      })
                  : undefined;
              const timestamp =
                message.createdAt instanceof Date &&
                !Number.isNaN(message.createdAt.getTime())
                  ? message.createdAt
                  : null;
              const previous = messages[messages.indexOf(message) - 1];
              const sameAsPrevious =
                previous &&
                previous.role === message.role &&
                (timestamp && previous.createdAt instanceof Date
                  ? timestamp.getTime() -
                      previous.createdAt.getTime() <
                    120_000
                  : true);
              const next = messages[messages.indexOf(message) + 1];
              const lastInGroup = !next || next.role !== message.role;

              return (
                <View
                  style={[
                    styles.messageRow,
                    isUser ? styles.userMessageRow : styles.assistantMessageRow,
                    { maxWidth: maxContentWidth },
                    { marginTop: sameAsPrevious ? 2 : 10 },
                  ]}
                >
                  <View
                    style={
                      isUser ? styles.userColumn : styles.assistantColumn
                    }
                  >
                    {showTimestamps && !sameAsPrevious && timestamp ? (
                      <Text
                        style={[
                          styles.timestamp,
                          { color: palette.mutedForeground },
                        ]}
                      >
                        {timestampLabel(timestamp)}
                      </Text>
                    ) : null}
                    {toolParts.map((part) => (
                      <ToolCallCard
                        key={part.toolCallId}
                        part={part}
                        palette={palette}
                      />
                    ))}
                    {imageParts.map((part, index) => (
                      <Image
                        key={`${message.id}:image:${index}`}
                        source={{ uri: part.image }}
                        resizeMode="cover"
                        accessibilityLabel="Generated image"
                        style={[
                          styles.generatedImage,
                          {
                            width: Math.min(320, width * 0.6),
                            height: Math.min(320, width * 0.6),
                            backgroundColor: palette.secondary,
                            borderColor: palette.border,
                          },
                        ]}
                      />
                    ))}
                    {text || errorText ? (
                      <Pressable
                        accessibilityRole={openMenu ? "button" : undefined}
                        accessibilityHint={
                          openMenu ? "Long press for message actions" : undefined
                        }
                        delayLongPress={300}
                        onLongPress={openMenu}
                        style={[
                          isUser ? styles.userMessage : styles.assistantMessage,
                          isUser
                            ? { backgroundColor: palette.bubbleUser }
                            : {
                                backgroundColor: palette.bubbleAssistant,
                                borderColor: palette.border,
                              },
                          lastInGroup
                            ? null
                            : isUser
                              ? styles.userGrouped
                              : styles.assistantGrouped,
                        ]}
                      >
                        {text ? (
                          isUser ? (
                            <Text
                              style={[
                                styles.userMessageText,
                                {
                                  color: palette.bubbleUserText,
                                  fontSize: textMetrics.fontSize,
                                  lineHeight: textMetrics.lineHeight,
                                },
                              ]}
                            >
                              {text}
                            </Text>
                          ) : (
                            <MarkdownText
                              text={text}
                              palette={palette}
                              fontSize={textMetrics.fontSize}
                              lineHeight={textMetrics.lineHeight}
                            />
                          )
                        ) : null}
                        {errorText ? (
                          <>
                            <Text
                              style={[
                                styles.assistantMessageText,
                                {
                                  color: palette.mutedForeground,
                                  fontSize: textMetrics.fontSize,
                                  lineHeight: textMetrics.lineHeight,
                                },
                              ]}
                            >
                              {text ? `\n${errorText}` : errorText}
                            </Text>
                            {canRetry ? (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Retry message"
                                hitSlop={8}
                                onPress={() => retryMessage(message.id)}
                                style={({ pressed }) => [
                                  styles.retryButton,
                                  { opacity: pressed ? 0.6 : 1 },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.retryText,
                                    { color: palette.brand },
                                  ]}
                                >
                                  Retry
                                </Text>
                              </Pressable>
                            ) : null}
                          </>
                        ) : null}
                      </Pressable>
                    ) : null}
                    {branchCount > 1 ? (
                      <View style={styles.branchRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Previous branch"
                          disabled={isRunning || branchNumber <= 1}
                          onPress={() => {
                            hapticSelection();
                            aui
                              .thread()
                              .message({ id: message.id })
                              .switchToBranch({ position: "previous" });
                          }}
                          style={[
                            styles.branchButton,
                            {
                              opacity:
                                isRunning || branchNumber <= 1 ? 0.3 : 1,
                            },
                          ]}
                        >
                          <ChevronLeft
                            size={15}
                            color={palette.mutedForeground}
                            strokeWidth={2.2}
                          />
                        </Pressable>
                        <Text
                          style={[
                            styles.branchText,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          {branchNumber} of {branchCount}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Next branch"
                          disabled={isRunning || branchNumber >= branchCount}
                          onPress={() => {
                            hapticSelection();
                            aui
                              .thread()
                              .message({ id: message.id })
                              .switchToBranch({ position: "next" });
                          }}
                          style={[
                            styles.branchButton,
                            {
                              opacity:
                                isRunning || branchNumber >= branchCount
                                  ? 0.3
                                  : 1,
                            },
                          ]}
                        >
                          <ChevronRight
                            size={15}
                            color={palette.mutedForeground}
                            strokeWidth={2.2}
                          />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            }}
          </ThreadPrimitive.Messages>
        )}

        {waitingForReply ? (
          <View
            style={[
              styles.typingRow,
              { maxWidth: maxContentWidth },
            ]}
          >
            <View
              style={[
                styles.typingBubble,
                {
                  backgroundColor: palette.bubbleAssistant,
                  borderColor: palette.border,
                },
              ]}
            >
              <View style={[styles.typingDot, { backgroundColor: palette.mutedForeground }]} />
              <View style={[styles.typingDot, { backgroundColor: palette.mutedForeground }]} />
              <View style={[styles.typingDot, { backgroundColor: palette.mutedForeground }]} />
            </View>
          </View>
        ) : null}

        <View
          style={[
            styles.composerWrap,
            {
              paddingBottom:
                Platform.OS === "android" && keyboardVisible
                  ? 8
                  : Math.max(insets.bottom, 8),
            },
          ]}
        >
          <View style={[styles.composerInner, { maxWidth: maxContentWidth }]}>
            <PermissionPrompt palette={palette} />
            <View style={styles.controlsRow}>
              <GlassSurface
                style={styles.controlPill}
                fallbackStyle={[
                  styles.glassBorder,
                  { borderColor: palette.border },
                ]}
              >
                <Host
                  matchContents
                  colorScheme={nativeScheme}
                  seedColor={palette.brand}
                >
                  <Picker
                    selectedValue={permissionMode}
                    onValueChange={(value) => {
                      hapticSelection();
                      setPermissionMode(String(value) as PermissionMode);
                    }}
                    appearance="menu"
                    accessibilityLabel="Permission mode"
                  >
                    {PERMISSION_MODES.map((mode) => (
                      <Picker.Item
                        key={mode.id}
                        label={mode.label}
                        value={mode.id}
                      />
                    ))}
                  </Picker>
                </Host>
              </GlassSurface>
              <GlassSurface
                style={styles.controlPill}
                fallbackStyle={[
                  styles.glassBorder,
                  { borderColor: palette.border },
                ]}
              >
                <Host
                  matchContents
                  colorScheme={nativeScheme}
                  seedColor={palette.brand}
                >
                  <Picker
                    selectedValue={thinkingMode}
                    onValueChange={(value) => {
                      hapticSelection();
                      setThinkingMode(String(value) as ThinkingMode);
                    }}
                    appearance="menu"
                    accessibilityLabel="Thinking mode"
                  >
                    {THINKING_MODES.map((mode) => (
                      <Picker.Item
                        key={mode.id}
                        label={`Thinking: ${mode.label}`}
                        value={mode.id}
                      />
                    ))}
                  </Picker>
                </Host>
              </GlassSurface>
            </View>
            <GlassSurface
              style={styles.composer}
              fallbackStyle={[styles.glassBorder, { borderColor: palette.border }]}
            >
              <ComposerPrimitive.Root style={styles.composerRoot}>
                <ComposerPrimitive.Input
                  onSubmitEditing={() => submitComposer(composerText)}
                  submitMode="none"
                  placeholder="Message"
                  placeholderTextColor={palette.mutedForeground}
                  multiline
                  accessibilityLabel="Message"
                  style={[
                    styles.composerInput,
                    {
                      color: palette.foreground,
                      fontSize: textMetrics.fontSize,
                      lineHeight: textMetrics.lineHeight,
                    },
                  ]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    recording
                      ? "Stop recording"
                      : transcribing
                        ? "Transcribing"
                        : "Dictate message"
                  }
                  disabled={transcribing}
                  hitSlop={6}
                  onPress={() => void toggleDictation()}
                  style={({ pressed }) => [
                    styles.micButton,
                    {
                      backgroundColor: recording
                        ? palette.destructive
                        : palette.secondary,
                      opacity: pressed || transcribing ? 0.6 : 1,
                    },
                  ]}
                >
                  {transcribing ? (
                    <ActivityIndicator
                      size="small"
                      color={palette.brand}
                    />
                  ) : (
                    <Mic
                      size={16}
                      color={
                        recording ? "#ffffff" : palette.mutedForeground
                      }
                      strokeWidth={2.2}
                    />
                  )}
                </Pressable>
                {isRunning ? (
                  <ComposerPrimitive.Cancel
                    accessibilityLabel="Stop generating"
                    style={({ pressed }) => [
                      styles.sendButton,
                      {
                        backgroundColor: palette.brand,
                        opacity: pressed ? 0.6 : 1,
                      },
                    ]}
                  >
                    <Square
                      size={13}
                      color={palette.brandForeground}
                      fill={palette.brandForeground}
                      strokeWidth={2.4}
                    />
                  </ComposerPrimitive.Cancel>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Send message"
                    disabled={!composerText.trim() || !gatewayUrl}
                    onPress={() => submitComposer(composerText)}
                    style={({ pressed }) => [
                      styles.sendButton,
                      {
                        backgroundColor: composerText.trim()
                          ? palette.brand
                          : palette.secondary,
                        opacity: pressed ? 0.6 : 1,
                      },
                    ]}
                  >
                    <ArrowUp
                      size={16}
                      color={
                        composerText.trim()
                          ? palette.brandForeground
                          : palette.mutedForeground
                      }
                      strokeWidth={2.6}
                    />
                  </Pressable>
                )}
              </ComposerPrimitive.Root>
            </GlassSurface>
          </View>
        </View>

        <ActionSheet
          visible={messageMenu !== null}
          title={
            speakingId && messageMenu && speakingId === messageMenu.id
              ? "Speaking"
              : undefined
          }
          actions={messageActions}
          onClose={() => setMessageMenu(null)}
        />
      </KeyboardAvoidingView>
      {voiceModeOpen ? (
        <VoiceMode onClose={() => setVoiceModeOpen(false)} />
      ) : null}
    </>
  );
}

export default function ChatScreen() {
  const { palette } = usePhoneTheme();
  const { activeAgent } = usePhone();
  const params = useLocalSearchParams<{ threadId?: string }>();
  const threadId =
    typeof params.threadId === "string" && params.threadId.trim()
      ? params.threadId.trim()
      : undefined;
  return (
    <>
      <Stack.Screen
        options={{
          title: activeAgent.name,
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.chatBackground },
        }}
      />
      <PhoneRuntimeProvider threadId={threadId}>
        <ChatThread />
      </PhoneRuntimeProvider>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.4,
    marginTop: 8,
  },
  emptyRole: {
    fontSize: 15,
    textAlign: "center",
  },
  messageRow: {
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: 2,
  },
  userMessageRow: {
    alignItems: "flex-end",
  },
  assistantMessageRow: {
    alignItems: "flex-start",
  },
  userColumn: {
    maxWidth: "72%",
    alignItems: "flex-end",
  },
  assistantColumn: {
    width: "78%",
    alignItems: "flex-start",
    gap: 5,
  },
  timestamp: {
    fontSize: 11,
    fontWeight: "500",
    marginBottom: 2,
    paddingHorizontal: 4,
  },
  userMessage: {
    borderRadius: 19,
    paddingHorizontal: 13,
    paddingVertical: 7,
    maxWidth: "100%",
  },
  userGrouped: {
    borderBottomRightRadius: 7,
  },
  assistantMessage: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    paddingVertical: 8,
    maxWidth: "100%",
  },
  assistantGrouped: {
    borderBottomLeftRadius: 7,
  },
  userMessageText: {
    letterSpacing: -0.1,
  },
  assistantMessageText: {
    letterSpacing: -0.1,
  },
  retryButton: {
    alignSelf: "flex-start",
    marginTop: 6,
    paddingVertical: 3,
  },
  retryText: {
    fontSize: 15,
    fontWeight: "600",
  },
  branchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingHorizontal: 2,
  },
  branchButton: {
    padding: 4,
  },
  branchText: {
    fontSize: 12,
    fontWeight: "500",
  },
  generatedImage: {
    alignSelf: "flex-start",
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  toolCard: {
    alignSelf: "stretch",
    width: "100%",
    paddingVertical: 2,
  },
  toolTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },
  toolTriggerLabel: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  toolCancelledText: {
    textDecorationLine: "line-through",
  },
  toolName: {
    fontSize: 13,
    fontWeight: "600",
  },
  toolDuration: {
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  toolDetails: {
    marginLeft: 21,
    paddingRight: 4,
    paddingBottom: 4,
    gap: 8,
  },
  toolSection: {
    gap: 3,
  },
  toolSectionLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  toolErrorText: {
    fontSize: 12,
    lineHeight: 17,
  },
  toolCodeBox: {
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
    fontSize: 12,
    lineHeight: 17,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  typingRow: {
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: 2,
    marginTop: 10,
    alignItems: "flex-start",
  },
  typingBubble: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: "row",
    gap: 4,
  },
  typingDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    opacity: 0.6,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
  },
  composerWrap: {
    paddingTop: 8,
    paddingHorizontal: 10,
  },
  composerInner: {
    width: "100%",
    alignSelf: "center",
    gap: 8,
  },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 2,
  },
  controlPill: {
    borderRadius: 14,
    overflow: "hidden",
  },
  glassBorder: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  permissionCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  permissionHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  permissionIconBox: {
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
  permissionSubtitle: {
    fontSize: 12,
    lineHeight: 17,
  },
  permissionExplanation: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 5,
  },
  permissionExplanationText: {
    fontSize: 13,
    lineHeight: 18,
  },
  permissionExplanationMuted: {
    fontSize: 13,
    lineHeight: 18,
  },
  permissionCommand: {
    fontFamily: Platform.select({
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
    fontSize: 12,
    lineHeight: 17,
    marginTop: 3,
  },
  permissionCwd: {
    fontSize: 12,
  },
  permissionNote: {
    fontSize: 12,
    lineHeight: 16,
  },
  permissionActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 2,
  },
  permissionButton: {
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  permissionDenyText: {
    fontSize: 15,
    fontWeight: "600",
  },
  permissionAllowText: {
    fontSize: 15,
    fontWeight: "600",
  },
  editComposerWrap: {
    width: "100%",
    alignSelf: "center",
    marginTop: 8,
    paddingHorizontal: 2,
  },
  editComposer: {
    alignSelf: "flex-end",
    width: "100%",
    maxWidth: 560,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 8,
  },
  editComposerInput: {
    minHeight: 52,
    paddingHorizontal: 0,
    paddingVertical: 0,
    textAlignVertical: "top",
  },
  editComposerActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
  },
  editComposerButton: {
    borderRadius: 9,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  editComposerCancelText: {
    fontSize: 13,
    fontWeight: "500",
  },
  editComposerUpdateText: {
    fontSize: 13,
    fontWeight: "600",
  },
  composer: {
    borderRadius: 21,
    paddingLeft: 15,
    paddingRight: 7,
    paddingVertical: 6,
  },
  composerRoot: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
  },
  composerInput: {
    flex: 1,
    maxHeight: 120,
    paddingTop: 8,
    paddingBottom: 8,
    paddingHorizontal: 0,
    letterSpacing: -0.1,
  },
  micButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 3,
  },
  sendButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 3,
  },
});
