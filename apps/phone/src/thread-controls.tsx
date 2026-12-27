import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PermissionMode, ThinkingMode } from "@/src/agent-config";
import { usePhone } from "@/src/providers/phone-provider";

const THREAD_CONTROLS_PREFIX = "memo.phone.thread-controls.";

type ThreadControls = Readonly<{
  permissionMode?: PermissionMode;
  thinkingMode?: ThinkingMode;
}>;

type StoredControls = Readonly<{
  key: string;
  value: ThreadControls;
}>;

type ThreadControlsValue = Readonly<{
  permissionMode: PermissionMode;
  setPermissionMode: (mode: PermissionMode) => void;
  thinkingMode: ThinkingMode;
  setThinkingMode: (mode: ThinkingMode) => void;
}>;

const ThreadControlsContext = createContext<ThreadControlsValue | null>(null);

function parseControls(raw: string | null): ThreadControls {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object") return {};
    const record = value as Record<string, unknown>;
    const allowedPermission: readonly PermissionMode[] = [
      "always_ask",
      "approve_for_me",
      "full_access",
    ];
    const allowedThinking: readonly ThinkingMode[] = [
      "off",
      "low",
      "medium",
      "high",
    ];
    return {
      ...(typeof record.permissionMode === "string" &&
      (allowedPermission as readonly string[]).includes(record.permissionMode)
        ? { permissionMode: record.permissionMode as PermissionMode }
        : {}),
      ...(typeof record.thinkingMode === "string" &&
      (allowedThinking as readonly string[]).includes(record.thinkingMode)
        ? { thinkingMode: record.thinkingMode as ThinkingMode }
        : {}),
    };
  } catch {
    return {};
  }
}

export function ThreadControlsProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { activeComputer, activeAgent } = usePhone();
  const key = `${THREAD_CONTROLS_PREFIX}${encodeURIComponent(
    activeComputer?.id ?? "none",
  )}::${encodeURIComponent(activeAgent.id)}`;
  const [stored, setStored] = useState<StoredControls | null>(null);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(key)
      .then((raw) => {
        if (active) setStored({ key, value: parseControls(raw) });
      })
      .catch(() => {
        if (active) setStored({ key, value: {} });
      });
    return () => {
      active = false;
    };
  }, [key]);

  const current = stored?.key === key ? stored.value : {};

  const setPermissionMode = useCallback(
    (mode: PermissionMode) => {
      const next: ThreadControls = {
        ...current,
        permissionMode: mode,
      };
      setStored({ key, value: next });
      void AsyncStorage.setItem(key, JSON.stringify(next));
    },
    [current, key],
  );

  const setThinkingMode = useCallback(
    (mode: ThinkingMode) => {
      const next: ThreadControls = {
        ...current,
        thinkingMode: mode,
      };
      setStored({ key, value: next });
      void AsyncStorage.setItem(key, JSON.stringify(next));
    },
    [current, key],
  );

  const value = useMemo(
    () => ({
      permissionMode: current.permissionMode ?? activeAgent.bot.permissionMode,
      setPermissionMode,
      thinkingMode: current.thinkingMode ?? "off",
      setThinkingMode,
    }),
    [
      activeAgent.bot.permissionMode,
      current.permissionMode,
      current.thinkingMode,
      setPermissionMode,
      setThinkingMode,
    ],
  );

  return (
    <ThreadControlsContext.Provider value={value}>
      {children}
    </ThreadControlsContext.Provider>
  );
}

export function useThreadControls() {
  const value = useContext(ThreadControlsContext);
  if (!value) {
    throw new Error(
      "useThreadControls must be used inside ThreadControlsProvider.",
    );
  }
  return value;
}
