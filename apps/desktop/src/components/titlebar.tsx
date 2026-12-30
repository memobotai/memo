import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  MinusIcon,
  SearchIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useAgents } from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import {
  threadModelKey,
  useThreadModelsOptional,
} from "@/agents/thread-model-provider";
import { CLI_OPTIONS, modelOptions } from "@/agents/cli-options";
import { useRuntimeModels } from "@/agents/runtime-models";
import { useAgentGroups } from "@/agents/agent-groups";
import { AssistantPanel, type AssistantTab } from "@/components/assistant-panel";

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
        className="flex h-9 w-44 items-center gap-2 rounded-full border border-border bg-card px-3.5 font-mono text-xs shadow-xs outline-none hover:bg-muted focus-visible:border-brand"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          {selectedModel}
        </span>
        <ChevronDownIcon className={`size-3.5 shrink-0 text-muted-foreground ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Select model"
          className="absolute top-11 left-1/2 z-50 w-[380px] max-w-[calc(100vw-20rem)] -translate-x-1/2 rounded-2xl border border-border bg-popover p-3 text-popover-foreground shadow-xl"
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
          <label className="mb-3 flex h-8 items-center gap-2 border border-input bg-background px-2">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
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
                  <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden="true" />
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

function AgentThreadPicker({
  online,
  sidebarWidth,
}: Readonly<{ online: boolean; sidebarWidth: number }>) {
  const { activeAgent } = useAgents();
  const { activeGroup } = useAgentGroups();
  const threadModels = useThreadModelsOptional();
  const threadId = threadModels?.activeThreadId ?? "";
  const selections = threadModels?.selections ?? {};
  const setSelection = threadModels?.setSelection ?? (() => {});
  const [open, setOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<AssistantTab>("threads");
  const rootRef = useRef<HTMLDivElement>(null);
  const key = threadModelKey(activeAgent.id, threadId);
  const saved = selections[key];
  useEffect(() => {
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
    setSelection,
    threadId,
  ]);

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
        className="agent-title-pill flex h-9 w-44 min-w-0 items-center gap-2 border-0 bg-transparent px-2 font-mono text-xs transition-colors hover:bg-muted"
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
          className="font-mono text-[10px] text-muted-foreground"
          aria-label={online ? "Gateway ready" : "Gateway connecting"}
        >
          {online ? "on" : ".."}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted-foreground ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && threadModels && (
        <div
          role="dialog"
          aria-label="Assistant panel"
          style={{
            width: `min(64rem, calc(100vw - ${sidebarWidth}px - 2rem))`,
          }}
          className="absolute top-11 left-1/2 z-50 max-h-[calc(100vh-6rem)] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-xl"
        >
          <AssistantPanel tab={panelTab} onTabChange={setPanelTab} />
        </div>
      )}
    </div>
  );
}

export default function Titlebar({
  sidebarWidth = 192,
}: Readonly<{
  sidebarWidth?: number;
}>) {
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
        <div className="liquid-titlebar drag fixed top-0 right-0 z-50 flex h-8 items-center justify-end bg-sidebar text-foreground" style={{ left: `calc(${sidebarWidth}px)` }}>
          <div className="no-drag flex h-7 items-center gap-1 px-1.5 font-mono text-xs">
            <button
              className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted"
              aria-label="Minimize"
              onClick={() => window.desktopApi.windowControls.minimize()}
            >
              <MinusIcon className="size-4" />
            </button>
            <button
              className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted"
              aria-label="Maximize or restore"
              onClick={() => window.desktopApi.windowControls.toggleMaximize()}
            >
              <SquareIcon className="size-3.5" />
            </button>
            <button
              className="flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-red-500 hover:text-white"
              aria-label="Close"
              onClick={() => window.desktopApi.windowControls.close()}
            >
              <XIcon className="size-4" />
            </button>
          </div>
        </div>
      )}
      <header className={`liquid-titlebar drag fixed ${nativeFrame ? "top-3" : "top-8"} right-3 z-50 flex h-12 items-center justify-center bg-card text-foreground`} style={{ left: `calc(${sidebarWidth}px + 0.75rem)` }}>
        <div className="no-drag flex h-full w-full items-center justify-center gap-2 p-1">
        <AgentThreadPicker online={online} sidebarWidth={sidebarWidth} />
        </div>
      </header>
    </>
  );
}
