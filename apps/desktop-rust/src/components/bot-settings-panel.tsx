import { BotIcon, TerminalSquareIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useAgents } from "@/agents/agent-provider";
import {
  BOT_TOOL_OPTIONS,
  getBotSettings,
  saveBotSettings,
  useBotSettings,
  type BotTool,
} from "@/agents/bot-settings";
import { Input } from "@/components/ui/input";
import { ContextMenu } from "@/components/ui/context-menu";
import { isActiveComposioStatus } from "@/agents/composio-status";
import { agentColorHex } from "@/agents/agent-color";
import { MASCOT_BODIES, type MascotBodyId } from "@/agents/mascot-bodies";
import { MascotAvatar } from "@/agents/mascot-body";

export function BotSettingsPanel({ initialAgentId, hideProfileList }: { initialAgentId?: string; hideProfileList?: boolean }) {
  const { agents, activeAgent, selectAgent, updateAgentColor, updateAgentBody } =
    useAgents();
  const [selectedBotAgentId, setSelectedBotAgentId] = useState<string | null>(initialAgentId ?? null);
  const editingAgent = selectedBotAgentId ? agents.find((a) => a.id === selectedBotAgentId) ?? activeAgent : activeAgent;
  const settings = useBotSettings(editingAgent.id, editingAgent.name);
  const [connectedApps, setConnectedApps] = useState<string[]>([]);
  const [connectionError, setConnectionError] = useState("");
  const profiles = [activeAgent, ...agents].filter(
    (agent, index, values) =>
      values.findIndex((item) => item.id === agent.id) === index,
  );
  const update = (changes: Partial<typeof settings>) =>
    saveBotSettings(editingAgent.id, { ...settings, ...changes });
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
    <section className="grid gap-4">
      {!hideProfileList && (
        <div className="grid gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-muted-foreground">
            Bots
          </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {profiles.map((agent) => {
            const bot = getBotSettings(agent.id, agent.name);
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
                    label: "Duplicate",
                    onClick: () => {
                      // Duplicate logic would go here
                      console.log("Duplicate bot:", agent.id);
                    },
                  },
                  {
                    label: "Delete",
                    onClick: () => {
                      // Delete logic would go here
                      console.log("Delete bot:", agent.id);
                    },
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
                    {bot.name}
                  </span>
                  <span
                    className={
                      bot.enabled ? "text-primary" : "text-muted-foreground"
                    }
                  >
                    {bot.enabled ? "Enabled" : "Disabled"} · /{bot.command}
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
              <h3 className="text-sm font-semibold">{editingAgent.name} bot</h3>
              <p className="text-xs text-muted-foreground">
                Apply persistent bot behavior to every conversation with this
                agent.
              </p>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(event) => update({ enabled: event.target.checked })}
                className="size-4 accent-primary"
              />
              Enabled
            </label>
          </div>
        </div>
      </div>

      <label className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Bot name</span>
        <Input
          aria-label="Bot name"
          value={settings.name}
          onChange={(event) => update({ name: event.target.value })}
          placeholder="Builder"
          className="font-mono"
        />
        <span className="font-mono text-[10px] text-muted-foreground">
          CLI: /bot &quot;{settings.name || "name"}&quot;
        </span>
      </label>

      <div className="grid gap-1.5 text-xs font-medium">
        <span className="text-muted-foreground">Bot avatar</span>
        <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
          {Object.values(MASCOT_BODIES).map((body) => (
            <button
              key={body.id}
              type="button"
              onClick={() => {
                update({ body: body.id });
                updateAgentBody(editingAgent.id, body.id);
              }}
              className={`flex flex-col items-center gap-1 rounded-lg border p-2 text-xs transition-colors ${
                editingAgent.body === body.id
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border hover:bg-muted text-muted-foreground"
              }`}
              title={body.name}
            >
              <MascotAvatar body={body.id} color={editingAgent.color} />
              <span className="text-[10px]">{body.name}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 pt-1 font-normal">
          <input
            type="color"
            aria-label="Shape color"
            value={agentColorHex(editingAgent.color)}
            onChange={(event) =>
              void updateAgentColor(editingAgent.id, event.target.value)
            }
            className="h-8 w-12 cursor-pointer rounded-md border border-input bg-background p-1"
          />
          <span className="text-[11px] text-muted-foreground">
            Shape color
          </span>
          <button
            type="button"
            onClick={() =>
              void updateAgentColor(editingAgent.id, "var(--primary)")
            }
            className="ml-auto text-[10px] text-muted-foreground underline-offset-2 hover:underline"
          >
            Use theme
          </button>
        </div>
      </div>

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
        {settings.enabled
          ? `ACTIVE ${settings.name || "bot"} /${settings.command || "bot"} · runs with ${editingAgent.cli} · ${editingAgent.model}`
          : "INACTIVE · enable bot mode to add these instructions to each run"}
      </p>
    </section>
  );
}
