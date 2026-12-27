import { useEffect, useState } from "react";
import { BotIcon, CrownIcon, SparklesIcon } from "lucide-react";
import { useAgents } from "@/agents/agent-provider";
import { getBotSettings } from "@/agents/bot-settings";
import { AgentAvatar } from "@/agents/agent-activity";
import { RuntimeIcon } from "@/agents/runtime-icon";
import { BotSettingsPanel } from "@/components/bot-settings-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function BotSettingsDialog({
  agentId,
  onClose,
}: Readonly<{ agentId?: string; onClose?: () => void }>) {
  const { agents, activeAgent, selectAgent } = useAgents();
  const [open, setOpen] = useState(true);
  const targetAgent = agentId ? agents.find((a) => a.id === agentId) ?? activeAgent : activeAgent;
  const settings = getBotSettings(targetAgent);

  useEffect(() => {
    if (agentId) {
      selectAgent(agentId);
    }
  }, [agentId, selectAgent]);

  const handleOpenChange = (value: boolean) => {
    if (!value) {
      onClose?.();
    }
    setOpen(value);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="h-[720px] max-h-[90vh] gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <div className="grid h-full min-h-0 grid-cols-[220px_1fr]">
          <aside className="relative grid min-h-0 content-start gap-4 overflow-y-auto border-r border-border/60 bg-muted/20 p-5 pt-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -left-10 top-6 size-32 rounded-full bg-brand/10 blur-2xl"
            />
            <div className="relative grid justify-items-center gap-2 text-center">
              <span className="flex size-16 items-center justify-center rounded-3xl bg-card ring-1 ring-border/60">
                <AgentAvatar
                  agentId={targetAgent.id}
                  body={targetAgent.body}
                  color={targetAgent.color}
                  className="size-12"
                />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {targetAgent.name}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {targetAgent.role}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {targetAgent.isChiefOfStaff && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-medium text-brand ring-1 ring-brand/15">
                    <CrownIcon className="size-3" /> Chief
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 font-mono text-[10px] text-muted-foreground ring-1 ring-border/50">
                  /{settings.command}
                </span>
              </div>
            </div>

            <div className="relative grid gap-1.5 rounded-2xl border border-border/50 bg-card/60 p-3 text-[11px]">
              <div className="flex items-center gap-2">
                <RuntimeIcon
                  runtime={targetAgent.cli}
                  className="size-5 rounded-md p-0.5"
                />
                <span className="min-w-0 truncate font-medium text-foreground">
                  {targetAgent.cli}
                </span>
              </div>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {targetAgent.model}
              </p>
            </div>

            <div className="relative flex items-start gap-2 rounded-2xl border border-border/50 bg-card/50 p-3">
              <SparklesIcon className="mt-0.5 size-3.5 shrink-0 text-brand" />
              <p className="text-[11px] leading-5 text-muted-foreground">
                Changes apply to {targetAgent.name} right away. Right-click an
                agent in the sidebar to duplicate or delete it.
              </p>
            </div>

            <div className="relative mt-auto flex items-center gap-2 px-1 font-mono text-[10px] text-muted-foreground">
              <BotIcon className="size-3.5" />
              bot profile
            </div>
          </aside>
          <div className="min-h-0 overflow-y-auto p-6">
            <DialogHeader className="mb-5 text-left">
              <DialogTitle>Bot settings</DialogTitle>
              <DialogDescription>
                Configure how {targetAgent.name} behaves as a bot.
              </DialogDescription>
            </DialogHeader>
            <BotSettingsPanel key={targetAgent.id} initialAgentId={targetAgent.id} hideProfileList />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
