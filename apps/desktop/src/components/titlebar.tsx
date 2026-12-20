import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  MinusIcon,
  MonitorIcon,
  SearchIcon,
  ListChecksIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgents } from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import { modelProviderRuntime, RuntimeIcon } from "@/agents/runtime-icon";
import { useAuiState } from "@assistant-ui/react";
import {
  threadModelKey,
  useThreadModels,
} from "@/agents/thread-model-provider";
import { CLI_OPTIONS, modelOptions } from "@/agents/cli-options";
import { useRuntimeModels } from "@/agents/runtime-models";
import { useAgentGroups } from "@/agents/agent-groups";
import { ThreadListItems, ThreadListNew } from "@/components/thread-list";

export function LegacyModelPicker() {
  const { activeAgent, updateAgentModel } = useAgents();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const selectedModel = activeAgent.model;
  const runtimeModels = useRuntimeModels();
  const provider =
    CLI_OPTIONS.find((option) => option.id === activeAgent.cli)?.label ??
    activeAgent.cli;
  const models = useMemo(
    () =>
      modelOptions(
        activeAgent.cli,
        selectedModel,
        runtimeModels[activeAgent.cli],
      ).filter((model) =>
        model.toLowerCase().includes(search.trim().toLowerCase()),
      ),
    [activeAgent.cli, runtimeModels, search, selectedModel],
  );

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const selectModel = async (model: string) => {
    setUpdating(true);
    setError("");
    try {
      await updateAgentModel(activeAgent.id, model);
      setOpen(false);
      setSearch("");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not change model.",
      );
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        className="flex h-9 w-44 items-center gap-2 rounded-t-md border border-border/60 bg-card/65 px-3 text-xs shadow-sm outline-none hover:bg-card focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {selectedModel}
        </span>
        <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Select model"
          className="absolute top-11 left-1/2 z-50 w-[380px] max-w-[calc(100vw-20rem)] -translate-x-1/2 rounded-2xl border border-sidebar-border bg-popover p-3 text-popover-foreground shadow-2xl"
        >
          <p className="px-1 pt-2 pb-3 text-[11px] text-muted-foreground">
            Changes apply immediately to {activeAgent.name} in every
            conversation.
          </p>
          <div className="mb-3 rounded-xl border border-border/60 bg-muted/20 p-3">
            <p className="text-sm font-semibold">{provider}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Runtime for {activeAgent.name}
            </p>
          </div>
          <label className="mb-3 flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-3">
            <SearchIcon className="size-4 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search models"
              className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              autoFocus
            />
          </label>
          <p className="px-1 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            Available models
          </p>
          <div className="grid max-h-64 gap-1 overflow-y-auto">
            {models.map((model) => (
              <button
                key={model}
                type="button"
                disabled={updating}
                onClick={() => void selectModel(model)}
                className="flex items-center rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-60"
              >
                <span className="min-w-0 flex-1 truncate">{model}</span>
                {model === selectedModel && (
                  <CheckIcon className="size-4 text-primary" />
                )}
              </button>
            ))}
            {models.length === 0 && (
              <p className="py-5 text-center text-xs text-muted-foreground">
                No matching models
              </p>
            )}
          </div>
          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </div>
      )}
    </div>
  );
}

function ModelSidebarButton({
  open,
  onToggle,
}: Readonly<{ open: boolean; onToggle: () => void }>) {
  const { activeAgent } = useAgents();
  const threadId = useAuiState((state) => state.threads.mainThreadId);
  const { selections, setActiveThreadId, setSelection } = useThreadModels();
  const key = threadModelKey(activeAgent.id, threadId);
  const saved = selections[key];
  const model = saved?.model ?? activeAgent.model;
  const runtime = saved?.cli ?? activeAgent.cli;
  useEffect(() => {
    setActiveThreadId(threadId);
    if (threadId && !saved) {
      setSelection(key, {
        cli: activeAgent.cli,
        model: activeAgent.model,
      });
    }
  }, [
    activeAgent.cli,
    activeAgent.model,
    key,
    saved,
    setActiveThreadId,
    setSelection,
    threadId,
  ]);
  return (
    <button
      type="button"
      className={`flex h-9 w-44 items-center gap-2 rounded-md border px-3 text-xs shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30 ${open ? "border-primary bg-primary/10" : "border-border/60 bg-card/65 hover:bg-card"}`}
      aria-label={open ? "Close model sidebar" : "Open model sidebar"}
      aria-pressed={open}
      onClick={onToggle}
    >
      <RuntimeIcon
        runtime={modelProviderRuntime(model, runtime)}
        className="size-5 rounded p-0.5"
      />
      <span className="min-w-0 flex-1 truncate text-left">{model}</span>
      <ChevronDownIcon
        className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
      />
    </button>
  );
}

