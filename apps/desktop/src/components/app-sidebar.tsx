import { useState, useEffect, createContext, useContext, type CSSProperties, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import {
  AppWindowIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarHeader,
} from "@/components/ui/sidebar";
import { useAgents } from "@/agents/agent-provider";
import { useAgentGroups } from "@/agents/agent-groups";
import { AgentAvatar } from "@/agents/agent-activity";
import { AgentSidebarSection } from "@/agents/agent-sidebar-section";
import { SettingsDialog } from "@/components/settings-dialog";
import { Button } from "@/components/ui/button";

const DEFAULT_SIDEBAR_WIDTH = 232;
const MIN_SIDEBAR_WIDTH = 190;
const MAX_SIDEBAR_WIDTH = 420;
const COLLAPSED_WIDTH = 48;

type SidebarChrome = {
  width: number;
  collapsed: boolean;
  toggleCollapsed: () => void;
  onResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
};

const SidebarChromeContext = createContext<SidebarChrome | null>(null);

export function useSidebarWidth() {
  return useContext(SidebarChromeContext)?.width ?? DEFAULT_SIDEBAR_WIDTH;
}

export function useSidebarCollapsed() {
  return useContext(SidebarChromeContext)?.collapsed ?? false;
}

function clampSidebarWidth(width: number) {
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width));
}

export function SidebarChromeProvider({ children }: { children: ReactNode }) {
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const saved = localStorage.getItem("memo-sidebar-width");
    const parsed = saved ? Number(saved) : DEFAULT_SIDEBAR_WIDTH;
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : DEFAULT_SIDEBAR_WIDTH;
  });
  const [isCollapsed, setIsCollapsed] = useState(() => {
    return localStorage.getItem("memo-sidebar-collapsed") === "true";
  });

  useEffect(() => {
    localStorage.setItem("memo-sidebar-width", String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem("memo-sidebar-collapsed", String(isCollapsed));
  }, [isCollapsed]);

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      setSidebarWidth(clampSidebarWidth(moveEvent.clientX));
    };
    const onUp = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onUp);
  };

  const effectiveWidth = isCollapsed ? COLLAPSED_WIDTH : sidebarWidth;

  return (
    <SidebarChromeContext.Provider
      value={{
        width: effectiveWidth,
        collapsed: isCollapsed,
        toggleCollapsed: () => setIsCollapsed((collapsed) => !collapsed),
        onResizePointerDown,
      }}
    >
      {children}
    </SidebarChromeContext.Provider>
  );
}

