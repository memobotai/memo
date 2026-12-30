import { useState } from "react";
import {
  AppWindowIcon,
  BotIcon,
  CloudIcon,
  KeyRoundIcon,
  PackageIcon,
  QrCodeIcon,
  RefreshCwIcon,
  SettingsIcon,
  SunMoonIcon,
} from "lucide-react";
import { AppearancePanel } from "@/components/appearance-panel";
import { AiAgentsPanel } from "@/components/ai-agents-panel";
import { ApiKeysPanel } from "@/components/api-keys-panel";
import { ComposioPanel } from "@/components/composio-panel";
import { SystemHealthPanel } from "@/components/system-health-panel";
import { VirtualDesktopPanel } from "@/components/virtual-desktop-panel";
import { UpdatePanel } from "@/components/update-panel";
import { PairingPanel } from "@/components/pairing-panel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export function SettingsDialog({
  label = "Settings",
  initialSection = "general",
  icon,
  open,
  onOpenChange,
  hideTrigger = false,
}: Readonly<{
  label?: string;
  initialSection?: "general" | "apps";
  icon?: "settings" | "apps";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}>) {
  const [section, setSection] = useState<
    "general" | "appearance" | "updates" | "workspace" | "computer" | "vps" | "agents" | "keys" | "apps" | "devices"
  >(initialSection);
  const sections = [
    { id: "general" as const, label: "General", icon: SettingsIcon },
    { id: "appearance" as const, label: "Appearance", icon: SunMoonIcon },
    { id: "updates" as const, label: "Updates", icon: RefreshCwIcon },
    { id: "computer" as const, label: "Local VM", icon: PackageIcon },
    { id: "vps" as const, label: "VPS", icon: CloudIcon },
    { id: "agents" as const, label: "AI agents", icon: BotIcon },
    { id: "keys" as const, label: "API keys", icon: KeyRoundIcon },
    { id: "apps" as const, label: "App connections", icon: AppWindowIcon },
    { id: "devices" as const, label: "Devices", icon: QrCodeIcon },
  ];
  const TriggerIcon = icon === "apps" ? AppWindowIcon : SettingsIcon;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {!hideTrigger && (
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            className="h-8 w-full justify-start gap-2 px-2 font-mono text-xs"
            aria-label="Open settings"
          />
        }
      >
        <TriggerIcon className="size-4" />
        {label}
      </DialogTrigger>
      )}
      <DialogContent className="h-[680px] max-h-[88vh] gap-0 overflow-hidden p-0 sm:max-w-4xl">
        <div className="grid h-full min-h-0 grid-cols-[190px_1fr]">
          <aside className="min-h-0 overflow-y-auto border-r border-border/60 p-3 pt-12">
            <nav className="grid gap-1" aria-label="Settings sections">
              {sections.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`flex h-9 items-center gap-2 rounded-xl px-2.5 font-mono text-xs transition-colors ${section === item.id ? "bg-accent font-medium text-accent-foreground shadow-xs" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  >
                    <Icon className="size-4 shrink-0" />
                    {item.label.toLowerCase()}
                  </button>
                );
              })}
            </nav>
          </aside>
          <div className="min-h-0 overflow-y-auto p-6">
            <DialogHeader className="mb-5 text-left">
              <DialogTitle>
                {sections.find((item) => item.id === section)?.label}
              </DialogTitle>
              <DialogDescription>
                {section === "general" && "Gateway and provider readiness."}
                {section === "appearance" && "Choose Memo's color theme."}
                {section === "updates" && "Check for and install Memo updates."}
                {section === "computer" &&
                  "Configure the shared Local VM used by agents."}
                {section === "vps" &&
                  "Configure a separate remote VPS desktop connection."}
                {section === "agents" &&
                  "Connect and inspect AI agent runtimes."}
                {section === "keys" && "Manage encrypted service credentials."}
                {section === "apps" &&
                  "Connect external apps and add custom MCP servers."}
                {section === "devices" &&
                  "Pair a phone by scanning a QR code."}
              </DialogDescription>
            </DialogHeader>
            {section === "general" && <SystemHealthPanel />}
            {section === "appearance" && <AppearancePanel />}
            {section === "updates" && <UpdatePanel />}
            {section === "computer" && <VirtualDesktopPanel />}
            {section === "vps" && <VirtualDesktopPanel target="vps" />}
            {section === "agents" && <AiAgentsPanel />}
            {section === "keys" && <ApiKeysPanel />}
            {section === "apps" && <ComposioPanel />}
            {section === "devices" && <PairingPanel />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
