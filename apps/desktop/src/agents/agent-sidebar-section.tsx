import { useState } from "react";
import { LoaderCircleIcon, UsersIcon } from "lucide-react";
import { CreateAgentDialog } from "@/agents/create-agent-dialog";
import { useAgents } from "@/agents/agent-provider";
import type { AgentProfile } from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import { CreateAgentGroupDialog } from "@/agents/create-agent-group-dialog";
import { EditAgentGroupDialog } from "@/agents/edit-agent-group-dialog";
import { useAgentGroups } from "@/agents/agent-groups";
import { useWorkspaceStatus } from "@/agents/workspace-status";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { ContextMenu } from "@/components/ui/context-menu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { BotSettingsDialog } from "@/components/bot-settings-dialog";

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
  const { agents, activeAgent, selectAgent, deleteAgent, duplicateAgent, updateAgentChiefOfStaff } =
    useAgents();
  const { groups, activeGroup, selectGroup, clearActiveGroup, deleteGroup } = useAgentGroups();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<
    { type: "agent" | "group"; id: string; name: string } | null
  >(null);
  const [botSettingsAgentId, setBotSettingsAgentId] = useState<string | null>(null);
  const [editingAgent, setEditingAgent] = useState<AgentProfile | null>(null);
  const visibleAgents = agents.filter((agent) =>
    `${agent.name} ${agent.role}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );

  const makeChief = async (agent: AgentProfile) => {
    try {
      await updateAgentChiefOfStaff(agent.id, true);
    } catch (reason) {
      window.alert(
        reason instanceof Error
          ? reason.message
          : "Could not update the Chief of Staff.",
      );
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    if (pendingDelete.type === "group") {
      deleteGroup(pendingDelete.id);
      setPendingDelete(null);
      return;
    }
    setDeletingId(pendingDelete.id);
    try {
      await deleteAgent(pendingDelete.id);
      setPendingDelete(null);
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
      <SidebarGroupLabel className="flex items-center justify-between font-mono text-[11px] font-medium text-muted-foreground">
        <span>agents</span>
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
                    label: agent.isChiefOfStaff
                      ? "Current Chief of Staff"
                      : "Make Chief of Staff",
                    onClick: () => void makeChief(agent),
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
                    onClick: () =>
                      setPendingDelete({
                        type: "agent",
                        id: agent.id,
                        name: agent.name,
                      }),
                    disabled: agent.builtIn,
                    destructive: true,
                  },
                ]}
              >
                <SidebarMenuButton
                  isActive={agent.id === activeAgent.id}
                  aria-pressed={agent.id === activeAgent.id}
                  onClick={() => chooseAgent(agent.id)}
                  className="h-10 gap-1.5 rounded-sm py-1 pr-6 pl-1.5 data-active:bg-muted data-active:text-foreground data-active:ring-0"
                  tooltip={`${agent.name} — ${agent.role}`}
                >
                  <AgentAvatar
                    agentId={agent.id}
                    body={agent.body}
                    color={agent.color}
                    className="mx-1 size-5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {agent.name}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {agent.role}
                    </span>
                  </span>
                  <WorkspaceStatusBadge scope={`agent.${agent.id}`} />
                </SidebarMenuButton>
              </ContextMenu>
            </SidebarMenuItem>
          ))}
          {visibleAgents.length === 0 && (
            <li className="px-2 py-4 text-center text-xs text-muted-foreground">
              No matching agents
            </li>
          )}
        </SidebarMenu>
        <div className="mt-4 flex items-center justify-between px-2 font-mono text-[11px] font-medium text-muted-foreground">
          <span>groups</span>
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
                    onClick: () =>
                      setPendingDelete({
                        type: "group",
                        id: group.id,
                        name: group.name,
                      }),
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
                  <UsersIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  <WorkspaceStatusBadge scope={`group.${group.id}`} />
                </SidebarMenuButton>
              </ContextMenu>
              <EditAgentGroupDialog group={group} />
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
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && deletingId === null) setPendingDelete(null);
        }}
        title={
          pendingDelete?.type === "group" ? "Delete group" : "Delete bot"
        }
        description={
          pendingDelete
            ? `Delete "${pendingDelete.name}"? This cannot be undone.`
            : ""
        }
        busy={
          pendingDelete?.type === "agent" &&
          deletingId === pendingDelete.id
        }
        onConfirm={() => void confirmDelete()}
      />
    </SidebarGroup>
  );
}
