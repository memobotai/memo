import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { useAgents } from "@/agents/agent-provider";
import { CLI_OPTIONS, modelOptions, type CLIBackendId } from "@/agents/cli-options";
import { modelProviderRuntime, RuntimeIcon } from "@/agents/runtime-icon";
import { useRuntimeModels } from "@/agents/runtime-models";
import {
  threadModelKey,
  useThreadModels,
} from "@/agents/thread-model-provider";

const COMPACT_MODEL_COUNT = 6;

// Mirrors the gateway's RUNNER_BACKENDS: these CLIs consume their own model
// ids, so the shared provider catalog does not apply to them.
const CLI_RUNNER_IDS = new Set<CLIBackendId>(["opencode", "hermes"]);

const AUTH_STATUS_LABEL: Record<string, string> = {
  ready: "Signed in",
  expired: "Sign-in expired",
  missing: "Sign-in required",
  invalid: "Sign-in invalid",
};

// Backends whose sign-in runs through their own CLI (`codex login`,
// `claude auth login`), launched in a terminal by the desktop shell.
const SIGN_IN_BACKENDS = new Set<CLIBackendId>(["codex", "claude"]);

// Label for a backend that works without its CLI binary, through the
// gateway's SDK/provider path or a local model server.
const SDK_STATUS_LABEL: Record<string, string> = {
  codex: "Signed in",
  claude: "API key",
  ollama: "Local server",
  lmstudio: "Local server",
};

