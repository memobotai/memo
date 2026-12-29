import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  CalendarClockIcon,
  CalendarPlusIcon,
  CloudIcon,
  GlobeIcon,
  LoaderCircleIcon,
  MonitorIcon,
  MonitorUpIcon,
  PackageIcon,
  PlusIcon,
  RefreshCwIcon,
  SparklesIcon,
  Trash2Icon,
} from "lucide-react";
import {
  useAgents,
  type AgentProfile,
  type ComputerTarget,
} from "@/agents/agent-provider";
import { AgentAvatar } from "@/agents/agent-activity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type Routine = Readonly<{
  id: string;
  agentId: string;
  name: string;
  prompt: string;
  cadence: "daily" | "weekdays" | "weekly";
  time: string;
  enabled: boolean;
  createdAt: string;
}>;

const ROUTINES_KEY = "memo.agent-routines.v1";
const ROUTINES_EVENT = "memo:agent-routines-changed";

function loadRoutines(): Routine[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(ROUTINES_KEY) ?? "[]",
    );
    return Array.isArray(value)
      ? value.filter(
          (item): item is Routine =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.agentId === "string" &&
            typeof item.name === "string" &&
            typeof item.prompt === "string" &&
            ["daily", "weekdays", "weekly"].includes(item.cadence) &&
            typeof item.time === "string" &&
            typeof item.enabled === "boolean",
        )
      : [];
  } catch {
    return [];
  }
}

function nextRun(routine: Routine) {
  const [hours, minutes] = routine.time.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return "—";
  }
  const next = new Date();
  next.setSeconds(0, 0);
  next.setHours(hours, minutes, 0, 0);
  if (next <= new Date()) next.setDate(next.getDate() + 1);
  if (routine.cadence === "weekdays") {
    while (next.getDay() === 0 || next.getDay() === 6) {
      next.setDate(next.getDate() + 1);
    }
  }
  if (routine.cadence === "weekly") {
    while (next.getDay() !== 1) next.setDate(next.getDate() + 1);
  }
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(next);
}

function useAgentRoutines() {
  const [routines, setRoutines] = useState<Routine[]>(loadRoutines);

  useEffect(() => {
    const reload = () => setRoutines(loadRoutines());
    window.addEventListener(ROUTINES_EVENT, reload);
    window.addEventListener("storage", reload);
    return () => {
      window.removeEventListener(ROUTINES_EVENT, reload);
      window.removeEventListener("storage", reload);
    };
  }, []);

  const persist = useCallback((next: Routine[]) => {
    setRoutines(next);
    localStorage.setItem(ROUTINES_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(ROUTINES_EVENT));
  }, []);

  return { routines, persist };
}

const COMPUTER_OPTIONS: ReadonlyArray<{
  id: ComputerTarget;
  label: string;
  description: string;
  Icon: typeof MonitorIcon;
}> = [
  {
    id: "auto",
    label: "Auto",
    description: "Choose automatically",
    Icon: SparklesIcon,
  },
  {
    id: "host",
    label: "This computer",
    description: "Desktop",
    Icon: MonitorIcon,
  },
  {
    id: "local_vm",
    label: "Local VM",
    description: "Shared sandbox",
    Icon: PackageIcon,
  },
  {
    id: "vps",
    label: "VPS",
    description: "Remote desktop",
    Icon: CloudIcon,
  },
  {
    id: "browser",
    label: "Browser",
    description: "Web browser only",
    Icon: GlobeIcon,
  },
];

