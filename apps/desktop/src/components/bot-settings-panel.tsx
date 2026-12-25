import { BotIcon, TerminalSquareIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useAgents } from "@/agents/agent-provider";
import {
  BOT_TOOL_OPTIONS,
  getBotSettings,
  useBotSettings,
  type BotTool,
} from "@/agents/bot-settings";
import { Input } from "@/components/ui/input";
import { ContextMenu } from "@/components/ui/context-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { isActiveComposioStatus } from "@/agents/composio-status";
import { AvatarEditor } from "@/agents/avatar-editor";
import { useAvatarExtras } from "@/agents/avatar-extras";
import { RuntimeModelPicker } from "@/agents/model-sidebar";
import type { CLIBackendId } from "@/agents/cli-options";

export function BotSettingsPanel({ initialAgentId, hideProfileList }: { initialAgentId?: string; hideProfileList?: boolean }) {
  const { agents, activeAgent, selectAgent, updateAgentColor, updateAgentBody, updateAgentBot, updateAgentModel, updateAgentRuntime, updateAgentChiefOfStaff, duplicateAgent, deleteAgent } =
    useAgents();
  const [selectedBotAgentId, setSelectedBotAgentId] = useState<string | null>(initialAgentId ?? null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const editingAgent = selectedBotAgentId ? agents.find((a) => a.id === selectedBotAgentId) ?? activeAgent : activeAgent;
  const settings = useBotSettings(editingAgent);
  const extras = useAvatarExtras((state) => state.extras[editingAgent.id]);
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
        <div className="grid gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
            Bots
          </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {profiles.map((agent) => {
            const bot = getBotSettings(agent);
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
                  className={`border p-2 text-left text-xs ${editingAgent.id === agent.id ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}
                >
                  <span className="block truncate text-foreground">
                    {agent.name}
                  </span>
                  <span className="text-primary">
                    /{bot.command}
                    {bot.exposeApi ? " · api" : ""}
                    {agent.isChiefOfStaff ? " · chief" : ""}
                  </span>
                </button>
              </ContextMenu>
            );
          })}
        </div>
        </div>
      )}

      <div className="flex items-start gap-3 rounded-md border border-border bg-card p-4">
        <BotIcon className="mt-0.5 size-5 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold">{editingAgent.name}</h3>
              <p className="text-xs text-muted-foreground">
                Every agent is a bot — invoke it by name or /{settings.command}{" "}
                and it runs with these tools and permissions.
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={settings.exposeApi}
                onChange={(event) =>
                  update({ exposeApi: event.target.checked })
                }
                className="size-4 accent-primary"
              />
              Expose API
            </label>
          </div>
          {settings.exposeApi && (
            <p className="mt-2 font-mono text-[10px] text-muted-foreground">
              /bot/{settings.command}/v1/chat/completions · /v1/responses · /v1/models
            </p>
          )}
        </div>
      </div>

      <fieldset className="grid gap-2 border border-border p-3">
        <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
          Runtime and model
        </legend>
        <div className="flex h-[20rem] overflow-hidden rounded-lg border border-border/60">
          <RuntimeModelPicker
            key={editingAgent.id}
            value={{ cli: editingAgent.cli, model: editingAgent.model }}
            onSelect={selectRuntimeModel}
            note={`Changes apply immediately to ${editingAgent.name}.`}
            className="flex min-h-0 flex-1"
          />
        </div>
      </fieldset>

      <div className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Bot avatar</span>
        <AvatarEditor
          body={editingAgent.body}
          color={editingAgent.color}
          avatarUrl={extras?.avatarUrl ?? null}
          expression={extras?.expression ?? null}
          onBody={(body) => updateAgentBody(editingAgent.id, body)}
          onColor={(color) => void updateAgentColor(editingAgent.id, color)}
          onAvatarUrl={(avatarUrl) =>
            useAvatarExtras.getState().setAvatarUrl(editingAgent.id, avatarUrl)
          }
          onExpression={(expression) =>
            useAvatarExtras.getState().setExpression(editingAgent.id, expression)
          }
        />
      </div>

      <fieldset className="grid gap-2 border border-border p-3">
        <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
          Team leadership
        </legend>
        <label className="flex cursor-pointer items-start gap-3">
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
          />
          <span className="grid gap-0.5">
            <span className="text-xs text-foreground">Chief of Staff</span>
            <span className="text-[11px] font-normal text-muted-foreground">
              This bot coordinates the team and can delegate tasks to other bots.
              Only one bot can lead the team; delegation works with Codex,
              Claude, and OpenCode.
            </span>
          </span>
        </label>
      </fieldset>

      <fieldset className="grid gap-2 border border-border p-3">
        <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
          Tool access
        </legend>
        {BOT_TOOL_OPTIONS.map((tool) => (
          <label
            key={tool.id}
            className="flex cursor-pointer items-start gap-3"
          >
            <input
              type="checkbox"
              checked={settings.allowedTools.includes(tool.id)}
              onChange={(event) => toggleTool(tool.id, event.target.checked)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="grid gap-0.5">
              <span className="text-xs text-foreground">
                {tool.label}
              </span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {tool.description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset className="grid gap-2 border border-border p-3">
        <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
          Permissions
        </legend>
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
        ).map(([value, label, description]) => (
          <label key={value} className="flex cursor-pointer items-start gap-3">
            <input
              type="radio"
              name={`permission-mode-${editingAgent.id}`}
              checked={settings.permissionMode === value}
              onChange={() => update({ permissionMode: value })}
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="grid gap-0.5">
              <span className="text-xs">{label}</span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <label className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Allowed Composio tools</span>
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
          className="font-mono"
        />
        <span className="text-[10px] text-muted-foreground">
          Comma-separated tool slugs. Use * for every tool in the bot&apos;s
          connected apps.
        </span>
      </label>

      <fieldset className="grid gap-2 border border-border p-3">
        <legend className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground">
          Connected apps
        </legend>
        {connectedApps.map((app) => (
          <label key={app} className="flex cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={selectedApps.includes(app)}
              onChange={(event) => toggleApp(app, event.target.checked)}
              className="size-4 accent-primary"
            />
            <span className="text-xs capitalize">
              {app.replaceAll("_", " ")}
            </span>
          </label>
        ))}
        {!connectedApps.length && !connectionError && (
          <p className="text-xs text-muted-foreground">
            No authenticated Composio apps are available.
          </p>
        )}
        {connectionError && (
          <p role="alert" className="text-xs text-destructive">
            {connectionError}
          </p>
        )}
      </fieldset>

      <label className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Allowed MCP servers</span>
        <Input
          aria-label="Allowed MCP servers"
          value={settings.allowedMcpServers.join(", ")}
          onChange={(event) =>
            update({
              allowedMcpServers: event.target.value
                .split(",")
                .map((value) => value.trim())
                .filter(Boolean),
            })
          }
          placeholder="github, filesystem"
          className="font-mono"
        />
        <span className="text-[10px] text-muted-foreground">
          Server IDs are passed only to runtimes that provide those MCP servers.
        </span>
      </label>

      <label className="grid gap-1.5 text-xs font-medium">
        <span className="flex items-center gap-2 text-muted-foreground">
          <TerminalSquareIcon className="size-4" /> Command name
        </span>
        <div className="flex items-center border border-input bg-background px-2 focus-within:border-ring">
          <span className="font-mono text-sm text-primary">/</span>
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
            className="border-0 px-1 font-mono focus-visible:ring-0"
          />
        </div>
      </label>

      <label className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Bot instructions</span>
        <textarea
          aria-label="Bot instructions"
          value={settings.instructions}
          onChange={(event) => update({ instructions: event.target.value })}
          rows={7}
          className="resize-y border border-input bg-background p-3 font-mono text-sm leading-relaxed outline-none focus:border-ring"
        />
      </label>

      <p className="border-l-2 border-primary pl-3 font-mono text-xs text-muted-foreground">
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
