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
import { setHapticsEnabled as setHapticsModuleEnabled } from "@/src/haptics";

export type ChatTextSize = "small" | "medium" | "large";

const PINNED_AGENTS_KEY = "memo.phone.pinned-agents";
const CHAT_TEXT_SIZE_KEY = "memo.phone.chat-text-size";
const HAPTICS_KEY = "memo.phone.haptics";
const SHOW_TIMESTAMPS_KEY = "memo.phone.show-timestamps";

type PhonePreferencesState = Readonly<{
  pinnedAgentIds: readonly string[];
  togglePinnedAgent: (agentId: string) => void;
  chatTextSize: ChatTextSize;
  setChatTextSize: (size: ChatTextSize) => void;
  hapticsEnabled: boolean;
  setHapticsEnabledPreference: (enabled: boolean) => void;
  showTimestamps: boolean;
  setShowTimestamps: (show: boolean) => void;
}>;

const PhonePreferencesContext = createContext<PhonePreferencesState | null>(
  null,
);

function isChatTextSize(value: string): value is ChatTextSize {
  return value === "small" || value === "medium" || value === "large";
}

function parsePinnedAgents(raw: string | null): readonly string[] {
  if (!raw) return [];
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return [];
    return Array.from(
      new Set(
        data.filter(
          (item): item is string =>
            typeof item === "string" && item.trim().length > 0,
        ),
      ),
    );
  } catch {
    return [];
  }
}

export function PhonePreferencesProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const [pinnedAgentIds, setPinnedAgentIds] = useState<readonly string[]>([]);
  const [chatTextSize, setChatTextSizeState] = useState<ChatTextSize>("medium");
  const [hapticsEnabled, setHapticsEnabledState] = useState(true);
  const [showTimestamps, setShowTimestampsState] = useState(true);

  useEffect(() => {
    let mounted = true;
    void Promise.all([
      AsyncStorage.getItem(PINNED_AGENTS_KEY),
      AsyncStorage.getItem(CHAT_TEXT_SIZE_KEY),
      AsyncStorage.getItem(HAPTICS_KEY),
      AsyncStorage.getItem(SHOW_TIMESTAMPS_KEY),
    ])
      .then(([pinnedRaw, textSize, haptics, timestamps]) => {
        if (!mounted) return;
        setPinnedAgentIds(parsePinnedAgents(pinnedRaw));
        if (textSize && isChatTextSize(textSize)) {
          setChatTextSizeState(textSize);
        }
        const hapticsValue = haptics !== "false";
        setHapticsEnabledState(hapticsValue);
        setHapticsModuleEnabled(hapticsValue);
        setShowTimestampsState(timestamps !== "false");
      })
      .catch(() => {
        // Keep the default preferences when saved values cannot be read.
      });
    return () => {
      mounted = false;
    };
  }, []);

  const togglePinnedAgent = useCallback(
    (agentId: string) => {
      const next = pinnedAgentIds.includes(agentId)
        ? pinnedAgentIds.filter((id) => id !== agentId)
        : [agentId, ...pinnedAgentIds];
      setPinnedAgentIds(next);
      void AsyncStorage.setItem(PINNED_AGENTS_KEY, JSON.stringify(next));
    },
    [pinnedAgentIds],
  );

  const setChatTextSize = useCallback((size: ChatTextSize) => {
    setChatTextSizeState(size);
    void AsyncStorage.setItem(CHAT_TEXT_SIZE_KEY, size);
  }, []);

  const setHapticsEnabledPreference = useCallback((enabled: boolean) => {
    setHapticsEnabledState(enabled);
    setHapticsModuleEnabled(enabled);
    void AsyncStorage.setItem(HAPTICS_KEY, String(enabled));
  }, []);

  const setShowTimestamps = useCallback((show: boolean) => {
    setShowTimestampsState(show);
    void AsyncStorage.setItem(SHOW_TIMESTAMPS_KEY, String(show));
  }, []);

  const value = useMemo(
    () => ({
      pinnedAgentIds,
      togglePinnedAgent,
      chatTextSize,
      setChatTextSize,
      hapticsEnabled,
      setHapticsEnabledPreference,
      showTimestamps,
      setShowTimestamps,
    }),
    [
      pinnedAgentIds,
      togglePinnedAgent,
      chatTextSize,
      setChatTextSize,
      hapticsEnabled,
      setHapticsEnabledPreference,
      showTimestamps,
      setShowTimestamps,
    ],
  );

  return (
    <PhonePreferencesContext.Provider value={value}>
      {children}
    </PhonePreferencesContext.Provider>
  );
}

export function usePhonePreferences() {
  const value = useContext(PhonePreferencesContext);
  if (!value) {
    throw new Error(
      "usePhonePreferences must be used inside PhonePreferencesProvider.",
    );
  }
  return value;
}
