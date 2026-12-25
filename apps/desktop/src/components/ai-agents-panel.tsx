import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CopyIcon,
  ExternalLinkIcon,
  LogInIcon,
  RefreshCwIcon,
  SearchIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CLI_OPTIONS,
  SIGN_IN_IDS,
  type CLIBackendId,
} from "@/agents/cli-options";
import { RuntimeIcon, runtimeAccent } from "@/agents/runtime-icon";
import { cn } from "@/lib/utils";

const OPTION_BY_ID = new Map(CLI_OPTIONS.map((option) => [option.id, option]));

type SetupFilter = "all" | "ready" | "setup";

function hasAuthProblem(backend: AgentBackendData): boolean {
  return (
    backend.auth_status !== "ready" &&
    backend.auth_status !== "unknown" &&
    (backend.installed || backend.auth_status === "missing")
  );
}

function isReady(backend: AgentBackendData): boolean {
  const usable = backend.usable ?? backend.installed;
  return usable && !hasAuthProblem(backend);
}

export function AiAgentsPanel() {
  const [backends, setBackends] = useState<AgentBackendData[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionId, setActionId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SetupFilter>("all");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setBackends(await window.desktopApi.agents.backends({ fast: false }));
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not load AI agents.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => void refresh(), [refresh]);

  const runAction = async (backend: AgentBackendData) => {
    setActionId(backend.id);
    setError("");
    try {
      if (SIGN_IN_IDS.has(backend.id as CLIBackendId) && backend.installed) {
        await window.desktopApi.agents.signIn(backend.id);
      } else {
        await window.desktopApi.agents.openInstallGuide(backend.id);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Action failed.");
    } finally {
      setActionId(null);
    }
  };

  const uninstall = async (backend: AgentBackendData) => {
    if (
      !window.confirm(
        `Uninstall ${backend.label}? Memo will open a terminal so you can review the removal.`,
      )
    ) {
      return;
    }
    setActionId(backend.id);
    setError("");
    try {
      await window.desktopApi.agents.uninstall(backend.id);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Uninstall failed.",
      );
    } finally {
      setActionId(null);
    }
  };

  const copyCommand = async (backend: AgentBackendData) => {
    try {
      await navigator.clipboard.writeText(backend.install_command);
      setCopiedId(backend.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === backend.id ? null : current));
      }, 1800);
    } catch {
      setError("Could not copy the install command.");
    }
  };

  const ordered = useMemo(
    () =>
      CLI_OPTIONS.map((option) =>
        backends.find((backend) => backend.id === option.id),
      ).filter((backend): backend is AgentBackendData => backend !== undefined),
    [backends],
  );

  const readyCount = ordered.filter(isReady).length;
  const setupCount = ordered.length - readyCount;
  const queryText = query.trim().toLowerCase();
  const matching = ordered.filter((backend) => {
    if (!queryText) return true;
    const option = OPTION_BY_ID.get(backend.id as CLIBackendId);
    return [
      backend.label,
      backend.executable,
      option?.provider ?? "",
      option?.description ?? "",
    ].some((value) => value.toLowerCase().includes(queryText));
  });
  const readyBackends = matching.filter(isReady);
  const setupBackends = matching.filter((backend) => !isReady(backend));
  const visibleReady = filter === "setup" ? [] : readyBackends;
  const visibleSetup = filter === "ready" ? [] : setupBackends;
  const hasVisible = visibleReady.length + visibleSetup.length > 0;

  const filters: ReadonlyArray<{
    id: SetupFilter;
    label: string;
    count: number;
  }> = [
    { id: "all", label: "All", count: ordered.length },
    { id: "ready", label: "Ready", count: readyCount },
    { id: "setup", label: "Needs setup", count: setupCount },
  ];

  const renderCard = (backend: AgentBackendData) => {
    const expanded = selectedId === backend.id;
    const usable = backend.usable ?? backend.installed;
    const option = OPTION_BY_ID.get(backend.id as CLIBackendId);
    const runtime = option?.id ?? "provider";
    const accent = runtimeAccent(runtime);
    const authProblem = hasAuthProblem(backend);
    const needsSignIn =
      authProblem &&
      backend.installed &&
      SIGN_IN_IDS.has(backend.id as CLIBackendId);
    const ready = isReady(backend);
    const statusLabel = ready
      ? "Ready"
      : needsSignIn
        ? "Sign-in required"
        : "Needs setup";
    return (
      <article
        key={backend.id}
        className={cn(
          "group relative min-w-0 overflow-hidden rounded-2xl border transition-all duration-200",
          expanded
            ? "col-span-full border-border/80 bg-card shadow-[var(--shadow-md)]"
            : ready
              ? "border-border/60 bg-card/65 hover:border-border hover:bg-card hover:shadow-[var(--shadow-sm)]"
              : "border-border/45 bg-muted/15 hover:border-border/70 hover:bg-muted/25",
        )}
      >
        <button
          type="button"
          className="flex w-full flex-col gap-3 p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand/30"
          aria-expanded={expanded}
          onClick={() => setSelectedId(expanded ? null : backend.id)}
        >
          <div className="flex w-full min-w-0 items-center gap-3">
            <span
              className="flex size-12 shrink-0 items-center justify-center rounded-[1.05rem]"
              style={{
                backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`,
              }}
            >
              <RuntimeIcon runtime={runtime} className="size-10 rounded-[0.8rem] p-1.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold tracking-[-0.01em] text-foreground">
                {backend.label}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {option?.provider ?? backend.executable}
              </p>
            </div>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors group-hover:bg-muted group-hover:text-foreground">
              <ChevronDownIcon
                className={cn(
                  "size-3.5 transition-transform duration-200",
                  expanded && "rotate-180",
                )}
              />
            </span>
          </div>
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[11px] font-medium ring-1",
                ready
                  ? "bg-emerald-500/10 text-emerald-700 ring-emerald-500/15 dark:text-emerald-300"
                  : needsSignIn
                    ? "bg-amber-500/10 text-amber-700 ring-amber-500/15 dark:text-amber-300"
                    : "bg-muted/70 text-muted-foreground ring-border/50",
              )}
            >
              {ready ? (
                <CheckIcon className="size-3" aria-hidden="true" />
              ) : needsSignIn ? (
                <CircleAlertIcon className="size-3" aria-hidden="true" />
              ) : (
                <CircleDashedIcon className="size-3" aria-hidden="true" />
              )}
              {statusLabel}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[11px] font-medium",
                ready ? "text-muted-foreground" : "text-brand",
              )}
            >
              {ready
                ? backend.sdk_ready && !backend.installed
                  ? "Ready without CLI"
                  : "Manage"
                : needsSignIn
                  ? "Sign in"
                  : "Set up"}
              {!ready && (
                <ArrowUpRightIcon className="size-3" aria-hidden="true" />
              )}
            </span>
          </div>
        </button>
        {expanded && (
          <div className="grid gap-3 border-t border-border/50 bg-background/45 p-3.5">
            {option?.description && (
              <p className="text-xs leading-5 text-muted-foreground">
                {option.description}
              </p>
            )}
            {backend.installed ? (
              <div className="flex items-center gap-2 rounded-xl border border-border/50 bg-card/60 px-3 py-2">
                <TerminalIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <p className="min-w-0 flex-1 break-all font-mono text-[11px] text-muted-foreground">
                  {backend.resolved_executable}
                </p>
                <span className="shrink-0 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                  Installed
                </span>
              </div>
            ) : (
              <div className="grid gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  Install command
                </span>
                <div className="flex items-start gap-2 rounded-xl border border-border/60 bg-card/80 px-2.5 py-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-[11px] leading-4 text-foreground/90">
                    {backend.install_command}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyCommand(backend)}
                    aria-label={`Copy install command for ${backend.label}`}
                    title="Copy command"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {copiedId === backend.id ? (
                      <CheckIcon className="size-3" aria-hidden="true" />
                    ) : (
                      <CopyIcon className="size-3" aria-hidden="true" />
                    )}
                    {copiedId === backend.id ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}
            {backend.auth_message ? (
              authProblem ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
                  <CircleAlertIcon
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <p>{backend.auth_message}</p>
                </div>
              ) : (
                <p className="text-xs leading-5 text-muted-foreground">
                  {backend.auth_message}
                </p>
              )
            ) : usable &&
              !SIGN_IN_IDS.has(backend.id as CLIBackendId) &&
              !authProblem ? (
              <p className="text-xs leading-5 text-muted-foreground">
                Memo found this runtime. Configure its provider credentials in
                the runtime when required.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {backend.installed &&
              SIGN_IN_IDS.has(backend.id as CLIBackendId) ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={actionId === backend.id}
                  onClick={() => void runAction(backend)}
                  className="rounded-full bg-card/70 px-3"
                >
                  <LogInIcon /> Open sign-in
                </Button>
              ) : !backend.installed || !usable || authProblem ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={actionId === backend.id}
                  onClick={() => void runAction(backend)}
                  className="rounded-full bg-card/70 px-3"
                >
                  <ExternalLinkIcon /> Open installation guide
                </Button>
              ) : null}
              {backend.installed && (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={actionId === backend.id}
                  onClick={() => void uninstall(backend)}
                  className="rounded-full px-3"
                >
                  <Trash2Icon /> Uninstall
                </Button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  const renderSection = (
    title: string,
    caption: string,
    items: AgentBackendData[],
    tone: "ready" | "setup",
  ) => {
    if (items.length === 0) return null;
    return (
      <section className="grid gap-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "size-1.5 rounded-full",
                tone === "ready" ? "bg-emerald-500" : "bg-muted-foreground/40",
              )}
            />
            <h4 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {title}
            </h4>
            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
              {items.length}
            </span>
          </div>
          <span className="hidden text-[11px] text-muted-foreground sm:inline">
            {caption}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {items.map(renderCard)}
        </div>
      </section>
    );
  };

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 className="text-base font-semibold tracking-tight">
            Connect AI agents
          </h3>
          <p className="text-xs leading-5 text-muted-foreground">
            Choose a runtime, or expand a card for install and sign-in details.
          </p>
        </div>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          onClick={() => void refresh()}
          disabled={loading}
          aria-label="Refresh AI agents"
          className="border-border/70 bg-card/60"
        >
          <RefreshCwIcon
            className={`size-4 ${loading ? "animate-spin" : ""}`}
          />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex h-9 min-w-[11rem] flex-1 items-center">
          <SearchIcon
            className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search runtimes"
            aria-label="Search runtimes"
            className="h-full w-full rounded-full border border-border/70 bg-card/60 pl-9 pr-8 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-brand/50 focus:ring-2 focus:ring-brand/15"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear runtime search"
              className="absolute right-2.5 flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </label>
        <div
          role="group"
          aria-label="Filter runtimes"
          className="inline-flex items-center gap-0.5 rounded-full border border-border/60 bg-muted/35 p-0.5"
        >
          {filters.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.id)}
                className={cn(
                  "flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors",
                  active
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
                <span
                  className={cn(
                    "tabular-nums",
                    active ? "text-muted-foreground" : "text-muted-foreground/70",
                  )}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {loading && ordered.length === 0 ? (
        <div
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          aria-label="Loading runtimes"
        >
          {Array.from({ length: 4 }).map((_, index) => (
            <div
              key={index}
              className="h-[7.4rem] animate-pulse rounded-2xl border border-border/40 bg-muted/20"
            />
          ))}
        </div>
      ) : !hasVisible ? (
        <div className="grid justify-items-center gap-1.5 rounded-2xl border border-dashed border-border/70 bg-muted/15 px-4 py-8 text-center">
          <span className="mb-1 flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <SearchIcon className="size-4" aria-hidden="true" />
          </span>
          <p className="text-sm font-medium">
            {queryText
              ? "No runtimes match your search"
              : filter === "ready"
                ? "No runtimes are ready yet"
                : "No runtimes need setup"}
          </p>
          <p className="text-xs text-muted-foreground">
            {queryText
              ? "Try another name, or clear the search."
              : "Change the filter to see other runtimes."}
          </p>
          {(queryText || filter !== "all") && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
              className="mt-1 text-xs font-medium text-brand hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-5">
          {renderSection(
            "Ready",
            "Installed and ready to run",
            visibleReady,
            "ready",
          )}
          {renderSection(
            "Needs setup",
            "Install or sign in to use",
            visibleSetup,
            "setup",
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
