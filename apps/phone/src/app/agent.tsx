import { Host, Picker } from "@expo/ui";
import { Stack, router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useCallback, useMemo, useState } from "react";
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
import {
  AGENT_COLOR_SWATCHES,
  AGENT_PRESETS,
  AGENT_STYLES,
  BOT_TOOL_OPTIONS,
  COMPOSIO_TOOLKITS,
  PERMISSION_MODES,
  createDefaultMemoAgent,
  defaultBotSettings,
  slugifyBotName,
  type AgentInput,
  type BotTool,
  type ComputerTarget,
  type PermissionMode,
  type PhoneBotSettings,
} from "@/src/agent-config";
import { AgentAvatar } from "@/src/components/agent-avatar";
import { gatewayJson } from "@/src/gateway-api";
import type { AgentBackend, McpServer } from "@/src/gateway-types";
import { hapticSelection, hapticSuccess } from "@/src/haptics";
import { usePhone } from "@/src/providers/phone-provider";
import { nativeHeaderStyle, type Palette } from "@/src/theme";
import { usePhoneTheme } from "@/src/theme-provider";

const DEFAULT_SOUL =
  "Genuine, curious, and direct. Say when something is uncertain.";

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  palette,
  multiline = false,
  autoCapitalize = "sentences",
  keyboardType,
}: Readonly<{
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  palette: Palette;
  multiline?: boolean;
  autoCapitalize?: "none" | "sentences" | "words";
  keyboardType?: "default" | "url";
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
        keyboardType={keyboardType}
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

function Section({
  title,
  children,
  palette,
}: Readonly<{ title: string; children: React.ReactNode; palette: Palette }>) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionHeader, { color: palette.mutedForeground }]}>
        {title}
      </Text>
      <View
        style={[
          styles.card,
          { backgroundColor: palette.card, borderColor: palette.border },
        ]}
      >
        {children}
      </View>
    </View>
  );
}

function Separator({ palette }: Readonly<{ palette: Palette }>) {
  return (
    <View style={[styles.separator, { backgroundColor: palette.border }]} />
  );
}

