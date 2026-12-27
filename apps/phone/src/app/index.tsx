import { Stack, router } from "expo-router";
import { Crown, Pin, Plus, Search, Settings, X } from "lucide-react-native";
import { useMemo, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AgentAvatar } from "@/src/components/agent-avatar";
import { ActionSheet, type ActionSheetItem } from "@/src/components/action-sheet";
import { hapticSelection } from "@/src/haptics";
import { usePhonePreferences } from "@/src/providers/phone-preferences";
import { usePhone, type PhoneAgent } from "@/src/providers/phone-provider";
import { usePhoneTheme } from "@/src/theme-provider";

export default function AgentsScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = usePhoneTheme();
  const {
    agents,
    activeAgent,
    selectAgent,
    refresh,
    updateAgent,
    deleteAgent,
    duplicateAgent,
  } = usePhone();
  const { pinnedAgentIds, togglePinnedAgent } = usePhonePreferences();
  const [search, setSearch] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [agentMenu, setAgentMenu] = useState<PhoneAgent | null>(null);
  const query = search.trim().toLowerCase();
  const visibleAgents = useMemo(
    () =>
      query
        ? agents.filter((agent) =>
            `${agent.name} ${agent.role} ${agent.description} ${agent.command ?? ""}`
              .toLowerCase()
              .includes(query),
          )
        : agents,
    [agents, query],
  );
  const orderedAgents = useMemo(() => {
    const pinned = new Set(pinnedAgentIds);
    return [...visibleAgents].sort(
      (a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)),
    );
  }, [visibleAgents, pinnedAgentIds]);

  const openSettings = () => {
    router.push("/settings");
  };

  const openNewAgent = () => {
    router.push("/agent");
  };

  const openEditAgent = (agent: PhoneAgent) => {
    router.push(`/agent?id=${encodeURIComponent(agent.id)}`);
  };

  const runAgentAction = (action: () => Promise<unknown>) => {
    void action().catch((reason: unknown) => {
      Alert.alert(
        "Agent action failed",
        reason instanceof Error ? reason.message : "Try again.",
      );
    });
  };

  const openAgentMenu = (agent: PhoneAgent) => {
    hapticSelection();
    setAgentMenu(agent);
  };

  const chooseAgent = (agent: PhoneAgent) => {
    if (agent.id !== activeAgent.id) hapticSelection();
    selectAgent(agent.id);
    router.push("/chat");
  };

  const togglePin = (agent: PhoneAgent) => {
    hapticSelection();
    togglePinnedAgent(agent.id);
  };

  const confirmDeleteAgent = (agent: PhoneAgent) => {
    Alert.alert(
      `Delete ${agent.name}?`,
      "This removes the agent profile from the gateway. It cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => runAgentAction(() => deleteAgent(agent.id)),
        },
      ],
    );
  };

  const agentMenuActions: readonly ActionSheetItem[] = agentMenu
    ? [
        {
          label: "Edit Agent",
          onPress: () => openEditAgent(agentMenu),
        },
        {
          label: "Duplicate",
          onPress: () => {
            hapticSelection();
            runAgentAction(() => duplicateAgent(agentMenu.id));
          },
        },
        {
          label: pinnedAgentIds.includes(agentMenu.id)
            ? "Unpin"
            : "Pin",
          onPress: () => togglePin(agentMenu),
        },
        ...(agentMenu.id !== "memo"
          ? [
              {
                label: agentMenu.isChiefOfStaff
                  ? "Remove Chief of Staff"
                  : "Make Chief of Staff",
                onPress: () => {
                  hapticSelection();
                  runAgentAction(() =>
                    updateAgent(agentMenu.id, {
                      isChiefOfStaff: !agentMenu.isChiefOfStaff,
                    }),
                  );
                },
              },
              {
                label: "Delete Agent",
                destructive: true,
                onPress: () => confirmDeleteAgent(agentMenu),
              },
            ]
          : []),
      ]
    : [];

  const onRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: "",
          headerRight: () => (
            <View style={styles.headerActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New Agent"
                hitSlop={10}
                onPress={openNewAgent}
              >
                <Plus size={23} color={palette.brand} strokeWidth={2.2} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Settings"
                hitSlop={10}
                onPress={openSettings}
              >
                <Settings size={22} color={palette.brand} strokeWidth={2.2} />
              </Pressable>
            </View>
          ),
          unstable_headerRightItems: () => [
            {
              type: "button",
              label: "New Agent",
              accessibilityLabel: "New Agent",
              icon: { type: "sfSymbol", name: "plus" },
              tintColor: palette.brand,
              onPress: openNewAgent,
            },
            {
              type: "button",
              label: "Settings",
              accessibilityLabel: "Settings",
              icon: { type: "sfSymbol", name: "gearshape" },
              tintColor: palette.brand,
              onPress: openSettings,
            },
          ],
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={[styles.list, { backgroundColor: palette.background }]}
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            tintColor={palette.mutedForeground}
            colors={[palette.brand]}
          />
        }
      >
        <Text style={[styles.largeTitle, { color: palette.foreground }]}>
          Agents
        </Text>
        <View
          style={[
            styles.searchBar,
            { backgroundColor: palette.groupedBackground },
          ]}
        >
          <Search size={16} color={palette.mutedForeground} strokeWidth={2.4} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search agents"
            placeholderTextColor={palette.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="never"
            accessibilityLabel="Search agents"
            style={[styles.searchInput, { color: palette.foreground }]}
          />
          {search ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={() => setSearch("")}
            >
              <X size={16} color={palette.mutedForeground} strokeWidth={2.2} />
            </Pressable>
          ) : null}
        </View>
        {agents.length === 0 ? (
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: palette.mutedForeground }]}>
              No agents are available.
            </Text>
          </View>
        ) : visibleAgents.length === 0 ? (
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: palette.mutedForeground }]}>
              No matching agents.
            </Text>
          </View>
        ) : (
          orderedAgents.map((agent, index) => {
            const selected = agent.id === activeAgent.id;
            const pinned = pinnedAgentIds.includes(agent.id);
            const role = agent.role || agent.description;
            return (
              <View key={agent.id}>
                <View
                  style={[
                    styles.row,
                    {
                      backgroundColor: selected
                        ? palette.groupedBackground
                        : palette.background,
                    },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${agent.name}, ${role}`}
                    accessibilityHint="Long press for agent actions"
                    delayLongPress={350}
                    onPress={() => chooseAgent(agent)}
                    onLongPress={() => openAgentMenu(agent)}
                    style={({ pressed }) => [
                      styles.rowMain,
                      { opacity: pressed ? 0.55 : 1 },
                    ]}
                  >
                    <AgentAvatar agent={agent} size={52} palette={palette} />
                    <View style={styles.rowText}>
                      <View style={styles.nameRow}>
                        <Text
                          numberOfLines={1}
                          style={[styles.name, { color: palette.foreground }]}
                        >
                          {agent.name}
                        </Text>
                        {agent.isChiefOfStaff ? (
                          <Crown
                            size={14}
                            color={palette.brand}
                            strokeWidth={2.2}
                          />
                        ) : null}
                      </View>
                      <View style={styles.subtitleRow}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.subtitle,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          {role}
                        </Text>
                        {agent.command ? (
                          <View
                            style={[
                              styles.commandPill,
                              { backgroundColor: palette.secondary },
                            ]}
                          >
                            <Text
                              style={[
                                styles.commandText,
                                { color: palette.mutedForeground },
                              ]}
                            >
                              /{agent.command}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      pinned ? `Unpin ${agent.name}` : `Pin ${agent.name}`
                    }
                    hitSlop={8}
                    onPress={() => togglePin(agent)}
                    style={({ pressed }) => [
                      styles.pinButton,
                      { opacity: pressed ? 0.5 : 1 },
                    ]}
                  >
                    <Pin
                      size={18}
                      color={
                        pinned ? palette.brand : palette.mutedForeground
                      }
                      fill={pinned ? palette.brand : "transparent"}
                      strokeWidth={2.1}
                    />
                  </Pressable>
                </View>
                {index < orderedAgents.length - 1 ? (
                  <View
                    style={[
                      styles.separator,
                      { backgroundColor: palette.separator },
                    ]}
                  />
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>
      <ActionSheet
        visible={agentMenu !== null}
        title={agentMenu?.name}
        message={agentMenu?.role}
        actions={agentMenuActions}
        onClose={() => setAgentMenu(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: "700",
    letterSpacing: 0.2,
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 12,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    borderRadius: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 9,
  },
  searchInput: {
    flex: 1,
    fontSize: 17,
    paddingVertical: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pinButton: {
    width: 34,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  name: {
    fontSize: 17,
    fontWeight: "600",
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  subtitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: -0.1,
    flexShrink: 1,
  },
  commandPill: {
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  commandText: {
    fontSize: 10,
    fontWeight: "600",
    letterSpacing: 0.1,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: Platform.OS === "ios" ? 80 : 16,
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 48,
  },
  emptyText: {
    fontSize: 15,
    textAlign: "center",
  },
});
