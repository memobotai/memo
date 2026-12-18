import { router } from "expo-router";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePhone, type PhoneAgent } from "@/src/providers/phone-provider";
import { colors } from "@/src/theme";

type Palette = (typeof colors)["light"] | (typeof colors)["dark"];

function AgentRow({
  agent,
  palette,
  onPress,
}: Readonly<{
  agent: PhoneAgent;
  palette: Palette;
  onPress: () => void;
}>) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${agent.name}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed ? palette.muted : "transparent" },
      ]}
    >
      <View
        style={[
          styles.avatar,
          { backgroundColor: agent.color ?? palette.bubbleUser },
        ]}
      >
        <Text style={styles.avatarText}>{agent.name.slice(0, 1)}</Text>
      </View>
      <View style={styles.rowCopy}>
        <Text numberOfLines={1} style={[styles.name, { color: palette.foreground }]}>
          {agent.name}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.preview, { color: palette.mutedForeground }]}
        >
          {agent.description || agent.role}
        </Text>
      </View>
      <View
        style={[
          styles.statusDot,
          {
            backgroundColor:
              agent.id === "memo" ? palette.bubbleUser : palette.mutedForeground,
          },
        ]}
      />
    </Pressable>
  );
}

export function AgentPickerScreen() {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { agents, selectAgent, gatewayStatus } = usePhone();

  const chooseAgent = (agent: PhoneAgent) => {
    selectAgent(agent.id);
    router.push("/chat");
  };

  return (
    <View
      style={[
        styles.screen,
        {
          paddingTop: insets.top + 8,
          backgroundColor: palette.background,
        },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.foreground }]}>Memo</Text>
        <View style={styles.headerStatus}>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  gatewayStatus === "online" ? "#55a67a" : "#c89552",
              },
            ]}
          />
          <Text
            style={[styles.statusText, { color: palette.mutedForeground }]}
          >
            {gatewayStatus === "online"
              ? "Gateway connected"
              : gatewayStatus === "checking"
                ? "Connecting…"
                : "Gateway offline"}
          </Text>
        </View>
      </View>

      <Text style={[styles.sectionLabel, { color: palette.mutedForeground }]}>
        MESSAGES
      </Text>
      <FlatList
        data={agents}
        keyExtractor={(agent) => agent.id}
        contentContainerStyle={[
          styles.list,
          { paddingBottom: insets.bottom + 18 },
        ]}
        renderItem={({ item }) => (
          <AgentRow
            agent={item}
            palette={palette}
            onPress={() => chooseAgent(item)}
          />
        )}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: palette.mutedForeground }]}>
            No agents are available.
          </Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  headerStatus: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  statusText: {
    fontSize: 12,
    fontWeight: "500",
  },
  sectionLabel: {
    paddingHorizontal: 18,
    paddingBottom: 6,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  list: {
    paddingHorizontal: 8,
  },
  row: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  avatar: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 23,
  },
  avatarText: {
    color: "#ffffff",
    fontSize: 19,
    fontWeight: "700",
  },
  rowCopy: {
    flex: 1,
  },
  name: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  preview: {
    marginTop: 2,
    fontSize: 13,
  },
  empty: {
    paddingVertical: 20,
    textAlign: "center",
    fontSize: 13,
  },
});
