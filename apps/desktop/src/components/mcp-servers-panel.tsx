import { useEffect, useState, type FormEvent } from "react";
import {
  CircleAlertIcon,
  GlobeIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  ServerIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import {
  DEFAULT_MCP_SERVER,
  MCP_TRANSPORT_OPTIONS,
  formatArgs,
  formatKeyValues,
  mcpServerTarget,
  parseArgs,
  parseKeyValues,
  type McpServer,
  type McpTransport,
} from "@/agents/mcp-servers";
import { useMcpServers } from "@/agents/use-mcp-servers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const TEXTAREA_CLASS =
  "min-h-20 w-full resize-y rounded-xl border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

function ServerFormDialog({
  server,
  onClose,
  onCreate,
  onUpdate,
}: Readonly<{
  server: McpServer | "new" | null;
  onClose: () => void;
  onCreate: (input: Parameters<ReturnType<typeof useMcpServers>["create"]>[0]) => Promise<unknown>;
  onUpdate: (
    serverId: string,
    input: Parameters<ReturnType<typeof useMcpServers>["update"]>[1],
  ) => Promise<unknown>;
}>) {
  const editing = server !== null && server !== "new" ? server : null;
  const [name, setName] = useState(DEFAULT_MCP_SERVER.name);
  const [transport, setTransport] = useState<McpTransport>(
    DEFAULT_MCP_SERVER.transport,
  );
  const [command, setCommand] = useState(DEFAULT_MCP_SERVER.command);
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState(DEFAULT_MCP_SERVER.url);
  const [headersText, setHeadersText] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (server === null) return;
    setError("");
    if (server === "new") {
      setName(DEFAULT_MCP_SERVER.name);
      setTransport(DEFAULT_MCP_SERVER.transport);
      setCommand(DEFAULT_MCP_SERVER.command);
      setArgsText("");
      setEnvText("");
      setUrl(DEFAULT_MCP_SERVER.url);
      setHeadersText("");
      setEnabled(true);
      return;
    }
    setName(server.name);
    setTransport(server.transport);
    setCommand(server.command);
    setArgsText(formatArgs(server.args));
    setEnvText(formatKeyValues(server.env));
    setUrl(server.url);
    setHeadersText(formatKeyValues(server.headers));
    setEnabled(server.enabled);
  }, [server]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setError("Enter a server name.");
      return;
    }
    if (transport === "stdio" && !command.trim()) {
      setError("Enter the command that starts this server.");
      return;
    }
    if (transport !== "stdio" && !/^https?:\/\//.test(url.trim())) {
      setError("Enter an http:// or https:// URL.");
      return;
    }
    setSaving(true);
    setError("");
    const payload = {
      name: name.trim(),
      transport,
      command: transport === "stdio" ? command.trim() : "",
      args: transport === "stdio" ? parseArgs(argsText) : [],
      env: transport === "stdio" ? parseKeyValues(envText) : {},
      url: transport === "stdio" ? "" : url.trim(),
      headers: transport === "stdio" ? {} : parseKeyValues(headersText),
      enabled,
    };
    try {
      if (editing) {
        await onUpdate(editing.id, payload);
      } else {
        await onCreate({ ...payload, id: undefined });
      }
      onClose();
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not save the server.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={server !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <div className="mb-1 flex size-9 items-center justify-center rounded-xl bg-brand/10 text-brand">
            <ServerIcon className="size-4" />
          </div>
          <DialogTitle>
            {editing ? `Edit ${editing.name}` : "Add MCP server"}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? "Update the connection. Agents use the new details on their next run."
              : "Define a custom Model Context Protocol server. Then allow it for the agents that need it."}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <label className="grid gap-1.5 text-xs font-medium">
            Name
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="GitHub"
              required
            />
          </label>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-xs font-medium">Transport</legend>
            <div className="grid grid-cols-3 gap-2">
              {MCP_TRANSPORT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={transport === option.id}
                  onClick={() => setTransport(option.id)}
                  title={option.description}
                  className={cn(
                    "rounded-xl border px-2 py-2 text-left text-xs transition-colors",
                    transport === option.id
                      ? "border-brand/60 bg-brand/10 text-foreground"
                      : "border-border/70 bg-muted/20 text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {
                MCP_TRANSPORT_OPTIONS.find((option) => option.id === transport)
                  ?.description
              }
            </p>
          </fieldset>
          {transport === "stdio" ? (
            <>
              <label className="grid gap-1.5 text-xs font-medium">
                Command
                <Input
                  value={command}
                  onChange={(event) => setCommand(event.target.value)}
                  placeholder="npx"
                  className="font-mono"
                  required
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Arguments
                <textarea
                  value={argsText}
                  onChange={(event) => setArgsText(event.target.value)}
                  placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/home/user/projects"}
                  className={TEXTAREA_CLASS}
                />
                <span className="text-[11px] font-normal text-muted-foreground">
                  One argument per line.
                </span>
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Environment variables
                <textarea
                  value={envText}
                  onChange={(event) => setEnvText(event.target.value)}
                  placeholder={"GITHUB_TOKEN=ghp_..."}
                  className={TEXTAREA_CLASS}
                />
                <span className="text-[11px] font-normal text-muted-foreground">
                  One NAME=value pair per line. Stored on this computer.
                </span>
              </label>
            </>
          ) : (
            <>
              <label className="grid gap-1.5 text-xs font-medium">
                URL
                <Input
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://example.com/mcp"
                  className="font-mono"
                  required
                />
              </label>
              <label className="grid gap-1.5 text-xs font-medium">
                Headers
                <textarea
                  value={headersText}
                  onChange={(event) => setHeadersText(event.target.value)}
                  placeholder={"Authorization=Bearer ..."}
                  className={TEXTAREA_CLASS}
                />
                <span className="text-[11px] font-normal text-muted-foreground">
                  One Header=value pair per line.
                </span>
              </label>
            </>
          )}
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border/60 bg-muted/25 px-3 py-2.5 text-xs">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              className="size-4 accent-primary"
            />
            <span className="grid gap-0.5">
              <span className="text-foreground">Enabled</span>
              <span className="text-[11px] text-muted-foreground">
                Disabled servers stay saved but are not sent to agents.
              </span>
            </span>
          </label>
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : null}
              {saving
                ? "Saving…"
                : editing
                  ? "Save changes"
                  : "Add server"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function McpServersPanel() {
  const { servers, loading, error, reload, create, update, remove } =
    useMcpServers();
  const [formTarget, setFormTarget] = useState<McpServer | "new" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<McpServer | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const toggleServer = async (server: McpServer) => {
    setTogglingId(server.id);
    setActionError("");
    try {
      await update(server.id, { enabled: !server.enabled });
    } catch (reason) {
      setActionError(
        reason instanceof Error
          ? reason.message
          : "Could not update the server.",
      );
    } finally {
      setTogglingId(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeletingId(pendingDelete.id);
    setActionError("");
    try {
      await remove(pendingDelete.id);
      setPendingDelete(null);
    } catch (reason) {
      setActionError(
        reason instanceof Error
          ? reason.message
          : "Could not delete the server.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  const enabledCount = servers.filter((server) => server.enabled).length;

  return (
    <div className="grid gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-1">
          <h3 className="text-base font-semibold tracking-tight">
            Custom MCP servers
          </h3>
          <p className="text-xs leading-5 text-muted-foreground">
            Add local commands or remote endpoints. Allow them per agent in
            Tools → Allowed MCP servers.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            onClick={() => void reload()}
            disabled={loading}
            aria-label="Refresh MCP servers"
            className="border-border/70 bg-card/60"
          >
            <RefreshCwIcon className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setFormTarget("new")}
            className="rounded-full px-3"
          >
            <PlusIcon /> Add server
          </Button>
        </div>
      </div>

      {servers.length > 0 && (
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium">
            {servers.length} configured
          </span>
          <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-500/15 dark:text-emerald-300">
            {enabledCount} enabled
          </span>
        </div>
      )}

      {loading && servers.length === 0 ? (
        <div className="grid gap-2" aria-label="Loading MCP servers">
          {Array.from({ length: 2 }).map((_, index) => (
            <div
              key={index}
              className="h-20 animate-pulse rounded-2xl border border-border/40 bg-muted/20"
            />
          ))}
        </div>
      ) : servers.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-2xl border border-dashed border-border/70 bg-muted/15 px-4 py-10 text-center">
          <span className="mb-1 flex size-11 items-center justify-center rounded-2xl bg-brand/10 text-brand">
            <ServerIcon className="size-5" />
          </span>
          <p className="text-sm font-medium">No MCP servers yet</p>
          <p className="max-w-xs text-xs leading-5 text-muted-foreground">
            Add a local stdio command or a remote HTTP/SSE endpoint, then allow
            it for an agent.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setFormTarget("new")}
            className="mt-1 rounded-full px-3"
          >
            <PlusIcon /> Add your first server
          </Button>
        </div>
      ) : (
        <div className="grid gap-2.5">
          {servers.map((server) => {
            const isStdio = server.transport === "stdio";
            const Icon = isStdio ? TerminalIcon : GlobeIcon;
            return (
              <article
                key={server.id}
                className={cn(
                  "flex items-start gap-3 rounded-2xl border p-3 transition-colors",
                  server.enabled
                    ? "border-border/60 bg-card/70"
                    : "border-border/40 bg-muted/15",
                )}
              >
                <span
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-xl",
                    server.enabled
                      ? "bg-brand/10 text-brand"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate text-sm font-semibold">
                      {server.name}
                    </p>
                    <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {server.id}
                    </span>
                    <span className="rounded-full bg-brand/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-brand">
                      {server.transport}
                    </span>
                    {!server.enabled && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        disabled
                      </span>
                    )}
                  </div>
                  <p
                    className="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                    title={mcpServerTarget(server)}
                  >
                    {mcpServerTarget(server) || "No target set"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={server.enabled}
                    aria-label={`${server.enabled ? "Disable" : "Enable"} ${server.name}`}
                    disabled={togglingId === server.id}
                    onClick={() => void toggleServer(server)}
                    className={cn(
                      "relative h-5 w-9 rounded-full transition-colors disabled:opacity-50",
                      server.enabled ? "bg-emerald-500" : "bg-muted-foreground/30",
                    )}
                  >
                    <span
                      className={cn(
                        "absolute top-0.5 size-4 rounded-full bg-white transition-transform",
                        server.enabled ? "left-[1.125rem]" : "left-0.5",
                      )}
                    />
                  </button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Edit ${server.name}`}
                    onClick={() => setFormTarget(server)}
                  >
                    <PencilIcon />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${server.name}`}
                    onClick={() => setPendingDelete(server)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {(error || actionError) && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          {actionError || error}
        </p>
      )}

      <ServerFormDialog
        server={formTarget}
        onClose={() => setFormTarget(null)}
        onCreate={create}
        onUpdate={update}
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && deletingId === null) setPendingDelete(null);
        }}
        title="Delete MCP server"
        description={
          pendingDelete
            ? `Delete "${pendingDelete.name}"? Agents that allow it will stop receiving its tools.`
            : ""
        }
        busy={pendingDelete !== null && deletingId === pendingDelete.id}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
