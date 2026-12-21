import { create } from "zustand";
import { MascotAvatar } from "@/agents/mascot-body";
import type { MascotBodyId } from "@/agents/mascot-bodies";
import { useAvatarExtras } from "@/agents/avatar-extras";

export type AgentActivity = "idle" | "loading" | "done" | "error";

const timers = new Map<string, ReturnType<typeof setTimeout>>();

type ActivityStore = {
  activities: Record<string, AgentActivity>;
  setActivity: (agentId: string, activity: AgentActivity) => void;
};

const useActivityStore = create<ActivityStore>((set) => ({
  activities: {},
  setActivity: (agentId, activity) =>
    set((state) => ({ activities: { ...state.activities, [agentId]: activity } })),
}));

export function setAgentActivity(agentId: string, activity: AgentActivity) {
  const timer = timers.get(agentId);
  if (timer) clearTimeout(timer);
  useActivityStore.getState().setActivity(agentId, activity);
  if (activity === "done" || activity === "error") {
    timers.set(agentId, setTimeout(() => {
      useActivityStore.getState().setActivity(agentId, "idle");
      timers.delete(agentId);
    }, 1800));
  }
}

/**
 * The agent's mascot, carrying identity and status together. It pulses while
 * the agent is working, so activity stays legible without a separate dot.
 */
export function AgentAvatar({
  agentId,
  body,
  color,
  className = "",
}: Readonly<{
  agentId: string;
  body: MascotBodyId;
  color?: string;
  className?: string;
}>) {
  const activity = useActivityStore((state) => state.activities[agentId] ?? "idle");
  const extras = useAvatarExtras((state) => state.extras[agentId]);
  if (extras?.avatarUrl) {
    return (
      <span
        className={`relative inline-flex shrink-0 overflow-hidden rounded-full ${activity === "loading" ? "animate-pulse" : ""} ${className}`}
        role="status"
        aria-label={`Agent ${activity}`}
        title={activity}
      >
        <img
          src={extras.avatarUrl}
          alt=""
          className="size-full object-cover"
          draggable={false}
        />
      </span>
    );
  }
  return (
    <span
      className={`relative inline-flex shrink-0 ${activity === "loading" ? "animate-pulse" : ""} ${className}`}
      role="status"
      aria-label={`Agent ${activity}`}
      title={activity}
    >
      <MascotAvatar
        body={body}
        color={color}
        className="size-full"
        expression={extras?.expression ?? activity}
      />
    </span>
  );
}
