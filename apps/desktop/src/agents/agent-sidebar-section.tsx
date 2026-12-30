import { useState } from "react";
import { CrownIcon, LoaderCircleIcon, UsersIcon } from "lucide-react";
import { CreateAgentDialog } from "@/agents/create-agent-dialog";
import { useAgents } from "@/agents/agent-provider";
import type { AgentProfile } from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import { getBotSettings } from "@/agents/bot-settings";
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
import { cn } from "@/lib/utils";

function WorkspaceStatusBadge({ scope }: Readonly<{ scope: string }>) {
  const status = useWorkspaceStatus((state) => state.statuses[scope]);
  if (!status || (status.running === 0 && status.unread === 0)) return null;
  if (status.running > 0) {
    return (
      <span className="ml-auto flex items-center gap-1 rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] text-brand">
        <LoaderCircleIcon className="size-3 animate-spin" />
        {status.running}
      </span>
    );
  }
  return (
    <span
      className={`ml-auto min-w-4 rounded-full px-1.5 py-0.5 text-center text-[9px] font-medium text-primary-foreground ${
        status.lastResult === "error" ? "bg-destructive" : "bg-brand"
      }`}
    >
      {status.unread}
    </span>
  );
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
    <SidebarGroup className="shrink-0 px-2 pt-2 pb-2">
      <SidebarGroupLabel className="flex items-center justify-between px-1 font-mono text-[11px] font-medium text-muted-foreground">
        <span className="flex items-center gap-1.5">
          agents
          <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium tabular-nums text-muted-foreground">
            {visibleAgents.length}
          </span>
        </span>
        <CreateAgentDialog />
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu className="gap-1">
          {visibleAgents.map((agent) => {
            const active = agent.id === activeAgent.id;
            const settings = getBotSettings(agent);
            return (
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
                      disabled: Boolean(agent.isChiefOfStaff),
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
                    isActive={active}
                    aria-pressed={active}
                    onClick={() => chooseAgent(agent.id)}
                    className={cn(
                      "h-auto min-h-12 gap-2.5 rounded-2xl border p-1.5 text-left transition-colors data-active:ring-0",
                      active
                        ? "border-brand/40 bg-card text-foreground data-active:bg-card data-active:text-foreground"
                        : "border-transparent hover:border-border/60 hover:bg-muted/45",
                    )}
                    tooltip={`${agent.name} — ${agent.role}`}
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-xl ring-1 transition-colors",
                        active
                          ? "bg-brand/10 ring-brand/20"
                          : "bg-muted/50 ring-border/40",
                      )}
                    >
                      <AgentAvatar
                        agentId={agent.id}
                        body={agent.body}
                        color={agent.color}
                        className="size-6"
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1">
                        <span className="block truncate text-sm font-medium">
                          {agent.name}
                        </span>
                        {agent.isChiefOfStaff && (
                          <CrownIcon className="size-3 shrink-0 text-brand" />
                        )}
                        <span className="ml-auto max-w-[55%] shrink-0 truncate rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[9px] leading-none text-muted-foreground">
                          /{settings.command}
                        </span>
                      </span>
                      <span className="mt-1 block truncate text-[10px] text-muted-foreground">
                        {agent.role}
                      </span>
                    </span>
                    <WorkspaceStatusBadge scope={`agent.${agent.id}`} />
                  </SidebarMenuButton>
                </ContextMenu>
              </SidebarMenuItem>
            );
          })}
          {visibleAgents.length === 0 && (
            <li className="mx-1 rounded-2xl border border-dashed border-border/70 bg-muted/15 px-3 py-4 text-center text-[11px] text-muted-foreground">
              No matching agents
            </li>
          )}
        </SidebarMenu>
        <div className="mt-4 flex items-center justify-between px-1 font-mono text-[11px] font-medium text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <UsersIcon className="size-3.5" />
            groups
          </span>
          <CreateAgentGroupDialog />
        </div>
        <SidebarMenu className="mt-1 gap-1">
          {groups.map((group) => {
            const active = group.id === activeGroup?.id;
            return (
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
                    isActive={active}
                    onClick={() => selectGroup(group.id)}
                    className={cn(
                      "h-auto min-h-11 gap-2.5 rounded-2xl border p-1.5 text-left transition-colors data-active:ring-0",
                      active
                        ? "border-brand/40 bg-card text-foreground data-active:bg-card data-active:text-foreground"
                        : "border-transparent hover:border-border/60 hover:bg-muted/45",
                    )}
                    tooltip={`${group.name} — ${group.memberIds.length} agents`}
                  >
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-xl ring-1",
                        active
                          ? "bg-brand/10 text-brand ring-brand/20"
                          : "bg-muted/50 text-muted-foreground ring-border/40",
                      )}
                    >
                      <UsersIcon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {group.name}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {group.memberIds.length} agents
                      </span>
                    </span>
                    <WorkspaceStatusBadge scope={`group.${group.id}`} />
                  </SidebarMenuButton>
                </ContextMenu>
                <EditAgentGroupDialog group={group} />
              </SidebarMenuItem>
            );
          })}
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
