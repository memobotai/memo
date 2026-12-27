import { Stack, useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";
import {
  Check,
  ExternalLink,
  RefreshCw,
  Terminal,
} from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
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
import { gatewayJson } from "@/src/gateway-api";
import type { AgentBackend } from "@/src/gateway-types";
import { hapticSelection, hapticSuccess } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

function hasAuthProblem(backend: AgentBackend) {
  const status = backend.auth_status;
  return (
    backend.installed === true &&
    status !== "ready" &&
    status !== "unknown" &&
    status !== "not_required" &&
    status !== "not_applicable"
  );
}

function isReady(backend: AgentBackend) {
  const usable = backend.usable ?? backend.installed === true;
  return usable && !hasAuthProblem(backend);
}

export default function RuntimesScreen() {
  const insets = useSafeAreaInsets();
  const { palette } = usePhoneTheme();
  const { gatewayUrl } = usePhone();
  const [backends, setBackends] = useState<readonly AgentBackend[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(
    async (refresh = false) => {
      try {
        const payload = await gatewayJson<{ data?: AgentBackend[] }>(
          gatewayUrl,
          `/v1/cli-backends${refresh ? "?refresh=1" : ""}`,
        );
        setBackends(Array.isArray(payload.data) ? payload.data : []);
        setError("");
      } catch (reason) {
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not load AI agent runtimes.",
        );
      } finally {
        setLoading(false);
      }
    },
    [gatewayUrl],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await load(true);
    } finally {
      setRefreshing(false);
    }
  };

  const query = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      backends.filter((backend) =>
        query
          ? `${backend.label ?? backend.id} ${backend.id} ${backend.provider ?? ""} ${backend.executable ?? ""}`
              .toLowerCase()
              .includes(query)
          : true,
      ),
    [backends, query],
  );

  const readyCount = backends.filter(isReady).length;
  const setupCount = backends.length - readyCount;

  const copyCommand = async (backend: AgentBackend) => {
    if (!backend.install_command) return;
    try {
      await Clipboard.setStringAsync(backend.install_command);
      hapticSuccess();
      setCopiedId(backend.id);
      setTimeout(
        () => setCopiedId((current) => (current === backend.id ? null : current)),
        1800,
      );
    } catch {
      Alert.alert("Could not copy command", "Try again.");
    }
  };

  const openInstall = async (backend: AgentBackend) => {
    if (!backend.install_url) return;
    try {
      await Linking.openURL(backend.install_url);
    } catch {
      Alert.alert("Could not open link", "Try again.");
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: "AI Agents",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh Runtimes"
              hitSlop={10}
              onPress={() => {
                hapticSelection();
                void load(true);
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
        <View
          style={[
            styles.summary,
            { backgroundColor: palette.card, borderColor: palette.border },
          ]}
        >
          <Text style={[styles.summaryTitle, { color: palette.foreground }]}>
            {backends.length
              ? `${readyCount} ready · ${setupCount} need setup`
              : loading
                ? "Checking runtimes…"
                : "No runtimes found"}
          </Text>
          <Text style={[styles.summaryText, { color: palette.mutedForeground }]}>
            Runtimes run on the computer. Install or sign in on the computer,
            then refresh this list.
          </Text>
        </View>
        <View
          style={[
            styles.searchBar,
            { backgroundColor: palette.groupedBackground },
          ]}
        >
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search runtimes"
            placeholderTextColor={palette.mutedForeground}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Search runtimes"
            style={[styles.searchInput, { color: palette.foreground }]}
          />
        </View>
        {error ? (
          <Text style={[styles.error, { color: palette.destructive }]}>
            {error}
          </Text>
        ) : null}
        <View style={styles.list}>
          {visible.map((backend) => {
            const expanded = expandedId === backend.id;
            const ready = isReady(backend);
            const authProblem = hasAuthProblem(backend);
            const status = ready
              ? "Ready"
              : authProblem
                ? backend.auth_status === "missing"
                  ? "Sign-in required"
                  : "Auth problem"
                : "Needs setup";
            const models = Array.isArray(backend.models) ? backend.models : [];
            const target =
              backend.resolved_executable ||
              backend.executable ||
              backend.id;
            return (
              <Pressable
                key={backend.id}
                accessibilityRole="button"
                accessibilityLabel={`${backend.label ?? backend.id}, ${status}`}
                onPress={() => {
                  hapticSelection();
                  setExpandedId(expanded ? null : backend.id);
                }}
                style={({ pressed }) => [
                  styles.card,
                  {
                    backgroundColor: palette.card,
                    borderColor: palette.border,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <View style={styles.cardHeader}>
                  <View
                    style={[
                      styles.iconCircle,
                      { backgroundColor: palette.brandSoft },
                    ]}
                  >
                    <Terminal size={18} color={palette.brand} strokeWidth={2} />
                  </View>
                  <View style={styles.cardText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.rowLabel, { color: palette.foreground }]}
                    >
                      {backend.label ?? backend.id}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.rowSubtitle,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      {backend.provider
                        ? `${backend.provider} · ${target}`
                        : target}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      {
                        backgroundColor: ready
                          ? palette.brandSoft
                          : palette.secondary,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusText,
                        {
                          color: ready
                            ? palette.success
                            : palette.mutedForeground,
                        },
                      ]}
                    >
                      {status}
                    </Text>
                  </View>
                </View>
                {expanded ? (
                  <View
                    style={[
                      styles.details,
                      { borderTopColor: palette.border },
                    ]}
                  >
                    {backend.auth_message ? (
                      <Text
                        style={[
                          styles.detailText,
                          { color: palette.mutedForeground },
                        ]}
                      >
                        {backend.auth_message}
                      </Text>
                    ) : null}
                    <Text
                      style={[
                        styles.detailLabel,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      MODELS ({models.length})
                    </Text>
                    <View style={styles.modelChips}>
                      {models.length === 0 ? (
                        <Text
                          style={[
                            styles.detailText,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          No model list available.
                        </Text>
                      ) : (
                        models.slice(0, 12).map((model) => (
                          <View
                            key={model}
                            style={[
                              styles.modelChip,
                              { backgroundColor: palette.secondary },
                            ]}
                          >
                            <Text
                              style={[
                                styles.modelText,
                                { color: palette.foreground },
                              ]}
                            >
                              {model}
                            </Text>
                          </View>
                        ))
                      )}
                    </View>
                    {backend.install_command ? (
                      <>
                        <Text
                          style={[
                            styles.detailLabel,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          INSTALL COMMAND
                        </Text>
                        <Text
                          style={[
                            styles.command,
                            {
                              backgroundColor: palette.secondary,
                              color: palette.foreground,
                            },
                          ]}
                        >
                          {backend.install_command}
                        </Text>
                        <View style={styles.detailActions}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Copy install command"
                            onPress={() => void copyCommand(backend)}
                            style={({ pressed }) => [
                              styles.smallAction,
                              {
                                backgroundColor: palette.brandSoft,
                                opacity: pressed ? 0.6 : 1,
                              },
                            ]}
                          >
                            {copiedId === backend.id ? (
                              <Check
                                size={15}
                                color={palette.brand}
                                strokeWidth={2.4}
                              />
                            ) : (
                              <Terminal
                                size={15}
                                color={palette.brand}
                                strokeWidth={2.1}
                              />
                            )}
                            <Text
                              style={[
                                styles.smallActionText,
                                { color: palette.brand },
                              ]}
                            >
                              {copiedId === backend.id ? "Copied" : "Copy command"}
                            </Text>
                          </Pressable>
                          {backend.install_url ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Open install page"
                              onPress={() => void openInstall(backend)}
                              style={({ pressed }) => [
                                styles.smallAction,
                                {
                                  backgroundColor: palette.secondary,
                                  opacity: pressed ? 0.6 : 1,
                                },
                              ]}
                            >
                              <ExternalLink
                                size={15}
                                color={palette.foreground}
                                strokeWidth={2.1}
                              />
                              <Text
                                style={[
                                  styles.smallActionText,
                                  { color: palette.foreground },
                                ]}
                              >
                                Install page
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  summary: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
    gap: 4,
  },
  summaryTitle: { fontSize: 16, fontWeight: "600" },
  summaryText: { fontSize: 13, lineHeight: 18 },
  searchBar: {
    height: 36,
    borderRadius: 10,
    marginBottom: 10,
    paddingHorizontal: 10,
    justifyContent: "center",
  },
  searchInput: { fontSize: 17, paddingVertical: 0 },
  error: {
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  list: { gap: 10 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cardHeader: {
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
  cardText: { flex: 1, minWidth: 0 },
  rowLabel: { fontSize: 17, fontWeight: "500", letterSpacing: -0.2 },
  rowSubtitle: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  statusBadge: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  statusText: { fontSize: 12, fontWeight: "600" },
  details: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  detailLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginTop: 2,
  },
  detailText: { fontSize: 14, lineHeight: 20 },
  modelChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  modelChip: {
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  modelText: { fontSize: 12, fontWeight: "500" },
  command: {
    fontFamily: "monospace",
    fontSize: 13,
    lineHeight: 19,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  detailActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  smallAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  smallActionText: { fontSize: 14, fontWeight: "600" },
});
