import {
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useAui,
  type ThreadMessage,
} from "@assistant-ui/react-native";
import { ArrowUp, Square } from "lucide-react-native";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PhoneRuntimeProvider } from "@/src/hooks/use-app-runtime";
import { PhoneHeader } from "@/src/components/phone-header";
import { usePhone } from "@/src/providers/phone-provider";
import { AgentPickerScreen } from "@/src/components/agent-picker-screen";
import { colors, displayFont } from "@/src/theme";

const STARTERS = [
  {
    title: "Research a topic",
    prompt:
      "Research this topic and give me a concise, well-sourced briefing: ",
  },
  {
    title: "Improve writing",
    prompt: "Help me improve this writing while preserving my voice:\n\n",
  },
  {
    title: "Plan a project",
    prompt: "Create a practical step-by-step plan for: ",
  },
  {
    title: "Brainstorm",
    prompt: "Brainstorm strong ideas for: ",
  },
] as const;

function messageText(message: ThreadMessage) {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

type Palette = (typeof colors)["light"] | (typeof colors)["dark"];

function ThreadWelcome({ palette }: Readonly<{ palette: Palette }>) {
  const aui = useAui();

  return (
    <View style={styles.welcome}>
      <View style={styles.welcomeBadgeRow}>
        <View style={[styles.welcomeBadge, { backgroundColor: palette.brand }]}>
          <Text style={styles.welcomeBadgeText}>:P</Text>
        </View>
        <Text
          style={[
            styles.welcomeEyebrow,
            { color: palette.mutedForeground },
          ]}
        >
          MEMO
        </Text>
      </View>
      <Text
        style={[
          styles.welcomeTitle,
          { color: palette.foreground, fontFamily: displayFont },
        ]}
      >
        What are we working on?
      </Text>
      <Text
        style={[styles.welcomeSubtitle, { color: palette.mutedForeground }]}
      >
        Ask a question, bring a file, or start with a prompt.
      </Text>
      <View style={styles.starters}>
        {STARTERS.map((starter) => (
          <Pressable
            key={starter.title}
            accessibilityRole="button"
            onPress={() => aui.composer().setText(starter.prompt)}
            style={({ pressed }) => [
              styles.starter,
              {
                backgroundColor: pressed ? palette.accent : palette.card,
                borderColor: palette.border,
              },
            ]}
          >
            <Text
              style={[styles.starterText, { color: palette.mutedForeground }]}
            >
              {starter.title}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ChatThread({ onBack }: Readonly<{ onBack?: () => void }> = {}) {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { activeAgent } = usePhone();

  return (
    <ThreadPrimitive.Root
      style={[styles.thread, { backgroundColor: palette.background }]}
    >
      <PhoneHeader onBack={onBack} />

      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        keyboardVerticalOffset={insets.top}
      >
        <ThreadPrimitive.MessagesFlatList
          style={styles.messages}
          contentContainerStyle={styles.messageList}
          autoScroll
          ListEmptyComponent={<ThreadWelcome palette={palette} />}
        >
          {({ message }) =>
            message.role === "user" ? (
              <View style={styles.userMessageRow}>
                <View
                  style={[
                    styles.bubble,
                    styles.userBubble,
                    { backgroundColor: palette.bubbleUser },
                  ]}
                >
                  <Text style={[styles.messageText, { color: palette.bubbleUserText }]}>
                    {messageText(message)}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={styles.assistantMessageRow}>
                <View
                  style={[
                    styles.messageAvatar,
                    {
                      backgroundColor:
                        activeAgent.color ?? palette.bubbleUser,
                    },
                  ]}
                >
                  <Text style={styles.messageAvatarText}>
                    {activeAgent.name.slice(0, 1)}
                  </Text>
                </View>
                <View style={styles.assistantColumn}>
                  <Text
                    style={[
                      styles.senderName,
                      { color: palette.bubbleUser },
                    ]}
                  >
                    {activeAgent.name}
                  </Text>
                  <View
                    style={[
                      styles.bubble,
                      styles.assistantBubble,
                      { backgroundColor: palette.bubbleAssistant },
                    ]}
                  >
                    <Text
                      style={[
                        styles.messageText,
                        { color: palette.bubbleAssistantText },
                      ]}
                    >
                      {messageText(message)}
                    </Text>
                  </View>
                </View>
              </View>
            )
          }
        </ThreadPrimitive.MessagesFlatList>

        <ComposerPrimitive.Root
          style={[
            styles.composerWrap,
            {
              paddingBottom: insets.bottom || 12,
              backgroundColor: palette.background,
            },
          ]}
        >
          <View
            style={[
              styles.composer,
              {
                borderColor: palette.border,
                backgroundColor: palette.card,
              },
            ]}
          >
            <ComposerPrimitive.Input
              placeholder="Ask Memo anything…"
              placeholderTextColor={palette.mutedForeground}
              multiline
              style={[styles.input, { color: palette.foreground }]}
            />
            <AuiIf condition={(s) => !s.thread.isRunning}>
              <ComposerPrimitive.Send
                accessibilityLabel="Send message"
                style={[styles.sendButton, { backgroundColor: palette.bubbleUser }]}
              >
                <ArrowUp size={17} color={palette.bubbleUserText} />
              </ComposerPrimitive.Send>
            </AuiIf>
            <AuiIf condition={(s) => s.thread.isRunning}>
              <ComposerPrimitive.Cancel
                accessibilityLabel="Stop generating"
                style={[
                  styles.sendButton,
                  { backgroundColor: palette.bubbleAssistant },
                ]}
              >
                <Square
                  size={13}
                  color={palette.bubbleAssistantText}
                  fill={palette.bubbleAssistantText}
                />
              </ComposerPrimitive.Cancel>
            </AuiIf>
          </View>
        </ComposerPrimitive.Root>
      </KeyboardAvoidingView>
    </ThreadPrimitive.Root>
  );
}

export default function PhoneApp() {
  const { width } = useWindowDimensions();
  if (width < 600) return <AgentPickerScreen />;

  return (
    <PhoneRuntimeProvider>
      <ChatThread />
    </PhoneRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  thread: {
    flex: 1,
  },
  keyboard: {
    flex: 1,
  },
  messages: {
    flex: 1,
  },
  messageList: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
    gap: 14,
    flexGrow: 1,
  },
  welcome: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingBottom: 48,
  },
  welcomeBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  welcomeBadge: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 6,
  },
  welcomeBadgeText: {
    color: "#f8fafc",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  welcomeEyebrow: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 3.5,
    textTransform: "uppercase",
  },
  welcomeTitle: {
    marginTop: 12,
    fontSize: 30,
    fontWeight: "500",
    letterSpacing: -0.5,
    textAlign: "center",
  },
  welcomeSubtitle: {
    marginTop: 8,
    fontSize: 14,
    textAlign: "center",
  },
  starters: {
    marginTop: 20,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 8,
  },
  starter: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  starterText: {
    fontSize: 12,
  },
  userMessageRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  assistantMessageRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
  },
  messageAvatar: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 15,
  },
  messageAvatarText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  assistantColumn: {
    flexShrink: 1,
    maxWidth: "82%",
  },
  senderName: {
    marginBottom: 3,
    marginLeft: 4,
    fontSize: 12,
    fontWeight: "600",
  },
  bubble: {
    maxWidth: "100%",
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  userBubble: {
    maxWidth: "78%",
    borderBottomRightRadius: 5,
  },
  assistantBubble: {
    borderBottomLeftRadius: 5,
    alignSelf: "flex-start",
  },
  messageText: {
    fontSize: 16,
    lineHeight: 21,
  },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  composer: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderRadius: 23,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 5,
  },
  input: {
    flex: 1,
    minHeight: 34,
    maxHeight: 120,
    paddingHorizontal: 4,
    paddingTop: 7,
    fontSize: 16,
  },
  sendButton: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 17,
  },
});
