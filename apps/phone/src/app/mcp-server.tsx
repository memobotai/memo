import { Stack, router, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { gatewayJson } from "@/src/gateway-api";
import type { McpServer, McpTransport } from "@/src/gateway-types";
import { hapticSelection, hapticSuccess } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle, type Palette } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

const TRANSPORTS: readonly {
  id: McpTransport;
  label: string;
  description: string;
}[] = [
  {
    id: "stdio",
    label: "Local command",
    description: "Start a local program that speaks MCP over stdio.",
  },
  {
    id: "http",
    label: "HTTP",
    description: "Connect to a Streamable HTTP MCP endpoint.",
  },
  {
    id: "sse",
    label: "SSE",
    description: "Connect to a legacy Server-Sent Events endpoint.",
  },
];

function parseKeyValues(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.search(/[=:]/);
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (key) result[key] = value;
  }
  return result;
}

function formatKeyValues(values: Readonly<Record<string, string>>) {
  return Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  palette,
  multiline = false,
  autoCapitalize = "none",
}: Readonly<{
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  palette: Palette;
  multiline?: boolean;
  autoCapitalize?: "none" | "sentences";
}>) {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: palette.mutedForeground }]}>
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.mutedForeground}
        multiline={multiline}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        textAlignVertical={multiline ? "top" : "center"}
        accessibilityLabel={label}
        style={[
          styles.input,
          multiline && styles.multilineInput,
          { color: palette.foreground },
        ]}
      />
    </View>
  );
}