export default function AgentScreen() {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { palette, nativeScheme } = usePhoneTheme();
  const { gatewayUrl, activeAgent, agents, models, createAgent, updateAgent, deleteAgent } =
    usePhone();
  const params = useLocalSearchParams<{ id?: string }>();
  const agentId = typeof params.id === "string" ? params.id : undefined;
  const existing = agentId
    ? agents.find((agent) => agent.id === agentId)
    : undefined;
  const isEditing = Boolean(agentId);
  const newPreset = AGENT_PRESETS[0];
  const [presetId, setPresetId] = useState<string | null>(
    isEditing ? "custom" : newPreset.id,
  );
  const [name, setName] = useState(existing?.name ?? newPreset.name);
  const [role, setRole] = useState(existing?.role ?? newPreset.role);
  const [description, setDescription] = useState(
    existing?.description ?? newPreset.description,
  );
  const [instructions, setInstructions] = useState(
    existing?.instructions ?? newPreset.instructions,
  );
  const [style, setStyle] = useState(existing?.style ?? "balanced");
  const [soul, setSoul] = useState(existing?.soul ?? DEFAULT_SOUL);
  const [color, setColor] = useState(
    existing?.color && /^#[0-9a-f]{6}$/i.test(existing.color)
      ? existing.color
      : existing?.color ?? palette.brand,
  );
  const [avatarUrl, setAvatarUrl] = useState(existing?.avatarUrl ?? "");
  const [cli, setCli] = useState(existing?.cli ?? activeAgent.cli ?? "codex");
  const [model, setModel] = useState(
    existing?.model ?? activeAgent.model ?? createDefaultMemoAgent().model,
  );
  const [computerTarget, setComputerTarget] = useState<ComputerTarget>(
    existing?.computerTarget ?? "host",
  );
  const [composioEnabled, setComposioEnabled] = useState(
    existing?.composioEnabled ?? false,
  );
  const [composioToolkits, setComposioToolkits] = useState<string[]>(
    existing ? [...existing.composioToolkits] : [],
  );
  const [isChiefOfStaff, setIsChiefOfStaff] = useState(
    existing?.isChiefOfStaff ?? false,
  );
  const [bot, setBot] = useState<PhoneBotSettings>(
    existing?.bot ??
      defaultBotSettings(newPreset.name),
  );
  const [backends, setBackends] = useState<readonly AgentBackend[]>([]);
  const [mcpServers, setMcpServers] = useState<readonly McpServer[]>([]);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      const load = async () => {
        try {
          const [runtimePayload, mcpPayload] = await Promise.all([
            gatewayJson<{ data?: AgentBackend[] }>(gatewayUrl, "/v1/cli-backends"),
            gatewayJson<{ data?: McpServer[] }>(gatewayUrl, "/v1/mcp-servers"),
          ]);
          if (!active) return;
          setBackends(Array.isArray(runtimePayload.data) ? runtimePayload.data : []);
          setMcpServers(Array.isArray(mcpPayload.data) ? mcpPayload.data : []);
        } catch {
          // Keep empty option lists when the gateway cannot provide them.
        }
      };
      void load();
      return () => {
        active = false;
      };
    }, [gatewayUrl]),
  );

  const updateBot = (changes: Partial<PhoneBotSettings>) => {
    setBot((current) => ({ ...current, ...changes }));
  };

  const runtimeOptions = useMemo(() => {
    const options = backends.map((backend) => ({
      id: backend.id,
      label: `${backend.label ?? backend.id}${
        backend.usable ?? backend.installed ? "" : " · needs setup"
      }`,
    }));
    if (!options.some((option) => option.id === cli)) {
      options.unshift({ id: cli, label: cli });
    }
    return options;
  }, [backends, cli]);

  const availableModels = useMemo(() => {
    const items = new Set<string>();
    for (const item of models) items.add(item);
    if (model.trim()) items.add(model.trim());
    const backend = backends.find((item) => item.id === cli);
    for (const item of backend?.models ?? []) {
      if (typeof item === "string" && item.trim()) items.add(item.trim());
    }
    return Array.from(items);
  }, [backends, cli, model, models]);

  const applyPreset = (preset: (typeof AGENT_PRESETS)[number]) => {
    hapticSelection();
    setPresetId(preset.id);
    setName(preset.name);
    setRole(preset.role);
    setDescription(preset.description);
    setInstructions(preset.instructions);
    updateBot({ command: slugifyBotName(preset.name) });
  };

  const chooseCli = (nextCli: string) => {
    hapticSelection();
    setCli(nextCli);
    const backend = backends.find((item) => item.id === nextCli);
    if (
      backend?.models?.length &&
      !backend.models.includes(model)
    ) {
      setModel(backend.models[0]);
    }
  };

  const toggleBotTool = (tool: BotTool) => {
    hapticSelection();
    updateBot({
      allowedTools: bot.allowedTools.includes(tool)
        ? bot.allowedTools.filter((item) => item !== tool)
        : [...bot.allowedTools, tool],
    });
  };

  const toggleToolkit = (toolkit: string) => {
    hapticSelection();
    setComposioToolkits((current) =>
      current.includes(toolkit)
        ? current.filter((item) => item !== toolkit)
        : [...current, toolkit],
    );
  };

  const toggleMcpServer = (serverId: string) => {
    hapticSelection();
    updateBot({
      allowedMcpServers: bot.allowedMcpServers.includes(serverId)
        ? bot.allowedMcpServers.filter((item) => item !== serverId)
        : [...bot.allowedMcpServers, serverId],
    });
  };

  const save = async () => {
    if (saving) return;
    if (!name.trim() || !role.trim() || !instructions.trim() || !model.trim()) {
      Alert.alert(
        "Missing details",
        "Add a name, role, working instructions, and model before saving.",
      );
      return;
    }
    const draft: AgentInput = {
      name: name.trim(),
      role: role.trim(),
      description: description.trim() || role.trim(),
      instructions: instructions.trim(),
      style,
      soul: soul.trim() || instructions.trim(),
      cli,
      model: model.trim(),
      color: color.trim() || "var(--primary)",
      avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : undefined,
      composioEnabled,
      composioUserId: existing?.composioUserId ?? "",
      composioToolkits,
      computerTarget,
      isChiefOfStaff: existing?.id === "memo" ? false : isChiefOfStaff,
      bot: {
        ...bot,
        command: slugifyBotName(bot.command || name),
      },
    };
    setSaving(true);
    try {
      if (existing) {
        await updateAgent(existing.id, draft);
      } else {
        await createAgent(draft);
      }
      hapticSuccess();
      router.back();
    } catch (reason) {
      Alert.alert(
        "Could not save agent",
        reason instanceof Error ? reason.message : "Try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!existing || existing.id === "memo" || deleting) return;
    Alert.alert(
      `Delete ${existing.name}?`,
      "This removes the agent profile from the gateway. It cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            setDeleting(true);
            void deleteAgent(existing.id)
              .then(() => {
                hapticSuccess();
                router.back();
              })
              .catch((reason: unknown) => {
                Alert.alert(
                  "Could not delete agent",
                  reason instanceof Error ? reason.message : "Try again.",
                );
              })
              .finally(() => setDeleting(false));
          },
        },
      ],
    );
  };

  if (isEditing && !existing) {
    return (
      <>
        <Stack.Screen options={{ title: "Edit Agent" }} />
        <View style={[styles.missing, { backgroundColor: palette.background }]}>
          <Text style={[styles.missingText, { color: palette.mutedForeground }]}>
            This agent is no longer available.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.back()}
            style={[styles.smallButton, { backgroundColor: palette.brand }]}
          >
            <Text style={[styles.smallButtonText, { color: palette.brandForeground }]}>
              Go Back
            </Text>
          </Pressable>
        </View>
      </>
    );
  }

  const previewAgent = {
    id: existing?.id ?? "new",
    name: name || "Agent",
    avatarUrl: avatarUrl.trim() || undefined,
    color,
  };

  const colorSwatches = Array.from(
    new Set<string>([
      ...AGENT_COLOR_SWATCHES,
      /^#[0-9a-f]{6}$/i.test(color) ? color : "",
    ]),
  ).filter(Boolean);

  return (
    <>
      <Stack.Screen
        options={{
          title: isEditing ? `Edit ${existing?.name ?? "Agent"}` : "New Agent",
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
            paddingTop: 8,
            paddingBottom: insets.bottom + 40,
          }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.preview}>
            <AgentAvatar agent={previewAgent} size={64} palette={palette} />
            <View style={styles.previewText}>
              <Text style={[styles.previewName, { color: palette.foreground }]}>
                {name || "New agent"}
              </Text>
              <Text
                style={[styles.previewRole, { color: palette.mutedForeground }]}
              >
                {role || "Agent role"}
              </Text>
            </View>
          </View>

          {!isEditing ? (
            <View style={styles.presets}>
              {AGENT_PRESETS.map((preset) => {
                const selected = presetId === preset.id;
                return (
                  <Pressable
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityLabel={preset.name}
                    onPress={() => applyPreset(preset)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: selected
                          ? palette.brand
                          : palette.card,
                        borderColor: selected
                          ? palette.brand
                          : palette.border,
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
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <Section title="PROFILE" palette={palette}>
            <Field
              label="Name"
              value={name}
              onChangeText={setName}
              placeholder="Nova"
              palette={palette}
            />
            <Separator palette={palette} />
            <Field
              label="Role"
              value={role}
              onChangeText={setRole}
              placeholder="Research partner"
              palette={palette}
            />
            <Separator palette={palette} />
            <Field
              label="Description"
              value={description}
              onChangeText={setDescription}
              placeholder="What does this agent help you with?"
              palette={palette}
              multiline
            />
            <Separator palette={palette} />
            <View style={styles.rowField}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Style
              </Text>
              <Host
                matchContents
                colorScheme={nativeScheme}
                seedColor={palette.brand}
              >
                <Picker
                  selectedValue={style}
                  onValueChange={(value) => setStyle(String(value))}
                  appearance="menu"
                  accessibilityLabel="Style"
                >
                  {AGENT_STYLES.map((item) => (
                    <Picker.Item
                      key={item.id}
                      label={item.label}
                      value={item.id}
                    />
                  ))}
                </Picker>
              </Host>
            </View>
          </Section>

          <Section title="SOUL & INSTRUCTIONS" palette={palette}>
            <Field
              label="Soul"
              value={soul}
              onChangeText={setSoul}
              placeholder="Values, personality, boundaries, and how the agent should treat you."
              palette={palette}
              multiline
            />
            <Separator palette={palette} />
            <Field
              label="Working instructions"
              value={instructions}
              onChangeText={setInstructions}
              placeholder="What should it focus on and how should it approach tasks?"
              palette={palette}
              multiline
            />
          </Section>

          <Section title="AVATAR" palette={palette}>
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: palette.mutedForeground }]}>
                PROFILE COLOR
              </Text>
              <View style={styles.swatches}>
                {colorSwatches.map((swatch) => {
                  const selected = swatch.toLowerCase() === color.toLowerCase();
                  return (
                    <Pressable
                      key={swatch}
                      accessibilityRole="button"
                      accessibilityLabel={`Color ${swatch}`}
                      onPress={() => {
                        hapticSelection();
                        setColor(swatch);
                      }}
                      style={[
                        styles.swatch,
                        {
                          backgroundColor: swatch,
                          borderColor: selected
                            ? palette.foreground
                            : palette.border,
                          borderWidth: selected ? 3 : 1,
                        },
                      ]}
                    />
                  );
                })}
              </View>
              <TextInput
                value={color}
                onChangeText={setColor}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="#6d8f82"
                placeholderTextColor={palette.mutedForeground}
                accessibilityLabel="Custom color"
                style={[styles.input, { color: palette.foreground, marginTop: 8 }]}
              />
            </View>
            <Separator palette={palette} />
            <Field
              label="Avatar URL"
              value={avatarUrl}
              onChangeText={setAvatarUrl}
              placeholder="https://example.com/avatar.png"
              palette={palette}
              autoCapitalize="none"
              keyboardType="url"
            />
            {avatarUrl.trim() ? (
              <>
                <Separator palette={palette} />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setAvatarUrl("")}
                  style={styles.linkRow}
                >
                  <Text style={[styles.linkText, { color: palette.brand }]}>
                    Use default mascot
                  </Text>
                </Pressable>
              </>
            ) : null}
          </Section>

          <Section title="RUNTIME & MODEL" palette={palette}>
            <View style={styles.rowField}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Runtime
              </Text>
              <Host
                matchContents
                colorScheme={nativeScheme}
                seedColor={palette.brand}
              >
                <Picker
                  selectedValue={cli}
                  onValueChange={(value) => chooseCli(String(value))}
                  appearance="menu"
                  accessibilityLabel="Runtime"
                >
                  {runtimeOptions.map((option) => (
                    <Picker.Item
                      key={option.id}
                      label={option.label}
                      value={option.id}
                    />
                  ))}
                </Picker>
              </Host>
            </View>
            <Separator palette={palette} />
            <View style={styles.rowField}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Model
              </Text>
              <Host
                matchContents
                colorScheme={nativeScheme}
                seedColor={palette.brand}
              >
                <Picker
                  selectedValue={model}
                  onValueChange={(value) => setModel(String(value))}
                  appearance="menu"
                  accessibilityLabel="Model"
                >
                  {availableModels.map((item) => (
                    <Picker.Item key={item} label={item} value={item} />
                  ))}
                </Picker>
              </Host>
            </View>
            <Separator palette={palette} />
            <Field
              label="Model identifier"
              value={model}
              onChangeText={setModel}
              placeholder="gpt-5.6-luna"
              palette={palette}
              autoCapitalize="none"
            />
          </Section>

          <Section title="BOT" palette={palette}>
            <Field
              label="Command"
              value={bot.command}
              onChangeText={(value) => updateBot({ command: value })}
              placeholder="agent-name"
              palette={palette}
              autoCapitalize="none"
            />
            <Separator palette={palette} />
            <Field
              label="Bot instructions"
              value={bot.instructions}
              onChangeText={(value) => updateBot({ instructions: value })}
              palette={palette}
              multiline
            />
            <Separator palette={palette} />
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: palette.mutedForeground }]}>
                ALLOWED TOOLS
              </Text>
              <View style={styles.chips}>
                {BOT_TOOL_OPTIONS.map((tool) => {
                  const selected = bot.allowedTools.includes(tool.id);
                  return (
                    <Pressable
                      key={tool.id}
                      accessibilityRole="button"
                      accessibilityLabel={tool.label}
                      onPress={() => toggleBotTool(tool.id)}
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
                        {tool.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <Separator palette={palette} />
            <View style={styles.rowField}>
              <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                Permission
              </Text>
              <Host
                matchContents
                colorScheme={nativeScheme}
                seedColor={palette.brand}
              >
                <Picker
                  selectedValue={bot.permissionMode}
                  onValueChange={(value) =>
                    updateBot({
                      permissionMode: String(value) as PermissionMode,
                    })
                  }
                  appearance="menu"
                  accessibilityLabel="Permission mode"
                >
                  {PERMISSION_MODES.map((mode) => (
                    <Picker.Item
                      key={mode.id}
                      label={mode.label}
                      value={mode.id}
                    />
                  ))}
                </Picker>
              </Host>
            </View>
            <Separator palette={palette} />
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                  Expose API
                </Text>
                <Text
                  style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
                >
                  Allow this bot through its gateway command endpoint.
                </Text>
              </View>
              <Switch
                value={bot.exposeApi}
                onValueChange={(value) => updateBot({ exposeApi: value })}
                trackColor={{ false: palette.secondary, true: palette.brand }}
                thumbColor={palette.brandForeground}
                ios_backgroundColor={palette.secondary}
              />
            </View>
            {existing?.id !== "memo" ? (
              <>
                <Separator palette={palette} />
                <View style={styles.switchRow}>
                  <View style={styles.switchText}>
                    <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                      Chief of Staff
                    </Text>
                    <Text
                      style={[
                        styles.rowSubtitle,
                        { color: palette.mutedForeground },
                      ]}
                    >
                      Lead the other bots and coordinate work.
                    </Text>
                  </View>
                  <Switch
                    value={isChiefOfStaff}
                    onValueChange={(value) => {
                      hapticSelection();
                      setIsChiefOfStaff(value);
                    }}
                    trackColor={{ false: palette.secondary, true: palette.brand }}
                    thumbColor={palette.brandForeground}
                    ios_backgroundColor={palette.secondary}
                  />
                </View>
              </>
            ) : null}
          </Section>

          <Section title="COMPUTER" palette={palette}>
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: palette.mutedForeground }]}>
                RUNS ON
              </Text>
              <View style={styles.chips}>
                {(
                  [
                    { id: "auto", label: "Auto" },
                    { id: "host", label: "This computer" },
                    { id: "local_vm", label: "Local VM" },
                    { id: "vps", label: "VPS" },
                    { id: "browser", label: "Browser" },
                  ] as const
                ).map((target) => {
                  const selected = computerTarget === target.id;
                  return (
                    <Pressable
                      key={target.id}
                      accessibilityRole="button"
                      onPress={() => {
                        hapticSelection();
                        setComputerTarget(target.id);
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
                        {target.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </Section>

          <Section title="APP CONNECTIONS" palette={palette}>
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={[styles.rowLabel, { color: palette.foreground }]}>
                  Enable app integrations
                </Text>
                <Text
                  style={[styles.rowSubtitle, { color: palette.mutedForeground }]}
                >
                  Let this agent use connected apps.
                </Text>
              </View>
              <Switch
                value={composioEnabled}
                onValueChange={(value) => {
                  hapticSelection();
                  setComposioEnabled(value);
                }}
                trackColor={{ false: palette.secondary, true: palette.brand }}
                thumbColor={palette.brandForeground}
                ios_backgroundColor={palette.secondary}
              />
            </View>
            {composioEnabled ? (
              <>
                <Separator palette={palette} />
                <View style={styles.field}>
                  <Text
                    style={[styles.fieldLabel, { color: palette.mutedForeground }]}
                  >
                    APPS THIS AGENT MAY USE
                  </Text>
                  <View style={styles.chips}>
                    {COMPOSIO_TOOLKITS.map((toolkit) => {
                      const selected = composioToolkits.includes(toolkit.id);
                      return (
                        <Pressable
                          key={toolkit.id}
                          accessibilityRole="button"
                          accessibilityLabel={toolkit.label}
                          onPress={() => toggleToolkit(toolkit.id)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: selected
                                ? palette.brand
                                : palette.secondary,
                              borderColor: selected
                                ? palette.brand
                                : palette.border,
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
                            {toolkit.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text
                    style={[styles.helpText, { color: palette.mutedForeground }]}
                  >
                    {composioToolkits.length
                      ? `${composioToolkits.length} apps allowed.`
                      : "All connected apps are allowed when none are selected."}
                  </Text>
                </View>
              </>
            ) : null}
            <Separator palette={palette} />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/connections")}
              style={styles.linkRow}
            >
              <Text style={[styles.linkText, { color: palette.brand }]}>
                Manage App Connections
              </Text>
            </Pressable>
          </Section>

          <Section title="MCP SERVERS" palette={palette}>
            {mcpServers.length === 0 ? (
              <View style={styles.field}>
                <Text
                  style={[styles.helpText, { color: palette.mutedForeground }]}
                >
                  No custom MCP servers are configured on this computer.
                </Text>
              </View>
            ) : (
              mcpServers.map((server, index) => {
                const selected = bot.allowedMcpServers.includes(server.id);
                return (
                  <View key={server.id}>
                    <View style={styles.switchRow}>
                      <View style={styles.switchText}>
                        <Text
                          style={[styles.rowLabel, { color: palette.foreground }]}
                        >
                          {server.name}
                        </Text>
                        <Text
                          style={[
                            styles.rowSubtitle,
                            { color: palette.mutedForeground },
                          ]}
                        >
                          {server.transport}
                          {server.enabled ? "" : " · disabled"}
                        </Text>
                      </View>
                      <Switch
                        value={selected}
                        onValueChange={() => toggleMcpServer(server.id)}
                        trackColor={{
                          false: palette.secondary,
                          true: palette.brand,
                        }}
                        thumbColor={palette.brandForeground}
                        ios_backgroundColor={palette.secondary}
                      />
                    </View>
                    {index < mcpServers.length - 1 ? (
                      <Separator palette={palette} />
                    ) : null}
                  </View>
                );
              })
            )}
            <Separator palette={palette} />
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/mcp-servers")}
              style={styles.linkRow}
            >
              <Text style={[styles.linkText, { color: palette.brand }]}>
                Manage MCP Servers
              </Text>
            </Pressable>
          </Section>

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save Agent"
              disabled={saving || deleting}
              onPress={() => void save()}
              style={({ pressed }) => [
                styles.primaryButton,
                {
                  backgroundColor: palette.brand,
                  opacity: pressed || saving ? 0.6 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.primaryButtonText,
                  { color: palette.brandForeground },
                ]}
              >
                {saving
                  ? "Saving…"
                  : isEditing
                    ? "Save Changes"
                    : "Create Agent"}
              </Text>
            </Pressable>
            {existing && existing.id !== "memo" ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete Agent"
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
                  style={[styles.deleteButtonText, { color: palette.destructive }]}
                >
                  {deleting ? "Deleting…" : "Delete Agent"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  preview: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 4,
    paddingTop: 6,
    paddingBottom: 16,
  },
  previewText: { flex: 1, minWidth: 0 },
  previewName: { fontSize: 24, fontWeight: "700", letterSpacing: -0.4 },
  previewRole: { fontSize: 15, marginTop: 2 },
  presets: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 18,
    paddingHorizontal: 2,
  },
  section: { marginBottom: 22 },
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
    minHeight: 88,
    lineHeight: 22,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  rowField: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  rowLabel: {
    fontSize: 17,
    fontWeight: "500",
    letterSpacing: -0.2,
  },
  rowSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  switchText: { flex: 1, minWidth: 0 },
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
  swatches: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingTop: 2,
  },
  swatch: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  helpText: {
    fontSize: 13,
    lineHeight: 18,
    marginTop: 8,
  },
  linkRow: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  linkText: {
    fontSize: 17,
    fontWeight: "500",
  },
  actions: {
    gap: 10,
    marginTop: 4,
  },
  primaryButton: {
    borderRadius: 12,
    minHeight: 50,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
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
  smallButton: {
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginTop: 14,
  },
  smallButtonText: {
    fontSize: 16,
    fontWeight: "600",
  },
  missing: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  missingText: {
    fontSize: 16,
    textAlign: "center",
  },
});
