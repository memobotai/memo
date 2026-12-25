import { useEffect, useState, type ReactNode } from "react";
import { SparklesIcon } from "lucide-react";
import { useAgents, type AgentProfile } from "@/agents/agent-provider";
import { CHIEF_OF_STAFF_DEFAULTS } from "@/agents/agent-presets";
import { CreateAgentDialog } from "@/agents/create-agent-dialog";
import { Button } from "@/components/ui/button";
import Titlebar from "@/components/titlebar";
import { ScrambleText } from "@/components/scramble-text";

const SETUP_KEY = "memo.chief-of-staff-setup.v1";

const matchesChiefDefaults = (agent: AgentProfile) =>
  agent.name === CHIEF_OF_STAFF_DEFAULTS.name &&
  agent.role === CHIEF_OF_STAFF_DEFAULTS.role &&
  agent.description === CHIEF_OF_STAFF_DEFAULTS.description &&
  agent.style === CHIEF_OF_STAFF_DEFAULTS.style &&
  agent.soul === CHIEF_OF_STAFF_DEFAULTS.soul &&
  agent.instructions === CHIEF_OF_STAFF_DEFAULTS.instructions &&
  agent.cli === CHIEF_OF_STAFF_DEFAULTS.cli &&
  agent.model === CHIEF_OF_STAFF_DEFAULTS.model;

export function AgentSetupGate({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { agents, loaded, loadError, reload } = useAgents();
  const [setupDone, setSetupDone] = useState(
    () => window.localStorage.getItem(SETUP_KEY) === "1",
  );
  const chief =
    agents.find((agent) => agent.isChiefOfStaff) ??
    agents.find((agent) => agent.id === "chief-of-staff") ??
    null;
  const hasConfiguredBots =
    agents.some((agent) => agent.id !== chief?.id) ||
    (chief !== null && !matchesChiefDefaults(chief));
  const needsSetup =
    agents.length === 0 || (!setupDone && !hasConfiguredBots);
  useEffect(() => {
    if (!loaded || loadError || setupDone) return;
    if (agents.length > 0 && hasConfiguredBots) {
      window.localStorage.setItem(SETUP_KEY, "1");
      setSetupDone(true);
    }
  }, [agents.length, hasConfiguredBots, loadError, loaded, setupDone]);
  const finishSetup = () => {
    window.localStorage.setItem(SETUP_KEY, "1");
    setSetupDone(true);
  };
  if (loaded && !loadError && !needsSetup) return children;
  return (
    <main className="flex h-dvh items-center justify-center bg-background text-foreground">
      <Titlebar />
      <div className="grid max-w-md justify-items-center gap-4 px-6 text-center">
        {loaded && !loadError && (
          <div className="flex size-12 items-center justify-center border border-border text-primary">
            <SparklesIcon className="size-5" />
          </div>
        )}
        <h1 className="text-2xl font-semibold">Set up your Chief of Staff</h1>
        {loadError ? (
          <>
            <p role="alert" className="text-sm text-destructive">
              {loadError}
            </p>
            <Button onClick={reload}>Try again</Button>
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {loaded ? (
              "Configure the bot that leads your other bots."
            ) : (
              <ScrambleText text="Loading your bots…" className="font-mono" />
            )}
          </p>
        )}
      </div>
      {loaded && !loadError && needsSetup && (
        <CreateAgentDialog
          onboarding
          agent={chief}
          onClose={finishSetup}
        />
      )}
    </main>
  );
}
