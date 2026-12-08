import { router } from "expo-router";
import { Bot, Check } from "lucide-react-native";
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

export function AgentPickerScreen() {
  const insets = useSafeAreaInsets();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { agents, activeAgent, selectAgent, gatewayStatus } = usePhone();

  const chooseAgent = (agent: PhoneAgent) => {
    selectAgent(agent.id);
    router.push("/chat");
  };

  return (
    <View
      style={[
        styles.screen,
        { paddingTop: insets.top + 16, backgroundColor: palette.background },
      ]}
    >
      <View style={styles.heading}>
        <Text style={[styles.eyebrow, { color: palette.mutedForeground }]}>
          MEMO WORKSPACE
        </Text>
        <Text style={[styles.title, { color: palette.foreground }]}>
          Choose an agent
        </Text>
        <Text style={[styles.subtitle, { color: palette.mutedForeground }]}>
          Pick who you want to work with.
        </Text>
        <View style={styles.connection}>
          <View
            style={[
              styles.connectionDot,
              {
                backgroundColor:
                  gatewayStatus === "online" ? "#55a67a" : "#c89552",
              },
            ]}
          />
          <Text style={[styles.connectionText, { color: palette.mutedForeground }]}>
            {gatewayStatus === "online"
              ? "Gateway connected"
              : gatewayStatus === "checking"
                ? "Connecting to gateway"
                : "Gateway offline"}
          </Text>
        </View>
      </View>

      <FlatList
        data={agents}
        keyExtractor={(agent) => agent.id}
        contentContainerStyle={[
          styles.list,
          { paddingBottom: insets.bottom + 18 },
        ]}
        ListHeaderComponent={
          <View style={[styles.sectionHeading, { borderBottomColor: palette.border }]}>
            <Bot size={16} color={palette.mutedForeground} />
            <Text style={[styles.sectionLabel, { color: palette.mutedForeground }]}>
              YOUR AGENTS
            </Text>
            <Text style={[styles.agentCount, { color: palette.mutedForeground }]}>
              {agents.length}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const selected = item.id === activeAgent.id;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Chat with ${item.name}`}
              accessibilityState={{ selected }}
              onPress={() => chooseAgent(item)}
              style={[
                styles.agentRow,
                {
                  backgroundColor: palette.card,
                  borderColor: selected ? palette.brand : palette.border,
                },
              ]}
            >
              <View
                style={[
                  styles.avatar,
                  { backgroundColor: item.color ?? palette.brand },
                ]}
              >
                <Text style={styles.avatarText}>{item.name.slice(0, 1)}</Text>
              </View>
              <View style={styles.agentCopy}>
                <Text style={[styles.agentName, { color: palette.foreground }]}>
                  {item.name}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.agentDescription, { color: palette.mutedForeground }]}
                >
                  {item.description || item.role}
                </Text>
              </View>
              {selected ? <Check size={18} color={palette.brand} /> : null}
            </Pressable>
          );
        }}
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
  heading: { paddingHorizontal: 20, paddingBottom: 18 },
  eyebrow: { fontSize: 10, fontWeight: "800", letterSpacing: 1.8 },
  title: { marginTop: 5, fontSize: 29, fontWeight: "700" },
  subtitle: { marginTop: 5, fontSize: 14 },
  connection: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginTop: 14,
  },
  connectionDot: { width: 7, height: 7, borderRadius: 999 },
  connectionText: { fontSize: 11, fontWeight: "600" },
  list: { paddingHorizontal: 14, gap: 9 },
  sectionHeading: {
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderBottomWidth: 1,
    marginBottom: 3,
  },
  sectionLabel: { flex: 1, fontSize: 10, fontWeight: "800", letterSpacing: 1 },
  agentCount: { fontSize: 11, fontWeight: "700" },
  agentRow: {
    minHeight: 78,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  avatar: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
  },
  avatarText: { color: "#fff", fontSize: 18, fontWeight: "800" },
  agentCopy: { flex: 1 },
  agentName: { fontSize: 15, fontWeight: "700" },
  agentDescription: { marginTop: 4, fontSize: 12, lineHeight: 17 },
  empty: { paddingVertical: 20, textAlign: "center", fontSize: 13 },
});
