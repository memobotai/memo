import { useCallback, useState } from "react";
import {
  Animated,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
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
} from "lucide-react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePhone, type PhoneAgent } from "@/src/providers/phone-provider";
import { colors } from "@/src/theme";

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
  const [slideX] = useState(() => new Animated.Value(-screenWidth));
  const sidebarWidth = Math.min(320, screenWidth - 48);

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
            style={[styles.backButton, { backgroundColor: palette.muted }]}
          >
            <PanelLeftOpen size={18} color={palette.foreground} />
          </Pressable>
          {onBack ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to agents"
              onPress={onBack}
              hitSlop={8}
              style={[styles.backButton, { backgroundColor: palette.muted }]}
            >
              <ArrowLeft size={18} color={palette.foreground} />
            </Pressable>
          ) : null}
          <View>
            <Text style={[styles.eyebrow, { color: palette.mutedForeground }]}>MEMO</Text>
            <Text style={[styles.title, { color: palette.foreground }]}>Chat</Text>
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
            <View style={[styles.agentMark, { backgroundColor: palette.brand }]}>
              <Text style={styles.agentMarkText}>{activeAgent.name.slice(0, 1)}</Text>
            </View>
            <Text numberOfLines={1} style={[styles.controlText, { color: palette.foreground }]}>
              {activeAgent.name}
            </Text>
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
              <View>
                <Text style={[styles.eyebrow, { color: palette.mutedForeground }]}>
                  WORKSPACE
                </Text>
                <Text style={[styles.drawerTitle, { color: palette.foreground }]}>
                  Agents
                </Text>
              </View>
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
            <Text style={[styles.drawerLabel, { color: palette.mutedForeground }]}>
              {agents.length} available
            </Text>
            <FlatList
              data={agents}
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
                  No agents available.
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
          backgroundColor: selected ? palette.muted : palette.card,
          borderColor: selected ? palette.brand : palette.border,
        },
      ]}
    >
      <View style={[styles.agentMark, styles.drawerAgentMark, { backgroundColor: agent.color ?? palette.brand }]}>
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
      {selected ? <Check size={17} color={palette.brand} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-end",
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
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
  },
  eyebrow: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1.8,
  },
  title: {
    marginTop: 2,
    fontSize: 22,
    fontWeight: "700",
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
  agentMark: {
    width: 20,
    height: 20,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
  },
  agentMarkText: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "800",
  },
  controlText: {
    flexShrink: 1,
    maxWidth: 130,
    fontSize: 12,
    fontWeight: "700",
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
    paddingBottom: 20,
  },
  drawerTitle: {
    marginTop: 3,
    fontSize: 23,
    fontWeight: "700",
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
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  drawerAgentMark: {
    width: 38,
    height: 38,
    borderRadius: 12,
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
