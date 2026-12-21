import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Titlebar from "@/components/titlebar";
import { AppSidebar, SidebarChromeProvider, useSidebarWidth } from "@/components/app-sidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import { RuntimeProvider } from "@/runtime-provider";
import { AgentSetupGate } from "@/agents/agent-setup-gate";
import { AgentProvider } from "@/agents/agent-provider";
import { GatewayStartup } from "@/components/gateway-startup";
import { WorkspaceShortcuts } from "@/components/workspace-shortcuts";
import "./index.css";
import { initializeTheme } from "./theme";
import { AgentGroupProvider } from "@/agents/agent-groups";

function WorkspaceSession() {
  const sidebarWidth = useSidebarWidth();
  return (
    <>
      <Titlebar sidebarWidth={sidebarWidth} />
      <div className="min-w-0 flex-1" style={{ marginLeft: `${sidebarWidth}px` }}>
        <App />
      </div>
    </>
  );
}

function WorkspaceShell() {
  return (
    <SidebarChromeProvider>
      <SidebarProvider className="h-dvh min-h-0 overflow-hidden">
        <AppSidebar />
        <RuntimeProvider>
          <WorkspaceShortcuts />
          <WorkspaceSession />
        </RuntimeProvider>
      </SidebarProvider>
    </SidebarChromeProvider>
  );
}

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error('Missing renderer mount element: expected <div id="root">.');
}

initializeTheme();

createRoot(rootElement).render(
  <React.StrictMode>
    <GatewayStartup>
      <AgentProvider>
        <AgentGroupProvider>
          <AgentSetupGate>
            <WorkspaceShell />
          </AgentSetupGate>
        </AgentGroupProvider>
      </AgentProvider>
    </GatewayStartup>
  </React.StrictMode>,
);
