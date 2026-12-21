import { useSyncExternalStore } from "react";

const STORAGE_KEY = "memo.agent-backends.v1";
const EMPTY: readonly AgentBackendData[] = [];

type BackendSnapshot = Readonly<{
  backends: readonly AgentBackendData[];
  loading: boolean;
}>;

function readCache(): AgentBackendData[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function persist(backends: readonly AgentBackendData[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(backends));
  } catch {
    // Storage is best-effort; detection still works without it.
  }
}

const cached = readCache();
let snapshot: BackendSnapshot = {
  backends: cached ?? EMPTY,
  loading: cached === null,
};
let pending: Promise<AgentBackendData[]> | undefined;
let refreshSeq = 0;
let lastFetchAt = 0;
let followUpTimer: ReturnType<typeof setTimeout> | undefined;
let followUpAttempts = 0;
const FRESH_MS = 30_000;
const SUMMARY_FOLLOW_UP_MS = 2_000;
const SUMMARY_FOLLOW_UP_MAX = 15;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Partial<BackendSnapshot>) {
  snapshot = { ...snapshot, ...next };
  emit();
}

function clearSummaryFollowUp() {
  followUpAttempts = 0;
  if (followUpTimer !== undefined) {
    clearTimeout(followUpTimer);
    followUpTimer = undefined;
  }
}

function scheduleSummaryFollowUp() {
  if (followUpTimer !== undefined || followUpAttempts >= SUMMARY_FOLLOW_UP_MAX) {
    return;
  }
  followUpAttempts += 1;
  followUpTimer = setTimeout(() => {
    followUpTimer = undefined;
    lastFetchAt = 0;
    void fetchBackends().catch(() => {});
  }, SUMMARY_FOLLOW_UP_MS);
}

async function fetchBackends(force = false): Promise<AgentBackendData[]> {
  if (
    typeof window === "undefined" ||
    typeof window.desktopApi === "undefined" ||
    !window.desktopApi.agents
  ) {
    setSnapshot({ loading: false });
    return [];
  }
  if (!force && pending) return pending;
  if (!force && Date.now() - lastFetchAt < FRESH_MS) {
    return Promise.resolve([...snapshot.backends]);
  }
  if (force) pending = undefined;

  const seq = ++refreshSeq;
  lastFetchAt = Date.now();
  setSnapshot({ loading: snapshot.backends.length === 0 });

  const request = window.desktopApi.agents
    .backends({ fast: true, refresh: force })
    .then((data) => {
      if (seq === refreshSeq) {
        lastFetchAt = Date.now();
        persist(data);
        setSnapshot({ backends: data, loading: false });
        if (data.some((backend) => backend.detection === "summary")) {
          scheduleSummaryFollowUp();
        } else {
          clearSummaryFollowUp();
        }
      }
      return data;
    })
    .catch((error) => {
      setSnapshot({ loading: false });
      throw error;
    });

  pending = request;
  try {
    return await request;
  } finally {
    if (pending === request) pending = undefined;
  }
}

export function ensureAgentBackends() {
  void fetchBackends().catch(() => {});
}

export function refreshAgentBackends() {
  return fetchBackends(true);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  ensureAgentBackends();
  return () => {
    listeners.delete(listener);
  };
}

export function useAgentBackends(): BackendSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}