export function AgentComputerSection({
  agent,
}: Readonly<{ agent: AgentProfile }>) {
  const { updateAgentComputer } = useAgents();
  const [switchingComputer, setSwitchingComputer] = useState(false);
  const [computerError, setComputerError] = useState("");
  const [preview, setPreview] = useState("");
  const [previewError, setPreviewError] = useState("");
  const [loadingPreview, setLoadingPreview] = useState(false);

  const refreshPreview = useCallback(async () => {
    setLoadingPreview(true);
    setPreviewError("");
    try {
      const result = await window.desktopApi.virtualDesktop.preview(
        agent.computerTarget === "vps" ? "vps" : "local_vm",
      );
      setPreview(result.image);
    } catch (reason) {
      setPreview("");
      setPreviewError(
        reason instanceof Error
          ? reason.message
          : "Could not preview the shared VM.",
      );
    } finally {
      setLoadingPreview(false);
    }
  }, [agent]);

  const remotePreview =
    agent.computerTarget === "local_vm" || agent.computerTarget === "vps";

  useEffect(() => {
    if (remotePreview) void refreshPreview();
    else {
      setPreview("");
      setPreviewError("");
    }
  }, [remotePreview, refreshPreview]);

  const chooseComputer = async (target: ComputerTarget) => {
    setSwitchingComputer(true);
    setComputerError("");
    try {
      await updateAgentComputer(agent.id, target);
    } catch (reason) {
      setComputerError(
        reason instanceof Error
          ? reason.message
          : "Could not update this agent.",
      );
    } finally {
      setSwitchingComputer(false);
    }
  };

  return (
    <section className="grid gap-3">
      <div className="grid grid-cols-3 gap-2" aria-label="Computer target">
        {COMPUTER_OPTIONS.map(({ id, label, description, Icon }) => {
          const selected = agent.computerTarget === id;
          return (
            <button
              key={id}
              type="button"
              disabled={switchingComputer}
              aria-pressed={selected}
              onClick={() => void chooseComputer(id)}
              className={cn(
                "grid min-h-24 place-items-center gap-1.5 rounded-2xl border p-2.5 text-xs transition-all",
                selected
                  ? "border-brand/50 bg-brand/10 text-brand shadow-sm"
                  : "border-border/60 bg-card/50 hover:border-border hover:bg-muted/40",
              )}
            >
              <span
                className={cn(
                  "flex size-9 items-center justify-center rounded-xl",
                  selected ? "bg-brand/15" : "bg-muted/60",
                )}
              >
                {switchingComputer && selected ? (
                  <LoaderCircleIcon className="size-4 animate-spin" />
                ) : (
                  <Icon className="size-4" />
                )}
              </span>
              <span className="font-medium">{label}</span>
              <span className="text-[10px] text-muted-foreground">
                {description}
              </span>
            </button>
          );
        })}
      </div>

      {computerError && (
        <p
          role="alert"
          className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {computerError}
        </p>
      )}

      <div className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground">
              <MonitorUpIcon className="size-4" />
            </span>
            <div>
              <p className="text-xs font-semibold">Desktop preview</p>
              <p className="text-[10px] text-muted-foreground">
                {agent.computerTarget === "local_vm"
                  ? "Local VM on this computer"
                  : agent.computerTarget === "vps"
                    ? "Remote VPS"
                    : agent.computerTarget === "browser"
                      ? "Browser only"
                      : agent.computerTarget === "auto"
                        ? "Chosen automatically"
                        : "This agent uses your computer"}
              </p>
            </div>
          </div>
          {remotePreview && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              disabled={loadingPreview}
              onClick={() => void refreshPreview()}
              aria-label="Refresh desktop preview"
            >
              {loadingPreview ? (
                <LoaderCircleIcon className="animate-spin" />
              ) : (
                <RefreshCwIcon />
              )}
            </Button>
          )}
        </div>
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-black/80">
          {preview ? (
            <img
              src={preview}
              alt="Shared virtual desktop"
              className="size-full object-contain"
            />
          ) : (
            <div className="grid justify-items-center gap-2 px-6 text-center text-[11px] text-muted-foreground">
              <MonitorUpIcon className="size-6" />
              <span>
                {previewError ||
                  (remotePreview
                    ? `Connect the ${agent.computerTarget === "vps" ? "VPS" : "Local VM"} to see a preview.`
                    : agent.computerTarget === "browser"
                      ? "This agent uses the browser instead of desktop control."
                      : agent.computerTarget === "auto"
                        ? "Memo chooses where this agent runs."
                        : "Host preview stays hidden until the agent requests access.")}
              </span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function AgentRoutines({
  agent,
}: Readonly<{ agent: AgentProfile }>) {
  const { routines, persist } = useAgentRoutines();
  const [showRoutineForm, setShowRoutineForm] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [cadence, setCadence] = useState<Routine["cadence"]>("daily");
  const [time, setTime] = useState("09:00");

  const agentRoutines = useMemo(
    () => routines.filter((routine) => routine.agentId === agent?.id),
    [agent?.id, routines],
  );

  const addRoutine = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !prompt.trim()) return;
    persist([
      ...routines,
      {
        id: crypto.randomUUID(),
        agentId: agent.id,
        name: name.trim(),
        prompt: prompt.trim(),
        cadence,
        time,
        enabled: true,
        createdAt: new Date().toISOString(),
      },
    ]);
    setName("");
    setPrompt("");
    setShowRoutineForm(false);
  };

  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold">Routines</p>
          <p className="text-[11px] text-muted-foreground">
            Schedules are saved separately for {agent.name}.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={showRoutineForm}
          onClick={() => setShowRoutineForm((value) => !value)}
          className="rounded-full px-3"
        >
          <CalendarPlusIcon /> Schedule routine
        </Button>
      </div>

      {showRoutineForm && (
        <form
          className="grid gap-2 rounded-2xl border border-border/60 bg-muted/25 p-3"
          onSubmit={addRoutine}
        >
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Routine name"
            className="rounded-xl"
            required
          />
          <textarea
            className="min-h-20 resize-y rounded-xl border border-input bg-background px-3 py-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="What should this agent do?"
            required
          />
          <div className="grid grid-cols-[1fr_110px] gap-2">
            <select
              className="h-9 rounded-xl border border-input bg-background px-2 text-xs"
              value={cadence}
              onChange={(event) =>
                setCadence(event.target.value as Routine["cadence"])
              }
            >
              <option value="daily">Every day</option>
              <option value="weekdays">Weekdays</option>
              <option value="weekly">Every Monday</option>
            </select>
            <Input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className="rounded-xl"
              required
            />
          </div>
          <Button type="submit" size="sm" className="rounded-full">
            <PlusIcon /> Schedule routine
          </Button>
        </form>
      )}

      <div className="grid gap-2">
        {agentRoutines.map((routine) => (
          <div
            key={routine.id}
            className="grid gap-2 rounded-2xl border border-border/60 bg-card/50 p-3"
          >
            <div className="flex items-start gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <CalendarClockIcon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold">
                  {routine.name}
                </p>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                  {routine.prompt}
                </p>
              </div>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete ${routine.name}`}
                onClick={() =>
                  persist(routines.filter((item) => item.id !== routine.id))
                }
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2Icon />
              </Button>
            </div>
            <div className="flex items-center justify-between pl-10 text-[10px] text-muted-foreground">
              <span>Next {nextRun(routine)}</span>
              <button
                type="button"
                aria-pressed={routine.enabled}
                className={cn(
                  "rounded-full px-2 py-0.5 font-medium transition-colors",
                  routine.enabled
                    ? "bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/15 dark:text-emerald-300"
                    : "bg-muted text-muted-foreground",
                )}
                onClick={() =>
                  persist(
                    routines.map((item) =>
                      item.id === routine.id
                        ? { ...item, enabled: !item.enabled }
                        : item,
                    ),
                  )
                }
              >
                {routine.enabled ? "On" : "Off"}
              </button>
            </div>
          </div>
        ))}
        {agentRoutines.length === 0 && (
          <div className="rounded-2xl border border-dashed border-border/70 bg-muted/15 px-3 py-5 text-center text-[11px] text-muted-foreground">
            No routines scheduled.
          </div>
        )}
      </div>
    </section>
  );
}

export function AgentDesktopPanel({
  agent,
}: Readonly<{
  agent: AgentProfile;
}>) {
  return (
    <aside className="fixed right-3 top-[6.5rem] bottom-3 z-[60] w-[320px] overflow-y-auto rounded-3xl border border-border/70 bg-popover/95 p-4 shadow-xl backdrop-blur xl:w-[380px]">
      <div className="grid gap-5">
        <div className="flex items-center gap-3 rounded-2xl border border-border/50 bg-muted/20 p-3">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-card ring-1 ring-border/50">
            <AgentAvatar
              agentId={agent.id}
              body={agent.body}
              color={agent.color}
              className="size-8"
            />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{agent.name}</p>
            <p className="truncate text-[11px] text-muted-foreground">
              {agent.role}
            </p>
          </div>
        </div>
        <AgentComputerSection agent={agent} />
        <div className="h-px bg-border/60" />
        <AgentRoutines agent={agent} />
      </div>
    </aside>
  );
}
