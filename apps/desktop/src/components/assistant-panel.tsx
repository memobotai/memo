import {
  ActivityIcon,
  BellIcon,
  CpuIcon,
  MessagesSquareIcon,
  MonitorIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAgents } from "@/agents/agent-provider";
import { useAgentGroups } from "@/agents/agent-groups";
import { AgentAvatar } from "@/agents/agent-activity";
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

const ASSISTANT_TABS = [
  { id: "threads", label: "Threads", Icon: MessagesSquareIcon },
  { id: "desktop", label: "Desktop", Icon: MonitorIcon },
  { id: "model", label: "Model", Icon: CpuIcon },
  { id: "reminders", label: "Reminders", Icon: BellIcon },
  { id: "activity", label: "Activity", Icon: ActivityIcon },
] as const;

export type AssistantTab = (typeof ASSISTANT_TABS)[number]["id"];

function ThreadsTab() {
  const { agents, activeAgent, selectAgent } = useAgents();
  const { activeGroup, clearActiveGroup } = useAgentGroups();
  return (
    <div className="grid max-h-[60vh] min-h-0 grid-cols-[150px_1fr]">
      <div className="overflow-y-auto border-r border-border/60 bg-muted/20 p-2">
        <p className="px-2 py-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
          Assistants
        </p>
        <div className="grid gap-1">
          {agents.map((agent) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => {
                clearActiveGroup();
                selectAgent(agent.id);
              }}
              className={cn(
                "flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs",
                agent.id === activeAgent.id
                  ? "bg-accent text-accent-foreground"
                  : "hover:bg-muted",
              )}
            >
              <AgentAvatar
                agentId={agent.id}
                body={agent.body}
                color={agent.color}
                className="mx-0.5 size-5"
              />
              <span className="truncate">{agent.name}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="min-w-0 overflow-y-auto p-2">
        <div className="flex items-center justify-between px-2 py-1.5">
          <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {activeGroup?.name ?? activeAgent.name} threads
          </p>
        </div>
        <ThreadListRoot>
          <ThreadListNew className="mb-1 h-8 text-xs" />
          <ThreadListItems />
        </ThreadListRoot>
      </div>
    </div>
  );
}

function DesktopTab() {
  const { activeAgent } = useAgents();
  return (
    <div className="max-h-[60vh] overflow-y-auto p-3">
      <div className="grid gap-4">
        <AgentComputerSection agent={activeAgent} />
      </div>
    </div>
  );
}

function ModelTab() {
  return (
    <div className="flex h-[24rem] min-h-0">
      <ModelSidebarContent />
    </div>
  );
}

function RemindersTab() {
  const { activeAgent } = useAgents();
  return (
    <div className="max-h-[60vh] overflow-y-auto p-3">
      <AgentRoutines agent={activeAgent} />
    </div>
  );
}

function ActivityTab() {
  return (
    <div className="max-h-[60vh] overflow-y-auto">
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
        className="flex gap-1 border-b border-border/60 px-2 py-1.5"
      >
        {ASSISTANT_TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => onTabChange(id)}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors",
              tab === id
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0">
        {tab === "threads" && <ThreadsTab />}
        {tab === "desktop" && <DesktopTab />}
        {tab === "model" && <ModelTab />}
        {tab === "reminders" && <RemindersTab />}
        {tab === "activity" && <ActivityTab />}
      </div>
    </div>
  );
}
