import { Stack, router, useFocusEffect } from "expo-router";
import { Plus, Server, Trash2 } from "lucide-react-native";
import { useCallback, useState } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { gatewayJson } from "@/src/gateway-api";
import {
  statusLabelMcp,
  type McpServer,
} from "@/src/gateway-types";
import { hapticSelection } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

function serverTarget(server: McpServer) {
  if (server.transport === "stdio") {
    return [server.command, ...server.args].filter(Boolean).join(" ");
  }
  return server.url;
}

export default function McpServersScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = usePhoneTheme();
  const { gatewayUrl } = usePhone();
  const [servers, setServers] = useState<readonly McpServer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const payload = await gatewayJson<{ data?: McpServer[] }>(
        gatewayUrl,
        "/v1/mcp-servers",
      );
      setServers(Array.isArray(payload.data) ? payload.data : []);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load MCP servers.",
      );
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl]);

  useFocusEffect(
    useCallback(() => {
      void load();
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

  const toggleServer = async (server: McpServer, enabled: boolean) => {
    if (busyId) return;
    hapticSelection();
    setBusyId(server.id);
    setServers((current) =>
      current.map((item) =>
        item.id === server.id ? { ...item, enabled } : item,
      ),
    );
    try {
      await gatewayJson(gatewayUrl, `/v1/mcp-servers/${encodeURIComponent(server.id)}`, {
        method: "PATCH",
        body: { enabled },
      });
      await load();
    } catch (reason) {
      setServers((current) =>
        current.map((item) => (item.id === server.id ? server : item)),
      );
      Alert.alert(
        "Could not update server",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (server: McpServer) => {
    if (busyId) return;
    Alert.alert(
      `Delete ${server.name}?`,
      "Agents can no longer use this MCP server after it is deleted.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setBusyId(server.id);
            void gatewayJson(
              gatewayUrl,
              `/v1/mcp-servers/${encodeURIComponent(server.id)}`,
              { method: "DELETE" },
            )
              .then(async () => {
                await load();
              })
              .catch((reason: unknown) => {
                Alert.alert(
                  "Could not delete server",
                  reason instanceof Error ? reason.message : "Try again.",
                );
              })
              .finally(() => setBusyId(null));
          },
        },
      ],
    );
  };

  const openNew = () => {
    router.push("/mcp-server");
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: "MCP Servers",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add MCP Server"
              hitSlop={10}
              onPress={openNew}
            >
              <Plus size={23} color={palette.brand} strokeWidth={2.2} />
            </Pressable>
          ),
          unstable_headerRightItems: () => [
            {
              type: "button",
              label: "Add MCP Server",
              accessibilityLabel: "Add MCP Server",
              icon: { type: "sfSymbol", name: "plus" },
              tintColor: palette.brand,
              onPress: openNew,
            },
          ],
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
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={palette.mutedForeground}
            colors={[palette.brand]}
          />
        }
      >
        {error ? (
          <Text style={[styles.error, { color: palette.destructive }]}>
            {error}
          </Text>
        ) : null}
        {loading && servers.length === 0 ? (
          <Text style={[styles.empty, { color: palette.mutedForeground }]}>
            Loading MCP servers…
          </Text>
        ) : servers.length === 0 ? (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            <Text style={[styles.empty, { color: palette.mutedForeground }]}>
              No custom MCP servers configured yet. Add a local command or a
              remote HTTP/SSE server.
            </Text>
          </View>
        ) : (
          <View
            style={[
              styles.card,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            {servers.map((server, index) => (
              <View key={server.id}>
                <View style={styles.row}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${server.name}`}
                    onPress={() =>
                      router.push(
                        `/mcp-server?id=${encodeURIComponent(server.id)}`,
                      )
                    }
                    style={({ pressed }) => [
                      styles.rowMain,
                      { opacity: pressed ? 0.55 : 1 },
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
                    <View style={styles.rowText}>
                      <View style={styles.nameRow}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.rowLabel,
                            { color: palette.foreground },
                          ]}
                        >
                          {server.name}
                        </Text>
                        <View
                          style={[
                            styles.badge,
                            { backgroundColor: palette.secondary },
                          ]}
                        >
                          <Text
                            style={[
                              styles.badgeText,
                              { color: palette.mutedForeground },
                            ]}
                          >
                            {statusLabelMcp(server.transport)}
                          </Text>
                        </View>
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowSubtitle,
                          { color: palette.mutedForeground },
                        ]}
                      >
                        {serverTarget(server) || "No target set"}
                      </Text>
                    </View>
                  </Pressable>
                  <Switch
                    value={server.enabled}
                    disabled={busyId !== null}
                    onValueChange={(value) => void toggleServer(server, value)}
                    trackColor={{ false: palette.secondary, true: palette.brand }}
                    thumbColor={palette.brandForeground}
                    ios_backgroundColor={palette.secondary}
                    accessibilityLabel={`${server.enabled ? "Disable" : "Enable"} ${server.name}`}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${server.name}`}
                    disabled={busyId !== null}
                    hitSlop={8}
                    onPress={() => confirmDelete(server)}
                    style={styles.trashButton}
                  >
                    <Trash2
                      size={18}
                      color={palette.destructive}
                      strokeWidth={2}
                    />
                  </Pressable>
                </View>
                {index < servers.length - 1 ? (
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
        )}
        <Text style={[styles.footer, { color: palette.mutedForeground }]}>
          Choose which servers each agent may use in the agent editor. Only
          enabled servers are shared with agents.
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  rowText: { flex: 1, minWidth: 0 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rowLabel: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  rowSubtitle: {
    marginTop: 2,
    fontSize: 13,
    lineHeight: 18,
  },
  badge: {
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "600",
  },
  trashButton: {
    width: 28,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 60,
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
  footer: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 10,
    paddingHorizontal: 4,
  },
});
