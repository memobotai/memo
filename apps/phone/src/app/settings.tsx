import { Host, Picker } from "@expo/ui";
import { Stack, router } from "expo-router";
import {
  Activity,
  AppWindow,
  Bot,
  Check,
  Coffee,
  Laptop,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Server,
  Snowflake,
  Sun,
  Sunrise,
  Trash2,
} from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { clearAllChatHistory } from "@/src/chat-history";
import { gatewayJson } from "@/src/gateway-api";
import type { SystemHealth } from "@/src/gateway-types";
import { hapticSelection, hapticSuccess } from "@/src/haptics";
import {
  usePhonePreferences,
  type ChatTextSize,
} from "@/src/providers/phone-preferences";
import {
  usePhone,
  type PhoneComputer,
} from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

const THEME_OPTIONS = [
  {
    id: "system",
    label: "System",
    description: "Match your phone’s appearance",
    icon: Laptop,
  },
  {
    id: "light",
    label: "Light",
    description: "Use the light theme",
    icon: Sun,
  },
  {
    id: "dark",
    label: "Dark",
    description: "Use the dark theme",
    icon: Moon,
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    description: "Mocha in dark mode · Latte in light mode",
    icon: Palette,
  },
  {
    id: "tokyonight",
    label: "TokyoNight",
    description: "Night in dark mode · Day in light mode",
    icon: Moon,
  },
  {
    id: "nord",
    label: "Nord",
    description: "Nord Dark in dark mode · Nord Light in light mode",
    icon: Snowflake,
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    description: "Gruvbox Dark in dark mode · Gruvbox Light in light mode",
    icon: Coffee,
  },
  {
    id: "solarized",
    label: "Solarized",
    description: "Solarized Dark in dark mode · Solarized Light in light mode",
    icon: Sunrise,
  },
] as const;