export function ModelSidebar() {
  const { activeAgent, updateAgentModel, updateAgentRuntime } = useAgents();
  const { activeThreadId, selections, setSelection } = useThreadModels();
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState("");
  const [backends, setBackends] = useState<AgentBackendData[]>([]);
  const [loadingRuntimes, setLoadingRuntimes] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [railId, setRailId] = useState<CLIBackendId | null>(null);
  const [catalogModels, setCatalogModels] = useState<string[]>([]);
  const runtimeModels = useRuntimeModels(refreshToken);
  const key = threadModelKey(activeAgent.id, activeThreadId);
  const saved = selections[key];
  const selectedRuntime = saved?.cli ?? activeAgent.cli;
  const selectedModel = saved?.model ?? activeAgent.model;
  const rail = railId ?? selectedRuntime;

  const backendById = useMemo(
    () => new Map(backends.map((backend) => [backend.id, backend])),
    [backends],
  );
  const railBackend = backendById.get(rail);
  const railOption = CLI_OPTIONS.find((option) => option.id === rail);

  const loadBackends = useCallback(async () => {
    const result = await window.desktopApi.agents.backends();
    setBackends(result);
    setError("");
    return result;
  }, []);

  useEffect(() => {
    let current = true;
    void loadBackends()
      .catch((reason: unknown) => {
        if (current) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Could not detect installed runtimes.",
          );
        }
      })
      .finally(() => {
        if (current) setLoadingRuntimes(false);
      });
    return () => {
      current = false;
    };
  }, [loadBackends]);

  useEffect(() => {
    let current = true;
    void window.desktopApi.models
      .catalog()
      .then((ids) => {
        if (current) setCatalogModels(ids);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadBackends();
      setRefreshToken((token) => token + 1);
      void window.desktopApi.models
        .catalog()
        .then(setCatalogModels)
        .catch(() => {});
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not refresh runtimes.",
      );
    } finally {
      setRefreshing(false);
    }
  };

  const models = useMemo(() => {
    const query = search.trim().toLowerCase();
    const current =
      rail === selectedRuntime ? selectedModel : (railOption?.defaultModel ?? "");
    const runtimeList = modelOptions(
      rail,
      current,
      runtimeModels[rail] ?? railBackend?.models ?? [],
    );
    const catalogMatches =
      !CLI_RUNNER_IDS.has(rail) && query
        ? catalogModels.filter((id) => id.toLowerCase().includes(query))
        : [];
    return Array.from(new Set([...runtimeList, ...catalogMatches])).filter(
      (model) => model.toLowerCase().includes(query),
    );
  }, [
    catalogModels,
    rail,
    railBackend,
    railOption,
    runtimeModels,
    search,
    selectedModel,
    selectedRuntime,
  ]);

  const shownModels =
    search.trim() || showAll ? models : models.slice(0, COMPACT_MODEL_COUNT);

  const pick = async (model: string) => {
    setUpdating(true);
    setError("");
    try {
      if (rail === selectedRuntime) {
        await updateAgentModel(activeAgent.id, model);
      } else {
        await updateAgentRuntime(activeAgent.id, rail, model);
      }
      setSelection(key, {
        cli: rail,
        model,
        permissionMode: saved?.permissionMode,
      });
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not change model.",
      );
    } finally {
      setUpdating(false);
    }
  };

  const authStatus = railBackend?.auth_status;
  const authLabel = authStatus ? AUTH_STATUS_LABEL[authStatus] : undefined;
  const installed = railBackend?.installed ?? false;
  const sdkReady = railBackend?.sdk_ready ?? false;
  const usable = railBackend?.usable ?? (installed || sdkReady);
  const needsSignIn = Boolean(
    railBackend &&
      SIGN_IN_BACKENDS.has(rail) &&
      railBackend.installed &&
      authStatus !== undefined &&
      authStatus !== "ready" &&
      authStatus !== "unknown",
  );

  let statusLabel: string;
  let statusWarn = false;
  if (!railBackend || (loadingRuntimes && !railBackend.usable)) {
    statusLabel = "Detecting…";
  } else if (!usable) {
    statusLabel = "Not installed";
    statusWarn = true;
  } else if (authStatus !== undefined && authStatus !== "unknown" && authStatus !== "ready") {
    statusLabel = authLabel ?? authStatus;
    statusWarn = true;
  } else if (!installed && sdkReady) {
    statusLabel = SDK_STATUS_LABEL[rail] ?? "Ready";
  } else if ((rail === "codex" || rail === "claude") && authStatus === "ready") {
    statusLabel = "Signed in";
  } else {
    statusLabel = "Installed";
  }

  const signIn = async () => {
    setError("");
    try {
      await window.desktopApi.agents.signIn(rail);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not start sign-in.",
      );
    }
  };

  return (
    <aside className="fixed top-[6.5rem] right-3 bottom-3 left-auto z-[60] flex w-[400px] overflow-hidden rounded-lg border border-border bg-popover shadow-xl xl:w-[460px]">
      <div className="flex w-14 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border/60 bg-muted/20 py-2">
        {CLI_OPTIONS.map((option) => {
          const backend = backendById.get(option.id);
          const usable = backend?.usable ?? backend?.installed ?? false;
          const active = rail === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => {
                setRailId(option.id);
                setSearch("");
                setShowAll(false);
              }}
              title={`${option.label}${usable ? "" : " (not installed)"}`}
              aria-label={`Models for ${option.label}`}
              aria-pressed={active}
              className={`flex size-10 items-center justify-center rounded-xl transition-colors ${
                active
                  ? "bg-accent text-accent-foreground ring-1 ring-primary/40"
                  : "hover:bg-muted"
              } ${usable ? "" : "opacity-40"}`}
            >
              <RuntimeIcon runtime={option.id} className="size-7 rounded-lg p-1" />
            </button>
          );
        })}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 px-3.5 pb-2 pt-3">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold leading-5 text-foreground">
              {railOption?.label ?? rail}
            </div>
            <div className="truncate text-[11px] leading-4 text-muted-foreground">
              {railBackend?.install_command ?? "Not detected"}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {needsSignIn && (
              <button
                type="button"
                onClick={() => void signIn()}
                className="flex h-7 items-center gap-1.5 rounded-full bg-primary/10 px-2.5 text-[11px] font-medium text-primary hover:bg-primary/20"
              >
                <KeyRoundIcon className="size-3" />
                Sign in
              </button>
            )}
            <span
              className={`flex h-5 items-center rounded-full px-2 text-[11px] font-medium leading-4 ${
                statusWarn
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                  : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {statusLabel}
            </span>
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing || loadingRuntimes}
              aria-label="Refresh runtimes"
              title="Refresh runtimes and models"
              className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-wait disabled:opacity-60"
            >
              <RefreshCwIcon
                className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        </div>
        <div className="px-3.5 pb-2">
          <label className="flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setShowAll(true);
              }}
              placeholder="Search models"
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1.5 pb-1.5">
          <div className="px-2 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {search.trim()
              ? `Results · ${models.length}`
              : showAll
                ? `All models · ${models.length}`
                : "Suggested"}
          </div>
          {shownModels.map((model) => (
            <button
              key={model}
              type="button"
              disabled={updating}
              onClick={() => void pick(model)}
              className="flex items-center rounded-lg px-2.5 py-2 text-left text-sm text-foreground hover:bg-muted disabled:opacity-60"
            >
              <RuntimeIcon
                runtime={modelProviderRuntime(model, rail)}
                className="mr-2 size-6 rounded-md p-1"
              />
              <span className="min-w-0 flex-1 truncate">{model}</span>
              {rail === selectedRuntime && model === selectedModel && (
                <CheckIcon className="size-4 shrink-0 text-primary" />
              )}
            </button>
          ))}
          {models.length === 0 && (
            <p className="px-2 py-5 text-center text-xs text-muted-foreground">
              No matching models
            </p>
          )}
          {!search.trim() && models.length > COMPACT_MODEL_COUNT && (
            <button
              type="button"
              onClick={() => setShowAll((value) => !value)}
              className="mt-0.5 flex items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <span className="truncate">
                {showAll ? "Show suggested" : `Show all ${models.length} models`}
              </span>
              {showAll ? (
                <ChevronUpIcon className="size-4 shrink-0" />
              ) : (
                <ChevronDownIcon className="size-4 shrink-0" />
              )}
            </button>
          )}
        </div>
        <div className="border-t border-border/60 px-3.5 py-2">
          <p className="text-[11px] leading-4 text-muted-foreground">
            {!usable && !loadingRuntimes
              ? `Install ${railOption?.label ?? rail} to use it — see its install command above.`
              : railBackend?.auth_message && statusWarn
                ? railBackend.auth_message
                : `Changes apply immediately to ${activeAgent.name} in every conversation.`}
          </p>
        </div>
        {error && <p className="px-3.5 pb-2 text-xs text-destructive">{error}</p>}
      </div>
    </aside>
  );
}