export function AppSidebar() {
  const [search, setSearch] = useState("");
  const [settingsDialog, setSettingsDialog] = useState<"settings" | "apps" | null>(null);
  const { agents, activeAgent, selectAgent } = useAgents();
  const { groups, activeGroup, selectGroup, clearActiveGroup } = useAgentGroups();
  const { width, collapsed, toggleCollapsed, onResizePointerDown } = useContext(SidebarChromeContext) ?? {
    width: DEFAULT_SIDEBAR_WIDTH,
    collapsed: false,
    toggleCollapsed: () => {},
    onResizePointerDown: () => {},
  };
  const isMac = window.desktopApi.platform === "darwin";

  return (
    <>
          <Sidebar
            collapsible="none"
            style={{ width, "--sidebar-width": `${width}px` } as CSSProperties}
            className="liquid-panel drag fixed inset-y-0 left-0 z-[80] border-r border-sidebar !shadow-none [&_a]:no-drag [&_button]:no-drag [&_input]:no-drag [&_textarea]:no-drag"
          >
            <SidebarHeader
              className={`gap-3 px-3 pb-2 ${isMac ? "pt-12" : "pt-4"}`}
            >
              <div className="flex items-center gap-2">
                {!collapsed ? (
                  <>
                    <span className="flex size-6 items-center justify-center rounded-lg bg-gradient-to-br from-brand to-violet-500 text-[11px] font-bold text-white shadow-sm">
                      m
                    </span>
                    <span className="text-[15px] leading-none font-semibold tracking-tight text-foreground">
                      memo
                    </span>
                  </>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon"
                  className="ml-auto h-6 w-6 px-0"
                  onClick={toggleCollapsed}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                >
                  {collapsed ? <PanelLeftOpenIcon className="size-4" /> : <PanelLeftCloseIcon className="size-4" />}
                </Button>
              </div>
              {!collapsed && (
                <label className="flex h-8 shrink-0 items-center gap-2 border border-sidebar-border bg-transparent px-2 text-muted-foreground focus-within:border-brand/45">
                  <SearchIcon className="size-3.5 shrink-0" aria-hidden="true" />
                  <input type="search" aria-label="Search agents" placeholder="find an agent" value={search} onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground" />
                </label>
              )}
            </SidebarHeader>
            {collapsed ? (
              <nav
                aria-label="Agents"
                className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto px-1 py-2"
              >
                {agents.map((agent) => {
                  const isActive = !activeGroup && agent.id === activeAgent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => {
                        clearActiveGroup();
                        selectAgent(agent.id);
                      }}
                      aria-label={agent.name}
                      aria-pressed={isActive}
                      title={agent.name}
                      className={`flex size-10 shrink-0 items-center justify-center rounded-xl border border-transparent transition-colors hover:border-border hover:bg-muted ${isActive ? "border-brand bg-accent" : ""}`}
                    >
                      <AgentAvatar
                        agentId={agent.id}
                        body={agent.body}
                        color={agent.color}
                        className="size-8"
                      />
                    </button>
                  );
                })}
                {groups.length > 0 ? (
                  <div className="my-1 h-px w-6 shrink-0 bg-border" />
                ) : null}
                {groups.map((group) => {
                  const isActive = activeGroup?.id === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => selectGroup(group.id)}
                      aria-label={group.name}
                      aria-pressed={isActive}
                      title={group.name}
                      className={`flex size-10 shrink-0 items-center justify-center rounded-xl border border-transparent transition-colors hover:border-border hover:bg-muted ${isActive ? "border-brand bg-accent text-foreground" : "text-muted-foreground"}`}
                    >
                      <UsersIcon className="size-5" aria-hidden="true" />
                    </button>
                  );
                })}
              </nav>
            ) : (
              <SidebarContent className="min-h-0 flex-1 overflow-y-auto">
                <AgentSidebarSection search={search} />
              </SidebarContent>
            )}
            <div className="no-drag mt-auto px-2 pb-2">
              {collapsed ? (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setSettingsDialog("apps")}
                    aria-label="App connections"
                    title="App connections"
                    className="flex size-10 items-center justify-center rounded-xl border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground"
                  >
                    <AppWindowIcon className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsDialog("settings")}
                    aria-label="Settings"
                    title="Settings"
                    className="flex size-10 items-center justify-center rounded-xl border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground"
                  >
                    <SettingsIcon className="size-4" />
                  </button>
                </div>
              ) : (
                <>
                  <Button
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 px-2 font-mono text-xs"
                    onClick={() => setSettingsDialog("apps")}
                  >
                    <AppWindowIcon className="size-4" /> connections
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 w-full justify-start gap-2 px-2 font-mono text-xs"
                    onClick={() => setSettingsDialog("settings")}
                  >
                    <SettingsIcon className="size-4" /> settings
                  </Button>
                </>
              )}
              <SettingsDialog
                hideTrigger
                label="Connections"
                initialSection="apps"
                icon="apps"
                open={settingsDialog === "apps"}
                onOpenChange={(open) => setSettingsDialog(open ? "apps" : null)}
              />
              <SettingsDialog
                hideTrigger
                open={settingsDialog === "settings"}
                onOpenChange={(open) => setSettingsDialog(open ? "settings" : null)}
              />
            </div>
          </Sidebar>
          {!collapsed && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onPointerDown={onResizePointerDown}
              className="no-drag group fixed top-0 bottom-0 z-[120] w-1 cursor-col-resize touch-none"
              style={{ left: width } as CSSProperties}
            >
              <div className="absolute inset-y-0 left-0 w-px bg-primary/50 opacity-0 transition-opacity group-hover:opacity-100 group-active:opacity-100" />
            </div>
          )}
    </>
  );
}
