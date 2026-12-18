import { useCallback, useState } from "react";
import {
  Animated,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Search,
} from "lucide-react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePhone, type PhoneAgent } from "@/src/providers/phone-provider";
import { colors, displayFont } from "@/src/theme";

export function PhoneHeader({
  onBack,
}: Readonly<{ onBack?: () => void }>) {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const scheme = useColorScheme();
  const palette = colors[scheme === "dark" ? "dark" : "light"];
  const { agents, activeAgent, activeModel, gatewayStatus, selectAgent } =
    usePhone();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [agentSearch, setAgentSearch] = useState("");
  const [slideX] = useState(() => new Animated.Value(-screenWidth));
  const sidebarWidth = Math.min(320, screenWidth - 48);
  const query = agentSearch.trim().toLowerCase();
  const visibleAgents = query
    ? agents.filter((agent) =>
        `${agent.name} ${agent.role}`.toLowerCase().includes(query),
      )
    : agents;

  const openSidebar = useCallback(() => {
    slideX.setValue(-sidebarWidth);
    setSidebarOpen(true);
    requestAnimationFrame(() => {
      Animated.spring(slideX, {
        toValue: 0,
        damping: 24,
        stiffness: 220,
        mass: 0.8,
        useNativeDriver: true,
      }).start();
    });
  }, [sidebarWidth, slideX]);

  const closeSidebar = useCallback(() => {
    Animated.timing(slideX, {
      toValue: -sidebarWidth,
      duration: 180,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setSidebarOpen(false);
    });
  }, [sidebarWidth, slideX]);

  return (
    <>
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 10,
            backgroundColor: palette.sidebar,
            borderBottomColor: palette.border,
          },
        ]}
      >
        <View style={styles.titleGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open agents sidebar"
            accessibilityHint="Show the agent list"
            onPress={openSidebar}
            hitSlop={6}
            style={[styles.iconButton, { backgroundColor: palette.muted }]}
          >
            <PanelLeftOpen size={17} color={palette.foreground} />
          </Pressable>
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to agents"
              onPress={onBack}
              hitSlop={8}
              style={[styles.iconButton, { backgroundColor: palette.muted }]}
            >
              <ArrowLeft size={17} color={palette.foreground} />
            </Pressable>
          ) : null}
          <View style={[styles.avatar, { backgroundColor: activeAgent.color ?? palette.bubbleUser }]}>
            <Text style={styles.avatarText}>{activeAgent.name.slice(0, 1)}</Text>
          </View>
          <View>
            <Text style={[styles.contactName, { color: palette.foreground }]}>
              {activeAgent.name}
            </Text>
            <Text style={[styles.contactRole, { color: palette.mutedForeground }]}>
              {activeAgent.role}
            </Text>
          </View>
        </View>
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open agents sidebar. Current agent: ${activeAgent.name}`}
            accessibilityHint="Choose an agent"
            onPress={openSidebar}
            style={[styles.control, { borderColor: palette.border, backgroundColor: palette.card }]}
          >
            <ChevronDown size={14} color={palette.mutedForeground} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Choose model. ${activeModel}`}
            onPress={() => router.push("/models")}
            style={[styles.control, styles.modelControl, { borderColor: palette.border, backgroundColor: palette.card }]}
          >
            <Radio
              size={13}
              color={gatewayStatus === "online" ? "#55a67a" : palette.mutedForeground}
            />
            <Text numberOfLines={1} style={[styles.modelText, { color: palette.foreground }]}>
              {activeModel}
            </Text>
          </Pressable>
        </View>
      </View>

      <Modal
        visible={sidebarOpen}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={closeSidebar}
      >
        <View style={styles.drawerRoot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Collapse agents sidebar"
            style={[StyleSheet.absoluteFill, styles.scrim]}
            onPress={closeSidebar}
          />
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.drawer,
              {
                width: sidebarWidth,
                paddingTop: insets.top + 12,
                paddingBottom: insets.bottom + 12,
                backgroundColor: palette.sidebar,
                borderRightColor: palette.border,
                transform: [{ translateX: slideX }],
              },
            ]}
          >
            <View style={styles.drawerHeading}>
              <Text
                style={[
                  styles.drawerTitle,
                  { color: palette.foreground, fontFamily: displayFont },
                ]}
              >
                Agents
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Collapse agents sidebar"
                onPress={closeSidebar}
                hitSlop={8}
                style={[styles.closeButton, { backgroundColor: palette.muted }]}
              >
                <PanelLeftClose size={18} color={palette.foreground} />
              </Pressable>
            </View>
            <View
              style={[
                styles.searchBox,
                {
                  borderColor: palette.border,
                  backgroundColor: palette.background,
                },
              ]}
            >
              <Search size={14} color={palette.mutedForeground} />
              <TextInput
                value={agentSearch}
                onChangeText={setAgentSearch}
                placeholder="Find an agent"
                placeholderTextColor={palette.mutedForeground}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.searchInput, { color: palette.foreground }]}
              />
            </View>
            <Text style={[styles.drawerLabel, { color: palette.mutedForeground }]}>
              {visibleAgents.length} available
            </Text>
            <FlatList
              data={visibleAgents}
              keyExtractor={(agent) => agent.id}
              contentContainerStyle={styles.agentList}
              renderItem={({ item }) => (
                <AgentSidebarRow
                  agent={item}
                  selected={item.id === activeAgent.id}
                  palette={palette}
                  onPress={() => {
                    selectAgent(item.id);
                    closeSidebar();
                  }}
                />
              )}
              ListEmptyComponent={
                <Text style={[styles.emptyAgents, { color: palette.mutedForeground }]}>
                  No matching agents
                </Text>
              }
            />
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}

