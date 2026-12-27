import { Stack, useFocusEffect } from "expo-router";
import { Link2, RefreshCw } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COMPOSIO_TOOLKITS } from "@/src/agent-config";
import { gatewayJson } from "@/src/gateway-api";
import type {
  ComposioConnection,
  ComposioToolkit,
} from "@/src/gateway-types";
import { hapticSelection, hapticSuccess } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

function toolkitLabel(id: string, catalog: readonly ComposioToolkit[]) {
  return (
    catalog.find((item) => item.id === id)?.label ??
    COMPOSIO_TOOLKITS.find((item) => item.id === id)?.label ??
    id
  );
}

function isActiveStatus(status: string) {
  const value = status.toLowerCase();
  return value === "active" || value === "connected" || value === "success";
}

export default function ConnectionsScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = usePhoneTheme();
  const { gatewayUrl } = usePhone();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [connections, setConnections] = useState<readonly ComposioConnection[]>([]);
  const [catalog, setCatalog] = useState<readonly ComposioToolkit[]>(
    COMPOSIO_TOOLKITS.map((item) => ({ id: item.id, label: item.label })),
  );
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingToolkit, setPendingToolkit] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadConnections = useCallback(async () => {
    try {
      const status = await gatewayJson<{ configured?: boolean }>(
        gatewayUrl,
        "/v1/composio/status",
      );
      const isConfigured = status.configured === true;
      setConfigured(isConfigured);
      if (isConfigured) {
        const payload = await gatewayJson<{ data?: ComposioConnection[] }>(
          gatewayUrl,
          "/v1/composio/connections",
        );
        const next = Array.isArray(payload.data) ? payload.data : [];
        setConnections(next);
        setPendingToolkit((current) =>
          current &&
          next.some(
            (item) =>
              item.toolkit === current && isActiveStatus(item.status),
          )
            ? null
            : current,
        );
      } else {
        setConnections([]);
      }
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not load app connections.",
      );
    } finally {
      setLoading(false);
    }
  }, [gatewayUrl]);

  useFocusEffect(
    useCallback(() => {
      void loadConnections();
    }, [loadConnections]),
  );

  useEffect(() => {
    if (!configured) return;
    let active = true;
    const timer = setTimeout(() => {
      void gatewayJson<{ data?: ComposioToolkit[] }>(
        gatewayUrl,
        `/v1/composio/toolkits?search=${encodeURIComponent(search.trim())}`,
      )
        .then((payload) => {
          if (active && Array.isArray(payload.data)) {
            setCatalog(payload.data);
          }
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [configured, gatewayUrl, search]);

  useEffect(() => {
    if (!pendingToolkit) return;
    const timer = setInterval(() => {
      void loadConnections();
    }, 5000);
    const stop = setTimeout(() => setPendingToolkit(null), 180_000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [loadConnections, pendingToolkit]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadConnections();
    } finally {
      setRefreshing(false);
    }
  };

  const connect = async (toolkit: string) => {
    if (busy || !configured) return;
    setBusy(toolkit);
    setError("");
    try {
      const result = await gatewayJson<{
        redirect_url?: string;
        connection_id?: string;
      }>(gatewayUrl, `/v1/composio/authorize/${encodeURIComponent(toolkit)}`, {
        method: "POST",
      });
      if (!result.redirect_url) {
        throw new Error("The gateway did not return a sign-in link.");
      }
      setPendingToolkit(toolkit);
      await Linking.openURL(result.redirect_url);
      hapticSuccess();
      await loadConnections();
    } catch (reason) {
      Alert.alert(
        "Could not connect app",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setBusy(null);
    }
  };

  const confirmDisconnect = (connection: ComposioConnection) => {
    if (busy) return;
    Alert.alert(
      `Disconnect ${toolkitLabel(connection.toolkit, catalog)}?`,
      "Agents will lose access to this connected account.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            setBusy(connection.id);
            void gatewayJson(
              gatewayUrl,
              `/v1/composio/connections/${encodeURIComponent(connection.id)}`,
              { method: "DELETE" },
            )
              .then(() => loadConnections())
              .catch((reason: unknown) => {
                Alert.alert(
                  "Could not disconnect app",
                  reason instanceof Error ? reason.message : "Try again.",
                );
              })
              .finally(() => setBusy(null));
          },
        },
      ],
    );
  };

  const connectedIds = new Set(
    connections
      .filter((connection) => isActiveStatus(connection.status))
      .map((connection) => connection.toolkit),
  );
  const query = search.trim().toLowerCase();
  const visibleCatalog = configured
    ? catalog
    : COMPOSIO_TOOLKITS.map((item) => ({ id: item.id, label: item.label })).filter(
        (item) =>
          query
            ? `${item.id} ${item.label}`.toLowerCase().includes(query)
            : true,
      );

  return (
    <>
      <Stack.Screen
        options={{
          title: "App Connections",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh App Connections"
              hitSlop={10}
              onPress={() => {
                hapticSelection();
                void loadConnections();
              }}
            >
              <RefreshCw size={20} color={palette.brand} strokeWidth={2.1} />
            </Pressable>
          ),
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
        {pendingToolkit ? (
          <View
            style={[
              styles.notice,
              {
                backgroundColor: palette.brandSoft,
                borderColor: palette.brandBorder,
              },
            ]}
          >
            <Text style={[styles.noticeText, { color: palette.foreground }]}>
              Finish signing in to {toolkitLabel(pendingToolkit, catalog)} in
              your browser. Waiting for the connection…
            </Text>
          </View>
        ) : null}
        {configured === false ? (
          <View
            style={[
              styles.notice,
              {
                backgroundColor: palette.card,
                borderColor: palette.border,
              },
            ]}
          >
            <Text style={[styles.noticeText, { color: palette.mutedForeground }]}>
              App connections are not configured. Add a Composio API key on the
              desktop in Settings → API keys. The phone cannot edit desktop API
              keys.
            </Text>
          </View>
        ) : null}
        {error ? (
          <Text style={[styles.error, { color: palette.destructive }]}>
            {error}
          </Text>
        ) : null}

        <Text style={[styles.sectionHeader, { color: palette.mutedForeground }]}>
          CONNECTED APPS
        </Text>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          {loading && connections.length === 0 ? (
            <Text style={[styles.empty, { color: palette.mutedForeground }]}>
              Loading connections…
            </Text>
          ) : connections.length === 0 ? (
            <Text style={[styles.empty, { color: palette.mutedForeground }]}>
              No apps are connected yet.
            </Text>
          ) : (
            connections.map((connection, index) => (
              <View key={connection.id}>
                <View style={styles.row}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: palette.brandSoft },
                    ]}
                  >
                    <Link2 size={18} color={palette.brand} strokeWidth={2} />
                  </View>
                  <View style={styles.rowText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.rowLabel, { color: palette.foreground }]}
                    >
                      {toolkitLabel(connection.toolkit, catalog)}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.rowSubtitle,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      {connection.status}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Disconnect ${toolkitLabel(connection.toolkit, catalog)}`}
                    disabled={busy !== null}
                    onPress={() => confirmDisconnect(connection)}
                    style={({ pressed }) => [
                      styles.smallAction,
                      { opacity: pressed || busy !== null ? 0.5 : 1 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.smallActionText,
                        { color: palette.destructive },
                      ]}
                    >
                      Disconnect
                    </Text>
                  </Pressable>
                </View>
                {index < connections.length - 1 ? (
                  <View
                    style={[
                      styles.separator,
                      { backgroundColor: palette.border },
                    ]}
                  />
                ) : null}
              </View>
            ))
          )}
        </View>

        <Text style={[styles.sectionHeader, { color: palette.mutedForeground }]}>
          ALL APPS
        </Text>
        <View
          style={[
            styles.searchBar,
            { backgroundColor: palette.groupedBackground },
          ]}
        >
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search apps"
            placeholderTextColor={palette.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search apps"
            style={[styles.searchInput, { color: palette.foreground }]}
          />
        </View>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          {visibleCatalog.length === 0 ? (
            <Text style={[styles.empty, { color: palette.mutedForeground }]}>
              No apps match this search.
            </Text>
          ) : (
            visibleCatalog.map((toolkit, index) => {
              const connected = connectedIds.has(toolkit.id);
              const connecting = busy === toolkit.id;
              return (
                <View key={toolkit.id}>
                  <View style={styles.row}>
                    <View
                      style={[
                        styles.iconCircle,
                        { backgroundColor: palette.brandSoft },
                      ]}
                    >
                      <Link2 size={18} color={palette.brand} strokeWidth={2} />
                    </View>
                    <View style={styles.rowText}>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowLabel, { color: palette.foreground }]}
                      >
                        {toolkit.label}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowSubtitle,
                          { color: palette.mutedForeground },
                        ]}
                      >
                        {connected ? "Connected" : toolkit.id}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        connected
                          ? `${toolkit.label} connected`
                          : `Connect ${toolkit.label}`
                      }
                      disabled={connected || busy !== null || !configured}
                      onPress={() => void connect(toolkit.id)}
                      style={({ pressed }) => [
                        styles.connectButton,
                        {
                          backgroundColor: connected
                            ? palette.secondary
                            : palette.brandSoft,
                          opacity:
                            pressed || busy !== null || !configured ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.connectText,
                          {
                            color: connected
                              ? palette.mutedForeground
                              : palette.brand,
                          },
                        ]}
                      >
                        {connected ? "Connected" : connecting ? "Opening…" : "Connect"}
                      </Text>
                    </Pressable>
                  </View>
                  {index < visibleCatalog.length - 1 ? (
                    <View
                      style={[
                        styles.separator,
                        { backgroundColor: palette.border },
                      ]}
                    />
                  ) : null}
                </View>
              );
            })
          )}
        </View>
        <Text style={[styles.footer, { color: palette.mutedForeground }]}>
          Connected accounts belong to the Memo gateway on this computer. Use
          the agent editor to choose which apps each agent can use.
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  notice: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
  },
  noticeText: { fontSize: 14, lineHeight: 20 },
  error: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.6,
    paddingHorizontal: 4,
    paddingBottom: 7,
    paddingTop: 4,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
    marginBottom: 18,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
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
  smallAction: { paddingVertical: 6, paddingHorizontal: 4 },
  smallActionText: { fontSize: 14, fontWeight: "600" },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 62,
  },
  empty: {
    fontSize: 15,
    lineHeight: 21,
    textAlign: "center",
    paddingHorizontal: 18,
    paddingVertical: 24,
  },
  searchBar: {
    height: 36,
    borderRadius: 10,
    marginHorizontal: 0,
    marginBottom: 8,
    paddingHorizontal: 10,
    justifyContent: "center",
  },
  searchInput: {
    fontSize: 17,
    paddingVertical: 0,
  },
  connectButton: {
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  connectText: { fontSize: 14, fontWeight: "600" },
  footer: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 4,
  },
});
