import {
  ActivityIcon,
  BellIcon,
  CpuIcon,
  CrownIcon,
  GlobeIcon,
  LoaderCircleIcon,
  MessagesSquareIcon,
  MonitorIcon,
  ServerIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAgents } from "@/agents/agent-provider";
import { useAgentGroups } from "@/agents/agent-groups";
import { AgentAvatar } from "@/agents/agent-activity";
import { useBotSettings } from "@/agents/bot-settings";
import { mcpServerTarget } from "@/agents/mcp-servers";
import { useMcpServers } from "@/agents/use-mcp-servers";
import {
  AgentComputerSection,
  AgentRoutines,
} from "@/agents/agent-desktop-panel";
import { ModelSidebarContent } from "@/agents/model-sidebar";
import { TaskActivityContent } from "@/agents/task-activity-sidebar";
import {
  ThreadListItems,
  ThreadListNew,
  ThreadListRoot,
} from "@/components/thread-list";
import { AgentBrowserPanel } from "@/components/in-app-browser";

const ASSISTANT_TABS = [
  { id: "threads", label: "threads", Icon: MessagesSquareIcon },
  { id: "desktop", label: "desktop", Icon: MonitorIcon },
  { id: "browser", label: "browser", Icon: GlobeIcon },
  { id: "model", label: "model", Icon: CpuIcon },
  { id: "mcp", label: "mcp", Icon: ServerIcon },
  { id: "reminders", label: "reminders", Icon: BellIcon },
  { id: "activity", label: "activity", Icon: ActivityIcon },
] as const;

export type AssistantTab = (typeof ASSISTANT_TABS)[number]["id"];

function ThreadsTab() {
  const { agents, activeAgent, selectAgent } = useAgents();
  const { activeGroup, clearActiveGroup } = useAgentGroups();
  return (
    <div className="grid h-full min-h-0 grid-cols-[190px_1fr]">
      <div className="overflow-y-auto border-r border-border/60 p-2">
        <p className="px-2 py-1.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
          assistants
        </p>
        <div className="grid gap-1">
          {agents.map((agent) => {
            const active = agent.id === activeAgent.id && !activeGroup;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  clearActiveGroup();
                  selectAgent(agent.id);
                }}
                className={cn(
                  "flex items-center gap-2 rounded-xl border px-2 py-2 text-left text-xs transition-colors",
                  active
                    ? "border-brand/40 bg-brand/5 text-foreground"
                    : "border-transparent text-muted-foreground hover:border-border/60 hover:bg-muted/40 hover:text-foreground",
                )}
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-muted/50 ring-1 ring-border/40">
                  <AgentAvatar
                    agentId={agent.id}
                    body={agent.body}
                    color={agent.color}
                    className="size-5"
                  />
                </span>
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                {agent.isChiefOfStaff && (
                  <CrownIcon className="size-3 shrink-0 text-brand" />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="min-w-0 overflow-y-auto p-2">
        <div className="flex items-center justify-between px-2 py-1.5">
          <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            <span className="size-1.5 rounded-full bg-brand" />
            threads · {activeGroup?.name ?? activeAgent.name}
          </p>
        </div>
        <ThreadListRoot>
          <ThreadListNew className="mb-1 h-8 rounded-xl text-xs" />
          <ThreadListItems />
        </ThreadListRoot>
      </div>
    </div>
  );
}

function DesktopTab() {
  const { activeAgent } = useAgents();
  return (
    <div className="h-full overflow-y-auto p-3">
      <div className="grid gap-4">
        <AgentComputerSection agent={activeAgent} />
      </div>
    </div>
  );
}

function BrowserTab() {
  return (
    <div className="h-full min-h-0">
      <AgentBrowserPanel />
    </div>
  );
}

function ModelTab() {
  return (
    <div className="flex h-full min-h-0">
      <ModelSidebarContent />
    </div>
  );
}

function McpTab() {
  const { activeAgent, updateAgentBot } = useAgents();
  const { servers, loading, error } = useMcpServers();
  const settings = useBotSettings(activeAgent);
  const toggleServer = (serverId: string, enabled: boolean): void => {
    void updateAgentBot(activeAgent.id, {
      allowedMcpServers: enabled
        ? Array.from(new Set([...settings.allowedMcpServers, serverId]))
        : settings.allowedMcpServers.filter((item) => item !== serverId),
    });
  };

  return (
    <div className="grid h-full min-h-0 content-start gap-3 overflow-y-auto p-3">
      <div className="flex items-start gap-2.5 rounded-2xl border border-border/60 bg-card/60 p-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
          <ServerIcon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold">
            MCP servers for {activeAgent.name}
          </p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
            Pick the custom servers this agent can use. Add or edit server
            definitions in Settings → MCP servers.
          </p>
        </div>
      </div>
      {loading && servers.length === 0 && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-border/50 bg-muted/15 py-6 text-xs text-muted-foreground">
          <LoaderCircleIcon className="size-3.5 animate-spin" />
          Loading MCP servers…
        </div>
      )}
      {!loading && servers.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border/70 bg-muted/15 px-4 py-6 text-center text-xs text-muted-foreground">
          No custom MCP servers configured yet.
        </div>
      )}
      {servers.map((server) => {
        const allowed = settings.allowedMcpServers.includes(server.id);
        return (
          <label
            key={server.id}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition-colors",
              allowed
                ? "border-brand/40 bg-brand/5"
                : "border-border/60 bg-card/50 hover:bg-muted/30",
            )}
          >
            <input
              type="checkbox"
              checked={allowed}
              onChange={(event) =>
                toggleServer(server.id, event.target.checked)
              }
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium">{server.name}</span>
                <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                  {server.transport}
                </span>
                {!server.enabled && (
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] text-muted-foreground">
                    disabled
                  </span>
                )}
              </span>
              <span className="mt-1 block truncate font-mono text-[10px] text-muted-foreground">
                {mcpServerTarget(server) || "No target set"}
              </span>
            </span>
          </label>
        );
      })}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function RemindersTab() {
  const { activeAgent } = useAgents();
  return (
    <div className="h-full overflow-y-auto p-3">
      <AgentRoutines agent={activeAgent} />
    </div>
  );
}

function ActivityTab() {
  return (
    <div className="h-full overflow-y-auto">
      <TaskActivityContent />
    </div>
  );
}

export function AssistantPanel({
  tab,
  onTabChange,
}: Readonly<{
  tab: AssistantTab;
  onTabChange: (tab: AssistantTab) => void;
}>) {
  return (
    <div className="flex min-h-0 flex-col">
      <div
        role="tablist"
        aria-label="Assistant panel"
        className="flex flex-wrap gap-1 border-b border-border/60 px-2.5 py-2"
      >
        {ASSISTANT_TABS.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(id)}
              className={cn(
                "flex h-7 items-center gap-1.5 rounded-full px-2.5 font-mono text-[11px] transition-colors",
                active
                  ? "bg-brand/10 text-brand ring-1 ring-brand/20"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" className="h-[min(74vh,44rem)] min-h-0">
        {tab === "threads" && <ThreadsTab />}
        {tab === "desktop" && <DesktopTab />}
        {tab === "browser" && <BrowserTab />}
        {tab === "model" && <ModelTab />}
        {tab === "mcp" && <McpTab />}
        {tab === "reminders" && <RemindersTab />}
        {tab === "activity" && <ActivityTab />}
      </div>
    </div>
  );
}
