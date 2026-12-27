import { useEffect, useState } from "react";
import {
  BotIcon,
  CircleAlertIcon,
  CrownIcon,
  LoaderCircleIcon,
  MessageSquareTextIcon,
  ServerIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  StarIcon,
  TerminalSquareIcon,
  UserRoundIcon,
  WrenchIcon,
} from "lucide-react";
import { useAgents } from "@/agents/agent-provider";
import {
  BOT_TOOL_OPTIONS,
  getBotSettings,
  useBotSettings,
  type BotTool,
} from "@/agents/bot-settings";
import { AgentAvatar } from "@/agents/agent-activity";
import { Input } from "@/components/ui/input";
import { ContextMenu } from "@/components/ui/context-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { isActiveComposioStatus } from "@/agents/composio-status";
import { AvatarEditor } from "@/agents/avatar-editor";
import { useAvatarExtras } from "@/agents/avatar-extras";
import { RuntimeModelPicker } from "@/agents/model-sidebar";
import { RuntimeIcon } from "@/agents/runtime-icon";
import { mcpServerTarget } from "@/agents/mcp-servers";
import { useMcpServers } from "@/agents/use-mcp-servers";
import type { CLIBackendId } from "@/agents/cli-options";
import { cn } from "@/lib/utils";

type PanelTab = "profile" | "tools" | "behavior";

const PANEL_TABS: ReadonlyArray<{
  id: PanelTab;
  label: string;
  description: string;
  Icon: typeof UserRoundIcon;
}> = [
  {
    id: "profile",
    label: "Profile",
    description: "Runtime, avatar, and team role.",
    Icon: UserRoundIcon,
  },
  {
    id: "tools",
    label: "Tools",
    description: "Tool access, MCP servers, and connected apps.",
    Icon: WrenchIcon,
  },
  {
    id: "behavior",
    label: "Behavior",
    description: "Permissions, command, and instructions.",
    Icon: SlidersHorizontalIcon,
  },
];