function AgentThreadPicker({ online }: Readonly<{ online: boolean }>) {
  const { agents, activeAgent, selectAgent } = useAgents();
  const { activeGroup, clearActiveGroup } = useAgentGroups();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="agent-title-pill flex h-9 w-44 min-w-0 items-center gap-2 rounded-md border border-border/60 bg-card/65 pr-2 pl-1.5 shadow-sm hover:bg-card"
      >
        <AgentAvatar
          agentId={activeAgent.id}
          body={activeAgent.body}
          color={activeAgent.color}
          className="mx-1 size-6"
        />
        <span className="min-w-0 flex-1 truncate text-left text-xs font-semibold">
          {activeGroup?.name ?? activeAgent.name}
        </span>
        <span
          className={`size-1.5 rounded-full ${online ? "bg-emerald-400" : "bg-amber-400"}`}
          aria-label={online ? "Gateway ready" : "Gateway connecting"}
        />
        <ChevronDownIcon
          className={`size-3.5 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Choose assistant and thread"
          className="absolute top-11 left-1/2 z-50 grid w-[460px] -translate-x-1/2 grid-cols-[170px_1fr] overflow-hidden rounded-2xl border border-sidebar-border bg-popover text-popover-foreground shadow-2xl"
        >
          <div className="border-r border-border/60 bg-muted/20 p-2">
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
                  className={`flex items-center gap-2 rounded-lg px-2 py-2 text-left text-xs ${agent.id === activeAgent.id ? "bg-accent text-accent-foreground" : "hover:bg-muted"}`}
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
          <div className="min-w-0 p-2">
            <div className="flex items-center justify-between px-2 py-1.5">
              <p className="text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
                {activeGroup?.name ?? activeAgent.name} threads
              </p>
            </div>
            <ThreadListNew className="mb-1 h-8 text-xs" />
            <ThreadListItems className="max-h-72 overflow-y-auto" />
          </div>
        </div>
      )}
    </div>
  );
}

export default function Titlebar({
  sidebarWidth = 192,
  desktopOpen = false,
  modelOpen = false,
  onDesktopToggle,
  onModelToggle,
  activityOpen = false,
  onActivityToggle,
}: Readonly<{
  sidebarWidth?: number;
  desktopOpen?: boolean;
  modelOpen?: boolean;
  onDesktopToggle?: () => void;
  onModelToggle?: () => void;
  activityOpen?: boolean;
  onActivityToggle?: () => void;
}>) {
  const { activeAgent } = useAgents();
  const [online, setOnline] = useState(false);
  const [nativeFrame, setNativeFrame] = useState(
    () => window.desktopApi.windowControls.getTitlebarModeSync() === "native",
  );

  useEffect(() => {
    let active = true;
    void window.desktopApi.windowControls.getTitlebarMode().then((mode) => {
      if (active) setNativeFrame(mode === "native");
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void window.desktopApi
        .getGatewayStatus()
        .then((status) => {
          if (!cancelled) setOnline(status.state === "online");
        })
        .catch(() => {
          if (!cancelled) setOnline(false);
        });
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refreshWhenVisible();
    const timer = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  return (
    <>
      {!nativeFrame && window.desktopApi.platform !== "darwin" && (
        <div className="liquid-titlebar drag fixed top-0 right-3 z-50 flex h-8 items-center justify-end bg-sidebar text-foreground" style={{ left: `calc(${sidebarWidth}px + 0.75rem)` }}>
          <div className="no-drag flex h-7 items-center gap-1 rounded-[8px] bg-card px-1">
            <button
              className="flex size-6 items-center justify-center rounded-md hover:bg-muted"
              aria-label="Minimize"
              onClick={() => window.desktopApi.windowControls.minimize()}
            >
              <MinusIcon className="size-4" />
            </button>
            <button
              className="flex size-6 items-center justify-center rounded-md hover:bg-muted"
              aria-label="Maximize or restore"
              onClick={() => window.desktopApi.windowControls.toggleMaximize()}
            >
              <SquareIcon className="size-3.5" />
            </button>
            <button
              className="flex size-6 items-center justify-center rounded-md hover:bg-red-600 hover:text-white"
              aria-label="Close"
              onClick={() => window.desktopApi.windowControls.close()}
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </div>
      )}
      <header className={`liquid-titlebar drag fixed ${nativeFrame ? "top-3" : "top-8"} right-3 z-50 flex h-12 items-center justify-center rounded-t-[8px] bg-sidebar text-foreground`} style={{ left: `calc(${sidebarWidth}px + 0.75rem)` }}>
        <div className="no-drag flex h-full w-full items-center justify-center gap-2 rounded-[8px] bg-card p-1">
        <AgentThreadPicker online={online} />
        {onModelToggle ? (
          <ModelSidebarButton open={modelOpen} onToggle={onModelToggle} />
        ) : (
          <span className="flex h-9 w-44 items-center gap-2 truncate rounded-md border border-border/60 bg-card/65 px-3 text-xs text-muted-foreground shadow-sm">
            <RuntimeIcon
              runtime={modelProviderRuntime(activeAgent.model, activeAgent.cli)}
              className="size-5 rounded p-0.5"
            />
            {activeAgent.model}
          </span>
        )}
        {onDesktopToggle && (
          <Button
            type="button"
            size="icon"
            variant={desktopOpen ? "secondary" : "outline"}
            className="rounded-md bg-card/65"
            aria-label={
              desktopOpen ? "Close desktop panel" : "Open desktop panel"
            }
            aria-pressed={desktopOpen}
            onClick={onDesktopToggle}
          >
            <MonitorIcon />
          </Button>
        )}
        {onActivityToggle && (
          <Button
            type="button"
            size="icon"
            variant={activityOpen ? "secondary" : "outline"}
            className="rounded-md bg-card/65"
            aria-label={
              activityOpen ? "Close task activity" : "Open task activity"
            }
            aria-pressed={activityOpen}
            onClick={onActivityToggle}
          >
            <ListChecksIcon />
          </Button>
        )}
        </div>
      </header>
    </>
  );
}
