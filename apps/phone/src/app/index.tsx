import {
  ComposerPrimitive,
  ThreadPrimitive,
  type ThreadMessage,
} from "@assistant-ui/react-native";
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PhoneRuntimeProvider } from "@/src/hooks/use-app-runtime";
import { PhoneHeader } from "@/src/components/phone-header";
import { colors } from "@/src/theme";
import { AgentPickerScreen } from "@/src/components/agent-picker-screen";

function messageText(message: ThreadMessage) {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

export function ChatThread({ onBack }: Readonly<{ onBack?: () => void }> = {}) {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];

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
        >
          {({ message }) => (
            <View
              style={[
                styles.messageRow,
                message.role === "user"
                  ? styles.userMessageRow
                  : styles.assistantMessageRow,
              ]}
            >
              <View
                style={[
                  styles.bubble,
                  message.role === "user"
                    ? [styles.userBubble, { backgroundColor: palette.primary }]
                    : [
                        styles.assistantBubble,
                        {
                          backgroundColor: palette.card,
                          borderColor: palette.border,
                        },
                      ],
                ]}
              >
                <Text
                  style={[
                    styles.messageText,
                    {
                      color:
                        message.role === "user"
                          ? palette.primaryForeground
                          : palette.foreground,
                    },
                  ]}
                >
                  {messageText(message)}
                </Text>
              </View>
            </View>
          )}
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
              placeholder="Message Memo"
              placeholderTextColor={palette.mutedForeground}
              multiline
              style={[styles.input, { color: palette.foreground }]}
            />
            <ComposerPrimitive.Send
              style={[
                styles.sendButton,
                { backgroundColor: palette.primary },
              ]}
            >
              <Text style={styles.sendIcon}>↑</Text>
            </ComposerPrimitive.Send>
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
    backgroundColor: "#f7f7f5",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  eyebrow: {
    color: "#85877f",
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.8,
  },
  title: {
    color: "#20211e",
    fontSize: 24,
    fontWeight: "700",
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: "#55a67a",
  },
  statusText: {
    color: "#85877f",
    fontSize: 12,
  },
  keyboard: {
    flex: 1,
  },
  messages: {
    flex: 1,
  },
  messageList: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  messageRow: {
    flexDirection: "row",
  },
  userMessageRow: {
    justifyContent: "flex-end",
  },
  assistantMessageRow: {
    justifyContent: "flex-start",
  },
  bubble: {
    maxWidth: "82%",
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  userBubble: {
    backgroundColor: "#20211e",
    borderBottomRightRadius: 5,
  },
  assistantBubble: {
    backgroundColor: "#ffffff",
    borderBottomLeftRadius: 5,
    borderWidth: 1,
    borderColor: "#e6e7e1",
  },
  messageText: {
    color: "#343631",
    fontSize: 16,
    lineHeight: 22,
  },
  userMessageText: {
    color: "#ffffff",
  },
  composerWrap: {
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  composer: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#dfe1da",
    backgroundColor: "#ffffff",
    padding: 6,
  },
  input: {
    flex: 1,
    minHeight: 38,
    maxHeight: 120,
    paddingHorizontal: 10,
    paddingTop: 8,
    color: "#20211e",
    fontSize: 16,
  },
  sendButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    backgroundColor: "#20211e",
  },
  sendButtonPressed: {
    opacity: 0.7,
  },
  sendIcon: {
    color: "#ffffff",
    fontSize: 22,
    lineHeight: 24,
  },
});