export default function McpServerScreen() {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { palette } = usePhoneTheme();
  const { gatewayUrl } = usePhone();
  const params = useLocalSearchParams<{ id?: string }>();
  const serverId = typeof params.id === "string" ? params.id : undefined;
  const isEditing = Boolean(serverId);
  const initialized = useRef(false);

  const [name, setName] = useState("");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(isEditing);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!serverId) return;
    let active = true;
    void gatewayJson<{ data?: McpServer[] }>(gatewayUrl, "/v1/mcp-servers")
      .then((payload) => {
        if (!active || initialized.current) return;
        const server = (payload.data ?? []).find(
          (item) => item.id === serverId,
        );
        if (server) {
          initialized.current = true;
          setName(server.name);
          setTransport(server.transport);
          setCommand(server.command);
          setArgsText(server.args.join("\n"));
          setEnvText(formatKeyValues(server.env));
          setUrl(server.url);
          setHeadersText(formatKeyValues(server.headers));
          setEnabled(server.enabled);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [gatewayUrl, serverId]);

  const save = async () => {
    if (saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      Alert.alert("Missing name", "Enter a name for this MCP server.");
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      Alert.alert("Missing command", "Enter the local command to run.");
      return;
    }
    if (transport !== "stdio") {
      const target = url.trim();
      if (!target.startsWith("http://") && !target.startsWith("https://")) {
        Alert.alert(
          "Invalid URL",
          "The server URL must start with http:// or https://.",
        );
        return;
      }
    }
    const payload =
      transport === "stdio"
        ? {
            name: trimmedName,
            transport,
            command: command.trim(),
            args: argsText
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
            env: parseKeyValues(envText),
            url: "",
            headers: {},
            enabled,
          }
        : {
            name: trimmedName,
            transport,
            command: "",
            args: [],
            env: {},
            url: url.trim(),
            headers: parseKeyValues(headersText),
            enabled,
          };
    setSaving(true);
    try {
      if (serverId) {
        await gatewayJson(
          gatewayUrl,
          `/v1/mcp-servers/${encodeURIComponent(serverId)}`,
          { method: "PATCH", body: payload },
        );
      } else {
        await gatewayJson(gatewayUrl, "/v1/mcp-servers", {
          method: "POST",
          body: payload,
        });
      }
      hapticSuccess();
      router.back();
    } catch (reason) {
      Alert.alert(
        "Could not save server",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!serverId || deleting) return;
    Alert.alert(
      `Delete ${name || "server"}?`,
      "Agents can no longer use this MCP server after it is deleted.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setDeleting(true);
            void gatewayJson(
              gatewayUrl,
              `/v1/mcp-servers/${encodeURIComponent(serverId)}`,
              { method: "DELETE" },
            )
              .then(() => {
                hapticSuccess();
                router.back();
              })
              .catch((reason: unknown) => {
                Alert.alert(
                  "Could not delete server",
                  reason instanceof Error ? reason.message : "Try again.",
                );
              })
              .finally(() => setDeleting(false));
          },
        },
      ],
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: isEditing ? "Edit MCP Server" : "New MCP Server",
          headerStyle: nativeHeaderStyle(palette),
          contentStyle: { backgroundColor: palette.background },
        }}
      />
      <KeyboardAvoidingView
        style={[styles.root, { backgroundColor: palette.background }]}
        behavior="padding"
        keyboardVerticalOffset={headerHeight}
      >
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          style={styles.root}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 10,
            paddingBottom: insets.bottom + 40,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <Text style={[styles.loading, { color: palette.mutedForeground }]}>
              Loading server…
            </Text>
          ) : null}
          <View
            style={[
              styles.card,
              { backgroundColor: palette.card, borderColor: palette.border },
            ]}
          >
            <Field
              label="NAME"
              value={name}
              onChangeText={setName}
              placeholder="GitHub"
              palette={palette}
              autoCapitalize="sentences"
            />
            <View
              style={[styles.separator, { backgroundColor: palette.border }]}
            />
            <View style={styles.field}>
              <Text
                style={[styles.fieldLabel, { color: palette.mutedForeground }]}
              >
                TRANSPORT
              </Text>
              <View style={styles.chips}>
                {TRANSPORTS.map((option) => {
                  const selected = transport === option.id;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityRole="button"
                      onPress={() => {
                        hapticSelection();
                        setTransport(option.id);
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected
                            ? palette.brand
                            : palette.secondary,
                          borderColor: selected ? palette.brand : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color: selected
                              ? palette.brandForeground
                              : palette.foreground,
                          },
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text
                style={[styles.help, { color: palette.mutedForeground }]}
              >
                {
                  TRANSPORTS.find((option) => option.id === transport)
                    ?.description
                }
              </Text>
            </View>
            <View
              style={[styles.separator, { backgroundColor: palette.border }]}
            />
            {transport === "stdio" ? (
              <>
                <Field
                  label="COMMAND"
                  value={command}
                  onChangeText={setCommand}
                  placeholder="npx"
                  palette={palette}
                />
                <View
                  style={[styles.separator, { backgroundColor: palette.border }]}
                />
                <Field
                  label="ARGUMENTS (ONE PER LINE)"
                  value={argsText}
                  onChangeText={setArgsText}
                  placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/home/user/projects"}
                  palette={palette}
                  multiline
                />
                <View
                  style={[styles.separator, { backgroundColor: palette.border }]}
                />
                <Field
                  label="ENVIRONMENT (KEY=VALUE)"
                  value={envText}
                  onChangeText={setEnvText}
                  placeholder="GITHUB_TOKEN=ghp_..."
                  palette={palette}
                  multiline
                />
              </>
            ) : (
              <>
                <Field
                  label="URL"
                  value={url}
                  onChangeText={setUrl}
                  placeholder="https://example.com/mcp"
                  palette={palette}
                />
                <View
                  style={[styles.separator, { backgroundColor: palette.border }]}
                />
                <Field
                  label="HEADERS (KEY=VALUE)"
                  value={headersText}
                  onChangeText={setHeadersText}
                  placeholder="Authorization=Bearer ..."
                  palette={palette}
                  multiline
                />
              </>
            )}
            <View
              style={[styles.separator, { backgroundColor: palette.border }]}
            />
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                  Enabled
                </Text>
                <Text
                  style={[styles.help, { color: palette.mutedForeground }]}
                >
                  Disabled servers stay saved but are not shared with agents.
                </Text>
              </View>
              <Switch
                value={enabled}
                onValueChange={setEnabled}
                trackColor={{ false: palette.secondary, true: palette.brand }}
                thumbColor={palette.brandForeground}
                ios_backgroundColor={palette.secondary}
              />
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save MCP Server"
            disabled={saving || deleting || loading}
            onPress={() => void save()}
            style={({ pressed }) => [
              styles.primaryButton,
              {
                backgroundColor: palette.brand,
                opacity: pressed || saving || loading ? 0.6 : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.primaryButtonText,
                { color: palette.brandForeground },
              ]}
            >
              {saving ? "Saving…" : isEditing ? "Save Changes" : "Add Server"}
            </Text>
          </Pressable>
          {isEditing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete MCP Server"
              disabled={deleting || saving}
              onPress={confirmDelete}
              style={({ pressed }) => [
                styles.deleteButton,
                {
                  borderColor: palette.destructive,
                  opacity: pressed || deleting ? 0.6 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.deleteButtonText,
                  { color: palette.destructive },
                ]}
              >
                {deleting ? "Deleting…" : "Delete Server"}
              </Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loading: { fontSize: 15, textAlign: "center", paddingVertical: 12 },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    overflow: "hidden",
    marginBottom: 18,
  },
  field: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  input: {
    fontSize: 17,
    paddingVertical: 4,
  },
  multilineInput: {
    minHeight: 84,
    lineHeight: 21,
    fontFamily: "monospace",
    fontSize: 15,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingTop: 4,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 17,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipText: {
    fontSize: 15,
    fontWeight: "500",
  },
  help: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  switchText: { flex: 1, minWidth: 0 },
  rowLabel: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  primaryButton: {
    borderRadius: 12,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  primaryButtonText: {
    fontSize: 17,
    fontWeight: "600",
  },
  deleteButton: {
    borderRadius: 12,
    minHeight: 50,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  deleteButtonText: {
    fontSize: 17,
    fontWeight: "600",
  },
});