function AgentSidebarRow({
  agent,
  selected,
  palette,
  onPress,
}: Readonly<{
  agent: PhoneAgent;
  selected: boolean;
  palette: (typeof colors)["light"] | (typeof colors)["dark"];
  onPress: () => void;
}>) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.agentRow,
        {
          backgroundColor: selected ? palette.muted : "transparent",
        },
      ]}
    >
      <View style={[styles.avatar, styles.drawerAgentMark, { backgroundColor: agent.color ?? palette.bubbleUser }]}>
        <Text style={styles.agentMarkText}>{agent.name.slice(0, 1)}</Text>
      </View>
      <View style={styles.agentCopy}>
        <Text numberOfLines={1} style={[styles.agentName, { color: palette.foreground }]}>
          {agent.name}
        </Text>
        <Text numberOfLines={1} style={[styles.agentDescription, { color: palette.mutedForeground }]}>
          {agent.description || agent.role}
        </Text>
      </View>
      {selected ? <Check size={17} color={palette.bubbleUser} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
  },
  titleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    flexShrink: 1,
  },
  iconButton: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 17,
  },
  avatar: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 19,
  },
  avatarText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  contactName: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  contactRole: {
    marginTop: 1,
    fontSize: 12,
  },
  controls: {
    flex: 1,
    alignItems: "flex-end",
    gap: 5,
  },
  control: {
    maxWidth: 210,
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 7,
  },
  modelControl: {
    maxWidth: 170,
  },
  modelText: {
    flexShrink: 1,
    fontSize: 10,
  },
  drawerRoot: {
    flex: 1,
    flexDirection: "row",
  },
  scrim: {
    backgroundColor: "rgba(12, 10, 9, 0.38)",
  },
  drawer: {
    height: "100%",
    borderRightWidth: 1,
    paddingHorizontal: 14,
  },
  drawerHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 14,
  },
  drawerTitle: {
    fontSize: 24,
    fontWeight: "500",
    letterSpacing: -0.3,
  },
  searchBox: {
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    marginBottom: 12,
  },
  searchInput: {
    flex: 1,
    padding: 0,
    fontSize: 13,
  },
  closeButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  drawerLabel: {
    paddingHorizontal: 3,
    paddingBottom: 9,
    fontSize: 11,
    fontWeight: "700",
  },
  agentList: {
    gap: 8,
    paddingBottom: 12,
  },
  agentRow: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  drawerAgentMark: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },
  agentMarkText: {
    color: "#ffffff",
    fontSize: 17,
    fontWeight: "700",
  },
  agentCopy: {
    flex: 1,
  },
  agentName: {
    fontSize: 14,
    fontWeight: "700",
  },
  agentDescription: {
    marginTop: 3,
    fontSize: 11,
  },
  emptyAgents: {
    padding: 14,
    fontSize: 13,
  },
});
