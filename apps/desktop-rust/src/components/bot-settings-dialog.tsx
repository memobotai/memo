import { useEffect, useState } from "react";
import { useAgents } from "@/agents/agent-provider";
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
      <DialogContent className="h-[680px] max-h-[88vh] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <div className="grid h-full min-h-0 grid-cols-[200px_1fr]">
          <aside className="border-r border-border/60 bg-muted/20 p-3 pt-12">
            <div className="grid gap-1">
              <div className="px-3 py-2 text-sm font-medium text-foreground">
                {targetAgent.name}
              </div>
              <p className="px-3 text-xs text-muted-foreground">
                Configure bot behavior, tools, and permissions.
              </p>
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
