import { Host, Picker } from "@expo/ui";
import { Stack, router, useFocusEffect } from "expo-router";
import {
  MoreHorizontal,
  MessageSquareText,
  Plus,
  Search,
} from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  archiveThread,
  createThreadId,
  deleteThread,
  loadAgentThreads,
  type ChatHistoryThread,
} from "@/src/chat-history";
import { ActionSheet, type ActionSheetItem } from "@/src/components/action-sheet";
import { hapticSelection } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

const DAY_IN_MS = 86_400_000;

function threadDateLabel(date: Date | null) {
  if (!date || Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" as const }),
  });
}

function dateGroupLabel(date: Date | null, startOfToday: number) {
  if (!date || date.getTime() >= startOfToday) return "Today";
  if (date.getTime() >= startOfToday - DAY_IN_MS) return "Yesterday";
  return "Earlier";
}

type ThreadGroup = Readonly<{
  label: string;
  threads: readonly ChatHistoryThread[];
}>;

function groupThreads(
  threads: readonly ChatHistoryThread[],
  queryText: string,
): readonly ThreadGroup[] {
  const query = queryText.trim().toLowerCase();
  const filtered = threads.filter((thread) => {
    if (!query) return true;
    return (
      thread.title.toLowerCase().includes(query) ||
      thread.preview.toLowerCase().includes(query)
    );
  });
  if (filtered.length === 0) return [];
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const sorted = [...filtered].sort(
    (a, b) =>
      (b.updatedAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
      (a.updatedAt?.getTime() ?? Number.MAX_SAFE_INTEGER),
  );
  const groups: { label: string; threads: ChatHistoryThread[] }[] = [];
  for (const thread of sorted) {
    const label = dateGroupLabel(thread.updatedAt, startOfToday);
    const lastGroup = groups[groups.length - 1];
    if (lastGroup?.label === label) {
      lastGroup.threads.push(thread);
    } else {
      groups.push({ label, threads: [thread] });
    }
  }
  return groups;
}

export default function ChatHistoryScreen() {
  const insets = useSafeAreaInsets();
  const { palette, nativeScheme } = usePhoneTheme();
  const { gatewayUrl, activeComputer, agents, activeAgent, selectAgent } =
    usePhone();
  const [threads, setThreads] = useState<readonly ChatHistoryThread[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [actionThread, setActionThread] = useState<ChatHistoryThread | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const groups = useMemo(
    () => groupThreads(threads, searchQuery),
    [searchQuery, threads],
  );
  const query = searchQuery.trim();

  const load = useCallback(async () => {
    try {
      const result = await loadAgentThreads(gatewayUrl, activeAgent.id);
      setThreads(result);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load chat history from this computer.",
      );
    } finally {
      setLoading(false);
    }
  }, [activeAgent.id, gatewayUrl]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), 4000);
      return () => clearInterval(timer);
    }, [load]),
  );

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  const chooseAgent = (agentId: string) => {
    if (agentId === activeAgent.id) return;
    hapticSelection();
    setLoading(true);
    setThreads([]);
    setSearchQuery("");
    selectAgent(agentId);
  };

  const startNewThread = () => {
    hapticSelection();
    router.push(`/chat?threadId=${encodeURIComponent(createThreadId())}`);
  };

  const openThread = (thread: ChatHistoryThread) => {
    hapticSelection();
    router.push(`/chat?threadId=${encodeURIComponent(thread.id)}`);
  };

  const openThreadMenu = (thread: ChatHistoryThread) => {
    hapticSelection();
    setActionThread(thread);
  };

  const runThreadAction = async (
    kind: "archive" | "delete",
    thread: ChatHistoryThread,
  ) => {
    try {
      if (kind === "archive") {
        await archiveThread(gatewayUrl, activeAgent.id, thread.id);
      } else {
        await deleteThread(gatewayUrl, activeAgent.id, thread.id);
      }
      setThreads((current) =>
        current.filter((item) => item.id !== thread.id),
      );
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : kind === "archive"
            ? "Could not archive the chat."
            : "Could not delete the chat.",
      );
    }
  };

  const threadActions: readonly ActionSheetItem[] = actionThread
    ? [
        {
          label: "Archive",
          onPress: () =>
            void runThreadAction("archive", actionThread),
        },
        {
          label: "Delete",
          destructive: true,
          onPress: () => void runThreadAction("delete", actionThread),
        },
      ]
    : [];

  return (
    <>
      <Stack.Screen
        options={{
          title: "Chat History",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={[styles.root, { backgroundColor: palette.background }]}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 8,
          paddingBottom: insets.bottom + 32,
        }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.mutedForeground}
            colors={[palette.brand]}
          />
        }
      >
        <View
          style={[
            styles.agentCard,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.agentLabel, { color: palette.mutedForeground }]}>
            AGENT
          </Text>
          <View style={styles.agentRow}>
            <Text style={[styles.agentName, { color: palette.foreground }]}>
              {activeAgent.name}
            </Text>
            <Host
              matchContents
              colorScheme={nativeScheme}
              seedColor={palette.brand}
            >
              <Picker
                selectedValue={activeAgent.id}
                onValueChange={(value) => chooseAgent(String(value))}
                appearance="menu"
                accessibilityLabel="History agent"
              >
                {agents.map((agent) => (
                  <Picker.Item
                    key={agent.id}
                    label={agent.name}
                    value={agent.id}
                  />
                ))}
              </Picker>
            </Host>
          </View>
        </View>
        <Text style={[styles.computerLine, { color: palette.mutedForeground }]}>
          History is saved on {activeComputer?.name ?? "this computer"} and
          shared with the desktop app.
        </Text>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New Thread"
          onPress={startNewThread}
          style={({ pressed }) => [
            styles.newThreadButton,
            {
              backgroundColor: palette.brand,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Plus size={16} color={palette.brandForeground} strokeWidth={2.4} />
          <Text
            style={[styles.newThreadLabel, { color: palette.brandForeground }]}
          >
            New Thread
          </Text>
        </Pressable>

        <View
          style={[
            styles.searchWrap,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          <Search
            size={16}
            color={palette.mutedForeground}
            strokeWidth={2.2}
          />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search threads"
            placeholderTextColor={palette.mutedForeground}
            accessibilityLabel="Search threads"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            returnKeyType="search"
            style={[styles.searchInput, { color: palette.foreground }]}
          />
        </View>

        {error ? (
          <Text style={[styles.error, { color: palette.destructive }]}>
            {error}
          </Text>
        ) : null}
        {loading ? (
          <Text style={[styles.empty, { color: palette.mutedForeground }]}>
            Loading chat history…
          </Text>
        ) : groups.length === 0 ? (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.empty, { color: palette.mutedForeground }]}>
              {query
                ? "No threads match your search."
                : `No saved chats for ${activeAgent.name} on this computer yet.`}
            </Text>
          </View>
        ) : (
          groups.map((group) => (
            <View key={group.label} style={styles.group}>
              <Text
                style={[
                  styles.groupLabel,
                  { color: palette.mutedForeground },
                ]}
              >
                {group.label}
              </Text>
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: palette.card,
                    borderColor: palette.border,
                  },
                ]}
              >
                {group.threads.map((thread, index) => (
                  <View key={thread.id}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={thread.title}
                      accessibilityHint="Opens chat. Long press for archive and delete."
                      delayLongPress={300}
                      onPress={() => openThread(thread)}
                      onLongPress={() => openThreadMenu(thread)}
                      style={({ pressed }) => [
                        styles.row,
                        {
                          backgroundColor: pressed
                            ? palette.groupedBackground
                            : "transparent",
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.iconCircle,
                          { backgroundColor: palette.brandSoft },
                        ]}
                      >
                        <MessageSquareText
                          size={18}
                          color={palette.brand}
                          strokeWidth={2}
                        />
                      </View>
                      <View style={styles.rowText}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.rowLabel,
                            { color: palette.foreground },
                          ]}
                        >
                          {thread.title}
                        </Text>
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.rowSubtitle,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          {thread.preview || `${thread.messageCount} messages`}
                        </Text>
                      </View>
                      {thread.updatedAt ? (
                        <Text
                          style={[
                            styles.date,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          {threadDateLabel(thread.updatedAt)}
                        </Text>
                      ) : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`More options for ${thread.title}`}
                        hitSlop={8}
                        onPress={() => openThreadMenu(thread)}
                        style={({ pressed }) => [
                          styles.moreButton,
                          {
                            opacity: pressed ? 0.5 : 1,
                          },
                        ]}
                      >
                        <MoreHorizontal
                          size={18}
                          color={palette.mutedForeground}
                          strokeWidth={2.2}
                        />
                      </Pressable>
                    </Pressable>
                    {index < group.threads.length - 1 ? (
                      <View
                        style={[
                          styles.separator,
                          { backgroundColor: palette.border },
                        ]}
                      />
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
          ))
        )}
      </ScrollView>
      <ActionSheet
        visible={actionThread !== null}
        title={actionThread?.title}
        message="Choose an action for this thread."
        actions={threadActions}
        onClose={() => setActionThread(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  agentCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
  },
  agentLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  agentRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  agentName: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  computerLine: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 4,
    marginBottom: 12,
  },
  newThreadButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "flex-start",
    gap: 7,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginBottom: 10,
  },
  newThreadLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 8,
  },
  group: {
    marginBottom: 12,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: "500",
    paddingHorizontal: 4,
    paddingTop: 4,
    paddingBottom: 6,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 11,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  rowSubtitle: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
  },
  date: {
    fontSize: 12,
    fontWeight: "500",
  },
  moreButton: {
    padding: 6,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  empty: {
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
    paddingHorizontal: 18,
    paddingVertical: 28,
  },
  error: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
});
