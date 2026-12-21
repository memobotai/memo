import { create } from "zustand";
import type { MascotExpression } from "@/agents/mascot-body";

export interface AgentAvatarExtras {
  /** Uploaded profile picture as a data URL. Wins over the mascot avatar. */
  avatarUrl?: string;
  /** Pinned facial expression. Unset means follow the agent's activity. */
  expression?: MascotExpression;
}

const STORAGE_KEY = "memo.agent-avatar-extras.v1";

type ExtrasStore = {
  extras: Record<string, AgentAvatarExtras>;
  setAvatarUrl: (agentId: string, avatarUrl: string | null) => void;
  setExpression: (
    agentId: string,
    expression: MascotExpression | null,
  ) => void;
  /** Move draft extras onto a freshly created agent id. */
  adopt: (fromId: string, toId: string) => void;
};

function load(): Record<string, AgentAvatarExtras> {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "{}",
    );
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, AgentAvatarExtras>)
      : {};
  } catch {
    return {};
  }
}

function save(extras: Record<string, AgentAvatarExtras>) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(extras));
}

export const useAvatarExtras = create<ExtrasStore>((set) => ({
  extras: typeof window === "undefined" ? {} : load(),
  setAvatarUrl: (agentId, avatarUrl) =>
    set((state) => {
      const next = { ...state.extras };
      const current = { ...next[agentId] };
      if (avatarUrl) current.avatarUrl = avatarUrl;
      else delete current.avatarUrl;
      if (Object.keys(current).length) next[agentId] = current;
      else delete next[agentId];
      save(next);
      return { extras: next };
    }),
  setExpression: (agentId, expression) =>
    set((state) => {
      const next = { ...state.extras };
      const current = { ...next[agentId] };
      if (expression) current.expression = expression;
      else delete current.expression;
      if (Object.keys(current).length) next[agentId] = current;
      else delete next[agentId];
      save(next);
      return { extras: next };
    }),
  adopt: (fromId, toId) =>
    set((state) => {
      const draft = state.extras[fromId];
      if (!draft) return state;
      const next = { ...state.extras, [toId]: draft };
      delete next[fromId];
      save(next);
      return { extras: next };
    }),
}));