function statusLabel(status: string) {
  if (status === "online") return "Connected";
  if (status === "checking") return "Connecting…";
  return "Offline";
}

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { palette, nativeScheme, preference, setPreference } =
    usePhoneTheme();
  const {
    chatTextSize,
    setChatTextSize,
    hapticsEnabled,
    setHapticsEnabledPreference,
    showTimestamps,
    setShowTimestamps,
  } = usePhonePreferences();
  const {
    gatewayUrl,
    computers,
    activeComputer,
    computerStatuses,
    agents,
    models,
    activeAgent,
    activeModel,
    selectAgent,
    selectModel,
    selectComputer,
    removeComputer,
    refresh,
  } = usePhone();
  const [busy, setBusy] = useState<string | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [healthError, setHealthError] = useState("");
  const [healthLoading, setHealthLoading] = useState(true);

  const loadHealth = useCallback(async () => {
    try {
      const payload = await gatewayJson<SystemHealth>(
        gatewayUrl,
        "/health/readiness",
      );
      setHealth(payload);
      setHealthError("");
    } catch (reason) {
      setHealth(null);
      setHealthError(
        reason instanceof Error
          ? reason.message
          : "Could not load system health.",
      );
    } finally {
      setHealthLoading(false);
    }
  }, [gatewayUrl]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHealth();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadHealth]);

  const refreshConnection = async () => {
    if (busy) return;
    setBusy("refresh");
    setHealthLoading(true);
    try {
      await Promise.all([refresh(), loadHealth()]);
    } finally {
      setBusy(null);
    }
  };

  const removePairing = async (computerId: string) => {
    if (busy) return;
    setBusy(`remove:${computerId}`);
    try {
      await removeComputer(computerId);
    } catch (reason) {
      Alert.alert(
        "Could not remove computer",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmRemove = (computer: PhoneComputer) => {
    if (busy) return;
    Alert.alert(
      `Remove ${computer.name}?`,
      "You will need to scan a new QR code to connect to this computer again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => void removePairing(computer.id),
        },
      ],
    );
  };

  const chooseComputer = (computer: PhoneComputer) => {
    if (busy || computer.id === activeComputer?.id) return;
    hapticSelection();
    void selectComputer(computer.id);
  };

  const clearHistory = async () => {
    if (busy) return;
    setBusy("clear-history");
    try {
      await clearAllChatHistory(gatewayUrl);
      hapticSuccess();
      Alert.alert(
        "Chat history cleared",
        "Saved chats were removed from the selected computer and this phone.",
      );
    } catch (reason) {
      Alert.alert(
        "Could not clear chat history",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmClearHistory = () => {
    if (busy) return;
    Alert.alert(
      "Clear all chat history?",
      "This deletes saved chats on the selected computer for all agents, and old phone copies.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear",
          style: "destructive",
          onPress: () => void clearHistory(),
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: "",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={[styles.root, { backgroundColor: palette.background }]}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <Text style={[styles.largeTitle, { color: palette.foreground }]}>
          Settings
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          COMPUTERS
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
          {computers.map((computer, index) => {
            const status = computerStatuses[computer.id] ?? "checking";
            const selected = computer.id === activeComputer?.id;
            const statusColor =
              status === "online"
                ? palette.success
                : palette.mutedForeground;
            return (
              <View key={computer.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${computer.name}`}
                  disabled={busy !== null}
                  onPress={() => chooseComputer(computer)}
                  style={({ pressed }) => [
                    styles.computerRow,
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
                    <Laptop size={19} color={palette.brand} strokeWidth={2} />
                  </View>
                  <View style={styles.computerText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.rowLabel, { color: palette.foreground }]}
                    >
                      {computer.name}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.rowSubtitle,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      <Text style={{ color: statusColor }}>
                        {statusLabel(status)}
                      </Text>
                      {` · ${computer.gatewayUrl}`}
                    </Text>
                  </View>
                  {selected ? (
                    <Check
                      size={18}
                      color={palette.brand}
                      strokeWidth={2.4}
                    />
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${computer.name}`}
                    disabled={busy !== null}
                    hitSlop={10}
                    onPress={() => confirmRemove(computer)}
                    style={styles.trashButton}
                  >
                    <Trash2
                      size={18}
                      color={palette.destructive}
                      strokeWidth={2}
                    />
                  </Pressable>
                </Pressable>
                {index < computers.length - 1 ||
                computers.length > 0 ? (
                  <View
                    style={[
                      styles.separator,
                      styles.iconSeparator,
                      { backgroundColor: palette.border },
                    ]}
                  />
                ) : null}
              </View>
            );
          })}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add Computer"
            disabled={busy !== null}
            onPress={() => router.push("/add-computer")}
            style={({ pressed }) => [
              styles.actionRow,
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
              <Plus size={20} color={palette.brand} strokeWidth={2.2} />
            </View>
            <Text style={[styles.actionLabel, { color: palette.brand }]}>
              Add Computer
            </Text>
          </Pressable>
          <View
            style={[
              styles.separator,
              styles.iconSeparator,
              { backgroundColor: palette.border },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh Connection"
            disabled={busy !== null}
            onPress={() => void refreshConnection()}
            style={({ pressed }) => [
              styles.actionRow,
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
              <RefreshCw
                size={18}
                color={palette.brand}
                strokeWidth={2.1}
              />
            </View>
            <Text style={[styles.actionLabel, { color: palette.brand }]}>
              {busy === "refresh"
                ? "Refreshing…"
                : "Refresh Connection"}
            </Text>
          </Pressable>
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Memo can stay connected to more than one computer. Tap a computer to
          switch. Chats use the selected computer.
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          SYSTEM HEALTH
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
          <View style={styles.settingRow}>
            <View
              style={[
                styles.iconCircle,
                { backgroundColor: palette.brandSoft },
              ]}
            >
              <Activity size={18} color={palette.brand} strokeWidth={2} />
            </View>
            <View style={styles.computerText}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Gateway
              </Text>
              <Text
                style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
              >
                {healthLoading
                  ? "Checking…"
                  : health
                    ? `${health.gateway?.status ?? health.status}${
                        health.gateway?.api_version
                          ? ` · API v${health.gateway.api_version}`
                          : ""
                      }`
                    : healthError || "Unavailable"}
              </Text>
            </View>
          </View>
          <View
            style={[styles.separator, { backgroundColor: palette.border }]}
          />
          <View style={styles.settingRow}>
            <View
              style={[
                styles.iconCircle,
                { backgroundColor: palette.brandSoft },
              ]}
            >
              <Bot size={18} color={palette.brand} strokeWidth={2} />
            </View>
            <View style={styles.computerText}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Model provider
              </Text>
              <Text
                style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
              >
                {healthLoading
                  ? "Checking…"
                  : health?.provider
                    ? `${health.provider.id ?? "Provider"} · ${
                        health.provider.status ?? "unknown"
                      }${health.provider.message ? ` — ${health.provider.message}` : ""}`
                    : healthError || "Unavailable"}
              </Text>
            </View>
          </View>
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Readiness comes from the gateway on the selected computer. API keys
          are managed on the desktop only.
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          AGENTS & CONNECTIONS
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI Agents"
            onPress={() => {
              hapticSelection();
              router.push("/runtimes");
            }}
            style={({ pressed }) => [
              styles.actionRow,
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
              <Bot size={18} color={palette.brand} strokeWidth={2} />
            </View>
            <View style={styles.computerText}>
              <Text style={[styles.actionLabel, { color: palette.foreground }]}>
                AI Agents
              </Text>
              <Text
                style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
              >
                Installed coding runtimes and model support
              </Text>
            </View>
          </Pressable>
          <View
            style={[
              styles.separator,
              styles.iconSeparator,
              { backgroundColor: palette.border },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="MCP Servers"
            onPress={() => {
              hapticSelection();
              router.push("/mcp-servers");
            }}
            style={({ pressed }) => [
              styles.actionRow,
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
              <Server size={18} color={palette.brand} strokeWidth={2} />
            </View>
            <View style={styles.computerText}>
              <Text style={[styles.actionLabel, { color: palette.foreground }]}>
                MCP Servers
              </Text>
              <Text
                style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
              >
                Custom local and remote tool servers
              </Text>
            </View>
          </Pressable>
          <View
            style={[
              styles.separator,
              styles.iconSeparator,
              { backgroundColor: palette.border },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="App Connections"
            onPress={() => {
              hapticSelection();
              router.push("/connections");
            }}
            style={({ pressed }) => [
              styles.actionRow,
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
              <AppWindow size={18} color={palette.brand} strokeWidth={2} />
            </View>
            <View style={styles.computerText}>
              <Text style={[styles.actionLabel, { color: palette.foreground }]}>
                App Connections
              </Text>
              <Text
                style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
              >
                Connect accounts for agent app tools
              </Text>
            </View>
          </Pressable>
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Long press an agent in the Agents list to edit, duplicate, pin,
          delete, or make it Chief of Staff.
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          CHAT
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
          <View style={styles.settingRow}>
            <Text style={[styles.rowLabel, { color: palette.foreground }]}>
              Agent
            </Text>
            <View style={styles.spacer} />
            <Host
              matchContents
              colorScheme={nativeScheme}
              seedColor={palette.brand}
            >
              <Picker
                selectedValue={activeAgent.id}
                onValueChange={(value) => selectAgent(String(value))}
                appearance="menu"
                accessibilityLabel="Agent"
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
          <View
            style={[
              styles.separator,
              { backgroundColor: palette.border },
            ]}
          />
          <View style={styles.settingRow}>
            <Text style={[styles.rowLabel, { color: palette.foreground }]}>
              Model
            </Text>
            <View style={styles.spacer} />
            <Host
              matchContents
              colorScheme={nativeScheme}
              seedColor={palette.brand}
            >
              <Picker
                selectedValue={activeModel}
                onValueChange={(value) => selectModel(String(value))}
                appearance="menu"
                accessibilityLabel="Model"
              >
                {models.map((model) => (
                  <Picker.Item key={model} label={model} value={model} />
                ))}
              </Picker>
            </Host>
          </View>
          <View
            style={[
              styles.separator,
              { backgroundColor: palette.border },
            ]}
          />
          <View style={styles.settingRow}>
            <Text style={[styles.rowLabel, { color: palette.foreground }]}>
              Text Size
            </Text>
            <View style={styles.spacer} />
            <Host
              matchContents
              colorScheme={nativeScheme}
              seedColor={palette.brand}
            >
              <Picker
                selectedValue={chatTextSize}
                onValueChange={(value) => {
                  hapticSelection();
                  setChatTextSize(String(value) as ChatTextSize);
                }}
                appearance="menu"
                accessibilityLabel="Text Size"
              >
                <Picker.Item label="Small" value="small" />
                <Picker.Item label="Medium" value="medium" />
                <Picker.Item label="Large" value="large" />
              </Picker>
            </Host>
          </View>
          <View
            style={[
              styles.separator,
              { backgroundColor: palette.border },
            ]}
          />
          <View style={styles.settingRow}>
            <Text style={[styles.rowLabel, { color: palette.foreground }]}>
              Show Timestamps
            </Text>
            <View style={styles.spacer} />
            <Switch
              value={showTimestamps}
              onValueChange={(value) => {
                hapticSelection();
                setShowTimestamps(value);
              }}
              trackColor={{ false: palette.secondary, true: palette.brand }}
              thumbColor={palette.brandForeground}
              ios_backgroundColor={palette.secondary}
              accessibilityLabel="Show Timestamps"
            />
          </View>
          <View
            style={[
              styles.separator,
              { backgroundColor: palette.border },
            ]}
          />
          <View style={styles.settingRow}>
            <Text style={[styles.rowLabel, { color: palette.foreground }]}>
              Haptic Feedback
            </Text>
            <View style={styles.spacer} />
            <Switch
              value={hapticsEnabled}
              onValueChange={(value) => {
                setHapticsEnabledPreference(value);
                if (value) hapticSelection();
              }}
              trackColor={{ false: palette.secondary, true: palette.brand }}
              thumbColor={palette.brandForeground}
              ios_backgroundColor={palette.secondary}
              accessibilityLabel="Haptic Feedback"
            />
          </View>
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Choose the agent, model, and chat display options.
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          CHAT HISTORY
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear Computer Chat History"
            disabled={busy !== null}
            onPress={confirmClearHistory}
            style={({ pressed }) => [
              styles.actionRow,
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
                { backgroundColor: palette.secondary },
              ]}
            >
              <Trash2 size={18} color={palette.destructive} strokeWidth={2} />
            </View>
            <Text style={[styles.actionLabel, { color: palette.destructive }]}>
              {busy === "clear-history"
                ? "Clearing…"
                : "Clear Computer Chat History"}
            </Text>
          </Pressable>
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Saved chats stay on the selected computer and are shared with the
          desktop app. Clearing removes them for all agents on that computer.
        </Text>

        <Text
          style={[styles.sectionHeader, { color: palette.mutedForeground }]}
        >
          APPEARANCE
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
          {THEME_OPTIONS.map((choice, index) => {
            const Icon = choice.icon;
            const selected = preference === choice.id;
            return (
              <View key={choice.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={choice.label}
                  onPress={() => {
                    if (!selected) {
                      hapticSelection();
                      setPreference(choice.id);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.computerRow,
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
                    <Icon size={18} color={palette.brand} strokeWidth={2} />
                  </View>
                  <View style={styles.computerText}>
                    <Text
                      style={[styles.rowLabel, { color: palette.foreground }]}
                    >
                      {choice.label}
                    </Text>
                    <Text
                      style={[
                        styles.rowSubtitle,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      {choice.description}
                    </Text>
                  </View>
                  {selected ? (
                    <Check
                      size={18}
                      color={palette.brand}
                      strokeWidth={2.4}
                    />
                  ) : null}
                </Pressable>
                {index < THEME_OPTIONS.length - 1 ? (
                  <View
                    style={[
                      styles.separator,
                      styles.iconSeparator,
                      { backgroundColor: palette.border },
                    ]}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
        <Text
          style={[styles.footerText, { color: palette.mutedForeground }]}
        >
          Choose a color theme. Your choice is saved on this phone.
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  largeTitle: {
    fontSize: 34,
    fontWeight: "700",
    letterSpacing: 0.2,
    paddingTop: 2,
    paddingBottom: 18,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.6,
    paddingHorizontal: 4,
    paddingBottom: 7,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
  },
  computerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 58,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  computerText: {
    flex: 1,
    minWidth: 0,
  },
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
  trashButton: {
    width: 26,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  actionLabel: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 50,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  spacer: {
    flex: 1,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  iconSeparator: {
    marginLeft: 62,
  },
  footerText: {
    marginTop: 8,
    marginBottom: 22,
    paddingHorizontal: 4,
    fontSize: 13,
    lineHeight: 18,
  },
});