export function BotSettingsPanel({ initialAgentId, hideProfileList }: { initialAgentId?: string; hideProfileList?: boolean }) {
  const { agents, activeAgent, selectAgent, updateAgentColor, updateAgentAvatar, updateAgentBody, updateAgentBot, updateAgentModel, updateAgentRuntime, updateAgentChiefOfStaff, duplicateAgent, deleteAgent } =
    useAgents();
  const [selectedBotAgentId, setSelectedBotAgentId] = useState<string | null>(initialAgentId ?? null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>("profile");
  const editingAgent = selectedBotAgentId ? agents.find((a) => a.id === selectedBotAgentId) ?? activeAgent : activeAgent;
  const settings = useBotSettings(editingAgent);
  const extras = useAvatarExtras((state) => state.extras[editingAgent.id]);
  const { servers: mcpServers, loading: loadingMcpServers, error: mcpError } = useMcpServers();
  const selectRuntimeModel = async (next: {
    cli: CLIBackendId;
    model: string;
  }) => {
    if (next.cli === editingAgent.cli) {
      await updateAgentModel(editingAgent.id, next.model);
    } else {
      await updateAgentRuntime(editingAgent.id, next.cli, next.model);
    }
  };
  const [connectedApps, setConnectedApps] = useState<string[]>([]);
  const [connectionError, setConnectionError] = useState("");
  const profiles = [activeAgent, ...agents].filter(
    (agent, index, values) =>
      values.findIndex((item) => item.id === agent.id) === index,
  );
  const confirmDelete = async () => {
    if (!pendingDeleteId) return;
    setDeletingId(pendingDeleteId);
    try {
      await deleteAgent(pendingDeleteId);
      setPendingDeleteId(null);
    } catch (reason) {
      window.alert(
        reason instanceof Error
          ? reason.message
          : "Could not delete the agent.",
      );
    } finally {
      setDeletingId(null);
    }
  };
  const pendingDeleteAgent = pendingDeleteId
    ? profiles.find((agent) => agent.id === pendingDeleteId)
    : undefined;
  const update = (changes: Partial<typeof settings>): void =>
    void updateAgentBot(editingAgent.id, changes);
  const toggleTool = (tool: BotTool, enabled: boolean) =>
    update({
      allowedTools: enabled
        ? [...settings.allowedTools, tool]
        : settings.allowedTools.filter((item) => item !== tool),
    });
  const toggleMcpServer = (serverId: string, enabled: boolean) =>
    update({
      allowedMcpServers: enabled
        ? Array.from(new Set([...settings.allowedMcpServers, serverId]))
        : settings.allowedMcpServers.filter((item) => item !== serverId),
    });
  const extraMcpServers = settings.allowedMcpServers.filter(
    (serverId) => !mcpServers.some((server) => server.id === serverId),
  );
  const selectedApps = settings.allowedComposioApps.includes("*")
    ? connectedApps
    : [...settings.allowedComposioApps];
  const toggleApp = (app: string, enabled: boolean) =>
    update({
      allowedComposioApps: enabled
        ? Array.from(new Set([...selectedApps, app]))
        : selectedApps.filter((item) => item !== app),
    });

  useEffect(() => {
    let active = true;
    void window.desktopApi
      .getComposioConnections()
      .then(({ data }) => {
        if (!active) return;
        setConnectedApps(
          Array.from(
            new Set(
              data
                .filter((connection) =>
                  isActiveComposioStatus(connection.status),
                )
                .map((connection) => connection.toolkit),
            ),
          ).sort(),
        );
        setConnectionError("");
      })
      .catch((reason: unknown) => {
        if (active)
          setConnectionError(
            reason instanceof Error
              ? reason.message
              : "Could not load connected apps.",
          );
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="grid gap-4">
      {!hideProfileList && (
        <section className="grid gap-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Bots
            </span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              {profiles.length}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {profiles.map((agent) => {
              const bot = getBotSettings(agent);
              const selected = editingAgent.id === agent.id;
              return (
                <ContextMenu
                  key={agent.id}
                  items={[
                    {
                      label: "Edit settings",
                      onClick: () => {
                        setSelectedBotAgentId(agent.id);
                        selectAgent(agent.id);
                      },
                    },
                    {
                      label: agent.isChiefOfStaff
                        ? "Current Chief of Staff"
                        : "Make Chief of Staff",
                      onClick: () => {
                        void updateAgentChiefOfStaff(agent.id, true).catch(
                          (reason: unknown) =>
                            window.alert(
                              reason instanceof Error
                                ? reason.message
                                : "Could not update the Chief of Staff.",
                            ),
                        );
                      },
                      disabled: agent.isChiefOfStaff || agent.id === "memo",
                    },
                    {
                      label: "Duplicate",
                      onClick: () =>
                        void duplicateAgent(agent.id).catch((reason: unknown) =>
                          window.alert(
                            reason instanceof Error
                              ? reason.message
                              : "Could not duplicate the agent.",
                          ),
                        ),
                    },
                    {
                      label: "Delete",
                      onClick: () => setPendingDeleteId(agent.id),
                      disabled: agent.builtIn,
                      destructive: true,
                    },
                  ]}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedBotAgentId(agent.id);
                      selectAgent(agent.id);
                    }}
                    className={cn(
                      "flex items-center gap-2.5 rounded-2xl border p-2.5 text-left text-xs transition-colors",
                      selected
                        ? "border-brand/50 bg-brand/10"
                        : "border-border/60 bg-card/60 hover:border-border hover:bg-muted/50",
                    )}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/60 ring-1 ring-border/50">
                      <AgentAvatar
                        agentId={agent.id}
                        body={agent.body}
                        color={agent.color}
                        className="size-7"
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1">
                        <span className="block truncate font-medium text-foreground">
                          {agent.name}
                        </span>
                        {agent.isChiefOfStaff && (
                          <StarIcon className="size-3 shrink-0 text-brand" />
                        )}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted-foreground">
                        /{bot.command}
                        {bot.exposeApi ? " · api" : ""}
                      </span>
                    </span>
                  </button>
                </ContextMenu>
              );
            })}
          </div>
        </section>
      )}

      <section className="relative overflow-hidden rounded-2xl border border-border/60 bg-card/80 p-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-10 size-32 rounded-full bg-brand/10 blur-2xl"
        />
        <div className="relative flex items-start gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-muted/60 ring-1 ring-border/60">
            <AgentAvatar
              agentId={editingAgent.id}
              body={editingAgent.body}
              color={editingAgent.color}
              className="size-9"
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-sm font-semibold">
                {editingAgent.name}
              </h3>
              {editingAgent.isChiefOfStaff && (
                <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-medium text-brand ring-1 ring-brand/15">
                  <CrownIcon className="size-3" /> Chief of Staff
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-muted/70 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                /{settings.command}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {editingAgent.role}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Every agent is a bot — invoke it by name or /{settings.command}{" "}
              and it runs with these tools and permissions.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/30 px-2 py-0.5 text-[10px] text-muted-foreground">
                <RuntimeIcon
                  runtime={editingAgent.cli}
                  className="size-4 rounded p-0.5"
                />
                {editingAgent.cli}
              </span>
              <span className="max-w-[16rem] truncate rounded-full border border-border/60 bg-muted/30 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                {editingAgent.model}
              </span>
            </div>
          </div>
          <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-border/60 bg-muted/25 px-2.5 py-1 text-[11px] font-medium">
            <input
              type="checkbox"
              checked={settings.exposeApi}
              onChange={(event) =>
                update({ exposeApi: event.target.checked })
              }
              className="size-3.5 accent-primary"
            />
            Expose API
          </label>
        </div>
        {settings.exposeApi && (
          <p className="relative mt-3 rounded-xl bg-muted/40 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground">
            /bot/{settings.command}/v1/chat/completions · /v1/responses ·
            /v1/models
          </p>
        )}
      </section>

      <div
        role="tablist"
        aria-label="Bot settings sections"
        className="flex flex-wrap gap-1 rounded-2xl border border-border/60 bg-muted/25 p-1"
      >
        {PANEL_TABS.map((item) => {
          const Icon = item.Icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              title={item.description}
              onClick={() => setTab(item.id)}
              className={cn(
                "flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "bg-card text-foreground shadow-sm ring-1 ring-border/50"
                  : "text-muted-foreground hover:bg-card/50 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === "profile" && (
        <div role="tabpanel" className="grid gap-4">
          <fieldset className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <legend className="px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Runtime and model
            </legend>
            <div className="flex h-[20rem] overflow-hidden rounded-xl border border-border/60">
              <RuntimeModelPicker
                key={editingAgent.id}
                value={{ cli: editingAgent.cli, model: editingAgent.model }}
                onSelect={selectRuntimeModel}
                note={`Changes apply immediately to ${editingAgent.name}.`}
                className="flex min-h-0 flex-1"
              />
            </div>
          </fieldset>

          <fieldset className="grid gap-2.5 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <legend className="px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Team leadership
            </legend>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border/50 bg-muted/20 p-3 transition-colors hover:bg-muted/40">
              <input
                type="checkbox"
                checked={editingAgent.isChiefOfStaff === true}
                disabled={editingAgent.id === "memo"}
                onChange={(event) =>
                  void updateAgentChiefOfStaff(
                    editingAgent.id,
                    event.target.checked,
                  ).catch((reason: unknown) =>
                    window.alert(
                      reason instanceof Error
                        ? reason.message
                        : "Could not update the Chief of Staff.",
                    ),
                  )
                }
                className="mt-0.5 size-4 accent-primary"
              />
              <span className="grid gap-0.5">
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <StarIcon className="size-3.5 text-brand" />
                  Chief of Staff
                </span>
                <span className="text-[11px] font-normal leading-5 text-muted-foreground">
                  This bot coordinates the team and can delegate tasks to other
                  bots. Only one bot can lead the team; delegation works with
                  Codex, Claude, and OpenCode.
                </span>
              </span>
            </label>
          </fieldset>

          <section className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Bot avatar
            </span>
            <AvatarEditor
              body={editingAgent.body}
              color={editingAgent.color}
              avatarUrl={extras?.avatarUrl ?? null}
              expression={extras?.expression ?? null}
              onBody={(body) => updateAgentBody(editingAgent.id, body)}
              onColor={(color) => void updateAgentColor(editingAgent.id, color)}
              onAvatarUrl={(avatarUrl) => {
                void updateAgentAvatar(editingAgent.id, avatarUrl).catch(
                  (reason: unknown) =>
                    window.alert(
                      reason instanceof Error
                        ? reason.message
                        : "Could not save the avatar.",
                    ),
                );
              }}
              onExpression={(expression) =>
                useAvatarExtras.getState().setExpression(editingAgent.id, expression)
              }
            />
          </section>
        </div>
      )}

      {tab === "tools" && (
        <div role="tabpanel" className="grid gap-4">
          <fieldset className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <legend className="px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Tool access
            </legend>
            <div className="grid gap-2">
              {BOT_TOOL_OPTIONS.map((tool) => {
                const enabled = settings.allowedTools.includes(tool.id);
                return (
                  <label
                    key={tool.id}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                      enabled
                        ? "border-brand/40 bg-brand/5"
                        : "border-border/50 bg-muted/15 hover:bg-muted/35",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(event) =>
                        toggleTool(tool.id, event.target.checked)
                      }
                      className="mt-0.5 size-4 accent-primary"
                    />
                    <span className="grid gap-0.5">
                      <span className="text-xs font-medium text-foreground">
                        {tool.label}
                      </span>
                      <span className="text-[11px] font-normal text-muted-foreground">
                        {tool.description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset
            aria-label="Allowed MCP servers"
            className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5"
          >
            <legend className="flex items-center gap-1.5 px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <ServerIcon className="size-3.5" /> Allowed MCP servers
            </legend>
            <p className="text-[11px] leading-5 text-muted-foreground">
              Server IDs are passed only to runtimes that provide those MCP
              servers. Manage custom servers in Settings → MCP servers.
            </p>
            {loadingMcpServers && mcpServers.length === 0 && (
              <span className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-3.5 animate-spin" />
                Loading MCP servers…
              </span>
            )}
            {!loadingMcpServers && mcpServers.length === 0 && (
              <div className="rounded-xl border border-dashed border-border/70 bg-muted/15 px-3 py-3 text-[11px] leading-5 text-muted-foreground">
                No custom MCP servers yet. Add a server in Settings → MCP
                servers, then allow it here.
              </div>
            )}
            {mcpServers.length > 0 && (
              <div className="grid gap-1.5">
                {mcpServers.map((server) => {
                  const allowed = settings.allowedMcpServers.includes(
                    server.id,
                  );
                  return (
                    <label
                      key={server.id}
                      className={cn(
                        "flex cursor-pointer items-start gap-3 rounded-xl border p-2.5 transition-colors",
                        allowed
                          ? "border-brand/40 bg-brand/5"
                          : "border-border/50 bg-muted/15 hover:bg-muted/35",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={allowed}
                        onChange={(event) =>
                          toggleMcpServer(server.id, event.target.checked)
                        }
                        className="mt-0.5 size-4 accent-primary"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-medium text-foreground">
                            {server.name}
                          </span>
                          <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                            {server.id}
                          </span>
                          <span className="rounded-full bg-brand/10 px-1.5 py-0.5 text-[9px] font-medium uppercase text-brand">
                            {server.transport}
                          </span>
                          {!server.enabled && (
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                              disabled
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                          {mcpServerTarget(server) || "No target set"}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            {extraMcpServers.length > 0 && (
              <div className="grid gap-1.5">
                <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                  Other server IDs
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {extraMcpServers.map((serverId) => (
                    <button
                      key={serverId}
                      type="button"
                      onClick={() => toggleMcpServer(serverId, false)}
                      title={`Remove ${serverId}`}
                      className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/30 px-2 py-1 font-mono text-[10px] text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                    >
                      {serverId} ×
                    </button>
                  ))}
                </div>
              </div>
            )}
            {mcpError && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-[11px] text-destructive"
              >
                <CircleAlertIcon className="size-3" /> {mcpError}
              </p>
            )}
          </fieldset>

          <fieldset className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <legend className="px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Connected apps
            </legend>
            {connectedApps.length === 0 &&
              !connectionError && (
                <p className="text-xs text-muted-foreground">
                  No authenticated Composio apps are available.
                </p>
              )}
            <div className="grid gap-1.5">
              {connectedApps.map((app) => (
                <label
                  key={app}
                  className="flex cursor-pointer items-center gap-3 rounded-xl border border-border/50 bg-muted/15 px-3 py-2 hover:bg-muted/35"
                >
                  <input
                    type="checkbox"
                    checked={selectedApps.includes(app)}
                    onChange={(event) =>
                      toggleApp(app, event.target.checked)
                    }
                    className="size-4 accent-primary"
                  />
                  <span className="text-xs capitalize">
                    {app.replaceAll("_", " ")}
                  </span>
                </label>
              ))}
            </div>
            {connectionError && (
              <p role="alert" className="text-xs text-destructive">
                {connectionError}
              </p>
            )}
          </fieldset>
        </div>
      )}

      {tab === "behavior" && (
        <div role="tabpanel" className="grid gap-4">
          <fieldset className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <legend className="flex items-center gap-1.5 px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              <ShieldCheckIcon className="size-3.5" /> Permissions
            </legend>
            <div className="grid gap-2">
              {(
                [
                  [
                    "full_access",
                    "Full access",
                    "Allow desktop control without asking.",
                  ],
                  [
                    "approve_for_me",
                    "Approve for me",
                    "Ask before desktop control.",
                  ],
                  [
                    "always_ask",
                    "Always ask",
                    "Ask before every desktop control session.",
                  ],
                ] as const
              ).map(([value, label, description]) => {
                const selected = settings.permissionMode === value;
                return (
                  <label
                    key={value}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors",
                      selected
                        ? "border-brand/40 bg-brand/5"
                        : "border-border/50 bg-muted/15 hover:bg-muted/35",
                    )}
                  >
                    <input
                      type="radio"
                      name={`permission-mode-${editingAgent.id}`}
                      checked={selected}
                      onChange={() => update({ permissionMode: value })}
                      className="mt-0.5 size-4 accent-primary"
                    />
                    <span className="grid gap-0.5">
                      <span className="text-xs font-medium">{label}</span>
                      <span className="text-[11px] font-normal text-muted-foreground">
                        {description}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <section className="grid gap-3 rounded-2xl border border-border/60 bg-card/50 p-3.5">
            <label className="grid gap-1.5 text-xs font-medium">
              <span className="text-muted-foreground">
                Allowed Composio tools
              </span>
              <Input
                aria-label="Allowed Composio tools"
                value={settings.allowedComposioTools.join(", ")}
                onChange={(event) =>
                  update({
                    allowedComposioTools: event.target.value
                      .split(",")
                      .map((value) => value.trim().toUpperCase())
                      .filter(Boolean),
                  })
                }
                placeholder="*, GITHUB_CREATE_ISSUE"
                className="rounded-xl font-mono"
              />
              <span className="text-[10px] font-normal text-muted-foreground">
                Comma-separated tool slugs. Use * for every tool in the bot&apos;s
                connected apps.
              </span>
            </label>

            <label className="grid gap-1.5 text-xs font-medium">
              <span className="flex items-center gap-2 text-muted-foreground">
                <TerminalSquareIcon className="size-4" /> Command name
              </span>
              <div className="flex items-center rounded-xl border border-input bg-background px-2 focus-within:border-ring">
                <span className="font-mono text-sm text-brand">/</span>
                <Input
                  aria-label="Bot command name"
                  value={settings.command}
                  onChange={(event) =>
                    update({
                      command: event.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9-]/g, ""),
                    })
                  }
                  className="border-0 bg-transparent px-1 font-mono focus-visible:ring-0"
                />
              </div>
            </label>

            <label className="grid gap-1.5 text-xs font-medium">
              <span className="flex items-center gap-2 text-muted-foreground">
                <MessageSquareTextIcon className="size-4" /> Bot instructions
              </span>
              <textarea
                aria-label="Bot instructions"
                value={settings.instructions}
                onChange={(event) => update({ instructions: event.target.value })}
                rows={7}
                className="resize-y rounded-xl border border-input bg-background p-3 font-mono text-xs leading-relaxed outline-none focus:border-ring"
              />
            </label>
          </section>
        </div>
      )}

      <p className="flex items-start gap-2 rounded-2xl border border-border/50 bg-muted/25 px-3 py-2.5 font-mono text-[11px] leading-5 text-muted-foreground">
        <BotIcon className="mt-0.5 size-3.5 shrink-0 text-brand" />
        {`ACTIVE ${editingAgent.name} /${settings.command || "bot"} · runs with ${editingAgent.cli} · ${editingAgent.model}${settings.exposeApi ? " · api exposed" : ""}`}
      </p>
      <ConfirmDialog
        open={pendingDeleteId !== null}
        onOpenChange={(open) => {
          if (!open && deletingId === null) setPendingDeleteId(null);
        }}
        title="Delete bot"
        description={
          pendingDeleteAgent
            ? `Delete "${pendingDeleteAgent.name}"? This cannot be undone.`
            : ""
        }
        busy={pendingDeleteId !== null && deletingId === pendingDeleteId}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
