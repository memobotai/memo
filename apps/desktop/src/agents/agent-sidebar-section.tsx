import { useState } from "react";
import { LoaderCircleIcon, Trash2Icon, UsersIcon } from "lucide-react";
import { CreateAgentDialog } from "@/agents/create-agent-dialog";
import { useAgents } from "@/agents/agent-provider";
import type { AgentProfile } from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import { CreateAgentGroupDialog } from "@/agents/create-agent-group-dialog";
import { EditAgentGroupDialog } from "@/agents/edit-agent-group-dialog";
import { useAgentGroups } from "@/agents/agent-groups";
import { useBotSettings } from "@/agents/bot-settings";
import { useWorkspaceStatus } from "@/agents/workspace-status";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { ContextMenu } from "@/components/ui/context-menu";
import { BotSettingsDialog } from "@/components/bot-settings-dialog";

function BotStatus({ agent }: Readonly<{ agent: AgentProfile }>) {
  const bot = useBotSettings(agent);
  return (
    <span className="ml-2 rounded-md border border-primary/40 px-1 text-[9px] font-medium text-primary">
      /{bot.command}
      {bot.exposeApi ? " · api" : ""}
    </span>
  );
}

function WorkspaceStatusBadge({ scope }: Readonly<{ scope: string }>) {
  const status = useWorkspaceStatus((state) => state.statuses[scope]);
  if (!status || (status.running === 0 && status.unread === 0)) return null;
  if (status.running > 0) {
    return <span className="ml-auto flex items-center gap-1 text-[10px] text-primary"><LoaderCircleIcon className="size-3 animate-spin" />{status.running}</span>;
  }
  return <span className={`ml-auto min-w-4 rounded-md px-1 text-center text-[9px] text-primary-foreground ${status.lastResult === "error" ? "bg-destructive" : "bg-primary"}`}>{status.unread}</span>;
}

export function AgentSidebarSection({
  search = "",
}: Readonly<{ search?: string }>) {
  const { agents, activeAgent, selectAgent, deleteAgent, duplicateAgent } =
    useAgents();
  const { groups, activeGroup, selectGroup, clearActiveGroup, deleteGroup } = useAgentGroups();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [botSettingsAgentId, setBotSettingsAgentId] = useState<string | null>(null);
  const [editingAgent, setEditingAgent] = useState<AgentProfile | null>(null);
  const visibleAgents = agents.filter((agent) =>
    `${agent.name} ${agent.role}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );

  const remove = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete "${name}"?`)) return;
    setDeletingId(id);
    try {
      await deleteAgent(id);
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "Could not delete the agent.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  const chooseAgent = (id: string) => {
    clearActiveGroup();
    selectAgent(id);
  };

  return (
    <SidebarGroup className="shrink-0 px-2.5 pt-3 pb-2">
      <SidebarGroupLabel className="flex items-center justify-between font-display text-[13px] font-medium text-muted-foreground">
        <span>Agents</span>
        <CreateAgentDialog />
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-1">
          {visibleAgents.map((agent) => (
            <SidebarMenuItem key={agent.id}>
              <ContextMenu
                items={[
                  {
                    label: "Edit settings",
                    onClick: () => {
                      if (agent.builtIn) {
                        setBotSettingsAgentId(agent.id);
                      } else {
                        setEditingAgent(agent);
                      }
                    },
                  },
                  {
                    label: "Bot settings",
                    onClick: () => setBotSettingsAgentId(agent.id),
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
                    onClick: () => void remove(agent.id, agent.name),
                    disabled: agent.builtIn,
                    destructive: true,
                  },
                ]}
              >
                <SidebarMenuButton
                  isActive={agent.id === activeAgent.id}
                  aria-pressed={agent.id === activeAgent.id}
                  onClick={() => chooseAgent(agent.id)}
                  className="h-11 rounded-sm data-active:bg-muted data-active:text-foreground data-active:ring-0"
                  tooltip={`${agent.name} — ${agent.role}`}
                >
                  <AgentAvatar
                    agentId={agent.id}
                    body={agent.body}
                    color={agent.color}
                    className="mx-2 size-6"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center truncate text-sm font-medium">
                      <span className="truncate">{agent.name}</span>
                      <BotStatus agent={agent} />
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {agent.role}
                    </span>
                  </span>
                  <WorkspaceStatusBadge scope={`agent.${agent.id}`} />
                </SidebarMenuButton>
              </ContextMenu>
              {!agent.builtIn && (
                <SidebarMenuAction
                  aria-label={`Delete ${agent.name}`}
                  disabled={deletingId === agent.id}
                  onClick={(event) => {
                    event.stopPropagation();
                    void remove(agent.id, agent.name);
                  }}
                  className="opacity-55 hover:opacity-100"
                >
                  {deletingId === agent.id ? (
                    <LoaderCircleIcon className="animate-spin" />
                  ) : (
                    <Trash2Icon />
                  )}
                </SidebarMenuAction>
              )}
            </SidebarMenuItem>
          ))}
          {visibleAgents.length === 0 && (
            <li className="px-2 py-4 text-center text-xs text-muted-foreground">
              No matching agents
            </li>
          )}
        </SidebarMenu>
        <div className="mt-4 flex items-center justify-between px-2 font-display text-[13px] font-medium text-muted-foreground">
          <span>Groups</span>
          <CreateAgentGroupDialog />
        </div>
        <SidebarMenu className="mt-1 gap-1">
          {groups.map((group) => (
            <SidebarMenuItem key={group.id}>
              <ContextMenu
                items={[
                  {
                    label: "Edit group",
                    onClick: () => selectGroup(group.id),
                  },
                  {
                    label: "Delete group",
                    onClick: () => {
                      if (window.confirm(`Are you sure you want to delete group "${group.name}"?`)) deleteGroup(group.id);
                    },
                    destructive: true,
                  },
                ]}
              >
                <SidebarMenuButton
                  isActive={group.id === activeGroup?.id}
                  onClick={() => selectGroup(group.id)}
                  className="h-10 rounded-sm data-active:bg-muted data-active:text-foreground data-active:ring-0"
                  tooltip={`${group.name} — ${group.memberIds.length} agents`}
                >
                  <UsersIcon className="size-4 text-primary" />
                  <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  <WorkspaceStatusBadge scope={`group.${group.id}`} />
                </SidebarMenuButton>
              </ContextMenu>
              <EditAgentGroupDialog group={group} />
              <SidebarMenuAction
                aria-label={`Delete ${group.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  if (window.confirm(`Are you sure you want to delete group "${group.name}"?`)) deleteGroup(group.id);
                }}
              >
                <Trash2Icon />
              </SidebarMenuAction>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
      {botSettingsAgentId && (
        <BotSettingsDialog
          agentId={botSettingsAgentId}
          onClose={() => setBotSettingsAgentId(null)}
        />
      )}
      {editingAgent && (
        <CreateAgentDialog
          agent={editingAgent}
          onClose={() => setEditingAgent(null)}
        />
      )}
    </SidebarGroup>
  );
}
